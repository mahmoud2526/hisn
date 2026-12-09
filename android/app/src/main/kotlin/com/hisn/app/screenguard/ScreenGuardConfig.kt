package com.hisn.app.screenguard

import android.content.Context

/** Settings written by Flutter (MethodChannel "configure"), read by the service. */
object ScreenGuardConfig {
    private const val PREFS = "hisn_screen_guard"

    fun save(context: Context, watched: List<String>, threshold: Double, imageLayer: Boolean) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putStringSet("watched", watched.toSet())
            .putFloat("threshold", threshold.toFloat().coerceIn(0.3f, 0.95f))
            .putBoolean("imageLayer", imageLayer)
            .apply()
    }

    fun watched(context: Context): Set<String> =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getStringSet("watched", null) ?: DEFAULT_WATCHED

    fun threshold(context: Context): Float =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getFloat("threshold", 0.6f)

    /** Full-screen score under this = safe, bands skipped (AdaptiveScan). Advanced edition can change it. */
    fun safeFloor(context: Context): Float =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getFloat("safeFloor", 0.12f).coerceIn(0f, 0.5f)

    fun imageLayer(context: Context): Boolean =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("imageLayer", true)

    val DEFAULT_WATCHED = setOf(
        "com.reddit.frontpage", "com.twitter.android", "org.telegram.messenger",
        "com.google.android.youtube", "com.facebook.katana", "com.snapchat.android",
        "com.instagram.android", "com.zhiliaoapp.musically", "com.android.chrome",
        "org.mozilla.firefox", "com.sec.android.app.sbrowser", "com.opera.browser",
        "com.brave.browser", "com.microsoft.emmx"
    )

    /** Text layer: labels apps put on sensitive posts. Extended from the server list later. */
    val TEXT_SIGNALS = listOf(
        "nsfw", "sensitive content", "this post may contain", "18+", "+18", "explicit",
        "محتوى حساس", "قد يحتوي على محتوى", "للكبار فقط", "contenido sensible", "contenu sensible",
        "conteúdo sensível", "hassas içerik", "konten sensitif", "संवेदनशील सामग्री", "деликатный контент"
    )
}
