"""
2.10 (test): YouTube Music the way the Sonos app does it – through the official Sonos music
service interface (SMAPI) that Google runs for Sonos.

Why: YouTube Music refuses OAuth tokens of own Google apps (ytmusicapi #813, HTTP 400 since
Sep 2025) and copied browser cookies expire. The Sonos integration is Google's own, linked once
per Sonos household ("AppLink"/"DeviceLink"), and shows the personal home with the mixes.

Flow:
* begin()  -> Google gives a link + code, the user confirms with their Google account
* finish() -> polled until the link is confirmed; the token pair is stored in data_dir
* browse() -> getMetadata on the service (root = what the Sonos app shows)
* play()   -> the speaker itself streams the item with the account linked in the Sonos app
              (x-rincon-cpcontainer for mixes/playlists, x-sonos-http for single songs)
"""
from __future__ import annotations

import json
import logging
import re
import time
import urllib.request
from pathlib import Path
from typing import Any
from urllib.parse import quote
from xml.sax.saxutils import escape

from soco.exceptions import MusicServiceAuthException, MusicServiceException
from soco.music_services import MusicService as SocoMusicService
from soco.music_services.token_store import TokenStoreBase

log = logging.getLogger("sonospulse.sonos_music")

SERVICE_RE = re.compile(r"youtube\s*music", re.I)


class FileTokenStore(TokenStoreBase):
    def __init__(self, path: Path) -> None:
        super().__init__("sonospulse")
        self.path = path
        try:
            self.data: dict = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.data = {}

    @staticmethod
    def _key(service_id, household_id) -> str:
        return f"{service_id}#{household_id}"

    def save_token_pair(self, music_service_id, household_id, token_pair):
        self.data[self._key(music_service_id, household_id)] = list(token_pair)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.data), encoding="utf-8")
        tmp.replace(self.path)

    def load_token_pair(self, music_service_id, household_id):
        return self.data[self._key(music_service_id, household_id)]

    def has_token(self, music_service_id, household_id):
        return self._key(music_service_id, household_id) in self.data

    def clear(self) -> None:
        self.data = {}
        self.path.unlink(missing_ok=True)


def _service_class(device):
    """SoCo looks the service list up on a randomly discovered speaker – use ours instead."""

    class _Svc(SocoMusicService):
        _music_services_data = None

        @staticmethod
        def _get_music_services_data_xml(soco=None):
            return (soco or device).musicServices.ListAvailableServices()["AvailableServiceDescriptorList"]

    return _Svc


def describe(exc: BaseException) -> str:
    """Readable cause for the UI: exception type, HTTP status and the start of the answer."""
    resp = getattr(exc, "response", None)
    if resp is not None and getattr(resp, "status_code", None):
        body = re.sub(r"\s+", " ", (getattr(resp, "text", "") or ""))[:160]
        return f"HTTP {resp.status_code} von {getattr(resp, 'url', '?')}: {body}".strip()
    text = str(exc) or ""
    return f"{type(exc).__name__}: {text}"[:300]


def _as_list(value) -> list:
    if value is None:
        return []
    return value if isinstance(value, list) else [value]


def _truthy(value) -> bool:
    return str(value).lower() in ("true", "1")


def parse_items(result: dict) -> list[dict]:
    """getMetadataResult -> flat items for the UI."""
    items = []
    for kind in ("mediaCollection", "mediaMetadata"):
        for raw in _as_list(result.get(kind)):
            if not isinstance(raw, dict) or not raw.get("id"):
                continue
            track = raw.get("trackMetadata") or {}
            is_track = kind == "mediaMetadata"
            items.append({
                "id": raw["id"],
                "title": raw.get("title") or "",
                "type": raw.get("itemType") or ("track" if is_track else "container"),
                "subtitle": raw.get("artist") or track.get("artist") or raw.get("summary") or "",
                "art": raw.get("albumArtURI") or track.get("albumArtURI") or None,
                "container": not is_track,
                "can_play": is_track or _truthy(raw.get("canPlay")),
                "can_open": not is_track and raw.get("canEnumerate", "true") not in ("false", False),
            })
    return items


class SonosMusic:
    def __init__(self, data_dir: str, sonos) -> None:
        self.sonos = sonos
        self.tokens = FileTokenStore(Path(data_dir) / "sonos_music" / "tokens.json")
        self._svc = None
        self._svc_error: str | None = None
        self._pending: dict | None = None
        self._account: tuple[str, str] | None = None  # (sn, desc) of the Sonos-linked account

    # ------------------------------------------------------------------ service
    def _device(self):
        uids = list(getattr(self.sonos, "groups", {}) or {}) + list(self.sonos.speakers)
        for uid in uids:
            try:
                return self.sonos.zone(uid)
            except KeyError:
                continue
        raise RuntimeError("Kein Sonos-Lautsprecher gefunden")

    def _guard(self, what: str, fn):
        """Run a blocking SMAPI step; every failure becomes a readable RuntimeError (no bare HTTP 500)."""
        try:
            return fn()
        except (ValueError, RuntimeError):
            raise
        except Exception as exc:  # noqa: BLE001 – requests / SoCo / xml errors of all kinds
            log.exception("Sonos YouTube Music: %s failed", what)
            raise RuntimeError(f"{what}: {describe(exc)}") from exc

    def _service(self):
        if self._svc is not None:
            return self._svc
        return self._guard("Dienst laden", self._load_service)

    def _load_service(self):
        device = self._device()
        cls = _service_class(device)
        names = [n for n in cls.get_all_music_services_names() if SERVICE_RE.search(n or "")]
        if not names:
            raise RuntimeError("Sonos bietet YouTube Music in diesem System nicht an")
        self._svc = cls(names[0], token_store=self.tokens, device=device)
        log.info("Sonos music service %r: id %s, auth %s", names[0], self._svc.service_id, self._svc.auth_type)
        return self._svc

    def _household(self) -> str:
        return self._service().soap_client._household_id

    def linked(self) -> bool:
        try:
            svc = self._service()
            return self.tokens.has_token(svc.service_id, svc.soap_client._device.household_id)
        except Exception:  # noqa: BLE001
            return False

    async def status(self) -> dict:
        def _do() -> dict:
            try:
                svc = self._service()
            except Exception as exc:  # noqa: BLE001
                return {"available": False, "linked": False, "error": str(exc)}
            return {"available": True, "service": svc.service_name, "auth": svc.auth_type,
                    "service_id": svc.service_id, "linked": self.linked(), "pending": bool(self._pending)}
        return await self.sonos.call(_do)

    # ------------------------------------------------------------------ link
    async def begin(self) -> dict:
        def _do() -> dict:
            svc = self._service()
            if svc.auth_type not in ("DeviceLink", "AppLink"):
                raise RuntimeError(f"Unbekannte Anmeldeart bei Sonos: {svc.auth_type}")
            try:
                url = self._guard("Verknüpfen", svc.begin_authentication)
            except RuntimeError as exc:
                cause = exc.__cause__
                if isinstance(cause, MusicServiceException):
                    raise RuntimeError(f"Google lehnt die Verknüpfung ab: {describe(cause)}") from cause
                raise
            self._pending = {"code": svc.link_code, "device": svc.link_device_id, "at": time.time()}
            log.info("Sonos YouTube Music link started (%s)", svc.auth_type)
            return {"url": url, "code": svc.link_code}
        return await self.sonos.call(_do)

    async def finish(self) -> dict:
        def _do() -> dict:
            if not self._pending:
                raise ValueError("Keine Verknüpfung offen – bitte neu starten")
            if time.time() - self._pending["at"] > 1800:
                self._pending = None
                raise ValueError("Der Code ist abgelaufen – bitte neu starten")
            svc = self._service()
            try:
                self._guard("Bestätigung abholen",
                            lambda: svc.complete_authentication(self._pending["code"], self._pending["device"]))
            except RuntimeError as exc:
                text = str(exc)
                if "RETRY" in text.upper():  # NOT_LINKED_RETRY: the user hasn't confirmed yet
                    return {"status": "pending"}
                log.warning("Sonos YouTube Music link failed: %s", text)
                self._pending = None
                raise RuntimeError(f"Verknüpfung fehlgeschlagen: {text}") from exc
            self._pending = None
            log.info("Sonos YouTube Music linked")
            return {"status": "done"}
        return await self.sonos.call(_do)

    async def unlink(self) -> None:
        self.tokens.clear()
        self._svc = None

    # ------------------------------------------------------------------ browse
    async def browse(self, item_id: str = "root", index: int = 0, count: int = 100) -> dict:
        def _do() -> dict:
            svc = self._service()
            if not self.linked():
                raise ValueError("YouTube Music ist noch nicht verknüpft")
            try:
                res = self._guard("Inhalte laden", lambda: svc.soap_client.call(
                    "getMetadata", [("id", item_id), ("index", index), ("count", count), ("recursive", 0)]))
            except RuntimeError as exc:
                if isinstance(exc.__cause__, MusicServiceAuthException):
                    raise RuntimeError("Die Verknüpfung ist abgelaufen oder fehlt – bitte neu verknüpfen") from exc
                raise
            result = res.get("getMetadataResult") or {}
            items = parse_items(result)
            return {"id": item_id, "items": items, "total": int(result.get("total") or len(items))}
        return await self.sonos.call(_do)

    # ------------------------------------------------------------------ play
    def _linked_account(self, svc) -> tuple[str, str]:
        """Serial number + DIDL desc of the account the Sonos app linked (the speaker plays with it)."""
        if self._account:
            return self._account
        sid, stype = str(svc.service_id), str(svc.service_type)
        desc = f"SA_RINCON{stype}_X_#Svc{stype}-0-Token"
        sn = None
        # 1) a Sonos favorite of this service carries both
        for fav in getattr(self.sonos, "_fav_objects", {}).values():
            meta = getattr(fav, "resource_meta_data", "") or ""
            uri = ""
            for obj in (fav, getattr(fav, "reference", None)):
                for r in getattr(obj, "resources", None) or []:
                    uri = uri or (getattr(r, "uri", "") or "")
            m = re.search(rf"[?&]sid={sid}&(?:.*&)?sn=(\d+)", uri)
            if m:
                sn = m.group(1)
                d = re.search(r"<desc[^>]*>([^<]+)</desc>", meta)
                if d and d.group(1).startswith(f"SA_RINCON{stype}_"):
                    desc = d.group(1)
                break
        # 2) the speaker's account list
        if sn is None:
            try:
                ip = self._device().ip_address
                with urllib.request.urlopen(f"http://{ip}:1400/status/accounts", timeout=4) as r:  # noqa: S310
                    text = r.read().decode("utf-8", "replace")
                m = re.search(rf'<Account Type="{stype}" SerialNum="(\d+)"', text)
                if m:
                    sn = m.group(1)
            except Exception as exc:  # noqa: BLE001
                log.info("Sonos account list not readable: %s", exc)
        self._account = (sn or "0", desc)
        log.info("Sonos YouTube Music account: sn=%s desc=%s", *self._account)
        return self._account

    async def play(self, coord_uid: str, item_id: str, container: bool, title: str = "") -> str:
        z = self.sonos.zone(coord_uid)

        def _do() -> str:
            svc = self._service()
            sn, desc = self._linked_account(svc)
            quoted = quote(item_id, safe="")
            didl_id = f"0fffffff{quoted}" if container else f"10032020{quoted}"
            upnp_class = "object.container.playlistContainer" if container else "object.item.audioItem.musicTrack"
            tag = "container" if container else "item"
            meta = (
                '<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" '
                'xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" '
                'xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" '
                'xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/">'
                f'<{tag} id="{escape(didl_id)}" parentID="-1" restricted="true">'
                f'<dc:title>{escape(title or "YouTube Music")}</dc:title><upnp:class>{upnp_class}</upnp:class>'
                f'<desc id="cdudn" nameSpace="urn:schemas-rinconnetworks-com:metadata-1-0/">{escape(desc)}</desc>'
                f'</{tag}></DIDL-Lite>'
            )
            if container:
                uri = f"x-rincon-cpcontainer:{didl_id}"
            else:
                uri = f"x-sonos-http:{quoted}?sid={svc.service_id}&flags=8224&sn={sn}"
            z.clear_queue()
            z.avTransport.AddURIToQueue([
                ("InstanceID", 0), ("EnqueuedURI", uri), ("EnqueuedURIMetaData", meta),
                ("DesiredFirstTrackNumberEnqueued", 0), ("EnqueueAsNext", 0),
            ])
            z.play_from_queue(0)
            return uri

        try:
            uri = await self.sonos.call(_do)
        except Exception as exc:  # noqa: BLE001
            log.warning("Sonos YouTube Music play %r failed: %s", item_id, describe(exc))
            raise RuntimeError(f"Sonos konnte „{title or item_id}“ nicht starten: {describe(exc)}") from exc
        log.info("Sonos YouTube Music playing %r via %s", title, uri[:80])
        self.sonos.request_poll()
        return uri

    def info(self) -> dict[str, Any]:
        return {"linked": self.linked(), "account": self._account}
