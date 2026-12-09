package com.hisn.app

import android.content.Context
import com.hisn.app.update.ApkInstaller
import io.flutter.embedding.engine.FlutterEngine

/** GitHub edition: the updater's install channel ("hisn/installer"). */
object EditionHooks {
    fun register(engine: FlutterEngine, context: Context) {
        ApkInstaller.register(engine, context)
    }
}
