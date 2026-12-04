"""
2.7: the user's own Spotify app (Client ID) for library, search and playlists.

Why: without it SonosPulse asks the Web API with the session token of go-librespot, whose
client id is shared by many open-source Spotify players worldwide – Spotify throttles that id
as a whole ("429 API rate limit exceeded"). With an own (free) developer app the limits are
SonosPulse's alone.

Login: Authorization Code with PKCE (no client secret). Spotify only accepts https or loopback
redirect URIs, so the redirect is http://127.0.0.1:8077/api/spotify/callback. On a phone or laptop
that page does not load – the user copies the address bar and pastes it into SonosPulse.
Tokens are refreshed automatically; nothing has to be repeated.
"""
from __future__ import annotations

import base64
import hashlib
import json
import logging
import re
import secrets
import time
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlparse

import httpx

log = logging.getLogger("sonospulse.spotify_app")

AUTH_URL = "https://accounts.spotify.com/authorize"
TOKEN_URL = "https://accounts.spotify.com/api/token"
ME_URL = "https://api.spotify.com/v1/me"
REDIRECT_URI = "http://127.0.0.1:8077/api/spotify/callback"
SCOPES = ("user-library-read playlist-read-private playlist-read-collaborative "
          "user-read-recently-played user-top-read user-read-private")
CLIENT_ID_RE = re.compile(r"^[0-9a-fA-F]{32}$")


def pkce_pair() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(64)[:96]
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return verifier, challenge


def parse_redirect(pasted: str) -> dict:
    """code / state / error from the pasted address (with or without http://) or a bare code."""
    text = (pasted or "").strip()
    if not text:
        raise ValueError("Bitte die Adresse aus der Adresszeile einfügen")
    if "code=" in text or "error=" in text:
        query = urlparse(text if "://" in text else f"http://{text}").query or text.split("?", 1)[-1]
        q = {k: v[0] for k, v in parse_qs(query).items()}
        return {"code": q.get("code"), "state": q.get("state"), "error": q.get("error")}
    if re.fullmatch(r"[A-Za-z0-9_\-]{20,}", text):
        return {"code": text, "state": None, "error": None}
    raise ValueError("In der eingefügten Adresse steckt kein Spotify-Code – bitte die ganze Adresse kopieren")


class SpotifyApp:
    def __init__(self, data_dir: str, http: httpx.AsyncClient) -> None:
        self.path = Path(data_dir) / "spotify_app.json"
        self.http = http
        try:
            self.data: dict = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.data = {}

    # ------------------------------------------------------------------ state
    def _save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.data, ensure_ascii=False), encoding="utf-8")
        tmp.replace(self.path)

    @property
    def connected(self) -> bool:
        return bool(self.data.get("client_id") and self.data.get("refresh_token"))

    def status(self) -> dict:
        cid = self.data.get("client_id") or ""
        return {
            "configured": bool(cid),
            "connected": self.connected,
            "user": self.data.get("user"),
            "client_id": f"{cid[:6]}…{cid[-4:]}" if cid else None,
            "redirect_uri": REDIRECT_URI,
            "pending": bool(self.data.get("pending")),
        }

    # ------------------------------------------------------------------ login
    def begin(self, client_id: str) -> dict:
        cid = (client_id or "").strip()
        if not CLIENT_ID_RE.match(cid):
            raise ValueError("Das ist keine Spotify-Client-ID (32 Zeichen aus 0–9 und a–f) – bitte aus den "
                             "App-Einstellungen bei Spotify kopieren")
        verifier, challenge = pkce_pair()
        state = secrets.token_urlsafe(16)
        self.data.update(client_id=cid, pending={"state": state, "verifier": verifier, "at": time.time()})
        self._save()
        url = f"{AUTH_URL}?" + urlencode({
            "client_id": cid, "response_type": "code", "redirect_uri": REDIRECT_URI,
            "code_challenge_method": "S256", "code_challenge": challenge, "state": state,
            "scope": SCOPES,
        })
        return {"authorize_url": url, "redirect_uri": REDIRECT_URI}

    async def finish(self, pasted: str) -> dict:
        got = parse_redirect(pasted)
        if got.get("error"):
            raise ValueError(f"Spotify hat die Anmeldung nicht bestätigt ({got['error']}) – bitte nochmal „Bei Spotify "
                             "anmelden“ und dort „Agree“ drücken")
        pending = self.data.get("pending") or {}
        if not pending or not self.data.get("client_id"):
            raise ValueError("Bitte zuerst die Client-ID eingeben und „Bei Spotify anmelden“ öffnen")
        if got.get("state") and got["state"] != pending.get("state"):
            raise ValueError("Diese Adresse gehört zu einem älteren Anmeldeversuch – bitte die Adresse vom "
                             "letzten Mal „Bei Spotify anmelden“ einfügen")
        r = await self.http.post(TOKEN_URL, data={
            "grant_type": "authorization_code", "code": got["code"], "redirect_uri": REDIRECT_URI,
            "client_id": self.data["client_id"], "code_verifier": pending["verifier"],
        }, timeout=15.0)
        if r.status_code >= 400:
            raise ValueError(f"Spotify lehnt den Code ab: {_reason(r)} – bitte nochmal anmelden")
        self._store_tokens(r.json())
        self.data.pop("pending", None)
        try:
            me = await self.http.get(ME_URL, headers={"Authorization": f"Bearer {self.data['access_token']}"},
                                     timeout=15.0)
        except httpx.HTTPError as exc:
            me = None
            log.info("could not read the Spotify profile: %s", exc)
        if me is not None and me.status_code == 403:
            # development-mode app and this account is not on its user list
            self.disconnect()
            raise ValueError("Spotify lässt dein Konto mit dieser App noch nicht zu – im Spotify-Dashboard bei deiner "
                             "App unter „User Management“ deine Spotify-E-Mail hinzufügen, dann nochmal anmelden")
        if me is not None and me.status_code < 400:
            info = me.json()
            self.data["user"] = info.get("display_name") or info.get("id")
        self._save()
        log.info("own Spotify app connected (%s)", self.data.get("user"))
        return self.status()

    def disconnect(self) -> None:
        for k in ("access_token", "refresh_token", "expires_at", "user", "pending", "scope"):
            self.data.pop(k, None)
        self._save()

    # ------------------------------------------------------------------ tokens
    def _store_tokens(self, tok: dict) -> None:
        self.data["access_token"] = tok["access_token"]
        if tok.get("refresh_token"):
            self.data["refresh_token"] = tok["refresh_token"]
        self.data["expires_at"] = time.time() + int(tok.get("expires_in", 3600)) - 60
        self.data["scope"] = tok.get("scope", self.data.get("scope"))

    def expire(self) -> None:
        self.data["expires_at"] = 0

    async def token(self) -> str:
        if not self.connected:
            raise RuntimeError("Eigene Spotify-Verbindung ist nicht eingerichtet")
        if self.data.get("access_token") and self.data.get("expires_at", 0) > time.time():
            return self.data["access_token"]
        r = await self.http.post(TOKEN_URL, data={
            "grant_type": "refresh_token", "refresh_token": self.data["refresh_token"],
            "client_id": self.data["client_id"],
        }, timeout=15.0)
        if r.status_code in (400, 401):
            log.warning("Spotify refresh token rejected: %s", _reason(r))
            self.data.pop("refresh_token", None)
            self.data.pop("access_token", None)
            self._save()
            raise RuntimeError("Die eigene Spotify-Verbindung ist abgelaufen – unter ⚙ Einstellungen → Musikdienste → Spotify neu verbinden")
        r.raise_for_status()
        self._store_tokens(r.json())
        self._save()
        return self.data["access_token"]


def _reason(r: httpx.Response) -> str:
    try:
        j = r.json()
        return str(j.get("error_description") or j.get("error") or r.status_code)
    except ValueError:
        return f"HTTP {r.status_code}"
