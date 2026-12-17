// Render store layouts around real device captures. Requires rsvg-convert and ImageMagick.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export const screenshots = [
  { path: "play/1-alarm", source: "play/2-alarm-ringing", w: 1080, h: 1920, top: 0, title: "Hear urgent alarms" },
  { path: "play/2-call", source: "play/3-call-ringing", w: 1080, h: 1920, top: 0, title: "Get call-style alerts" },
  { path: "play/3-incident", source: "play/4-incident", w: 1080, h: 1920, top: 234, title: "Acknowledge or snooze" },
  { path: "iphone-6.9/1-incident", source: "app-store/iphone-6.9/2-incident", w: 1320, h: 2868, top: 350, title: "Acknowledge or snooze" },
  { path: "ipad-13/1-incident", source: "app-store/ipad-13/2-incident", w: 2064, h: 2752, top: 166, title: "Acknowledge or snooze" },
].map(spec => ({ ...spec, path: "store/screenshots/captern/" + spec.path + ".png" }));

if (import.meta.main) {
  process.chdir(resolve(import.meta.dir, ".."));
  const mark = readFileSync("website/public/images/lighthouse-mark.svg").toString("base64");
  for (const { path, source, w, h, top, title } of screenshots) {
    // The old incident toolbar is outside the crop. Keep native content and controls intact.
    const capture = readFileSync("store/screenshots/" + source + ".jpg").toString("base64");
    const scale = Math.min(0.92, (h - w * 0.39) / (h - top));
    const width = w * scale;
    const height = (h - top) * scale;
    const x = (w - width) / 2;
    const y = h - height - w * 0.05;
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
      <g transform="translate(${x} ${y})">
        <rect width="${width}" height="${height}" rx="${w * 0.035}" fill="none" stroke="#659ddb" stroke-width="6"/>
        <image clip-path="url(#screen)" y="${-top * scale}" width="${width}" height="${h * scale}" xlink:href="data:image/jpeg;base64,${capture}"/>
      </g>
    </svg>`;
    const options = { maxBuffer: 32 * 1024 * 1024 };
    const png = execFileSync("rsvg-convert", [], { ...options, input: svg });
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, execFileSync("magick", ["png:-", "-strip", "PNG24:-"], { ...options, input: png }));
  }
}
