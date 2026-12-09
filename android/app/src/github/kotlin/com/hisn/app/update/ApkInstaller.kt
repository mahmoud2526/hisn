package com.hisn.app.update

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.io.FileInputStream
import java.security.MessageDigest

/**
 * GitHub edition only (src/github): installs an update the Dart side downloaded
 * (features/advanced/update_checker.dart). The Play build has no copy of this class.
 *
 * Checks, in order:
 *  1) SHA-256 of the file = the value from the release's checksums file (checked again here, not only in Dart).
 *  2) Android's PackageInstaller shows its own confirmation to the user — nothing installs silently.
 *  3) Android rejects the update if it is not signed with the same key as the installed app.
 */
object ApkInstaller {
    private const val CHANNEL = "hisn/installer"

    fun register(engine: FlutterEngine, context: Context) {
        MethodChannel(engine.dartExecutor.binaryMessenger, CHANNEL).setMethodCallHandler { call, result ->
            when (call.method) {
                "install" -> {
                    val path = call.argument<String>("path")
                    val sha = call.argument<String>("sha256")?.lowercase()
                    if (path == null || sha == null) { result.error("args", null, null); return@setMethodCallHandler }
                    val f = File(path)
                    if (!f.exists() || sha256(f) != sha) {
                        f.delete()
                        result.error("checksum", "file does not match the release checksum", null)
                        return@setMethodCallHandler
                    }
                    try { install(context, f); result.success(true) } catch (e: Exception) { result.error("install", e.message, null) }
                }
                else -> result.notImplemented()
            }
        }
    }

    fun sha256(f: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        FileInputStream(f).use { s ->
            val buf = ByteArray(64 * 1024)
            while (true) { val n = s.read(buf); if (n <= 0) break; md.update(buf, 0, n) }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    private fun install(context: Context, apk: File) {
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        params.setAppPackageName(context.packageName) // only an update of THIS app
        val id = installer.createSession(params)
        installer.openSession(id).use { session ->
            session.openWrite("hisn.apk", 0, apk.length()).use { out ->
                FileInputStream(apk).use { it.copyTo(out) }
                session.fsync(out)
            }
            val intent = Intent(context, InstallResultReceiver::class.java)
            val pi = PendingIntent.getBroadcast(context, id, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
            session.commit(pi.intentSender)
        }
    }
}

/** Shows Android's confirmation screen when the installer asks for it. */
class InstallResultReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, -999) == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            @Suppress("DEPRECATION")
            val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT) ?: return
            context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }
}
