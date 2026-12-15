# Apple Critical Alerts Entitlement Request — RingOps

Use the responses below when filling out Apple's [Critical Alerts Entitlement Request Form](https://developer.apple.com/contact/request/notifications-critical-alerts-entitlement/) for `app.capgo.ringops`.

---

## Application Details

- **App Name**: `RingOps` (`RingOps: On-Call Alarm & Push`)
- **Bundle ID**: `app.capgo.ringops`
- **Apple Team ID**: `UVTJ336J2D`
- **App Store Category**: Developer Tools / Utilities

## Justification Responses

### 1. What does your app do and why does it require the Critical Alerts entitlement?
> RingOps is an open-source, self-hostable on-call alerting and incident escalation client for SREs, DevOps engineers, industrial/datacenter maintenance technicians, and infrastructure operators. Organizations connect monitoring systems (Prometheus Alertmanager, Grafana, PagerDuty, hospital/lab cold-chain telemetry, and datacenter HVAC/power sensors) to send immediate incident pages.
>
> Critical Alerts are required because infrastructure, facility, and production outages frequently occur overnight when an on-call engineer's iPhone is in Silent mode or Sleep Focus. Standard notifications—and even Time-Sensitive alerts when the physical Silent switch is engaged—do not produce audible sound, leading to missed pages, extended outages, and SLA or safety breaches.

### 2. Why are Time-Sensitive notifications insufficient?
> Time-Sensitive notifications respect the hardware Silent/Ring switch and can still be muted on an engineer's nightstand. Only `UNNotificationSound.criticalSoundNamed` (or iOS 26+ `AlarmKit`) guarantees audible wake-up alerting when the device is silenced, and Critical Alerts ensure backward compatibility across iOS 17–25 devices still deployed across engineering teams.

### 3. How does the user opt in and control Critical Alerts?
> - Critical Alerts are **strictly opt-in** via Apple's system Critical Alert permission prompt triggered from the app's **Readiness** checklist (never demanded unconditionally at cold launch).
> - Only payloads explicitly marked with `level=critical` (or `mode=alarm` / `mode=call`) attempt critical delivery; normal operational messages (`active`, `passive`, `timeSensitive`) use standard delivery.
> - Users can revoke Critical Alert permission at any time in iOS **Settings -> Notifications -> RingOps**, and when unauthorized, the `NotificationServiceExtension` gracefully degrades to `.timeSensitive` + custom sound.

### 4. Audio & Volume Behavior
> RingOps allows senders and recipients to configure alert volume (`0`–`10`, mapped safely to `0.0`–`1.0`) and ships 6 distinct alert tones (`siren`, `alarm_urgent`, `ringtone_classic`, `ringtone_modern`, `pager_beep`, `chime`) synthesized for clear wake-up recognition without harsh clipping.
