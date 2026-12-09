package com.hisn.app

import com.hisn.app.screenguard.ScreenGuardBridge
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine

class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        ScreenGuardBridge.register(flutterEngine, this)
        EditionHooks.register(flutterEngine, this) // play: nothing; github: the updater channel
    }
}
