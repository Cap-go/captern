package app.capgo.ringops.receiver

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import app.capgo.ringops.RingOpsApplication
import app.capgo.ringops.service.SelfHostedStreamService

class BootCompletedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action
        if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            val app = context.applicationContext as? RingOpsApplication ?: return
            if (app.repository.getSettings().selfHostedStreamEnabled) {
                SelfHostedStreamService.start(context)
            }
        }
    }
}
