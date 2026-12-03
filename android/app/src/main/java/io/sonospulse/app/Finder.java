package io.sonospulse.app;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;

import java.io.InputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * 2.14: finds SonosPulse in the home Wi-Fi by itself, so nobody has to know an IP address.
 * Asks every address of the phone's own network (e.g. 192.168.1.1 … 254) on port 8077 for
 * /api/health – in parallel, takes a few seconds.
 */
final class Finder {
    private static final int PORT = 8077;

    private Finder() {}

    /** All SonosPulse servers found (e.g. "http://192.168.1.20:8077"), sorted. Blocks – call off the UI thread. */
    static List<String> scan(Context ctx) {
        List<String> found = Collections.synchronizedList(new ArrayList<>());
        String prefix = networkPrefix(ctx);
        if (prefix == null) return found;
        ExecutorService pool = Executors.newFixedThreadPool(48);
        for (int i = 1; i < 255; i++) {
            final String base = "http://" + prefix + i + ":" + PORT;
            pool.execute(() -> {
                if (isSonosPulse(base)) found.add(base);
            });
        }
        pool.shutdown();
        try {
            pool.awaitTermination(20, TimeUnit.SECONDS);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
        List<String> out = new ArrayList<>(found);
        Collections.sort(out);
        return out;
    }

    /** "192.168.1." for the phone's current IPv4 network (only /24 or bigger networks are searched as /24). */
    private static String networkPrefix(Context ctx) {
        ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return null;
        Network net = cm.getActiveNetwork();
        if (net == null) return null;
        LinkProperties lp = cm.getLinkProperties(net);
        if (lp == null) return null;
        for (LinkAddress la : lp.getLinkAddresses()) {
            InetAddress a = la.getAddress();
            if (a instanceof Inet4Address && !a.isLoopbackAddress() && a.isSiteLocalAddress()) {
                byte[] b = a.getAddress();
                return (b[0] & 0xff) + "." + (b[1] & 0xff) + "." + (b[2] & 0xff) + ".";
            }
        }
        return null;
    }

    private static boolean isSonosPulse(String base) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(base + "/api/health").openConnection();
            c.setConnectTimeout(700);
            c.setReadTimeout(1500);
            if (c.getResponseCode() != 200) return false;
            byte[] buf = new byte[2048];
            int n;
            StringBuilder sb = new StringBuilder();
            try (InputStream in = c.getInputStream()) {
                while ((n = in.read(buf)) > 0 && sb.length() < 8192) sb.append(new String(buf, 0, n, "UTF-8"));
            }
            // only SonosPulse answers with these fields
            return sb.indexOf("encoder_running") >= 0 || sb.indexOf("spotify_online") >= 0;
        } catch (Exception e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }
}
