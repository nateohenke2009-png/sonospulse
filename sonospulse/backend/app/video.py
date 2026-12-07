"""
2.23: normal YouTube (videos, channels, playlists) – listened to as audio, like stories and audio plays.

Search / channels / playlists come from yt-dlp's flat extraction (no login, no API key).
Playback goes through the same yt-bridge as YouTube Music, only with the "YT" client.

Everything personal is PER USER (/data/videos.json) and never mixed:
  resume  – what this person listened to, with the position to continue at ("Weiterhören")
  saved   – channels, playlists and videos this person keeps ("Deine Kanäle", "Gemerkt")
Videos never go into the household's shared "Weiterhören" (history.py), so nobody sees another
person's YouTube on their device.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from pathlib import Path
from urllib.parse import quote

log = logging.getLogger("sonospulse.video")

VIDEO_ID = re.compile(r"^[\w-]{11}$")
CHANNEL_ID = re.compile(r"^UC[\w-]{22}$")
PLAYLIST_ID = re.compile(r"^[\w-]{12,64}$")
MAX_RESUME = 40
MAX_SAVED = 200
DONE_LEFT_S = 25.0  # less than this left (or 97 %) -> counts as heard to the end
CACHE_S = 600.0
PAUSED_SHOW_S = 3 * 3600  # 2.23.2: a paused video stays under "Läuft gerade" this long


def cover_of(vid: str) -> str:
    # stable link without an expiring signature (the search result's hq720 links carry one)
    return f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg"


def _avatar(thumbs) -> str:
    best = ""
    for t in thumbs or []:
        url = (t or {}).get("url") or ""
        if url.startswith("//"):
            url = "https:" + url
        if url.startswith("https://"):
            best = url
            if t.get("id") in ("avatar_uncropped",):
                break
    # yt3 avatars come as =s88 / =s0 -> a size that looks sharp on a phone
    return re.sub(r"=s\d+(-[^/]*)?$", "=s240-c-k-c0x00ffffff-no-rj", best) if "yt3." in best or "ggpht" in best else best


def video_item(e: dict, channel: str = "", channel_id: str = "") -> dict | None:
    vid = e.get("id")
    if not vid or not VIDEO_ID.match(str(vid)) or e.get("live_status") in ("is_live", "is_upcoming"):
        return None
    if (e.get("ie_key") or "Youtube") != "Youtube":
        return None
    item = {"service": "video", "kind": "video", "id": vid, "title": e.get("title") or "",
            "subtitle": e.get("channel") or e.get("uploader") or channel or "",
            "cover": cover_of(vid)}
    cid = e.get("channel_id") or channel_id
    if cid:
        item["channel_id"] = cid
    if e.get("duration"):
        item["duration"] = float(e["duration"])
    return item


def channel_item(e: dict) -> dict | None:
    cid = e.get("channel_id") or e.get("id")
    if not cid or not CHANNEL_ID.match(str(cid)):
        return None
    return {"service": "video", "kind": "channel", "id": cid, "title": e.get("channel") or e.get("title") or "",
            "subtitle": "Kanal", "cover": _avatar(e.get("thumbnails"))}


def playlist_item(e: dict, channel: str = "") -> dict | None:
    pid = e.get("id")
    if not pid or not PLAYLIST_ID.match(str(pid)) or (e.get("ie_key") not in (None, "YoutubeTab")):
        return None
    thumbs = e.get("thumbnails") or []
    m = re.search(r"/vi/([\w-]{11})/", (thumbs[0] or {}).get("url", "")) if thumbs else None
    sub = e.get("uploader") if e.get("uploader") not in (None, "Playlist") else channel
    return {"service": "video", "kind": "playlist", "id": pid, "title": e.get("title") or "",
            "subtitle": sub or "Playlist", "cover": cover_of(m.group(1)) if m else ""}


# ---------------------------------------------------------------- 2.23.3: the account's YouTube watch history
YT_WEB = "https://www.youtube.com"
YT_WEB_VERSION = "2.20251201.01.00"
HISTORY_CACHE_S = 60.0
DURATION = re.compile(r"^\d{1,2}(:\d{2}){1,2}$")


def _text(t) -> str:
    if not isinstance(t, dict):
        return ""
    if "simpleText" in t:
        return str(t["simpleText"])
    if "content" in t:
        return str(t["content"])
    return "".join(str(r.get("text", "")) for r in t.get("runs") or [] if isinstance(r, dict))


def _secs(txt: str) -> float | None:
    if not DURATION.match(txt or ""):
        return None
    out = 0
    for part in txt.split(":"):
        out = out * 60 + int(part)
    return float(out)


def _find(o, key: str):
    """Every value stored under `key` anywhere inside o (depth first, in order)."""
    if isinstance(o, dict):
        for k, v in o.items():
            if k == key:
                yield v
            yield from _find(v, key)
    elif isinstance(o, list):
        for v in o:
            yield from _find(v, key)


def _first_channel(o) -> str:
    for be in _find(o, "browseEndpoint"):
        bid = str((be or {}).get("browseId") or "")
        if CHANNEL_ID.match(bid):
            return bid
    return ""


def _from_lockup(lv: dict) -> dict | None:
    """New YouTube layout (2025+): lockupViewModel."""
    vid = str(lv.get("contentId") or "")
    if lv.get("contentType") != "LOCKUP_CONTENT_TYPE_VIDEO" or not VIDEO_ID.match(vid):
        return None
    meta = (lv.get("metadata") or {}).get("lockupMetadataViewModel") or {}
    rows = next(_find(meta, "metadataRows"), []) or []
    channel = ""
    if rows:
        parts = rows[0].get("metadataParts") or []
        channel = _text((parts[0] or {}).get("text")) if parts else ""
    dur = next((d for d in (_secs(str((b or {}).get("text") or "")) for b in _find(lv, "thumbnailBadgeViewModel")) if d), None)
    pct = next((p for p in _find(lv, "startPercent") if isinstance(p, (int, float))), None)
    return _hist_item(vid, _text(meta.get("title")), channel, _first_channel(meta) or _first_channel(lv), dur, pct)


def _from_renderer(vr: dict) -> dict | None:
    """Older YouTube layout: videoRenderer."""
    vid = str(vr.get("videoId") or "")
    if not VIDEO_ID.match(vid):
        return None
    owner = vr.get("ownerText") or vr.get("longBylineText") or vr.get("shortBylineText") or {}
    pct = next((p for p in _find(vr.get("thumbnailOverlays") or [], "percentDurationWatched") if isinstance(p, (int, float))), None)
    return _hist_item(vid, _text(vr.get("title")), _text(owner), _first_channel(owner), _secs(_text(vr.get("lengthText"))), pct)


def _hist_item(vid: str, title: str, channel: str, cid: str, dur: float | None, pct) -> dict:
    item = {"service": "video", "kind": "video", "id": vid, "title": title, "subtitle": channel, "cover": cover_of(vid)}
    if cid:
        item["channel_id"] = cid
    if dur:
        item["duration"] = dur
    if pct:
        item["yt_pct"] = max(0, min(100, int(pct)))  # how far it was watched in the YouTube app
    return item


def _entries(o) -> list[dict]:
    """Videos in document order (lockups and old renderers mixed), no Shorts / playlists."""
    out = []
    def walk(x):
        if isinstance(x, dict):
            for k, v in x.items():
                if k == "lockupViewModel" and isinstance(v, dict):
                    it = _from_lockup(v)
                    if it:
                        out.append(it)
                elif k == "videoRenderer" and isinstance(v, dict):
                    it = _from_renderer(v)
                    if it:
                        out.append(it)
                else:
                    walk(v)
        elif isinstance(x, list):
            for v in x:
                walk(v)
    walk(o)
    return out


def history_sections(data: dict) -> dict:
    """The answer of YouTube's FEhistory page -> {"sections": [{"title": "Heute", "items": [...]}], "message"}.
    Sections follow YouTube's own day headings; a video only shows once (its newest time)."""
    seen: set[str] = set()
    sections = []
    for sec in _find(data, "itemSectionRenderer"):
        if not isinstance(sec, dict):
            continue
        title = _text(next(_find(sec.get("header") or {}, "title"), {}))
        items = [i for i in _entries(sec.get("contents") or []) if i["id"] not in seen]
        seen.update(i["id"] for i in items)
        if items:
            sections.append({"title": title, "items": items})
    if not sections:
        items = [i for i in _entries(data) if not (i["id"] in seen or seen.add(i["id"]))]
        if items:
            sections.append({"title": "", "items": items})
    out: dict = {"sections": sections}
    if not sections and any(i == "AVATAR_LOGGED_OUT" for i in _find(data, "iconType")):
        out["signed_out"] = True  # YouTube did not take the login (it shows "Anmelden")
    if not sections:
        msg = next((_text(m.get("text")) for m in _find(data, "messageRenderer") if isinstance(m, dict)), "")
        if msg:
            out["message"] = msg
    return out


class VideoLibrary:
    """yt-dlp lookups (blocking -> threads) with a short cache."""

    def __init__(self, cookies: str | None = None) -> None:
        self.cookies = cookies
        self._cache: dict[str, tuple[float, dict]] = {}

    def _flat(self, url: str, limit: int) -> dict:
        import yt_dlp  # lazy: only needed when the video tab is used
        opts = {
            "quiet": True, "no_warnings": True, "skip_download": True,
            "extract_flat": "in_playlist", "playlistend": limit, "socket_timeout": 15,
            # German titles instead of YouTube's automatic English translation
            "extractor_args": {"youtube": {"lang": ["de"]}},
        }
        with yt_dlp.YoutubeDL(opts) as ydl:
            return ydl.extract_info(url, download=False) or {}

    async def flat(self, url: str, limit: int) -> dict:
        key = f"{limit}:{url}"
        hit = self._cache.get(key)
        if hit and time.monotonic() - hit[0] < CACHE_S:
            return hit[1]
        try:
            info = await asyncio.to_thread(self._flat, url, limit)
        except Exception as exc:  # noqa: BLE001 – yt-dlp raises its own DownloadError types
            msg = str(exc).replace("ERROR: ", "").split("\n")[0][:200]
            raise RuntimeError(f"YouTube antwortet nicht: {msg}") from exc
        self._cache[key] = (time.monotonic(), info)
        if len(self._cache) > 80:
            self._cache.pop(next(iter(self._cache)))
        return info

    async def search(self, q: str) -> dict:
        q = re.sub(r"\s+", " ", q or "").strip()[:120]
        if not q:
            return {"videos": [], "channels": [], "playlists": []}
        vids, chans, lists = await asyncio.gather(
            self.flat(f"ytsearch30:{q}", 30),
            # sp=EgIQAg== / EgIQAw== -> YouTube's own "only channels" / "only playlists" filter
            self.flat(f"https://www.youtube.com/results?search_query={quote(q)}&sp=EgIQAg%3D%3D", 8),
            # 2.23.1: audiobooks mostly come as playlists (one video per chapter)
            self.flat(f"https://www.youtube.com/results?search_query={quote(q)}&sp=EgIQAw%3D%3D", 10),
            return_exceptions=True,
        )
        if all(isinstance(x, Exception) for x in (vids, chans, lists)):
            raise vids
        videos = [x for x in (video_item(e) for e in (vids.get("entries") or [] if isinstance(vids, dict) else [])) if x]
        channels = [x for x in (channel_item(e) for e in (chans.get("entries") or [] if isinstance(chans, dict) else [])) if x]
        playlists = [x for x in (playlist_item(e) for e in (lists.get("entries") or [] if isinstance(lists, dict) else [])) if x]
        return {"videos": videos, "channels": channels[:8], "playlists": playlists[:10]}

    async def channel(self, cid: str) -> dict:
        if not CHANNEL_ID.match(cid or ""):
            raise ValueError("Unbekannter Kanal")
        base = f"https://www.youtube.com/channel/{cid}"
        vids, lists = await asyncio.gather(self.flat(f"{base}/videos", 60), self.flat(f"{base}/playlists", 30),
                                           return_exceptions=True)
        if isinstance(vids, Exception):
            raise vids
        name = vids.get("channel") or vids.get("uploader") or re.sub(r" - Videos$", "", vids.get("title") or "")
        videos = [x for x in (video_item(e, name, cid) for e in vids.get("entries") or []) if x]
        playlists = [] if isinstance(lists, Exception) else [
            x for x in (playlist_item(e, name) for e in lists.get("entries") or []) if x]
        return {"channel": {"service": "video", "kind": "channel", "id": cid, "title": name, "subtitle": "Kanal",
                            "cover": _avatar(vids.get("thumbnails"))},
                "videos": videos, "playlists": playlists}

    async def playlist(self, pid: str, ytm=None) -> dict:
        """2.23.1: `ytm` = the listener's logged-in YouTube (Music) client – private playlists of their own
        account are invisible to yt-dlp without a login, ytmusicapi reads them with the profile's cookie."""
        if not PLAYLIST_ID.match(pid or ""):
            raise ValueError("Unbekannte Playlist")
        try:
            info = await self.flat(f"https://www.youtube.com/playlist?list={pid}", 200)
        except RuntimeError:
            if ytm is None:
                raise
            info = {}
        if ytm is not None and not info.get("entries"):
            return await self._account_playlist(pid, ytm)
        owner = info.get("channel") or info.get("uploader") or ""
        videos = [x for x in (video_item(e, "", "") for e in info.get("entries") or []) if x]
        return {"playlist": {"service": "video", "kind": "playlist", "id": pid, "title": info.get("title") or "",
                             "subtitle": owner or "Playlist", "cover": videos[0]["cover"] if videos else ""},
                "videos": videos}


    async def _account_playlist(self, pid: str, ytm) -> dict:
        try:
            pl = await asyncio.to_thread(ytm.get_playlist, pid, 300)
        except Exception as exc:  # noqa: BLE001
            raise RuntimeError(f"Playlist nicht lesbar – ist das YouTube-Profil noch angemeldet? ({exc})") from exc
        videos = []
        for t in pl.get("tracks") or []:
            vid = t.get("videoId")
            if not vid or not VIDEO_ID.match(vid):
                continue
            it = {"service": "video", "kind": "video", "id": vid, "title": t.get("title") or "",
                  "subtitle": ", ".join(a.get("name", "") for a in t.get("artists") or [] if a.get("name")),
                  "cover": cover_of(vid)}
            if t.get("duration_seconds"):
                it["duration"] = float(t["duration_seconds"])
            videos.append(it)
        owner = (pl.get("author") or {}).get("name") if isinstance(pl.get("author"), dict) else pl.get("author")
        return {"playlist": {"service": "video", "kind": "playlist", "id": pid, "title": pl.get("title") or "",
                             "subtitle": owner or "Playlist", "cover": videos[0]["cover"] if videos else ""},
                "videos": videos}

    async def account_playlists(self, ytm) -> list[dict]:
        """2.23.1: the playlists of the person's own YouTube account (YouTube and YouTube Music share them)."""
        found = await asyncio.to_thread(ytm.get_library_playlists, 100)
        out = []
        for p in found or []:
            pid = p.get("playlistId") or ""
            if pid.startswith("VL"):
                pid = pid[2:]
            if not PLAYLIST_ID.match(pid) or pid in ("LM", "SE"):
                continue  # "Musik, die ich mag" / episodes are no YouTube playlists
            thumbs = p.get("thumbnails") or []
            cover = (thumbs[-1] or {}).get("url", "") if thumbs else ""
            m = re.search(r"/vi/([\w-]{11})/", cover)
            count = p.get("count")
            out.append({"service": "video", "kind": "playlist", "id": pid, "title": p.get("title") or "",
                        "subtitle": f"{count} Videos" if count else (p.get("author") or [{}])[0].get("name", "Playlist")
                        if isinstance(p.get("author"), list) else "Playlist",
                        "cover": cover_of(m.group(1)) if m else cover, "own": True})
        return out

    async def account_history(self, ytm) -> dict:
        """2.23.3: the person's real YouTube watch history (as in the YouTube app), with the same login
        as their YouTube Music profile – one Google account, music.youtube.com and www.youtube.com."""
        key = f"history:{id(ytm)}"
        hit = self._cache.get(key)
        if hit and time.monotonic() - hit[0] < HISTORY_CACHE_S:
            return hit[1]
        out = history_sections(await asyncio.to_thread(_fetch_history, ytm))
        self._cache[key] = (time.monotonic(), out)
        return out


def _fetch_history(ytm) -> dict:
    from ytmusicapi.helpers import get_authorization
    base = ytm.base_headers
    headers = {k: v for k, v in base.items()
               if k.lower() in ("cookie", "user-agent", "accept-language", "x-goog-authuser", "x-goog-visitor-id")}
    if getattr(ytm, "sapisid", None):  # browser login: the hash is bound to the origin -> new one for youtube.com
        headers["authorization"] = get_authorization(ytm.sapisid + " " + YT_WEB)
    else:
        auth = ytm.headers.get("authorization")
        if auth:
            headers["authorization"] = auth
    headers.update({"origin": YT_WEB, "x-origin": YT_WEB, "referer": YT_WEB + "/feed/history",
                    "x-youtube-client-name": "1", "x-youtube-client-version": YT_WEB_VERSION,
                    "content-type": "application/json"})
    context = {"client": {"clientName": "WEB", "clientVersion": YT_WEB_VERSION, "hl": "de", "gl": "DE"}}
    user = ((getattr(ytm, "context", None) or {}).get("context") or {}).get("user") or {}
    if user.get("onBehalfOfUser"):  # brand account picked in the profile
        context["user"] = {"onBehalfOfUser": user["onBehalfOfUser"]}
    r = ytm._session.post(f"{YT_WEB}/youtubei/v1/browse?prettyPrint=false", json={"context": context, "browseId": "FEhistory"},
                          headers=headers, proxies=ytm.proxies, timeout=20)
    if r.status_code in (401, 403):
        raise RuntimeError("YouTube lässt den Verlauf nicht lesen – Profil unter ⚙ neu anmelden")
    r.raise_for_status()
    return r.json()


class VideoStore:
    """Per-user "Weiterhören" (with position) and saved channels / playlists / videos."""

    def __init__(self, data_dir: str) -> None:
        self.path = Path(data_dir) / "videos.json"
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            data = {}
        self.data: dict[str, dict] = data if isinstance(data, dict) else {}
        self._dirty_at = 0.0

    def _user(self, uid: str) -> dict:
        if not uid:
            raise ValueError("Wähle zuerst, wer zuhört")
        u = self.data.setdefault(uid, {})
        u.setdefault("resume", [])
        u.setdefault("saved", [])
        return u

    def save(self) -> None:
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.path.with_suffix(".tmp")
            tmp.write_text(json.dumps(self.data, ensure_ascii=False), encoding="utf-8")
            tmp.replace(self.path)
        except OSError as exc:
            log.debug("videos save failed: %s", exc)

    # ------------------------------------------------------------------ read
    def view(self, uid: str) -> dict:
        u = self.data.get(uid) or {}
        return {"resume": list(u.get("resume") or []), "saved": list(u.get("saved") or [])}

    def position(self, uid: str | None, vid: str) -> float:
        """Where this person stopped in this video (0 = from the start / heard to the end)."""
        for r in (self.data.get(uid or "") or {}).get("resume") or []:
            if r.get("id") == vid:
                return 0.0 if r.get("done") else float(r.get("pos") or 0)
        return 0.0

    def known(self, uid: str | None, vid: str) -> bool:
        """2.23.3: SonosPulse has an own position for it (then that one counts, not YouTube's)."""
        return any(r.get("id") == vid for r in (self.data.get(uid or "") or {}).get("resume") or [])

    def paused_recently(self, uid: str | None, vid: str, max_age_s: float = PAUSED_SHOW_S) -> bool:
        """2.23.2: show a PAUSED video under "Läuft gerade" only while it is still in this person's list,
        not heard to the end and paused for less than a few hours (else it stood there for days)."""
        for r in (self.data.get(uid or "") or {}).get("resume") or []:
            if r.get("id") == vid:
                return not r.get("done") and time.time() - float(r.get("at") or 0) < max_age_s
        return False

    # ------------------------------------------------------------------ write
    def started(self, uid: str, item: dict) -> None:
        """A video was started: to the top of this person's list (position stays)."""
        if not uid or not VIDEO_ID.match(str(item.get("id") or item.get("ref") or "")):
            return
        vid = item.get("id") or item["ref"]
        u = self._user(uid)
        old = next((r for r in u["resume"] if r["id"] == vid), {})
        entry = {"id": vid, "title": item.get("title") or old.get("title") or "",
                 "subtitle": item.get("subtitle") or old.get("subtitle") or "",
                 "cover": item.get("cover") or old.get("cover") or cover_of(vid),
                 "duration": item.get("duration") or old.get("duration"),
                 "pos": 0.0 if old.get("done") else float(old.get("pos") or 0), "at": int(time.time())}
        if item.get("channel_id") or old.get("channel_id"):
            entry["channel_id"] = item.get("channel_id") or old.get("channel_id")
        u["resume"] = [entry] + [r for r in u["resume"] if r["id"] != vid]
        u["resume"] = u["resume"][:MAX_RESUME]
        self.save()

    def progress(self, uid: str, vid: str, pos: float, duration: float | None) -> None:
        u = self.data.get(uid)
        if not u:
            return
        for r in u.get("resume") or []:
            if r["id"] != vid:
                continue
            dur = float(duration or r.get("duration") or 0)
            if dur:
                r["duration"] = dur
            done = bool(dur) and (pos >= dur - DONE_LEFT_S or pos >= dur * 0.97)
            moved = abs(float(r.get("pos") or 0) - pos)
            changed = moved >= 4 or bool(r.get("done")) != done
            r["pos"] = round(pos, 1)
            r["done"] = done
            if moved >= 1:  # 2.23.2: "at" = when it last really played (a paused video keeps its time)
                r["at"] = int(time.time())
            if changed:
                self.save()
            return

    def forget(self, uid: str, vid: str) -> None:
        u = self._user(uid)
        u["resume"] = [r for r in u["resume"] if r["id"] != vid]
        self.save()

    def toggle_saved(self, uid: str, item: dict) -> bool:
        """Keep / un-keep a channel, playlist or video. Returns True when it is kept now."""
        kind, iid = item.get("kind"), str(item.get("id") or "")
        ok = {"channel": CHANNEL_ID, "playlist": PLAYLIST_ID, "video": VIDEO_ID}.get(kind)
        if not ok or not ok.match(iid):
            raise ValueError("Das kann man nicht merken")
        u = self._user(uid)
        if any(s["kind"] == kind and s["id"] == iid for s in u["saved"]):
            u["saved"] = [s for s in u["saved"] if not (s["kind"] == kind and s["id"] == iid)]
            self.save()
            return False
        entry = {k: item[k] for k in ("service", "kind", "id", "title", "subtitle", "cover", "duration", "channel_id")
                 if item.get(k) not in (None, "")}
        entry["service"] = "video"
        u["saved"] = ([entry] + u["saved"])[:MAX_SAVED]
        self.save()
        return True

    def drop_user(self, uid: str) -> None:
        if self.data.pop(uid, None) is not None:
            self.save()


def queue_item(item: dict, uid: str | None, start: float = 0.0) -> dict:
    """A video as an item of SonosPulse's play queue (played by the yt-bridge with the "YT" client)."""
    out = {"source": "youtube", "client": "YT", "ref": item["id"], "title": item.get("title", ""),
           "subtitle": item.get("subtitle", ""), "cover": item.get("cover") or cover_of(item["id"]),
           "duration": item.get("duration")}
    if uid:
        out["who"] = uid
    if start > 5:
        out["start"] = round(start, 1)
    if item.get("channel_id"):
        out["channel_id"] = item["channel_id"]
    return out
