// Render store layouts around real device captures. Requires rsvg-convert and ImageMagick.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export const screenshots = [
  { path: "play/4-mute", layout: "mute", source: "play/1-incidents", w: 1080, h: 1920, top: 220, rows: 1180, title: "Mute one source" },
  { path: "iphone-6.9/4-mute", layout: "mute", source: "app-store/iphone-6.9/1-incidents", w: 1320, h: 2868, top: 332, rows: 1540, title: "Mute one source" },
  { path: "ipad-13/2-mute", layout: "mute", source: "app-store/ipad-13/1-incidents", w: 2064, h: 2752, top: 172, rows: 900, title: "Mute one source" },
  { path: "play/1-alarm", source: "play/2-alarm-ringing", w: 1080, h: 1920, top: 0, title: "Hear urgent alarms" },
  { path: "play/2-call", source: "play/3-call-ringing", w: 1080, h: 1920, top: 0, title: "Get call-style alerts" },
  { path: "play/3-incident", source: "play/4-incident", w: 1080, h: 1920, top: 234, title: "Acknowledge or snooze" },
  { path: "iphone-6.9/1-alarm", layout: "alarm", source: "app-store/iphone-6.9/4-setup", w: 1320, h: 2868, top: 0, title: "Hear alarms in Silent mode" },
  { path: "iphone-6.9/3-test", layout: "test", source: "app-store/iphone-6.9/4-setup", w: 1320, h: 2868, top: 0, title: "Test before your shift" },
  { path: "iphone-6.9/2-incident", source: "app-store/iphone-6.9/2-incident", w: 1320, h: 2868, top: 350, title: "Acknowledge or snooze" },
  { path: "ipad-13/1-incident", source: "app-store/ipad-13/2-incident", w: 2064, h: 2752, top: 166, title: "Acknowledge or snooze" },
].map(spec => ({ ...spec, path: "store/screenshots/captern/" + spec.path + ".png" }));

if (import.meta.main) {
  process.chdir(resolve(import.meta.dir, ".."));
  const mark = readFileSync("website/public/images/lighthouse-mark.svg").toString("base64");
  for (const { path, source, w, h, top, title, layout, rows } of screenshots) {
    // The old incident toolbar is outside the crop. Keep native content and controls intact.
    const capture = readFileSync("store/screenshots/" + source + ".jpg").toString("base64");
    const scale = Math.min(0.92, (h - w * 0.39) / (h - top));
    const width = w * scale;
    const height = (h - top) * scale;
    const x = (w - width) / 2;
    const y = h - height - w * 0.05;
    // Place real portions of Setup alongside the native onboarding tips or web test.
    const crop = (file: string, rect: string, y: number, width: number, height: number) => {
      const png = execFileSync("magick", [file, "-crop", rect, "+repage", "png:-"]).toString("base64");
      return `<svg x="${(w-width)/2}" y="${y}" width="${width}" height="${height}">
        <clipPath id="frame${y}"><rect width="100%" height="100%" rx="42"/></clipPath>
        <image width="100%" height="100%" clip-path="url(#frame${y})" xlink:href="data:image/png;base64,${png}"/>
      </svg>`;
    };
    const setup = "store/screenshots/" + source + ".jpg";
    const phone = "store/screenshots/app-store/iphone-6.9/";
    const feature = layout === "alarm";
    const scene = () => execFileSync("magick", ["website/public/images/lighthouse.webp", "-resize", "x1308", "png:-"], { maxBuffer: 16000000 }).toString("base64");
    const listTop = Math.round(w * (w === 1080 ? 0.46 : 0.53));
    const listWidth = Math.round(w * (w === 1080 ? 0.82 : 0.94));
    const listHeight = Math.round((rows ?? 0) * listWidth / w);
    const horizon = listTop + listHeight + Math.round(w * 0.05);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}">
      <defs>
        <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#061a42"/><stop offset="1" stop-color="#0955a1"/></linearGradient>
        <clipPath id="screen"><rect width="${width}" height="${height}" rx="${w * 0.035}"/></clipPath>
      </defs>
      <rect width="100%" height="100%" fill="url(#sky)"/>
      <g transform="scale(${w / 1080})" font-family="Helvetica Neue,Arial,sans-serif" font-weight="bold">
        <image x="365" y="52" width="90" height="90" xlink:href="data:image/svg+xml;base64,${mark}"/>
        <text x="463" y="117" font-size="58" fill="#fff5df">Captern</text>
        <text x="540" y="265" text-anchor="middle" font-size="80" letter-spacing="-2" fill="#ffbf2f">${title}</text>
      </g>
      ${layout === "mute" ? `
        <g transform="scale(${w/1080})" font-family="Helvetica Neue,Arial,sans-serif" fill="#fff5df" text-anchor="middle" font-size="46">
          <text x="540" y="365">Quiet staging for 1, 8 or 24 hours.</text>
          <text x="540" y="429">Keep production alerts ringing.</text>
        </g>
        <image x="0" y="${horizon}" width="${w}" height="${h-horizon}" preserveAspectRatio="xMaxYMid slice" xlink:href="data:image/png;base64,${scene()}"/>
        ${crop(setup, `${w}x${rows}+0+${top}`, listTop, listWidth, listHeight)}
      ` : layout ? `<g font-family="Helvetica Neue,Arial,sans-serif" fill="#fff5df" text-anchor="middle">
        <text x="660" y="457" font-size="54">${feature ? "Allow Alarms on iOS 26 or later to hear" : "Run a 20-second test with your phone"}</text>
        <text x="660" y="528" font-size="54">${feature ? "urgent pages through Silent mode and Focus." : "locked and check that it rings."}</text>
        ${feature ? `
          ${crop(setup, "1180x305+70+512", 705, 1160, 300)}
          ${crop(phone + "5-welcome.jpg", "1240x365+40+1300", 1075, 1160, 342)}
          <image x="0" y="1560" width="1320" height="1308" preserveAspectRatio="xMaxYMid slice" xlink:href="data:image/png;base64,${scene()}"/>
        ` : `
          ${crop(setup, "1160x528+80+913", 625, 1080, 492)}
          ${crop("store/screenshots/app-store/ring-test.png", "1170x1190+0+0", 1390, 1140, 1160)}
        `}
      </g>` : `<g transform="translate(${x} ${y})">
        <rect width="${width}" height="${height}" rx="${w * 0.035}" fill="none" stroke="#659ddb" stroke-width="6"/>
        <image clip-path="url(#screen)" y="${-top * scale}" width="${width}" height="${h * scale}" xlink:href="data:image/jpeg;base64,${capture}"/>
      </g>`}
    </svg>`;
    const options = { maxBuffer: 32 * 1024 * 1024 };
    const png = execFileSync("rsvg-convert", [], { ...options, input: svg });
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, execFileSync("magick", ["png:-", "-strip", "PNG24:-"], { ...options, input: png }));
  }
}
