package io.sonospulse.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * In-app updates: GitHub release "android-latest" carries SonosPulse.apk and version.json.
 * A newer versionCode -> "Update verfügbar" -> download -> Android's own install dialog.
 * Same signing key every build, so the update installs over the old app (no uninstall).
 */
final class Updater {
    static final String ACTION_STATUS = "io.sonospulse.app.INSTALL_STATUS";
    // GitHub API instead of the /releases/download/ links: those sit behind a CDN that keeps
    // serving the previous file for a few minutes after a new release.
    private static final String RELEASE_API =
            "https://api.github.com/repos/nateohenke2009-png/sonospulse/releases/tags/android-latest";
    private static final long CHECK_EVERY_MS = 3L * 60 * 60 * 1000; // 2.6.2: was 12 h

    private final Activity activity;
    private final SharedPreferences prefs;
    private AlertDialog progress;
    private String apkAssetUrl;

    /** asset name -> API url (download with Accept: application/octet-stream) */
    private static String assetUrl(JSONObject release, String name) throws Exception {
        org.json.JSONArray assets = release.getJSONArray("assets");
        for (int i = 0; i < assets.length(); i++) {
            JSONObject a = assets.getJSONObject(i);
            if (name.equals(a.optString("name"))) return a.getString("url");
        }
        throw new IllegalStateException(name + " fehlt im Release");
    }

    Updater(Activity activity, SharedPreferences prefs) {
        this.activity = activity;
        this.prefs = prefs;
    }

    long installedVersion() {
        try {
            PackageInfo info = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0);
            return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
        } catch (Exception e) {
            return 0;
        }
    }

    /** manual = user tapped "Nach Updates suchen": always check and report "up to date". */
    void check(boolean manual) {
        long last = prefs.getLong("update_checked", 0);
        if (!manual && System.currentTimeMillis() - last < CHECK_EVERY_MS) return;
        new Thread(() -> {
            try {
                JSONObject release = new JSONObject(new String(
                        download(RELEASE_API, 10000, "application/vnd.github+json"), "UTF-8"));
                apkAssetUrl = assetUrl(release, "SonosPulse.apk");
                JSONObject v = new JSONObject(new String(
                        download(assetUrl(release, "version.json"), 10000, "application/octet-stream"), "UTF-8"));
                prefs.edit().putLong("update_checked", System.currentTimeMillis()).apply();
                long remote = v.getLong("versionCode");
                String name = v.optString("versionName", "");
                if (remote > installedVersion()) {
                    activity.runOnUiThread(() -> offer(name));
                } else if (manual) {
                    activity.runOnUiThread(() -> toast("SonosPulse ist aktuell."));
                }
            } catch (Exception e) {
                if (manual) activity.runOnUiThread(() -> toast("Update-Prüfung fehlgeschlagen: " + e.getMessage()));
            }
        }).start();
    }

    private void offer(String versionName) {
        new AlertDialog.Builder(activity, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle("Update verfügbar")
                .setMessage("SonosPulse " + versionName + " ist da. Jetzt installieren? Deine Einstellungen bleiben erhalten.")
                .setPositiveButton("Installieren", (d, w) -> install())
                .setNegativeButton("Später", null)
                .show();
    }

    void install() {
        if (Build.VERSION.SDK_INT >= 26 && !activity.getPackageManager().canRequestPackageInstalls()) {
            new AlertDialog.Builder(activity, android.R.style.Theme_Material_Dialog_Alert)
                    .setTitle("Einmal erlauben")
                    .setMessage("Damit SonosPulse sich selbst aktualisieren kann, im nächsten Fenster "
                            + "„Aus dieser Quelle zulassen“ einschalten, dann zurück und nochmal „Installieren“.")
                    .setPositiveButton("Weiter", (d, w) -> activity.startActivity(new Intent(
                            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + activity.getPackageName()))))
                    .setNegativeButton("Abbrechen", null)
                    .show();
            return;
        }
        progress = new AlertDialog.Builder(activity, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle("Update wird geladen …")
                .setMessage("Einen Moment.")
                .setCancelable(false)
                .show();
        new Thread(() -> {
            try {
                if (apkAssetUrl == null) throw new IllegalStateException("bitte erst nach Updates suchen");
                byte[] apk = download(apkAssetUrl, 60000, "application/octet-stream");
                PackageInstaller installer = activity.getPackageManager().getPackageInstaller();
                PackageInstaller.SessionParams params =
                        new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                int id = installer.createSession(params);
                try (PackageInstaller.Session session = installer.openSession(id)) {
                    try (OutputStream out = session.openWrite("SonosPulse.apk", 0, apk.length)) {
                        out.write(apk);
                        session.fsync(out);
                    }
                    Intent status = new Intent(activity, MainActivity.class).setAction(ACTION_STATUS);
                    int flags = PendingIntent.FLAG_UPDATE_CURRENT
                            | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                    PendingIntent pi = PendingIntent.getActivity(activity, 0, status, flags);
                    session.commit(pi.getIntentSender());
                }
                activity.runOnUiThread(this::dismiss);
            } catch (Exception e) {
                activity.runOnUiThread(() -> {
                    dismiss();
                    toast("Update fehlgeschlagen: " + e.getMessage());
                });
            }
        }).start();
    }

    /** Result of the install session (called from MainActivity.onNewIntent). */
    void onStatus(Intent intent) {
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm != null) activity.startActivity(confirm); // Android's "Installieren?" dialog
        } else if (status != PackageInstaller.STATUS_SUCCESS) {
            String msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
            toast("Update nicht installiert" + (msg != null ? ": " + msg : ""));
        }
    }

    private void dismiss() {
        if (progress != null && progress.isShowing()) progress.dismiss();
    }

    private void toast(String text) {
        Toast.makeText(activity, text, Toast.LENGTH_LONG).show();
    }

    private static byte[] download(String url, int timeoutMs, String accept) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(timeoutMs);
        c.setReadTimeout(timeoutMs);
        c.setRequestProperty("Accept", accept);
        c.setRequestProperty("User-Agent", "SonosPulse-App"); // required by the GitHub API
        c.setInstanceFollowRedirects(true); // asset downloads redirect to a signed URL (https -> https)
        try (InputStream in = c.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            if (c.getResponseCode() != 200) throw new IllegalStateException("HTTP " + c.getResponseCode());
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        } finally {
            c.disconnect();
        }
    }
}
