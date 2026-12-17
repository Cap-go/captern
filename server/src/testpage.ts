import { testIcon } from "./test-icon";
import type { TestRun } from "./testrun";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const STYLES = `

:root{color-scheme:dark;--bg:#061a42;--surface:#0c2a58;--line:#284d7e;--ink:#fff5df;--ink2:#dae9ff;--muted:#aac4e7;--accent:#ffbf2f;--accent-soft:#512736;--ok:#87e9b0;--ok-soft:#0d413e}
*{box-sizing:border-box;margin:0}
body{min-height:100dvh;background:linear-gradient(#061a42,#07356a);color:var(--ink);font:17px/1.55 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased;padding:max(20px,env(safe-area-inset-top)) 20px max(28px,env(safe-area-inset-bottom))}
main{max-width:480px;margin:0 auto}
header{display:flex;align-items:center;gap:10px;font-weight:750;font-size:21px;margin-bottom:28px}
header img{border-radius:10px}header span{margin-left:auto;font-size:15px;color:var(--muted);font-weight:500}
h1{font-size:28px;line-height:1.2;letter-spacing:-0.01em;font-weight:700;text-wrap:balance}
.lede{color:var(--ink2);margin-top:10px}
.status{margin-top:28px;border:1px solid var(--line);border-radius:12px;padding:20px;background:var(--surface)}
.count{color:var(--accent);font-variant-numeric:tabular-nums;font-size:64px;line-height:1;font-weight:700;letter-spacing:-0.02em}
.count small{font-size:20px;font-weight:600;color:var(--muted);margin-left:6px;letter-spacing:0}
.state{display:flex;align-items:center;gap:10px;font-weight:600}
.dot{width:10px;height:10px;border-radius:50%;background:var(--muted);flex-shrink:0}
.is-sent .dot{background:var(--accent)}
.is-ok .dot{background:var(--ok)}
.is-failed .dot{background:#ff9589}
.is-ok{background:var(--ok-soft);border-color:transparent}
.is-failed{background:var(--accent-soft);border-color:transparent}
.detail{color:var(--ink2);margin-top:8px;font-size:16px}
code{font:14px ui-monospace,"SF Mono",Menlo,monospace;background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:1px 6px;word-break:break-all}
ol{margin-top:28px;padding-left:22px;color:var(--ink2)}
ol li{padding-left:4px;margin-top:8px}
ol strong{color:var(--ink);font-weight:600}
.actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:28px}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 18px;border-radius:10px;font:inherit;font-weight:600;text-decoration:none;border:1px solid var(--line);background:var(--bg);color:var(--ink);cursor:pointer}
.btn-primary{background:var(--accent);border-color:var(--accent);color:var(--bg)}
.note{margin-top:28px;font-size:15px;color:var(--muted)}
.note a{color:inherit}
[hidden]{display:none!important}
`;

function layout(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><meta name="theme-color" content="#061a42"><link rel="icon" type="image/png" href="${testIcon}"><link rel="apple-touch-icon" href="${testIcon}"><title>${escapeHtml(title)}</title><style>${STYLES}</style></head><body><main><header><img src="${testIcon}" alt="" width="44" height="44">Captern <span>Ring test</span></header>${body}</main></body></html>`;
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
<p class="lede">Captern will send a test ${noun} to this device in a few seconds. Leave the app closed so you hear exactly what a real page sounds like.</p>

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
  <li><strong>Press the side button</strong> to lock the screen. Do not swipe Captern away from the app switcher: iOS will not wake an app you force-quit.</li>
  <li>When it rings, <strong>tap the alert</strong>. Captern opens on the incident.</li>
  <li><strong>Tap Acknowledge.</strong> This page confirms it.</li>
</ol>

<div class="actions">
  <a class="btn" href="${escapeHtml(basePath)}?mode=${otherMode}" rel="nofollow">Test as ${MODE_NOUN[otherMode]}</a>
  <a class="btn" href="${escapeHtml(basePath)}?mode=${run.mode}" rel="nofollow">Send another</a>
</div>

<p class="note">On iOS 26 and later, allow Alarms in Captern to ring through Silent mode and Focus. On earlier versions, Silent mode mutes the sound but the alert still appears. On Android, alarm and call pages play on the alarm volume, which Silent mode does not mute. Help: <a href="https://captern.app/support">captern.app/support</a></p>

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
        ? "Delivered as a notification only. In Captern, open Setup and fix the items marked there"
        : "Delivered as a notification only. Silent mode mutes it. In Captern, open Setup and allow Alarms") +
        (reason ? " (phone reported: " + reason + ")." : ".");
    }
    var firstSeen = receipts.map(function(r){ return r.phone_received_at || r.received_at; })
      .filter(Boolean).sort()[0];
    if (firstSeen && run.sent_at) {
      var lag = Math.round((firstSeen - run.sent_at) / 1000);
      if (lag >= 10) {
        text += " It reached your phone " + lag + " seconds after Captern sent it. The delay was between " +
          (receipts.some(function(r){ return /^Android/.test(r.os || ""); }) ? "Google's" : "Apple's") +
          " push service and your phone, before Captern could run.";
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
      if (run.status === "failed") { done = true; show("is-failed", "The push was not delivered", run.error || "The push service rejected it. Open Captern and check Setup."); return; }
      if (run.status === "sent") { show("is-sent", "Sent. Your phone should be ringing.", "Waiting for you to acknowledge the " + noun + " in Captern."); }
    }).catch(function(){});
  }
  tick(); poll();
  setInterval(tick, 250);
  setInterval(poll, 2000);
  document.addEventListener("visibilitychange", poll);
})();
</script>`;
  return layout("Captern ring test", body);
}

export function renderTestError(title: string, detail: string): string {
  return layout(
    "Captern ring test",
    `<h1>${escapeHtml(title)}</h1><p class="lede">${escapeHtml(detail)}</p><p class="note">Help: <a href="https://captern.app/support">captern.app/support</a></p>`,
  );
}
