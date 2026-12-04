package io.sonospulse.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;

/**
 * 2.21: tiny client for the SonosPulse API, used by the media notification (PlayerService) and the widgets.
 * Only Android's own classes (HttpURLConnection, org.json) – no libraries.
 *
 * "My room" is the room the dashboard in the app controls (sent by the page via SonosPulseApp.setRoom);
 * the address is the one the app connected to last.
 */
final class Pulse {
    static final String PREFS = "sonospulse";
    static final String KEY_BASE = "base"; // last reachable address (MainActivity)
    static final String KEY_ROOM = "room"; // speaker uid of this phone's room
    private static final String KEY_LAST = "last_now";

    private Pulse() {}

    /** What plays in my room right now. */
    static final class Now {
        String uid = "";
        String coord = "";
        String room = "";
        String title = "";
        String artist = "";
        String cover = "";
        boolean playing;
        int volume;

        boolean hasMusic() {
            return !title.isEmpty();
        }

        JSONObject toJson() {
            JSONObject o = new JSONObject();
            try {
                o.put("uid", uid).put("coord", coord).put("room", room).put("title", title).put("artist", artist)
                        .put("cover", cover).put("playing", playing).put("volume", volume);
            } catch (Exception ignored) {
                // never happens with plain strings
            }
            return o;
        }

        static Now fromJson(String s) {
            Now n = new Now();
            if (s == null || s.isEmpty()) return n;
            try {
                JSONObject o = new JSONObject(s);
                n.uid = o.optString("uid");
                n.coord = o.optString("coord");
                n.room = o.optString("room");
                n.title = o.optString("title");
                n.artist = o.optString("artist");
                n.cover = o.optString("cover");
                n.playing = o.optBoolean("playing");
                n.volume = o.optInt("volume");
            } catch (Exception ignored) {
                // broken cache -> empty
            }
            return n;
        }
    }

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static String base(Context c) {
        return prefs(c).getString(KEY_BASE, "");
    }

    static Now cached(Context c) {
        return Now.fromJson(prefs(c).getString(KEY_LAST, ""));
    }

    // ------------------------------------------------------------------ reading
    /** Reads /api/state and picks my room. null = SonosPulse not reachable. */
    static Now fetch(Context c) {
        String base = base(c);
        if (base.isEmpty()) return null;
        try {
            JSONObject st = new JSONObject(get(base + "/api/state"));
            Now n = pick(st, prefs(c).getString(KEY_ROOM, ""));
            prefs(c).edit().putString(KEY_LAST, n.toJson().toString()).apply();
            return n;
        } catch (Exception e) {
            return null;
        }
    }

    static Now pick(JSONObject st, String room) {
        Now n = new Now();
        JSONArray speakers = st.optJSONArray("speakers");
        JSONObject sp = find(speakers, "uid", room);
        if (sp == null) sp = find(speakers, "uid", st.optString("active_speaker"));
        if (sp == null) return n;
        n.uid = sp.optString("uid");
        n.coord = sp.optString("group");
        JSONObject g = find(st.optJSONArray("groups"), "id", n.coord);
        n.room = g != null ? g.optString("name", sp.optString("name")) : sp.optString("name");
        n.volume = g != null ? g.optInt("volume", sp.optInt("volume")) : sp.optInt("volume");

        // the same rules as the dashboard: what really plays (server: "listening"), else the room's player, else Sonos
        JSONObject l = find(st.optJSONArray("listening"), "coord", n.coord);
        if (l != null) {
            n.title = l.optString("title");
            n.artist = l.optString("artist");
            n.cover = l.optString("cover");
            n.playing = true;
            return n;
        }
        JSONObject views = st.optJSONObject("views");
        JSONObject view = views != null ? views.optJSONObject(n.coord) : null;
        JSONObject np = view != null && !view.isNull("player") ? view.optJSONObject("now_playing") : null;
        if (np != null && !np.optString("title").isEmpty()) {
            n.title = np.optString("title");
            n.artist = np.optString("artist");
            n.cover = np.optString("cover");
            return n; // not in "listening" -> paused
        }
        if (g != null && "PAUSED_PLAYBACK".equals(g.optString("transport"))) {
            JSONObject t = g.optJSONObject("track");
            if (t != null && !"SonosPulse".equals(t.optString("title"))) {
                n.title = t.optString("title");
                n.artist = t.optString("artist");
                n.cover = t.optString("cover");
            }
        }
        return n;
    }

    private static JSONObject find(JSONArray arr, String key, String value) {
        if (arr == null || value == null || value.isEmpty()) return null;
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o != null && value.equals(o.optString(key))) return o;
        }
        return null;
    }

    // ------------------------------------------------------------------ commands
    /** play / pause / next / previous in my room. */
    static boolean transport(Context c, Now n, String action) {
        try {
            JSONObject body = new JSONObject().put("uid", n.uid);
            post(base(c) + "/api/transport/" + action, body.toString());
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    static boolean setVolume(Context c, Now n, int volume) {
        if (n.coord.isEmpty()) return false;
        try {
            JSONObject body = new JSONObject().put("volume", Math.max(0, Math.min(100, volume)));
            post(base(c) + "/api/groups/" + URLEncoder.encode(n.coord, "UTF-8") + "/volume", body.toString());
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /** Cover through the add-on's art proxy, scaled to at most `size` px. */
    static Bitmap cover(Context c, String url, int size) {
        if (url == null || url.isEmpty()) return null;
        HttpURLConnection con = null;
        try {
            con = open(base(c) + "/api/art?url=" + URLEncoder.encode(url, "UTF-8"));
            if (con.getResponseCode() != 200) return null;
            Bitmap b;
            try (InputStream in = con.getInputStream()) {
                b = BitmapFactory.decodeStream(in);
            }
            if (b == null) return null;
            int w = b.getWidth();
            int h = b.getHeight();
            if (Math.max(w, h) <= size) return b;
            float f = (float) size / Math.max(w, h);
            return Bitmap.createScaledBitmap(b, Math.round(w * f), Math.round(h * f), true);
        } catch (Exception e) {
            return null;
        } finally {
            if (con != null) con.disconnect();
        }
    }

    // ------------------------------------------------------------------ http
    private static HttpURLConnection open(String url) throws Exception {
        HttpURLConnection con = (HttpURLConnection) new URL(url).openConnection();
        con.setConnectTimeout(3000);
        con.setReadTimeout(6000);
        return con;
    }

    private static String get(String url) throws Exception {
        HttpURLConnection con = open(url);
        try {
            if (con.getResponseCode() != 200) throw new Exception("HTTP " + con.getResponseCode());
            try (InputStream in = con.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                int r;
                while ((r = in.read(buf)) > 0) out.write(buf, 0, r);
                return out.toString("UTF-8");
            }
        } finally {
            con.disconnect();
        }
    }

    private static void post(String url, String json) throws Exception {
        HttpURLConnection con = open(url);
        try {
            con.setRequestMethod("POST");
            con.setDoOutput(true);
            con.setRequestProperty("content-type", "application/json");
            try (OutputStream out = con.getOutputStream()) {
                out.write(json.getBytes(StandardCharsets.UTF_8));
            }
            int code = con.getResponseCode();
            if (code >= 400) throw new Exception("HTTP " + code);
        } finally {
            con.disconnect();
        }
    }
}
