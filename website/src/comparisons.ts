interface Comparison {
  slug: string;
  name: string;
  question: string;
  summary: string;
  rows: [string, string, string][];
  example: string;
  sources: [string, string][];
}

export const comparisons: Comparison[] = [
  {
    slug: "pagerduty",
    name: "PagerDuty",
    question: "Do you need phone calls and SMS?",
    summary: "Choose PagerDuty if you need carrier calls or SMS. RingOps suits a small rotation that can rely on app alerts and wants a fixed team price.",
    rows: [
      ["Delivery", "Push alerts can sound like an incoming call. They require a data connection.", "Notification options include push, email, SMS and phone calls. Plan limits apply."],
      ["Routing", "Team supports up to three policies with timed steps and weekly rotations.", "Escalation policies connect services to people and schedules until someone acknowledges."],
      ["Getting started", "Direct paging is free. Team beta costs $9 per month for up to ten responders.", "The free plan includes one on-call schedule and one escalation policy."],
    ],
    example: "If your backup engineer loses mobile data but still has phone service, a RingOps call-style alert cannot reach them over the voice network. Keep a carrier-based fallback if your response plan depends on it.",
    sources: [["Plans and notification channels", "https://www.pagerduty.com/pricing/"], ["Escalation policies", "https://docs.pagerduty.com/incident-management/schedules/escalation-policies"]],
  },
  {
    slug: "better-stack",
    name: "Better Stack",
    question: "Where does your team handle incidents?",
    summary: "Better Stack lets responders manage incidents in Slack. RingOps fits teams that already have a monitor and want to handle the page on a phone.",
    rows: [
      ["First response", "Read the failure on your phone, snooze it or acknowledge it.", "Create, acknowledge and resolve incidents directly in Slack."],
      ["Shift changes", "Team routes a webhook through timed steps and a weekly rotation.", "The on-call schedule lets responders request cover from a colleague."],
      ["Follow-up", "Send an acknowledgement callback to your existing system.", "Keep incident response and escalation policies together in Better Stack."],
    ],
    example: "If you already run an incident channel in Slack, keep that workflow. To add a bedside alarm, send a separate webhook to RingOps. Acknowledging the alarm only updates another system if you connect the callback.",
    sources: [["Incident management and scheduling", "https://betterstack.com/incident-management"]],
  },
  {
    slug: "pushover",
    name: "Pushover",
    question: "Should you retry or page a backup?",
    summary: "Pushover can repeat an emergency notification until someone acknowledges it. RingOps Team can also change the alert style and the person who gets the next page.",
    rows: [
      ["Urgency", "Choose a regular notification, an alarm or a call-style alert per request.", "Set emergency priority with a retry interval and an expiry time."],
      ["Confirmation", "Attach an incident ID and an acknowledgement URL, or check the incident through the API.", "Use the emergency receipt to check status or supply a callback URL."],
      ["Personal use", "Direct alerts are free on iPhone and Android.", "A one-time purchase covers each receiving platform, including desktop."],
    ],
    example: "For a failed backup job, repeating a reminder to the same person may be enough. For a database outage, a RingOps Team policy can notify the primary, ring them a minute later and then page a second engineer.",
    sources: [["Emergency priority and receipts", "https://pushover.net/api"], ["Platform licensing", "https://pushover.net/pricing"]],
  },
  {
    slug: "ntfy",
    name: "ntfy",
    question: "Should everyone get the alert at once?",
    summary: "Use ntfy to publish updates to topic subscribers. Choose RingOps when you want to page a specific phone and track who responds.",
    rows: [
      ["Destination", "Send a webhook to a device key or a Team policy.", "Publish an HTTP message to a topic that devices subscribe to."],
      ["Urgency", "Select alarm mode for an incident that needs to wake someone.", "Message priority controls Android notification sound, vibration and pop-over behavior."],
      ["Next step", "Team can wait for acknowledgement before contacting a backup.", "Subscribers to the same topic can receive the same broadcast."],
    ],
    example: "Publish routine deploy results to a shared ntfy topic. If a deploy breaks checkout, send that failure to the on-call phone so everyone else can stay asleep.",
    sources: [["Publishing to topics", "https://docs.ntfy.sh/publish/"], ["Mobile subscriptions and priority", "https://docs.ntfy.sh/subscribe/phone/"]],
  },
  {
    slug: "bark",
    name: "Bark",
    question: "Does your rotation include Android?",
    summary: "Bark is a good fit for personal iPhone automations. RingOps accepts Bark-style requests and adds Android delivery, incident acknowledgement and optional team escalation.",
    rows: [
      ["Devices", "Use the same webhook format for iPhone and Android.", "Bark sends custom notifications to iPhone."],
      ["Sound", "On iOS 26 or later, authorized AlarmKit alarms can ring through Silent and Focus. Android uses alarm volume.", "Choose custom sounds, time-sensitive notifications or critical alerts on iOS."],
      ["Request format", "Use a device key in a URL or POST JSON. Add mode=alarm for a ringing page.", "Use a push URL with a device key, message and optional sound or interruption level."],
    ],
    example: "Try one existing script first. Replace the Bark host with api.ringops.link and the old key with your RingOps key. Keep the title and body, add ?mode=alarm and test with your phone locked before switching other scripts.",
    sources: [["Bark features and push URL examples", "https://github.com/Finb/Bark"]],
  },
  {
    slug: "openstatus",
    name: "OpenStatus",
    question: "How do you turn a failed check into an alarm?",
    summary: "Use both together. OpenStatus checks your endpoints and publishes service status. RingOps turns its webhook into a phone alarm when a check fails.",
    rows: [
      ["Detection", "Waits for an incoming webhook from your monitor.", "Runs uptime checks from multiple locations."],
      ["Audience", "Pages the responder on an iPhone or Android device.", "Keeps subscribers informed through a status page."],
      ["Severity", "The OpenStatus integration rings on errors and sends a regular notification for degraded performance by default.", "Sends changes in monitor status to the configured webhook channel."],
    ],
    example: "Connect a test monitor to the OpenStatus webhook in RingOps. A slow response can stay quiet, an outage can ring your phone and a recovery sends a resolved notification. Set degraded=alarm if latency alone warrants waking someone.",
    sources: [["Monitoring and status pages", "https://www.openstatus.dev/"], ["Monitor setup", "https://www.openstatus.dev/docs"]],
  },
];
