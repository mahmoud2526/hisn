// Hisn — app module (Update 21: one codebase, two editions).
//   play   -> com.hisn.app           Google Play, signed AAB, store policies
//   github -> com.hisn.app.advanced  GitHub Releases, signed APK, own updater
// The rest of the Android project (gradle wrapper, settings.gradle.kts, icons, launch theme) is made by
// `flutter create --org com.hisn --project-name hisn --platforms android .` — GitHub Actions runs it on
// every build (.github/workflows/debug-apk.yml), and it never overwrites the files in this repo.
//   flutter build appbundle --flavor play   -t lib/main_play.dart
//   flutter build apk       --flavor github -t lib/main_github.dart
// Signing keys never live in the repo: key.properties (local, git-ignored) or CI secrets.
import java.util.Properties

plugins {
    id("com.android.application")
    id("kotlin-android")
    id("dev.flutter.flutter-gradle-plugin")
}

fun signingFor(name: String): Map<String, String>? {
    // CI: HISN_<NAME>_STORE_FILE / _STORE_PASSWORD / _KEY_ALIAS / _KEY_PASSWORD
    val env = System.getenv()
    val p = "HISN_${name.uppercase()}_"
    if (env[p + "STORE_FILE"] != null) return mapOf(
        "storeFile" to env[p + "STORE_FILE"]!!, "storePassword" to env[p + "STORE_PASSWORD"].orEmpty(),
        "keyAlias" to env[p + "KEY_ALIAS"].orEmpty(), "keyPassword" to env[p + "KEY_PASSWORD"].orEmpty()
    )
    // local: android/key.properties with play.storeFile=..., github.storeFile=...
    val f = rootProject.file("key.properties")
    if (!f.exists()) return null
    val props = Properties().apply { f.inputStream().use { load(it) } }
    val store = props.getProperty("$name.storeFile") ?: return null
    return mapOf(
        "storeFile" to store, "storePassword" to props.getProperty("$name.storePassword", ""),
        "keyAlias" to props.getProperty("$name.keyAlias", ""), "keyPassword" to props.getProperty("$name.keyPassword", "")
    )
}

android {
    namespace = "com.hisn.app"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    defaultConfig {
        applicationId = "com.hisn.app"
        minSdk = maxOf(26, flutter.minSdkVersion) // Screen Guard images need 30 (Android 11); below that text layer + DNS only
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        for (edition in listOf("play", "github")) {
            val s = signingFor(edition) ?: continue
            create(edition) {
                storeFile = file(s["storeFile"]!!)
                storePassword = s["storePassword"]
                keyAlias = s["keyAlias"]
                keyPassword = s["keyPassword"]
            }
        }
    }

    flavorDimensions += "edition"
    productFlavors {
        create("play") {
            dimension = "edition"
            applicationId = "com.hisn.app"
            manifestPlaceholders["appName"] = "حصن"
            buildConfigField("String", "EDITION", "\"play\"")
            signingConfigs.findByName("play")?.let { signingConfig = it }
        }
        create("github") {
            dimension = "edition"
            // a different id: Play can never "update" it to the Play build, and the two can be installed side by side
            applicationId = "com.hisn.app.advanced"
            manifestPlaceholders["appName"] = "حصن+"
            buildConfigField("String", "EDITION", "\"github\"")
            signingConfigs.findByName("github")?.let { signingConfig = it }
        }
    }

    buildFeatures {
        buildConfig = true
        resValues = true
    }
    androidResources { noCompress += "tflite" }   // the Screen Guard model is memory-mapped

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) }
}

flutter { source = "../.." }

dependencies {
    implementation("org.tensorflow:tensorflow-lite:2.16.1")
}
