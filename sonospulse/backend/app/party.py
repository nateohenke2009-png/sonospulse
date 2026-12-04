"""
2.21: party / guest mode.

The host starts a party for one room and shows a QR code. Guests open http://<lan-ip>:8077/?party=<token>
and can only search and wish songs – no volume, rooms or settings. Wishes play right after the current song,
in the order they came (optionally only after the host approved them). "Party beenden" forgets the token: old links die.
Kept in memory only – a restart ends the party.
"""
from __future__ import annotations

import secrets
import time
import uuid

MAX_WISHES_LIMIT = 50
MAX_NAME = 24
SONG_KINDS = ("song", "track")


class Party:
    def __init__(self) -> None:
        self.token: str | None = None
        self.uid: str | None = None  # room the music plays in
        self.approve = False  # wishes need the host's ✓ first
        self.max_wishes = 3  # per guest, 0 = no limit
        self.started = 0.0
        self.wishes: list[dict] = []

    @property
    def active(self) -> bool:
        return self.token is not None

    # ------------------------------------------------------------------ host
    def start(self, uid: str, approve: bool = False, max_wishes: int = 3) -> dict:
        if not uid:
            raise ValueError("Bitte einen Raum wählen")
        self.token = secrets.token_urlsafe(9)
        self.uid = uid
        self.started = time.time()
        self.wishes = []
        self.configure(approve, max_wishes)
        return self.snapshot(host=True)

    def configure(self, approve: bool | None = None, max_wishes: int | None = None, uid: str | None = None) -> None:
        if approve is not None:
            self.approve = bool(approve)
        if max_wishes is not None:
            self.max_wishes = max(0, min(MAX_WISHES_LIMIT, int(max_wishes)))
        if uid:
            self.uid = uid

    def stop(self) -> None:
        self.token = None
        self.uid = None
        self.wishes = []

    def decide(self, wid: str, ok: bool) -> dict:
        w = self._wish(wid)
        if w["status"] != "pending":
            raise ValueError("Dieser Wunsch ist schon entschieden")
        w["status"] = "approved" if ok else "rejected"
        return w

    def _wish(self, wid: str) -> dict:
        w = next((w for w in self.wishes if w["id"] == wid), None)
        if not w:
            raise KeyError("Wunsch nicht gefunden")
        return w

    # ------------------------------------------------------------------ guests
    def check(self, token: str | None) -> None:
        if not self.active or not token or not secrets.compare_digest(str(token), self.token or ""):
            raise PermissionError("Diese Party ist vorbei oder der Link stimmt nicht")

    def wish(self, token: str, guest: str, name: str, item: dict) -> dict:
        """Records a wish. Returns it; status 'pending' (host decides) or 'approved' (goes straight to the queue)."""
        self.check(token)
        guest = str(guest or "")[:40]
        if not guest:
            raise ValueError("Gast unbekannt – Seite neu laden")
        if not isinstance(item, dict) or item.get("kind") not in SONG_KINDS or not item.get("id") \
                or item.get("service") not in ("spotify", "youtube"):
            raise ValueError("Nur einzelne Songs können gewünscht werden")
        mine = [w for w in self.wishes if w["guest"] == guest and w["status"] in ("pending", "approved", "queued")]
        if self.max_wishes and len(mine) >= self.max_wishes:
            raise ValueError(f"Du hast schon {self.max_wishes} Wünsche – warte, bis einer gespielt wurde")
        if any(w["item"]["id"] == item["id"] and w["status"] in ("pending", "approved", "queued") for w in self.wishes):
            raise ValueError("Den hat sich schon jemand gewünscht")
        w = {
            "id": uuid.uuid4().hex[:10], "guest": guest, "name": (str(name or "").strip() or "Gast")[:MAX_NAME],
            "item": {k: item.get(k) for k in ("service", "kind", "id", "title", "subtitle", "cover")},
            "status": "pending" if self.approve else "approved", "at": int(time.time()),
        }
        self.wishes.append(w)
        return w

    def mark_queued(self, wid: str, qids: list[str]) -> None:
        w = self._wish(wid)
        w["status"] = "queued"
        w["qids"] = qids

    def forget_played(self, queue_items: list[dict], index: int) -> None:
        """A wish that was played (or removed from the queue) frees the guest's slot again."""
        upcoming = {it["qid"] for it in queue_items[max(index, 0) + (1 if index >= 0 else 0):]}
        current = queue_items[index]["qid"] if 0 <= index < len(queue_items) else None
        for w in self.wishes:
            if w["status"] == "queued" and not any(q in upcoming or q == current for q in w.get("qids", [])):
                w["status"] = "played"

    # ------------------------------------------------------------------ views
    def snapshot(self, host: bool = False, guest: str | None = None) -> dict:
        if not self.active:
            return {"active": False}
        out = {"active": True, "uid": self.uid, "approve": self.approve, "max_wishes": self.max_wishes,
               "started": int(self.started)}
        if host:
            out["token"] = self.token
            out["wishes"] = self.wishes[-60:]
            out["pending"] = sum(1 for w in self.wishes if w["status"] == "pending")
        if guest is not None:
            out["mine"] = [w for w in self.wishes if w["guest"] == guest][-20:]
        return out
