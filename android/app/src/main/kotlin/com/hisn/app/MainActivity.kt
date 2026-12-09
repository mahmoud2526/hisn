package com.hisn.app

import android.content.Intent
import com.hisn.app.filter.FilterBridge
import com.hisn.app.screenguard.ScreenGuardBridge
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine

class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        ScreenGuardBridge.register(flutterEngine, this)
        FilterBridge.register(flutterEngine, this)
        EditionHooks.register(flutterEngine, this) // play: nothing; github: the updater channel
    }

    @Deprecated("Activity result API: still the simplest way for VpnService.prepare")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (!FilterBridge.onActivityResult(this, requestCode, resultCode)) super.onActivityResult(requestCode, resultCode, data)
    }
}
