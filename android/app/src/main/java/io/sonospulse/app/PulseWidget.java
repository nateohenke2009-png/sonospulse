package io.sonospulse.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.SystemClock;
import android.widget.RemoteViews;

import java.io.File;
import java.io.FileOutputStream;

/**
 * 2.21: home-screen widget 4×2 – cover, title, room, back / play-pause / next and − / + for the volume.
 * The 2×2 widget (PulseWidgetSmall) uses the same code with a smaller layout.
 * Buttons send the command straight to SonosPulse (no need to open the app); while music plays the
 * PlayerService keeps the widgets current, otherwise they refresh on every tap and every 30 minutes.
 */
public class PulseWidget extends AppWidgetProvider {
    static final String ACTION = "io.sonospulse.app.WIDGET";
    static final String EXTRA_CMD = "cmd";
    private static final String COVER_FILE = "widget_cover.png";

    int layout() {
        return R.layout.widget_large;
    }

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        render(c, Pulse.cached(c), loadCover(c));
        refreshAsync(c, null);
    }

    @Override
    public void onReceive(Context c, Intent intent) {
        super.onReceive(c, intent);
        if (ACTION.equals(intent.getAction())) refreshAsync(c, intent.getStringExtra(EXTRA_CMD));
    }

    /** Runs a command (or nothing), then reads the state again and redraws – off the main thread. */
    private void refreshAsync(Context c, String cmd) {
        final PendingResult pending = goAsync();
        final Context app = c.getApplicationContext();
        new Thread(() -> {
            try {
                Pulse.Now before = Pulse.cached(app);
                if (cmd != null) {
                    switch (cmd) {
                        case "playpause": Pulse.transport(app, before, before.playing ? "pause" : "play"); break;
                        case "next": Pulse.transport(app, before, "next"); break;
                        case "previous": Pulse.transport(app, before, "previous"); break;
                        case "vol_up": Pulse.setVolume(app, before, before.volume + 4); break;
                        case "vol_down": Pulse.setVolume(app, before, before.volume - 4); break;
                        case "open": break;
                        default: break;
                    }
                    SystemClock.sleep(500);
                }
                Pulse.Now n = Pulse.fetch(app);
                if (n != null) {
                    Bitmap cover = n.cover.equals(before.cover) ? loadCover(app) : Pulse.cover(app, n.cover, 300);
                    if (!n.cover.equals(before.cover)) saveCover(app, cover);
                    render(app, n, cover);
                    if (n.playing) PlayerService.start(app); // notification + lock screen while it plays
                }
            } finally {
                pending.finish();
            }
        }).start();
    }

    // ------------------------------------------------------------------ drawing (also called by PlayerService)
    static void render(Context c, Pulse.Now n, Bitmap cover) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        draw(c, m, new ComponentName(c, PulseWidget.class), R.layout.widget_large, n, cover);
        draw(c, m, new ComponentName(c, PulseWidgetSmall.class), R.layout.widget_small, n, cover);
    }

    private static void draw(Context c, AppWidgetManager m, ComponentName who, int layout, Pulse.Now n, Bitmap cover) {
        int[] ids = m.getAppWidgetIds(who);
        if (ids == null || ids.length == 0) return;
        RemoteViews v = new RemoteViews(c.getPackageName(), layout);
        boolean music = n != null && n.hasMusic();
        v.setTextViewText(R.id.w_title, music ? n.title : "Nichts läuft");
        v.setTextViewText(R.id.w_room, n == null || n.room.isEmpty() ? "SonosPulse"
                : n.room + (n.volume > 0 || music ? " · " + n.volume : ""));
        if (layout == R.layout.widget_large) v.setTextViewText(R.id.w_artist, music ? n.artist : "Tippen zum Öffnen");
        if (cover != null) v.setImageViewBitmap(R.id.w_cover, cover);
        else v.setImageViewResource(R.id.w_cover, R.drawable.widget_cover_empty);
        v.setImageViewResource(R.id.w_play, n != null && n.playing ? R.drawable.ic_pause : R.drawable.ic_play);

        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        v.setOnClickPendingIntent(R.id.w_root, PendingIntent.getActivity(c, 2, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        Class<?> cls = layout == R.layout.widget_large ? PulseWidget.class : PulseWidgetSmall.class;
        v.setOnClickPendingIntent(R.id.w_play, cmd(c, cls, "playpause"));
        v.setOnClickPendingIntent(R.id.w_next, cmd(c, cls, "next"));
        v.setOnClickPendingIntent(R.id.w_vol_up, cmd(c, cls, "vol_up"));
        v.setOnClickPendingIntent(R.id.w_vol_down, cmd(c, cls, "vol_down"));
        if (layout == R.layout.widget_large) v.setOnClickPendingIntent(R.id.w_prev, cmd(c, cls, "previous"));
        m.updateAppWidget(ids, v);
    }

    private static PendingIntent cmd(Context c, Class<?> cls, String cmd) {
        Intent i = new Intent(c, cls).setAction(ACTION).putExtra(EXTRA_CMD, cmd);
        return PendingIntent.getBroadcast(c, (cls.getSimpleName() + cmd).hashCode(), i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    // ------------------------------------------------------------------ cover cache (widgets survive restarts)
    static Bitmap loadCover(Context c) {
        File f = new File(c.getCacheDir(), COVER_FILE);
        return f.exists() ? BitmapFactory.decodeFile(f.getPath()) : null;
    }

    static void saveCover(Context c, Bitmap b) {
        File f = new File(c.getCacheDir(), COVER_FILE);
        if (b == null) {
            //noinspection ResultOfMethodCallIgnored
            f.delete();
            return;
        }
        try (FileOutputStream out = new FileOutputStream(f)) {
            b.compress(Bitmap.CompressFormat.PNG, 100, out);
        } catch (Exception ignored) {
            // no cache – the next refresh loads it again
        }
    }
}
