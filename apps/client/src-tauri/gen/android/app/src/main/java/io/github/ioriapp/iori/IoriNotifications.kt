package io.github.ioriapp.iori

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import app.tauri.notification.ACTION_INTENT_KEY
import app.tauri.notification.DEFAULT_NOTIFICATION_CHANNEL_ID
import app.tauri.notification.DEFAULT_PRESS_ACTION
import app.tauri.notification.NOTIFICATION_INTENT_KEY
import app.tauri.notification.NOTIFICATION_OBJ_INTENT_KEY
import org.json.JSONObject

class IoriNotificationDismissReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val dismissed = intent.getIntExtra(NOTIFICATION_INTENT_KEY, -1).takeIf { it >= 2 }
    IoriNotifications.refresh(context, dismissed)
  }
}

internal object IoriNotifications {
  private const val GROUP = "iori_notifications"
  // The connection service uses 1. Conversation and repeated output IDs start at 2.
  private const val SUMMARY_ID = 0
  private const val ICON = "ic_stat_iori"

  private fun manager(context: Context) =
    context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

  private fun builder(context: Context) =
    NotificationCompat.Builder(context, DEFAULT_NOTIFICATION_CHANNEL_ID)
      .setSmallIcon(context.resources.getIdentifier(ICON, "drawable", context.packageName))
      .setGroup(GROUP)
      .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)

  @Synchronized
  fun show(context: Context, payload: JSONObject) {
    val id = payload.getInt("id")
    val manager = manager(context)
    if (id < 2 || !manager.areNotificationsEnabled()) return
    val title = payload.getString("title")
    val body = payload.getString("body")
    val target = JSONObject(payload.getJSONObject("target"), arrayOf("hostKey", "terminalId", "teamId"))
    // Keep the notification plugin's tap intent, including the source JSON
    // it forwards to Rust on both a cold launch and an existing activity.
    val source = JSONObject().put("id", id).put("title", title).put("body", body)
      .put("icon", ICON).put("group", GROUP).put("extra", JSONObject().put("target", target))
    val open = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
    open.action = Intent.ACTION_MAIN
    open.flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    open.putExtra(NOTIFICATION_INTENT_KEY, id)
      .putExtra(ACTION_INTENT_KEY, DEFAULT_PRESS_ACTION)
      .putExtra(NOTIFICATION_OBJ_INTENT_KEY, source.toString())
    val dismiss = Intent(context, IoriNotificationDismissReceiver::class.java)
      .putExtra(NOTIFICATION_INTENT_KEY, id)
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    val child = builder(context)
      .setContentTitle(title)
      .setContentText(body)
      .setContentIntent(PendingIntent.getActivity(context, id, open, flags))
      .setDeleteIntent(PendingIntent.getBroadcast(context, id, dismiss, flags))
      .setAutoCancel(true)
      .setDefaults(NotificationCompat.DEFAULT_ALL)
      .build()
    manager.notify(id, child)
    updateSummary(context, manager, id, child)
  }

  @Synchronized
  fun clear(context: Context, id: Int) {
    if (id < 2) return
    val manager = manager(context)
    manager.cancel(id)
    updateSummary(context, manager, id)
  }

  @Synchronized
  fun refresh(context: Context, changedId: Int? = null) =
    updateSummary(context, manager(context), changedId)

  private fun updateSummary(
    context: Context,
    manager: NotificationManager,
    changedId: Int? = null,
    posted: Notification? = null,
  ) {
    // Posting and cancellation are asynchronous. Apply our own change to
    // the system snapshot even if it hasn't reached the notification list.
    val group = manager.activeNotifications.filter { it.notification.group == GROUP }
    if (posted == null && group.none { it.id == SUMMARY_ID }) return
    val children = group.filter { it.id != SUMMARY_ID && it.id != changedId }
      .map { it.notification } + listOfNotNull(posted)
    if (children.isEmpty()) {
      manager.cancel(GROUP, SUMMARY_ID)
      return
    }
    if (!manager.areNotificationsEnabled()) return
    val inbox = NotificationCompat.InboxStyle()
    for (child in children) inbox.addLine(child.extras.getCharSequence(Notification.EXTRA_TITLE))
    val summaryOpen = context.packageManager.getLaunchIntentForPackage(context.packageName)?.apply {
      action = Intent.ACTION_MAIN
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val summaryBuilder = builder(context)
      .setContentTitle(context.applicationInfo.loadLabel(context.packageManager))
      .setStyle(inbox)
      .setGroupSummary(true)
      .setSilent(true)
      .setOnlyAlertOnce(true)
    if (summaryOpen != null) {
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      summaryBuilder.setContentIntent(PendingIntent.getActivity(context, SUMMARY_ID, summaryOpen, flags))
    }
    val summary = summaryBuilder.build()
    // Tauri's schedule() cancels before posting. Cancelling a group summary
    // on Android would also remove every child still in the group.
    manager.notify(GROUP, SUMMARY_ID, summary)
  }
}
