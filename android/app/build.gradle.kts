// SonosPulse for Android: a full-screen shell around the SonosPulse dashboard.
// No third-party libraries – only the Android framework (small, fast, nothing to update).
plugins {
    id("com.android.application")
}

val keystore: String? = System.getenv("KEYSTORE_FILE")

android {
    namespace = "io.sonospulse.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "io.sonospulse.app"
        minSdk = 24
        targetSdk = 34 // 35 would force edge-to-edge drawing under the status bar
        versionCode = (System.getenv("VERSION_CODE") ?: "1").toInt()
        versionName = System.getenv("VERSION_NAME") ?: "2.0.0"
    }

    signingConfigs {
        create("release") {
            if (keystore != null) {
                storeFile = file(keystore)
                storePassword = System.getenv("KEYSTORE_PASSWORD")
                keyAlias = "sonospulse"
                keyPassword = System.getenv("KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName(if (keystore != null) "release" else "debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
