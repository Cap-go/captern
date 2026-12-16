import type { TestRun } from "./testrun";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const MARK = `<svg viewBox="0 0 64 64" width="28" height="28" aria-hidden="true"><rect width="64" height="64" rx="14" fill="#0B1020"/><circle cx="32" cy="32" r="19" fill="none" stroke="#EF4444" stroke-width="3.2"/><g transform="translate(32 32) scale(0.0625)" fill="#F8FAFC"><circle cx="0" cy="-148" r="28" fill="none" stroke="#F8FAFC" stroke-width="22"/><path d="M 0 -132 C -68 -132 -106 -82 -106 -16 C -106 38 -124 72 -148 96 C -158 106 -151 124 -135 124 L 135 124 C 151 124 158 106 148 96 C 124 72 106 38 106 -16 C 106 -82 68 -132 0 -132 Z"/><circle cx="0" cy="166" r="32"/></g></svg>`;

const STYLES = `
:root{color-scheme:light dark;--bg:#fbfbfd;--surface:#f2f3f6;--line:#e1e3e8;--ink:#171a21;--ink2:#454a55;--muted:#5d6370;--accent:#c4302b;--accent-soft:#fbeceb;--ok:#1f7a4a;--ok-soft:#e8f4ed;--warn:#8a5a00;--warn-soft:#fdf3df}
@media (prefers-color-scheme:dark){:root{--bg:#0e1015;--surface:#171a21;--line:#2a2e37;--ink:#eef0f4;--ink2:#c4c8d0;--muted:#9aa0ab;--accent:#ef5a52;--accent-soft:#2a1716;--ok:#4cc17f;--ok-soft:#13261b;--warn:#e0a93a;--warn-soft:#2a2112}}
*{box-sizing:border-box;margin:0}
body{min-height:100dvh;background:var(--bg);color:var(--ink);font:17px/1.55 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased;padding:max(20px,env(safe-area-inset-top)) 20px max(28px,env(safe-area-inset-bottom))}
main{max-width:480px;margin:0 auto}
header{display:flex;align-items:center;gap:10px;font-weight:600;font-size:16px;margin-bottom:36px}
header span{color:var(--muted);font-weight:500}
h1{font-size:28px;line-height:1.2;letter-spacing:-0.01em;font-weight:700;text-wrap:balance}
.lede{color:var(--ink2);margin-top:10px}
.status{margin-top:28px;border:1px solid var(--line);border-radius:12px;padding:20px;background:var(--surface)}
.count{font-variant-numeric:tabular-nums;font-size:64px;line-height:1;font-weight:700;letter-spacing:-0.02em}
.count small{font-size:20px;font-weight:600;color:var(--muted);margin-left:6px;letter-spacing:0}
.state{display:flex;align-items:center;gap:10px;font-weight:600}
.dot{width:10px;height:10px;border-radius:50%;background:var(--muted);flex-shrink:0}
.is-sent .dot{background:var(--accent)}
.is-ok .dot{background:var(--ok)}
.is-failed .dot{background:var(--accent)}
.is-ok{background:var(--ok-soft);border-color:transparent}
.is-failed{background:var(--accent-soft);border-color:transparent}
.detail{color:var(--ink2);margin-top:8px;font-size:16px}
code{font:14px ui-monospace,"SF Mono",Menlo,monospace;background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:1px 6px;word-break:break-all}
ol{margin-top:28px;padding-left:22px;color:var(--ink2)}
ol li{padding-left:4px;margin-top:8px}
ol strong{color:var(--ink);font-weight:600}
.actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:28px}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 18px;border-radius:10px;font:inherit;font-weight:600;text-decoration:none;border:1px solid var(--line);background:var(--bg);color:var(--ink);cursor:pointer}
.btn-primary{background:var(--accent);border-color:var(--accent);color:#fff}
.note{margin-top:28px;font-size:15px;color:var(--muted)}
.note a{color:inherit}
[hidden]{display:none!important}
`;

function layout(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title><style>${STYLES}</style></head><body><main><header>${MARK}RingOps <span>Ring test</span></header>${body}</main></body></html>`;
}

const MODE_NOUN: Record<TestRun["mode"], string> = {
  alarm: "alarm",
  call: "incoming call",
  notification: "notification",
};

export function renderTestPage(run: TestRun, basePath: string): string {
  const noun = MODE_NOUN[run.mode];
  const statusUrl = `${basePath}/${encodeURIComponent(run.id)}`;
  const otherMode = run.mode === "call" ? "alarm" : "call";
  const body = `
<h1>Lock your phone now.</h1>
<p class="lede">RingOps will send a test ${noun} to this device in a few seconds. Leave the app closed so you hear exactly what a real page sounds like.</p>

<section class="status" id="status" aria-live="polite">
  <div id="waiting">
    <div class="count"><span id="secs">--</span><small>seconds</small></div>
    <p class="detail">Until the test ${noun} is sent.</p>
  </div>
  <div id="result" hidden>
    <p class="state"><span class="dot"></span><span id="state-title"></span></p>
    <p class="detail" id="state-detail"></p>
    <p class="detail" id="delivery" hidden></p>
  </div>
</section>

<ol>
  <li><strong>Press the side button</strong> to lock the screen. Do not swipe RingOps away from the app switcher: iOS will not wake an app you force-quit.</li>
  <li>When it rings, <strong>tap the alert</strong>. RingOps opens on the incident.</li>
  <li><strong>Tap Acknowledge.</strong> This page confirms it.</li>
</ol>

<div class="actions">
  <a class="btn" href="${escapeHtml(basePath)}?mode=${otherMode}" rel="nofollow">Test as ${MODE_NOUN[otherMode]}</a>
  <a class="btn" href="${escapeHtml(basePath)}?mode=${run.mode}" rel="nofollow">Send another</a>
</div>

<p class="note">On iOS 26 and later, allow Alarms in RingOps to ring through Silent mode and Focus. On earlier versions, Silent mode mutes the sound but the alert still appears. On Android, alarm and call pages play on the alarm volume, which Silent mode does not mute. Help: <a href="https://ringops.link/support">ringops.link/support</a></p>

<script>
(function(){
  var fireAt = ${Number(run.fire_at)};
  var statusUrl = ${JSON.stringify(statusUrl)};
  var noun = ${JSON.stringify(noun)};
  var secs = document.getElementById("secs");
  var waiting = document.getElementById("waiting");
  var result = document.getElementById("result");
  var box = document.getElementById("status");
  var title = document.getElementById("state-title");
  var detail = document.getElementById("state-detail");
  var delivery = document.getElementById("delivery");
  var done = false;
  function show(cls, t, d){
    waiting.hidden = true; result.hidden = false;
    box.className = "status " + cls; title.textContent = t; detail.textContent = d;
  }
  function showDelivery(run){
    var receipts = run.receipts || [];
    if (!receipts.length) return;
    var text;
    if (run.rang_as_alarm) {
      text = "Rang as a system alarm on your phone, so it sounds through Silent mode and Focus.";
    } else {
      var reason = receipts.map(function(r){ return r.alarm; }).filter(Boolean).join("; ");
      var android = receipts.some(function(r){ return /^Android/.test(r.os || ""); });
      text = (android
        ? "Delivered as a notification only. In RingOps, open Setup and fix the items marked there"
        : "Delivered as a notification only. Silent mode mutes it. In RingOps, open Setup and allow Alarms") +
        (reason ? " (phone reported: " + reason + ")." : ".");
    }
    var firstSeen = receipts.map(function(r){ return r.phone_received_at || r.received_at; })
      .filter(Boolean).sort()[0];
    if (firstSeen && run.sent_at) {
      var lag = Math.round((firstSeen - run.sent_at) / 1000);
      if (lag >= 10) {
        text += " It reached your phone " + lag + " seconds after RingOps sent it. The delay was between " +
          (receipts.some(function(r){ return /^Android/.test(r.os || ""); }) ? "Google's" : "Apple's") +
          " push service and your phone, before RingOps could run.";
      }
    }
    delivery.textContent = text;
    delivery.hidden = false;
  }
  function tick(){
    var left = Math.max(0, Math.ceil((fireAt - Date.now())/1000));
    secs.textContent = String(left);
  }
  function poll(){
    if (done || document.hidden) return;
    fetch(statusUrl, {cache:"no-store"}).then(function(r){return r.json();}).then(function(d){
      var run = d && d.data; if (!run) return;
      showDelivery(run);
      if (run.acknowledged) { done = true; show("is-ok", "Acknowledged from your phone", "The full path works: relay, push service, phone, and acknowledgement. You are ready to go on call."); return; }
      if (run.status === "failed") { done = true; show("is-failed", "The push was not delivered", run.error || "The push service rejected it. Open RingOps and check Setup."); return; }
      if (run.status === "sent") { show("is-sent", "Sent. Your phone should be ringing.", "Waiting for you to acknowledge the " + noun + " in RingOps."); }
    }).catch(function(){});
  }
  tick(); poll();
  setInterval(tick, 250);
  setInterval(poll, 2000);
  document.addEventListener("visibilitychange", poll);
})();
</script>`;
  return layout("RingOps ring test", body);
}

export function renderTestError(title: string, detail: string): string {
  return layout(
    "RingOps ring test",
    `<h1>${escapeHtml(title)}</h1><p class="lede">${escapeHtml(detail)}</p><p class="note">Help: <a href="https://ringops.link/support">ringops.link/support</a></p>`,
  );
}
