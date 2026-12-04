package io.sonospulse.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.drawable.Icon;
import android.media.MediaMetadata;
import android.media.VolumeProvider;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;

/**
 * 2.21: while music plays in this phone's room, a media notification (also on the lock screen) with
 * cover, title, back / play-pause / next – and the phone's volume keys change the room's volume
 * (a "remote" media session, like casting). Polls SonosPulse every few seconds; stops by itself when
 * nothing has played for 10 minutes and the app is closed. Keeps the widgets up to date as well.
 */
public class PlayerService extends Service {
    static final String ACTION_PLAY_PAUSE = "io.sonospulse.app.PLAY_PAUSE";
    static final String ACTION_NEXT = "io.sonospulse.app.NEXT";
    static final String ACTION_PREVIOUS = "io.sonospulse.app.PREVIOUS";
    static final String ACTION_REFRESH = "io.sonospulse.app.REFRESH";

    private static final String CHANNEL = "playing";
    private static final int NOTIFICATION_ID = 21;
    private static final long IDLE_STOP_MS = 10 * 60 * 1000L;
    private static final int VOLUME_STEP = 2;

    /** MainActivity sets this – a closed app lets the service end once nothing plays. */
    static volatile boolean appVisible;

    private final Handler main = new Handler(Looper.getMainLooper());
    private HandlerThread thread;
    private Handler worker;
    private MediaSession session;
    private VolumeProvider volume;
    private Pulse.Now now = new Pulse.Now();
    private String coverUrl = "";
    private Bitmap coverBitmap;
    private boolean foreground;
    private long idleSince;
    private long volumeTouched; // the user just changed the volume -> do not jump back to an old poll value
    private final Runnable poll = this::pollNow;

    static void start(Context c) {
        try {
            c.startService(new Intent(c, PlayerService.class));
        } catch (Exception ignored) {
            // not allowed from the background on this Android version – the next app start does it
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        thread = new HandlerThread("sonospulse-player");
        thread.start();
        worker = new Handler(thread.getLooper());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Läuft gerade", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Musik in deinem Raum: Titel, Steuerung, Lautstärke-Tasten");
            ch.setShowBadge(false);
            getSystemService(NotificationManager.class).createNotificationChannel(ch);
        }
        session = new MediaSession(this, "SonosPulse");
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { command("play"); }
            @Override public void onPause() { command("pause"); }
            @Override public void onStop() { command("pause"); }
            @Override public void onSkipToNext() { command("next"); }
            @Override public void onSkipToPrevious() { command("previous"); }
        });
        session.setSessionActivity(openApp());
        volume = new VolumeProvider(VolumeProvider.VOLUME_CONTROL_ABSOLUTE, 100, 0) {
            @Override
            public void onSetVolumeTo(int v) {
                changeVolume(v);
            }

            @Override
            public void onAdjustVolume(int direction) {
                if (direction != 0) changeVolume(getCurrentVolume() + direction * VOLUME_STEP);
            }
        };
        session.setPlaybackToRemote(volume);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String a = intent != null ? intent.getAction() : null;
        if (ACTION_PLAY_PAUSE.equals(a)) command(now.playing ? "pause" : "play");
        else if (ACTION_NEXT.equals(a)) command("next");
        else if (ACTION_PREVIOUS.equals(a)) command("previous");
        else schedule(0);
        return START_NOT_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        main.removeCallbacksAndMessages(null);
        worker.removeCallbacksAndMessages(null);
        thread.quitSafely();
        session.setActive(false);
        session.release();
        super.onDestroy();
    }

    // ------------------------------------------------------------------ polling
    private void schedule(long delay) {
        worker.removeCallbacks(poll);
        worker.postDelayed(poll, delay);
    }

    private void pollNow() {
        Pulse.Now n = Pulse.fetch(this);
        Bitmap art = coverBitmap;
        if (n != null && !n.cover.equals(coverUrl)) {
            art = Pulse.cover(this, n.cover, 512);
        }
        final Bitmap cover = art;
        main.post(() -> apply(n, cover));
        long next = n != null && n.playing ? 3000 : appVisible ? 5000 : 15000;
        schedule(next);
    }

    private void command(String action) {
        final Pulse.Now target = now;
        // show the change at once, the next poll confirms it
        if ("play".equals(action) || "pause".equals(action)) {
            now.playing = "play".equals(action);
            update();
        }
        worker.post(() -> {
            Pulse.transport(this, target, action);
            SystemClock.sleep(600);
            pollNow();
        });
    }

    private void changeVolume(int v) {
        final int value = Math.max(0, Math.min(100, v));
        volume.setCurrentVolume(value);
        volumeTouched = SystemClock.elapsedRealtime();
        now.volume = value;
        final Pulse.Now target = now;
        worker.post(() -> Pulse.setVolume(this, target, value));
        PulseWidget.render(this, now, coverBitmap);
    }

    // ------------------------------------------------------------------ state -> session, notification, widgets
    private void apply(Pulse.Now n, Bitmap cover) {
        if (n == null) { // not reachable (left home?) – keep the last state, stop after a while
            idle();
            return;
        }
        boolean newCover = !n.cover.equals(coverUrl);
        now = n;
        if (newCover) {
            coverUrl = n.cover;
            coverBitmap = cover;
            final Bitmap save = cover;
            worker.post(() -> PulseWidget.saveCover(this, save));
        }
        if (SystemClock.elapsedRealtime() - volumeTouched > 2500) volume.setCurrentVolume(n.volume);
        update();
        PulseWidget.render(this, n, coverBitmap);
        if (n.playing) {
            idleSince = 0;
        } else {
            idle();
        }
    }

    private void idle() {
        long t = SystemClock.elapsedRealtime();
        if (idleSince == 0) idleSince = t;
        if (t - idleSince > IDLE_STOP_MS) {
            if (foreground) {
                stopForegroundCompat();
                foreground = false;
            }
            session.setActive(false);
            if (!appVisible) stopSelf();
        } else if (!foreground && !appVisible && !now.playing) {
            stopSelf(); // nothing to show, app closed – no reason to run
        }
    }

    private void update() {
        Pulse.Now n = now;
        if (!n.hasMusic()) {
            session.setActive(false);
            if (foreground) {
                stopForegroundCompat();
                foreground = false;
            }
            return;
        }
        MediaMetadata.Builder meta = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, n.title)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, n.artist)
                .putString(MediaMetadata.METADATA_KEY_ALBUM, n.room);
        if (coverBitmap != null) meta.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, coverBitmap);
        session.setMetadata(meta.build());
        session.setPlaybackState(new PlaybackState.Builder()
                .setActions(PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE
                        | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS)
                .setState(n.playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                        PlaybackState.PLAYBACK_POSITION_UNKNOWN, n.playing ? 1f : 0f)
                .build());
        session.setActive(true);

        Notification notification = buildNotification(n);
        if (!foreground) {
            if (!n.playing) return; // only a playing room gets a notification
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
                } else {
                    startForeground(NOTIFICATION_ID, notification);
                }
                foreground = true;
            } catch (Exception e) {
                // Android does not allow it right now (app in the background) – the next app start tries again
            }
        } else {
            getSystemService(NotificationManager.class).notify(NOTIFICATION_ID, notification);
        }
    }

    private Notification buildNotification(Pulse.Now n) {
        Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        b.setSmallIcon(R.drawable.ic_stat_music)
                .setContentTitle(n.title)
                .setContentText(n.artist.isEmpty() ? n.room : n.artist)
                .setSubText(n.room)
                .setContentIntent(openApp())
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setOngoing(n.playing)
                .addAction(action(R.drawable.ic_prev, "Zurück", ACTION_PREVIOUS))
                .addAction(n.playing ? action(R.drawable.ic_pause, "Pause", ACTION_PLAY_PAUSE)
                        : action(R.drawable.ic_play, "Abspielen", ACTION_PLAY_PAUSE))
                .addAction(action(R.drawable.ic_next, "Weiter", ACTION_NEXT))
                .setStyle(new Notification.MediaStyle()
                        .setMediaSession(session.getSessionToken())
                        .setShowActionsInCompactView(0, 1, 2));
        if (coverBitmap != null) b.setLargeIcon(coverBitmap);
        return b.build();
    }

    private Notification.Action action(int icon, String title, String act) {
        Intent i = new Intent(this, PlayerService.class).setAction(act);
        PendingIntent pi = PendingIntent.getService(this, act.hashCode(), i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Action.Builder(Icon.createWithResource(this, icon), title, pi).build();
    }

    private PendingIntent openApp() {
        Intent i = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(this, 1, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @SuppressWarnings("deprecation")
    private void stopForegroundCompat() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE);
        else stopForeground(true);
    }
}
