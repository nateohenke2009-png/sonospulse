package io.sonospulse.app;

import android.content.Context;
import android.content.pm.PackageManager;

/** App version for the user agent (avoids enabling the BuildConfig feature). */
final class BuildConfigVersion {
    private BuildConfigVersion() {}

    static String name(Context ctx) {
        try {
            return ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException e) {
            return "?";
        }
    }
}
