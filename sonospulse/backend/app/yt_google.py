"""
2.9: YouTube Music login with the user's own Google app (OAuth device code) instead of a copied
browser cookie.

Why: Chrome binds Google sessions to the computer (Device Bound Session Credentials, 2026) – a
cookie copied out of it dies after hours, no matter how often SonosPulse renews it. An OAuth
refresh token belongs to SonosPulse itself and stays valid.

Setup (once): a free Google Cloud project with the "YouTube Data API v3" and an OAuth client of
the type "TVs and Limited Input devices" -> Client ID + Client secret into SonosPulse.
Login (per profile): SonosPulse shows a code, the user enters it at google.com/device – like
signing in on a TV. Same endpoints and client type as ytmusicapi's own OAuth setup, so the token
file is a regular ytmusicapi oauth.json and ytmusicapi refreshes it by itself.

Note: while the Google app is in "Testing", Google ends refresh tokens after 7 days – the app has
to be switched to "In production" (an unverified app for own use is fine).
"""
from __future__ import annotations

import json
import logging
import re
import secrets
import time
from pathlib import Path

import httpx

log = logging.getLogger("sonospulse.yt_google")

# same as ytmusicapi.constants (OAUTH_CODE_URL, OAUTH_TOKEN_URL, OAUTH_SCOPE)
CODE_URL = "https://www.youtube.com/o/oauth2/device/code"
TOKEN_URL = "https://oauth2.googleapis.com/token"
SCOPE = "https://www.googleapis.com/auth/youtube"
GRANT = "http://oauth.net/grant_type/device/1.0"
USER_AGENT = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
              "Chrome/130.0 Safari/537.36 Cobalt/Version")
CLIENT_ID_RE = re.compile(r"^[\w\-]+\.apps\.googleusercontent\.com$")
TOKEN_KEYS = ("scope", "token_type", "access_token", "refresh_token", "expires_at", "expires_in")

ERRORS = {
    "invalid_client": "Google kennt diese Client-ID / dieses Geheimnis nicht – oder im Projekt ist die "
                      "„YouTube Data API v3“ nicht aktiviert.",
    "unauthorized_client": "Diese Google-App darf so nicht anmelden – Typ muss „Fernseher und Geräte mit "
                           "eingeschränkter Eingabe“ sein.",
    "access_denied": "Die Anmeldung wurde bei Google abgelehnt.",
    "expired_token": "Der Code ist abgelaufen – bitte neu starten.",
    "invalid_grant": "Der Code ist ungültig oder schon benutzt – bitte neu starten.",
    "org_internal": "Die Google-App ist auf „Intern“ gestellt – bei „Zielgruppe“ auf „Extern“ stellen.",
}


def mask(client_id: str) -> str:
    head = client_id.split(".", 1)[0]
    return f"{head[:6]}…{head[-4:]}" if len(head) > 12 else head


def token_file_content(raw: dict, now: float | None = None) -> dict:
    """Google's token answer -> exactly the keys ytmusicapi's oauth.json expects."""
    now = int(now if now is not None else time.time())
    expires_in = int(raw.get("expires_in") or 3600)
    return {
        "scope": raw.get("scope") or SCOPE,
        "token_type": raw.get("token_type") or "Bearer",
        "access_token": raw["access_token"],
        "refresh_token": raw["refresh_token"],
        "expires_at": now + expires_in,
        "expires_in": expires_in,
    }


class YtGoogle:
    def __init__(self, data_dir: str, http: httpx.AsyncClient) -> None:
        self.path = Path(data_dir) / "ytmusic" / "google_client.json"
        self.http = http
        self.flows: dict[str, dict] = {}
        try:
            self.data: dict = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.data = {}

    # ------------------------------------------------------------------ client (id + secret)
    def credentials(self) -> tuple[str, str] | None:
        cid, secret = self.data.get("client_id"), self.data.get("client_secret")
        return (cid, secret) if cid and secret else None

    def status(self) -> dict:
        cid = self.data.get("client_id") or ""
        return {"configured": bool(self.credentials()), "client_id": mask(cid) if cid else None}

    def set_client(self, client_id: str, client_secret: str) -> dict:
        client_id, client_secret = (client_id or "").strip(), (client_secret or "").strip()
        if not CLIENT_ID_RE.match(client_id):
            raise ValueError("Die Client-ID endet auf „.apps.googleusercontent.com“ – bitte ganz kopieren")
        if len(client_secret) < 10 or " " in client_secret:
            raise ValueError("Bitte den Clientschlüssel (Client secret, beginnt meist mit „GOCSPX-“) einfügen")
        self.data = {"client_id": client_id, "client_secret": client_secret}
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.data), encoding="utf-8")
        tmp.replace(self.path)
        return self.status()

    def clear(self) -> None:
        self.data = {}
        self.path.unlink(missing_ok=True)

    # ------------------------------------------------------------------ device code flow
    @staticmethod
    def _error(r: httpx.Response) -> tuple[str, str]:
        try:
            body = r.json()
        except ValueError:
            body = {}
        code = str(body.get("error") or f"HTTP {r.status_code}")
        return code, ERRORS.get(code) or str(body.get("error_description") or code)

    async def begin(self, name: str, pid: str | None = None) -> dict:
        creds = self.credentials()
        if not creds:
            raise ValueError("Zuerst die eigene Google-App einrichten (Client-ID und Geheimnis)")
        name = (name or "").strip()[:30]
        if not name:
            raise ValueError("Bitte einen Namen angeben")
        r = await self.http.post(CODE_URL, data={"client_id": creds[0], "scope": SCOPE},
                                 headers={"User-Agent": USER_AGENT}, timeout=20.0)
        if r.status_code >= 400:
            code, msg = self._error(r)
            log.warning("Google device code refused: %s", code)
            raise ValueError(msg)
        c = r.json()
        flow = secrets.token_urlsafe(12)
        # forget finished / old flows
        self.flows = {k: v for k, v in self.flows.items() if v["expires_at"] > time.time()}
        self.flows[flow] = {
            "device_code": c["device_code"], "name": name, "pid": pid,
            "interval": int(c.get("interval") or 5),
            "expires_at": time.time() + int(c.get("expires_in") or 1800),
        }
        return {"flow": flow, "user_code": c["user_code"],
                "verification_url": c.get("verification_url") or c.get("verification_uri") or "https://www.google.com/device",
                "expires_in": int(c.get("expires_in") or 1800), "interval": int(c.get("interval") or 5)}

    async def poll(self, flow: str) -> dict:
        """{"status": "pending"} until the user confirmed – then the token for the profile file."""
        f = self.flows.get(flow)
        if not f:
            raise ValueError("Diese Anmeldung ist nicht mehr aktiv – bitte neu starten")
        if f["expires_at"] < time.time():
            self.flows.pop(flow, None)
            raise ValueError(ERRORS["expired_token"])
        cid, secret = self.credentials() or ("", "")
        r = await self.http.post(TOKEN_URL, data={"client_id": cid, "client_secret": secret, "grant_type": GRANT,
                                                  "code": f["device_code"]},
                                 headers={"User-Agent": USER_AGENT}, timeout=20.0)
        body: dict = {}
        try:
            body = r.json()
        except ValueError:
            pass
        if r.status_code < 400 and body.get("access_token") and body.get("refresh_token"):
            self.flows.pop(flow, None)
            return {"status": "done", "name": f["name"], "pid": f["pid"], "token": token_file_content(body),
                    "test_mode_days": round(body["refresh_token_expires_in"] / 86400)
                    if body.get("refresh_token_expires_in") else None}
        code, msg = self._error(r)
        if code in ("authorization_pending", "slow_down"):
            if code == "slow_down":
                f["interval"] += 5
            return {"status": "pending", "interval": f["interval"]}
        self.flows.pop(flow, None)
        log.warning("Google login failed: %s", code)
        raise ValueError(msg)
