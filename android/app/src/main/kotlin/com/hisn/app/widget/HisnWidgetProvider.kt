package com.hisn.app.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import com.hisn.app.R
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale

/**
 * Home-screen widgets (small 2x2 and wide 4x2).
 * Data is written by Flutter (lib/widget/home_widget_sync.dart) into the
 * "HomeWidgetPreferences" SharedPreferences used by the home_widget plugin:
 *   streak (Int), days (JSON {"yyyy-MM-dd": "easy|mid|hard|slip"}), nextMilestone (Int)
 * The wide widget logs today's day with one tap; the choice is stored in
 * "pendingLog" and also applied to "days" so the widget updates at once.
 * Text never says "Hisn" or anything about the app's purpose (privacy on a shared phone).
 */
open class HisnWidgetProvider(private val wide: Boolean) : AppWidgetProvider() {

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        ids.forEach { manager.updateAppWidget(it, build(context, wide)) }
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == ACTION_LOG) {
            val value = intent.getStringExtra(EXTRA_VALUE) ?: return
            if (value !in setOf("easy", "mid", "hard", "slip")) return
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val days = JSONObject(prefs.getString("days", "{}") ?: "{}")
            days.put(todayKey(), value)
            prefs.edit()
                .putString("days", days.toString())
                .putString("pendingLog", JSONObject().put("day", todayKey()).put("value", value).toString())
                .apply()
            refreshAll(context)
        }
    }

    companion object {
        const val PREFS = "HomeWidgetPreferences"
        const val ACTION_LOG = "com.hisn.app.widget.LOG_DAY"
        const val EXTRA_VALUE = "value"

        private val COLORS = mapOf(
            "easy" to R.drawable.widget_dot_easy,
            "mid" to R.drawable.widget_dot_mid,
            "hard" to R.drawable.widget_dot_hard,
            "slip" to R.drawable.widget_dot_slip
        )

        fun todayKey(offsetDays: Int = 0): String {
            val c = Calendar.getInstance()
            c.add(Calendar.DAY_OF_YEAR, -offsetDays)
            return SimpleDateFormat("yyyy-MM-dd", Locale.US).format(c.time)
        }

        fun refreshAll(context: Context) {
            val m = AppWidgetManager.getInstance(context)
            m.getAppWidgetIds(ComponentName(context, HisnWidgetSmall::class.java))
                .forEach { m.updateAppWidget(it, build(context, false)) }
            m.getAppWidgetIds(ComponentName(context, HisnWidgetWide::class.java))
                .forEach { m.updateAppWidget(it, build(context, true)) }
        }

        fun build(context: Context, wide: Boolean): RemoteViews {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val days = JSONObject(prefs.getString("days", "{}") ?: "{}")
            val today = days.optString(todayKey(), "")
            val streak = if (today == "slip") 0 else prefs.getInt("streak", 0)
            val views = RemoteViews(context.packageName, if (wide) R.layout.hisn_widget_wide else R.layout.hisn_widget_small)
            views.setTextViewText(R.id.widget_streak, streak.toString())
            views.setImageViewResource(R.id.widget_today_dot, COLORS[today] ?: R.drawable.widget_dot_none)

            // Tapping the widget body opens the app on the check-in.
            val open = context.packageManager.getLaunchIntentForPackage(context.packageName)
                ?.putExtra("openCheckIn", true)
            if (open != null) {
                views.setOnClickPendingIntent(R.id.widget_root,
                    PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            }

            if (wide) {
                val dotIds = intArrayOf(R.id.widget_d6, R.id.widget_d5, R.id.widget_d4, R.id.widget_d3, R.id.widget_d2, R.id.widget_d1, R.id.widget_d0)
                for (i in 0..6) {
                    val v = days.optString(todayKey(6 - i), "")
                    views.setImageViewResource(dotIds[i], COLORS[v] ?: R.drawable.widget_dot_none)
                }
                views.setTextViewText(R.id.widget_next, prefs.getInt("nextMilestone", 30).toString())
                val quick = mapOf("easy" to R.id.widget_log_easy, "mid" to R.id.widget_log_mid, "hard" to R.id.widget_log_hard, "slip" to R.id.widget_log_slip)
                quick.entries.forEachIndexed { i, (value, id) ->
                    val intent = Intent(context, HisnWidgetWide::class.java).setAction(ACTION_LOG).putExtra(EXTRA_VALUE, value)
                    views.setOnClickPendingIntent(id,
                        PendingIntent.getBroadcast(context, 10 + i, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
                }
            }
            return views
        }
    }
}

class HisnWidgetSmall : HisnWidgetProvider(false)
class HisnWidgetWide : HisnWidgetProvider(true)
