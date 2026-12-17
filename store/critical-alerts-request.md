# Critical Alerts entitlement request: Captern

Apple only accepts this request from the team's **Account Holder** (an Admin gets "Your account can't access this page").

Form: https://developer.apple.com/contact/request/notifications-critical-alerts-entitlement/

- App name: Captern
- Bundle ID: `app.capgo.ringops` (and the extension `app.capgo.ringops.NotificationServiceExtension`)
- Team ID: `UVTJ336J2D`
- App Store: in TestFlight, not yet released

## Answers to paste

**What does your app do?**

Captern is an on-call pager for engineering and operations teams. Monitoring systems (Grafana, Prometheus Alertmanager, Datadog, uptime checks, or any webhook) send an incident to the Captern relay, which pushes it to the engineer who is on call. The engineer opens the incident and acknowledges it, and the acknowledgement goes back to the monitoring system so escalation stops.

**Why does it need Critical Alerts?**

A page is sent when production is down and someone must act now, very often at night. On-call engineers keep their iPhone in Silent mode or a Sleep Focus at night, and a missed page means a longer outage for their customers. Time Sensitive notifications break through Focus but are still muted by the Silent switch. On iOS 26 we use AlarmKit for alarm-type pages, but on iOS 17 to 25, and for pages that should not take over the screen as an alarm, Critical Alerts are the only way to make sure the engineer hears the page.

**How is it used and controlled?**

- Only pages the sender marks as `alarm`, `call`, or `critical` use a critical sound. Normal notifications use standard delivery.
- The user turns it on themselves: the Setup screen explains why before showing the system permission prompt. It is never requested at first launch.
- The user can turn it off at any time in Settings > Notifications > Captern. When it is off, pages fall back to Time Sensitive delivery.
- The sender can set the volume of a page (0 to 10). The app ships six alert tones designed to wake someone without distortion.

## After Apple approves

1. Add `com.apple.developer.usernotifications.critical-alerts` to `ios/RingOps/RingOps.entitlements` (or switch to `RingOps-CriticalAlerts.entitlements`) and to the app's entitlements in the cloud-signing step.
2. Regenerate the App Store provisioning profile for `app.capgo.ringops` so it includes the capability.
3. Request `.criticalAlert` in `AppState.requestNotificationPermission()` and turn the Setup row back into an "Allow" action.
