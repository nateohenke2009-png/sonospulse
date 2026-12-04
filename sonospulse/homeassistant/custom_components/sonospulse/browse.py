"""2.21: media library in Home Assistant – Sonos favourites, Spotify playlists, YouTube Music mixes, recently started."""
from __future__ import annotations

import base64
import json
from typing import Any
from urllib.parse import quote

from homeassistant.components.media_player import BrowseError, BrowseMedia, MediaClass, MediaType

from .client import SonosPulseClient

ROOT = "sonospulse://root"
ITEM = "item:"  # + base64(json of the SonosPulse item) – played through the SonosPulse queue
FAVORITE = "favorite:"  # + title of a Sonos favourite

_CLASS = {
    "track": MediaClass.TRACK, "song": MediaClass.TRACK, "album": MediaClass.ALBUM,
    "playlist": MediaClass.PLAYLIST, "artist": MediaClass.ARTIST,
}
_TYPE = {
    "track": MediaType.TRACK, "song": MediaType.TRACK, "album": MediaType.ALBUM,
    "playlist": MediaType.PLAYLIST, "artist": MediaType.ARTIST,
}
_KEEP = ("service", "kind", "id", "title", "subtitle", "cover", "profile")


def encode_item(item: dict[str, Any]) -> str:
    raw = json.dumps({k: item[k] for k in _KEEP if item.get(k)}, ensure_ascii=False, separators=(",", ":"))
    return ITEM + base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")


def decode_item(media_id: str) -> dict[str, Any]:
    data = media_id[len(ITEM):]
    try:
        item = json.loads(base64.urlsafe_b64decode(data + "=" * (-len(data) % 4)).decode())
    except ValueError as err:
        raise BrowseError(f"Unbekannter Eintrag: {media_id}") from err
    if not isinstance(item, dict) or not item.get("service") or not item.get("id"):
        raise BrowseError(f"Unbekannter Eintrag: {media_id}")
    return item


def _folder(media_id: str, title: str, children: list[BrowseMedia] | None = None, thumb: str | None = None,
            child_class: MediaClass | None = MediaClass.PLAYLIST) -> BrowseMedia:
    return BrowseMedia(
        media_class=MediaClass.DIRECTORY, media_content_id=media_id, media_content_type="sonospulse",
        title=title, can_play=False, can_expand=True, children=children, children_media_class=child_class,
        thumbnail=thumb,
    )


def _leaf(client: SonosPulseClient, item: dict[str, Any]) -> BrowseMedia:
    kind = item.get("kind", "")
    return BrowseMedia(
        media_class=_CLASS.get(kind, MediaClass.MUSIC), media_content_id=encode_item(item),
        media_content_type=_TYPE.get(kind, MediaType.MUSIC), title=item.get("title") or "?",
        can_play=True, can_expand=False, thumbnail=client.art_url(item.get("cover")),
    )


async def browse(client: SonosPulseClient, media_id: str | None) -> BrowseMedia:
    features = client.state.get("features") or {}
    sp_on = features.get("spotify", True)
    yt_on = features.get("youtube", True)
    if not media_id or media_id == ROOT:
        kids = [_folder("sonospulse://favorites", "Sonos-Favoriten", child_class=MediaClass.MUSIC)]
        if sp_on:
            kids.append(_folder("sonospulse://spotify", "Spotify-Playlists"))
        if yt_on:
            kids.append(_folder("sonospulse://youtube", "YouTube Music", child_class=MediaClass.DIRECTORY))
        kids.append(_folder("sonospulse://history", "Zuletzt gestartet", child_class=MediaClass.MUSIC))
        return _folder(ROOT, "SonosPulse", kids, child_class=MediaClass.DIRECTORY)

    if media_id == "sonospulse://favorites":
        kids = [
            BrowseMedia(media_class=MediaClass.MUSIC, media_content_id=FAVORITE + f["title"],
                        media_content_type=MediaType.MUSIC, title=f["title"], can_play=True, can_expand=False,
                        thumbnail=client.art_url(f.get("cover")))
            for f in client.state.get("favorites", []) if not f.get("folder")
        ]
        return _folder(media_id, "Sonos-Favoriten", kids, child_class=MediaClass.MUSIC)

    if media_id == "sonospulse://spotify":
        lib = await client.get_safe("music/spotify/library", {}) or {}
        kids = [_leaf(client, p) for p in lib.get("playlists", [])]
        return _folder(media_id, "Spotify-Playlists", kids)

    if media_id == "sonospulse://youtube":
        profiles = await client.get_safe("music/youtube/profiles", []) or []
        kids = [_folder(f"sonospulse://yt/{quote(p['id'], safe='')}", p.get("name") or p["id"], child_class=MediaClass.DIRECTORY)
                for p in profiles if isinstance(p, dict) and p.get("id")]
        return _folder(media_id, "YouTube Music", kids, child_class=MediaClass.DIRECTORY)

    if media_id.startswith("sonospulse://yt/"):
        rest = media_id[len("sonospulse://yt/"):]
        pid, _, shelf = rest.partition("/")
        home = await client.get_safe(f"music/youtube/home?profile={pid}", {}) or {}
        shelves = home.get("shelves") or []
        if shelf == "":
            kids = [_folder(f"sonospulse://yt/{pid}/{i}", s.get("title") or "Mix",
                            thumb=client.art_url((s.get("items") or [{}])[0].get("cover")))
                    for i, s in enumerate(shelves)]
            return _folder(media_id, "YouTube Music", kids, child_class=MediaClass.DIRECTORY)
        try:
            s = shelves[int(shelf)]
        except (ValueError, IndexError) as err:
            raise BrowseError("Diese Liste gibt es nicht mehr") from err
        return _folder(media_id, s.get("title") or "Mix", [_leaf(client, it) for it in s.get("items", [])])

    if media_id == "sonospulse://history":
        hist = await client.get_safe("history", []) or []
        kids = [_leaf(client, h) if h.get("service") != "sonos" else
                BrowseMedia(media_class=MediaClass.MUSIC, media_content_id=FAVORITE + h["title"],
                            media_content_type=MediaType.MUSIC, title=h["title"], can_play=True, can_expand=False,
                            thumbnail=client.art_url(h.get("cover")))
                for h in hist if isinstance(h, dict) and h.get("title")]
        return _folder(media_id, "Zuletzt gestartet", kids, child_class=MediaClass.MUSIC)

    raise BrowseError(f"Unbekannter Ordner: {media_id}")
