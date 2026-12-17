import { RELAY_URL } from "./config";
import { phoneKey } from "./setup";

interface Session {
  id: string;
  secret: string;
  lifetime: number;
}

function post(body: object, keepalive = false) {
  return fetch(RELAY_URL + "/pair", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    keepalive,
  });
}

// Keep the read secret in this closure. The QR carries only the approval ID.
let current: (() => void) | undefined;
export function stopPairing() {
  current?.();
}
window.addEventListener("pagehide", stopPairing);

export async function showPairing(host: HTMLElement, receive: (key: string) => void) {
  stopPairing();
  const box = document.createElement("div");
  box.className = "phone-pair";
  const canvas = document.createElement("canvas");
  canvas.hidden = true;
  canvas.setAttribute("aria-label", "Captern phone pairing QR code");
  const help = document.createElement("div");
  const title = document.createElement("strong");
  title.textContent = "Creating a private QR code…";
  title.setAttribute("role", "status");
  const message = document.createElement("p");
  const renew = document.createElement("button");
  renew.hidden = true;
  renew.textContent = "Get a new code";
  renew.onclick = () => void showPairing(host, receive);
  help.append(title, message, renew);
  box.append(canvas, help);
  host.replaceChildren(box);
  let session: Session | undefined;
  let timer = 0;
  let expiry = 0;
  const cancel = (pair: Session) =>
    void post({ action: "cancel", id: pair.id, secret: pair.secret }, true).catch(() => {});
  function stop() {
    current = undefined;
    window.clearTimeout(timer);
    window.clearTimeout(expiry);
    if (session) cancel(session);
    box.remove();
  }
  current = stop;
  function retry(reason: string) {
    if (current !== stop) return;
    stop();
    canvas.hidden = true;
    title.textContent = reason;
    message.textContent = "Generate another QR code or use the push URL.";
    renew.hidden = false;
    host.replaceChildren(box);
    current = () => {
      box.remove();
      current = undefined;
    };
  }
  const expired = () => retry("This code has expired.");
  try {
    const [response, qr] = await Promise.all([post({ action: "start" }), import("qrcode")]);
    if (!response.ok) throw new Error();
    const pair: Session = await response.json();
    if (current !== stop) return cancel(pair);
    session = pair;
    await qr.toCanvas(canvas, "captern:pair:v1:" + pair.id, {
      width: 240,
      margin: 4,
      errorCorrectionLevel: "M",
    });
    if (current !== stop) return;
    canvas.hidden = false;
    title.textContent = "Match code " + pair.id.slice(0, 6).toUpperCase();
    message.textContent =
      "In Captern, open Integrate → Scan setup QR code. Check the code on both screens, then tap Pair phone. Expires in 3 minutes.";
    expiry = window.setTimeout(expired, pair.lifetime);
    const poll = async () => {
      if (current !== stop) return;
      if (!box.isConnected) return stop();
      if (document.hidden) {
        timer = window.setTimeout(poll, 2500);
        return;
      }
      try {
        const result = await post({ action: "read", id: pair.id, secret: pair.secret });
        if (current !== stop) return;
        if (result.status === 202) {
          timer = window.setTimeout(poll, 2500);
          return;
        }
        if (result.status === 410) return expired();
        if (!result.ok) throw new Error();
        const key = phoneKey((await result.json()).key);
        if (current !== stop) return;
        session = undefined;
        stop();
        receive(key);
      } catch {
        retry("Couldn’t check the pairing.");
      }
    };
    timer = window.setTimeout(poll, 2000);
  } catch {
    retry("Couldn’t create a QR code.");
  }
}
