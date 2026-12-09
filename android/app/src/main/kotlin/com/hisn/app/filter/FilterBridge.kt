package com.hisn.app.filter

import android.app.Activity
import android.content.Intent
import android.net.VpnService
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

/**
 * Flutter <-> website filter ("hisn/filter"): status, start (asks Android's VPN permission the first
 * time), stop, openVpnSettings (to turn on "Always-on VPN").
 */
object FilterBridge {
    const val REQ_VPN = 4711
    private var pending: MethodChannel.Result? = null

    fun register(engine: FlutterEngine, activity: Activity) {
        MethodChannel(engine.dartExecutor.binaryMessenger, "hisn/filter").setMethodCallHandler { call, result ->
            when (call.method) {
                "status" -> result.success(mapOf("running" to HisnVpnService.running, "blocked" to HisnVpnService.blocked.get()))
                "start" -> {
                    val ask = VpnService.prepare(activity)
                    if (ask == null) {
                        HisnVpnService.start(activity); result.success(true)
                    } else {
                        pending?.success(false)
                        pending = result
                        activity.startActivityForResult(ask, REQ_VPN)
                    }
                }
                "stop" -> { HisnVpnService.stop(activity); result.success(true) }
                "openVpnSettings" -> {
                    activity.startActivity(Intent("android.net.vpn.SETTINGS"))
                    result.success(null)
                }
                else -> result.notImplemented()
            }
        }
    }

    /** Call from MainActivity.onActivityResult. */
    fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int): Boolean {
        if (requestCode != REQ_VPN) return false
        val ok = resultCode == Activity.RESULT_OK
        if (ok) HisnVpnService.start(activity)
        pending?.success(ok)
        pending = null
        return true
    }
}
