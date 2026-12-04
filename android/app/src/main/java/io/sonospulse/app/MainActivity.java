package io.sonospulse.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.KeyEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.net.HttpURLConnection;
import java.net.URL;
import java.util.List;

/**
 * SonosPulse for Android.
 *
 * Full-screen WebView around the SonosPulse dashboard. Two addresses can be stored:
 * "home" (e.g. http://192.168.1.20:8077) and optionally "away" (e.g. a Tailscale address).
 * On every start / return to the app the first reachable one is used.
 * 2.14: on the first start the app searches the Wi-Fi for SonosPulse by itself; a QR code from the
 * dashboard (sonospulse://connect?home=…) also sets the address.
 */
public class MainActivity extends Activity {
    private static final String PREFS = "sonospulse";
    private static final String KEY_HOME = "home";
    private static final String KEY_AWAY = "away";
    private static final String DEFAULT_HOME = "";
    private static final String OFFLINE = "file:///android_asset/offline.html";
    private static final String LOADING = "file:///android_asset/loading.html";
    private static final String SEARCHING = "file:///android_asset/searching.html";

    private WebView web;
    private SharedPreferences prefs;
    private String currentBase;
    private Updater updater;
    private volatile boolean volumeKeys; // 2.21: the dashboard handles the volume keys (page says so)

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        updater = new Updater(this, prefs);

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#07070A"));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " SonosPulseApp/" + BuildConfigVersion.name(this));
        web.addJavascriptInterface(new Bridge(), "SonosPulseApp");
        applyBars(isNight()); // the dashboard corrects this once it knows the chosen theme
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String url = uri.toString();
                if (url.startsWith("file:///android_asset/")) return false;
                if (currentBase != null && url.startsWith(currentBase)) return false;
                // everything else (e.g. GitHub links) opens in the normal browser
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                volumeKeys = false; // a new page has to say again that it handles them
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showOffline();
            }
        });
        setContentView(web);

        if (savedInstanceState != null && savedInstanceState.getString("base") != null) {
            currentBase = savedInstanceState.getString("base");
            web.restoreState(savedInstanceState);
        } else if (applyLink(getIntent())) {
            connect();
        } else if (prefs.getString(KEY_HOME, "").isEmpty()) {
            search(true);
        } else {
            connect();
        }
    }

    /** 2.14: QR code from the dashboard: sonospulse://connect?home=http://…:8077&away=… */
    private boolean applyLink(Intent intent) {
        Uri u = intent == null ? null : intent.getData();
        if (u == null || !"sonospulse".equals(u.getScheme())) return false;
        String home = normalize(u.getQueryParameter("home"));
        if (home.isEmpty()) return false;
        SharedPreferences.Editor e = prefs.edit().putString(KEY_HOME, home);
        String away = u.getQueryParameter("away");
        if (away != null) e.putString(KEY_AWAY, normalize(away));
        e.apply();
        return true;
    }

    /** 2.14: search the Wi-Fi for SonosPulse; one hit = done, several = choose, none = type it in. */
    private void search(boolean firstRun) {
        web.loadUrl(SEARCHING);
        new Thread(() -> {
            List<String> found = Finder.scan(this);
            runOnUiThread(() -> {
                if (found.size() == 1) {
                    prefs.edit().putString(KEY_HOME, found.get(0)).apply();
                    connect();
                } else if (found.size() > 1) {
                    final String[] items = found.toArray(new String[0]);
                    new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                            .setTitle("Mehrere SonosPulse gefunden")
                            .setCancelable(false)
                            .setItems(items, (d, which) -> {
                                prefs.edit().putString(KEY_HOME, items[which]).apply();
                                connect();
                            })
                            .show();
                } else {
                    showSettings(firstRun, true);
                }
            });
        }).start();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putString("base", currentBase);
        web.saveState(out);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (Updater.ACTION_STATUS.equals(intent.getAction())) updater.onStatus(intent);
        else if (applyLink(intent)) connect();
    }

    @Override
    protected void onStart() {
        super.onStart();
        PlayerService.appVisible = true; // 2.21
        if (!Pulse.base(this).isEmpty()) PlayerService.start(this);
    }

    @Override
    protected void onStop() {
        PlayerService.appVisible = false;
        super.onStop();
    }

    /** 2.21: volume keys change the volume of the room this phone controls (2 % per press). */
    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        int k = e.getKeyCode();
        if (volumeKeys && currentBase != null && (k == KeyEvent.KEYCODE_VOLUME_UP || k == KeyEvent.KEYCODE_VOLUME_DOWN)) {
            if (e.getAction() == KeyEvent.ACTION_DOWN) {
                int d = k == KeyEvent.KEYCODE_VOLUME_UP ? 2 : -2;
                web.evaluateJavascript("window.sonospulseVolumeKey&&window.sonospulseVolumeKey(" + d + ")", null);
            }
            return true;
        }
        return super.dispatchKeyEvent(e);
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        web.resumeTimers(); // 2.6.2: paused while in the background
        updater.check(false); // at most every 3 h

        // back from the background (maybe left home): make sure the address still works
        final String base = currentBase;
        if (base == null) return;
        new Thread(() -> {
            if (!reachable(base)) runOnUiThread(this::connect);
        }).start();
    }

    @Override
    protected void onPause() {
        web.onPause();
        web.pauseTimers(); // 2.6.2: no JavaScript work (battery) while the app is not visible
        super.onPause();
    }

    // ------------------------------------------------------------------ connecting
    private void connect() {
        web.loadUrl(LOADING);
        final String home = prefs.getString(KEY_HOME, DEFAULT_HOME);
        if (home.isEmpty()) {
            search(true);
            return;
        }
        final String away = prefs.getString(KEY_AWAY, "");
        new Thread(() -> {
            String found = null;
            for (String candidate : new String[] {home, away}) {
                if (candidate != null && !candidate.isEmpty() && reachable(candidate)) {
                    found = candidate;
                    break;
                }
            }
            final String base = found;
            runOnUiThread(() -> {
                if (base == null) {
                    showOffline();
                } else {
                    currentBase = base;
                    prefs.edit().putString(Pulse.KEY_BASE, base).apply(); // 2.21: notification + widgets
                    PlayerService.start(this);
                    web.clearHistory();
                    web.loadUrl(base + "/");
                }
            });
        }).start();
    }

    private static boolean reachable(String base) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(base + "/api/health").openConnection();
            c.setConnectTimeout(2500);
            c.setReadTimeout(3000);
            return c.getResponseCode() == 200;
        } catch (Exception e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private void showOffline() {
        currentBase = null;
        web.loadUrl(OFFLINE);
    }

    static String normalize(String input) {
        String s = input == null ? "" : input.trim();
        if (s.isEmpty()) return "";
        if (!s.startsWith("http://") && !s.startsWith("https://")) s = "http://" + s;
        while (s.endsWith("/")) s = s.substring(0, s.length() - 1);
        // bare IP/host without port -> the SonosPulse default port
        String hostPart = s.substring(s.indexOf("://") + 3);
        if (!hostPart.contains(":") && !hostPart.contains("/")) s = s + ":8077";
        return s;
    }

    // ------------------------------------------------------------------ settings
    private void showSettings(boolean firstRun) {
        showSettings(firstRun, false);
    }

    private void showSettings(boolean firstRun, boolean notFound) {
        int pad = (int) (20 * getResources().getDisplayMetrics().density);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(pad, pad / 2, pad, 0);

        if (notFound) {
            TextView info = new TextView(this);
            info.setText("SonosPulse wurde im WLAN nicht gefunden. Ist das Handy im selben WLAN wie Home Assistant?\n\n"
                    + "Einfacher: In SonosPulse am PC ⚙ Einstellungen → „App aufs Handy“ öffnen und den QR-Code mit der Kamera scannen. "
                    + "Oder die Adresse hier eintippen (z. B. 192.168.1.20).\n");
            box.addView(info);
        }
        TextView hint = new TextView(this);
        hint.setText("Zu Hause (WLAN):");
        box.addView(hint);
        final EditText home = new EditText(this);
        home.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
        home.setHint("192.168.1.20");
        home.setText(prefs.getString(KEY_HOME, DEFAULT_HOME));
        box.addView(home);

        TextView hint2 = new TextView(this);
        hint2.setText("\nUnterwegs (optional, z. B. Tailscale-Adresse):");
        box.addView(hint2);
        final EditText away = new EditText(this);
        away.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
        away.setHint("http://100.x.y.z:8077");
        away.setText(prefs.getString(KEY_AWAY, ""));
        box.addView(away);

        AlertDialog.Builder b = new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle(firstRun ? "Willkommen bei SonosPulse" : "Adressen")
                .setView(box)
                .setCancelable(!firstRun)
                .setPositiveButton("Speichern", (d, w) -> {
                    prefs.edit()
                            .putString(KEY_HOME, normalize(home.getText().toString()))
                            .putString(KEY_AWAY, normalize(away.getText().toString()))
                            .apply();
                    connect();
                })
                .setNeutralButton("Im WLAN suchen", (d, w) -> search(firstRun));
        if (!firstRun) b.setNegativeButton("Abbrechen", null);
        b.show();
    }

    @Override
    public void onBackPressed() {
        String url = web.getUrl();
        boolean onLocalPage = url == null || url.startsWith("file:///android_asset/");
        if (!onLocalPage && web.canGoBack()) {
            web.goBack();
            return;
        }
        new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle("SonosPulse")
                .setItems(new CharSequence[] {"Adressen ändern", "Im WLAN suchen", "Neu verbinden", "Nach Updates suchen", "App schließen"},
                        (d, which) -> {
                            if (which == 0) showSettings(false);
                            else if (which == 1) search(false);
                            else if (which == 2) connect();
                            else if (which == 3) updater.check(true);
                            else finish();
                        })
                .show();
    }

    /** System dark mode on? (2.6: "Automatisch" in the dashboard follows the phone.) */
    private boolean isNight() {
        return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
    }

    /** Status / navigation bar and page background matching the dashboard's light or dark look. */
    private void applyBars(boolean dark) {
        int c = Color.parseColor(dark ? "#07070A" : "#F4F3F7");
        Window w = getWindow();
        w.setStatusBarColor(c);
        w.setNavigationBarColor(c);
        if (web != null) web.setBackgroundColor(c);
        View d = w.getDecorView();
        int f = d.getSystemUiVisibility();
        f = dark ? (f & ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR) : (f | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            f = dark ? (f & ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR) : (f | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }
        d.setSystemUiVisibility(f);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        // the phone switched light/dark: let the dashboard re-evaluate "Automatisch"
        if (web != null) web.evaluateJavascript("window.dispatchEvent(new Event('sonospulse-theme'))", null);
    }

    /** Called from the offline / loading pages. */
    private class Bridge {
        @JavascriptInterface
        public boolean isNight() {
            return MainActivity.this.isNight();
        }

        @JavascriptInterface
        public void setDarkBars(boolean dark) {
            runOnUiThread(() -> applyBars(dark));
        }

        /** 2.6.3: "Nach Updates suchen" in the dashboard's ⚙ menu – same as the back-button menu. */
        @JavascriptInterface
        public void checkUpdates() {
            runOnUiThread(() -> updater.check(true));
        }

        @JavascriptInterface
        public void retry() {
            runOnUiThread(MainActivity.this::connect);
        }

        @JavascriptInterface
        public void settings() {
            runOnUiThread(() -> showSettings(false));
        }

        /** Tablet mode in the dashboard: keep the display on while the app is in front. */
        @JavascriptInterface
        public void keepScreenOn(boolean on) {
            runOnUiThread(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        /** 2.21: the room this phone controls – the notification and the widgets follow it. */
        @JavascriptInterface
        public void setRoom(String uid) {
            prefs.edit().putString(Pulse.KEY_ROOM, uid == null ? "" : uid).apply();
            PlayerService.start(MainActivity.this);
        }

        /** 2.21: the page has a volume-key handler (older pages do not – then the keys work as usual). */
        @JavascriptInterface
        public void volumeKeys(boolean on) {
            volumeKeys = on;
        }

        @JavascriptInterface
        public String addresses() {
            String away = prefs.getString(KEY_AWAY, "");
            return prefs.getString(KEY_HOME, DEFAULT_HOME) + (away.isEmpty() ? "" : "\n" + away);
        }
    }
}
