#!/usr/bin/env bun
/**
 * Studio-Grade Store Graphics, Icons & Screenshot Generator for RingOps.
 *
 * Uses:
 *  - store/assets/logo-master.png (generated via image-generator)
 *  - store/assets/logo.svg (scalable vector emblem)
 *  - rsvg-convert (Cairo + Pango) + ImageMagick (`magick`)
 *
 * Outputs RGB PNGs (no alpha channel for App Store / Play Store compliance):
 *  - ios/RingOps/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png (1024x1024)
 *  - android/app/src/main/res/mipmap-{mdpi..xxxhdpi}/*.png
 *  - store/assets/play-store-icon.png (512x512)
 *  - store/assets/play-store-feature-graphic.png (1024x500)
 *  - store/assets/github-social-preview.png (1280x640)
 *  - store/screenshots/ios/01..05-*.png (1290x2796, iPhone 6.7"/6.9")
 *  - store/screenshots/ios-ipad/01..02-*.png (2048x2732, iPad 13")
 *  - store/screenshots/android/01..05-*.png (1080x1920, Google Play phone)
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const LOGO_MASTER = join(ROOT, "store/assets/logo-master.png");
const LOGO_SVG = join(ROOT, "store/assets/logo.svg");

const SANS = "Avenir Next, Helvetica Neue, Arial, sans-serif";
const MONO = "Menlo, SF Mono, Monaco, monospace";

function ensureParent(relPath: string): string {
  const abs = join(ROOT, relPath);
  mkdirSync(dirname(abs), { recursive: true });
  return abs;
}

function esc(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function runOrThrow(cmd: string[], stdin?: Buffer): Buffer {
  const proc = Bun.spawnSync(cmd, {
    stdin: stdin ? new Uint8Array(stdin) : "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) {
    throw new Error(
      `Command failed (${cmd.join(" ")}): ${Buffer.from(proc.stderr).toString("utf8")}`,
    );
  }
  return Buffer.from(proc.stdout);
}

function renderSvgToPng(
  svg: string,
  width: number,
  height: number,
  outRelPath: string,
  stripAlpha = true,
): void {
  const rawPng = runOrThrow(
    ["rsvg-convert", "-w", String(width), "-h", String(height), "-f", "png"],
    Buffer.from(svg, "utf8"),
  );
  const outPath = ensureParent(outRelPath);
  if (stripAlpha) {
    const rgbPng = runOrThrow(
      [
        "magick",
        "png:-",
        "-background",
        "#0B1020",
        "-alpha",
        "remove",
        "-alpha",
        "off",
        "-type",
        "TrueColor",
        "-define",
        "png:color-type=2",
        "png:-",
      ],
      rawPng,
    );
    writeFileSync(outPath, rgbPng);
  } else {
    writeFileSync(outPath, rawPng);
  }
}

function loadMasterLogoDataUri(): string {
  if (!existsSync(LOGO_MASTER)) {
    throw new Error(`Missing ${LOGO_MASTER}. Generate or place the master logo first.`);
  }
  const b64 = readFileSync(LOGO_MASTER).toString("base64");
  return `data:image/png;base64,${b64}`;
}

function generateAppIcons(): void {
  if (!existsSync(LOGO_MASTER) || !existsSync(LOGO_SVG)) {
    throw new Error("Missing logo-master.png or logo.svg");
  }

  // 1. iOS 1024x1024 (RGB, no alpha)
  const iosIconPath = ensureParent("ios/RingOps/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png");
  runOrThrow([
    "magick",
    LOGO_MASTER,
    "-filter",
    "Lanczos",
    "-resize",
    "1024x1024!",
    "-background",
    "#0B1020",
    "-alpha",
    "remove",
    "-alpha",
    "off",
    "-type",
    "TrueColor",
    "-define",
    "png:color-type=2",
    iosIconPath,
  ]);

  // 2. Play Store 512x512 (RGB, no alpha)
  const playIconPath = ensureParent("store/assets/play-store-icon.png");
  runOrThrow([
    "magick",
    LOGO_MASTER,
    "-filter",
    "Lanczos",
    "-resize",
    "512x512!",
    "-background",
    "#0B1020",
    "-alpha",
    "remove",
    "-alpha",
    "off",
    "-type",
    "TrueColor",
    "-define",
    "png:color-type=2",
    playIconPath,
  ]);

  // 3. Android mipmap densities
  const logoSvgRaw = readFileSync(LOGO_SVG, "utf8");
  const monochromeSvg = logoSvgRaw
    .replace(/#EF4444|#FF5B5B|#DC2626|#F87171|#FCA5A5|#CBD5E1|#F1F5F9/gi, "#FFFFFF")
    .replace(/stop-opacity="0\.32"/g, 'stop-opacity="0"')
    .replace(/stop-opacity="0\.08"/g, 'stop-opacity="0"');

  const densities: Array<{ name: string; legacy: number; adaptive: number }> = [
    { name: "mdpi", legacy: 48, adaptive: 108 },
    { name: "hdpi", legacy: 72, adaptive: 162 },
    { name: "xhdpi", legacy: 96, adaptive: 216 },
    { name: "xxhdpi", legacy: 144, adaptive: 324 },
    { name: "xxxhdpi", legacy: 192, adaptive: 432 },
  ];

  const masterDataUri = loadMasterLogoDataUri();

  for (const d of densities) {
    const dir = `android/app/src/main/res/mipmap-${d.name}`;
    const r = Math.round(d.legacy * 0.22);
    const pad = Math.round(d.legacy * 0.04);
    const box = d.legacy - pad * 2;

    // Legacy rounded-square icon
    const legacySvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${d.legacy}" height="${d.legacy}" viewBox="0 0 ${d.legacy} ${d.legacy}">
      <defs>
        <clipPath id="rr"><rect x="${pad}" y="${pad}" width="${box}" height="${box}" rx="${r}" /></clipPath>
      </defs>
      <image href="${masterDataUri}" x="${pad}" y="${pad}" width="${box}" height="${box}" clip-path="url(#rr)" preserveAspectRatio="xMidYMid slice" />
    </svg>`;
    renderSvgToPng(legacySvg, d.legacy, d.legacy, `${dir}/ic_launcher.png`, false);

    // Round icon
    const cx = d.legacy / 2;
    const roundSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${d.legacy}" height="${d.legacy}" viewBox="0 0 ${d.legacy} ${d.legacy}">
      <defs>
        <clipPath id="circ"><circle cx="${cx}" cy="${cx}" r="${box / 2}" /></clipPath>
      </defs>
      <image href="${masterDataUri}" x="${pad}" y="${pad}" width="${box}" height="${box}" clip-path="url(#circ)" preserveAspectRatio="xMidYMid slice" />
    </svg>`;
    renderSvgToPng(roundSvg, d.legacy, d.legacy, `${dir}/ic_launcher_round.png`, false);

    // Adaptive background layer
    const bgSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${d.adaptive}" height="${d.adaptive}" viewBox="0 0 ${d.adaptive} ${d.adaptive}">
      <defs>
        <radialGradient id="bg" cx="50%" cy="45%" r="65%">
          <stop offset="0%" stop-color="#17233E" />
          <stop offset="65%" stop-color="#0E1529" />
          <stop offset="100%" stop-color="#090E1D" />
        </radialGradient>
      </defs>
      <rect width="${d.adaptive}" height="${d.adaptive}" fill="url(#bg)" />
    </svg>`;
    renderSvgToPng(bgSvg, d.adaptive, d.adaptive, `${dir}/ic_launcher_background.png`, true);

    // Adaptive foreground + monochrome
    renderSvgToPng(logoSvgRaw, d.adaptive, d.adaptive, `${dir}/ic_launcher_foreground.png`, false);
    renderSvgToPng(monochromeSvg, d.adaptive, d.adaptive, `${dir}/ic_launcher_monochrome.png`, false);
  }
}

// ============================================================================
// Deterministic QR Matrix Pattern for Endpoints Screen
// ============================================================================

function renderQrSvg(x: number, y: number, size: number): string {
  const cells = 21;
  const cell = size / cells;
  const rects: string[] = [];

  const isFinder = (r: number, c: number) =>
    (r < 7 && c < 7) || (r < 7 && c >= cells - 7) || (r >= cells - 7 && c < 7);

  for (let r = 0; r < cells; r++) {
    for (let c = 0; c < cells; c++) {
      if (isFinder(r, c)) continue;
      if (r === 6 || c === 6) {
        if ((r + c) % 2 === 0) {
          rects.push(
            `<rect x="${(x + c * cell).toFixed(1)}" y="${(y + r * cell).toFixed(1)}" width="${cell.toFixed(1)}" height="${cell.toFixed(1)}" fill="#0B1020" />`,
          );
        }
        continue;
      }
      const hash = ((r * 37 + c * 17 + r * c * 13) ^ (r + c * 7)) % 11;
      if (hash < 5) {
        rects.push(
          `<rect x="${(x + c * cell).toFixed(1)}" y="${(y + r * cell).toFixed(1)}" width="${cell.toFixed(1)}" height="${cell.toFixed(1)}" fill="#0B1020" />`,
        );
      }
    }
  }

  const drawFinder = (fx: number, fy: number) => {
    const s7 = cell * 7;
    const s5 = cell * 5;
    const s3 = cell * 3;
    return `
      <rect x="${fx}" y="${fy}" width="${s7}" height="${s7}" rx="${cell * 0.7}" fill="#0B1020" />
      <rect x="${fx + cell}" y="${fy + cell}" width="${s5}" height="${s5}" rx="${cell * 0.4}" fill="#FFFFFF" />
      <rect x="${fx + cell * 2}" y="${fy + cell * 2}" width="${s3}" height="${s3}" rx="${cell * 0.3}" fill="#0B1020" />
    `;
  };

  return `
    <rect x="${x - 16}" y="${y - 16}" width="${size + 32}" height="${size + 32}" rx="20" fill="#FFFFFF" />
    ${drawFinder(x, y)}
    ${drawFinder(x + cell * (cells - 7), y)}
    ${drawFinder(x, y + cell * (cells - 7))}
    ${rects.join("")}
  `;
}

// ============================================================================
// Play Store Feature Graphic (1024x500) & GitHub Social Preview (1280x640)
// ============================================================================

function generateFeatureGraphic(masterUri: string): void {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="500" viewBox="0 0 1024 500">
    <defs>
      <linearGradient id="fgBg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#070B16" />
        <stop offset="55%" stop-color="#0E172E" />
        <stop offset="100%" stop-color="#171225" />
      </linearGradient>
      <radialGradient id="fgGlow" cx="24%" cy="50%" r="48%">
        <stop offset="0%" stop-color="#EF4444" stop-opacity="0.28" />
        <stop offset="100%" stop-color="#EF4444" stop-opacity="0" />
      </radialGradient>
      <clipPath id="fgIconClip">
        <rect x="64" y="132" width="164" height="164" rx="38" />
      </clipPath>
    </defs>

    <rect width="1024" height="500" fill="url(#fgBg)" />
    <rect width="1024" height="500" fill="url(#fgGlow)" />

    <!-- Subtle radar rings behind icon -->
    <circle cx="146" cy="214" r="135" fill="none" stroke="#EF4444" stroke-opacity="0.16" stroke-width="1.5" />
    <circle cx="146" cy="214" r="195" fill="none" stroke="#EF4444" stroke-opacity="0.10" stroke-width="1.5" />
    <circle cx="146" cy="214" r="265" fill="none" stroke="#94A3B8" stroke-opacity="0.06" stroke-width="1" />

    <!-- App Icon -->
    <rect x="62" y="130" width="168" height="168" rx="40" fill="none" stroke="#334155" stroke-width="2" />
    <image href="${masterUri}" x="64" y="132" width="164" height="164" clip-path="url(#fgIconClip)" />

    <!-- Brand & Copy -->
    <text x="256" y="182" fill="#F8FAFC" font-family="${SANS}" font-size="66" font-weight="800" letter-spacing="-1.5">RingOps</text>
    <text x="258" y="220" fill="#CBD5E1" font-family="${SANS}" font-size="20" font-weight="600">On-Call Alarms That Break</text>
    <text x="258" y="246" fill="#FCA5A5" font-family="${SANS}" font-size="20" font-weight="600">Through Silent &amp; Do Not Disturb</text>

    <!-- Feature Pills -->
    <g font-family="${SANS}" font-size="14" font-weight="700">
      <rect x="258" y="276" width="136" height="34" rx="17" fill="#EF4444" fill-opacity="0.18" stroke="#EF4444" stroke-opacity="0.55" />
      <text x="326" y="298" text-anchor="middle" fill="#FCA5A5">Bark v1/v2 API</text>

      <rect x="406" y="276" width="146" height="34" rx="17" fill="#F59E0B" fill-opacity="0.18" stroke="#F59E0B" stroke-opacity="0.5" />
      <text x="479" y="298" text-anchor="middle" fill="#FCD34D">Incoming-Call UI</text>

      <rect x="258" y="322" width="146" height="34" rx="17" fill="#22C55E" fill-opacity="0.16" stroke="#22C55E" stroke-opacity="0.45" />
      <text x="331" y="344" text-anchor="middle" fill="#86EFAC">USAGE_ALARM</text>

      <rect x="416" y="322" width="150" height="34" rx="17" fill="#3B82F6" fill-opacity="0.18" stroke="#3B82F6" stroke-opacity="0.45" />
      <text x="491" y="344" text-anchor="middle" fill="#93C5FD">MIT Open Source</text>
    </g>

    <!-- Bottom attribution -->
    <text x="64" y="454" fill="#64748B" font-family="${MONO}" font-size="15">github.com/Cap-go/ringops  •  Zero Ads  •  Self-Hostable</text>

    <!-- Right-side mini active SEV-1 card mockup -->
    <g transform="translate(724 52)">
      <rect x="0" y="0" width="252" height="396" rx="30" fill="#0B1120" stroke="#334155" stroke-width="3" />
      <rect x="12" y="12" width="228" height="372" rx="22" fill="#1C0910" />
      <rect x="74" y="28" width="104" height="22" rx="11" fill="#EF4444" />
      <text x="126" y="43" text-anchor="middle" fill="#FFFFFF" font-family="${SANS}" font-size="10" font-weight="800" letter-spacing="1">ON-CALL ALARM</text>

      <circle cx="126" cy="118" r="46" fill="none" stroke="#EF4444" stroke-opacity="0.35" stroke-width="2" />
      <circle cx="126" cy="118" r="32" fill="#EF4444" fill-opacity="0.28" />
      <path d="M126 101 C117 101 112 108 112 117 C112 124 109 128 106 131 L146 131 C143 128 140 124 140 117 C140 108 135 101 126 101 Z" fill="#FFFFFF" />
      <circle cx="126" cy="136" r="4" fill="#FFFFFF" />

      <text x="126" y="196" text-anchor="middle" fill="#FFFFFF" font-family="${SANS}" font-size="18" font-weight="700">SEV-1: API Down</text>
      <text x="126" y="218" text-anchor="middle" fill="#FCA5A5" font-family="${SANS}" font-size="12" font-weight="600">us-east-1 cluster</text>
      <text x="126" y="244" text-anchor="middle" fill="#CBD5E1" font-family="${SANS}" font-size="11">HTTP 503 error rate 48%</text>

      <rect x="28" y="288" width="196" height="40" rx="12" fill="#22C55E" />
      <text x="126" y="313" text-anchor="middle" fill="#FFFFFF" font-family="${SANS}" font-size="13" font-weight="700">Acknowledge &amp; Silence</text>

      <rect x="28" y="338" width="93" height="30" rx="9" fill="#1E293B" stroke="#F59E0B" stroke-opacity="0.6" />
      <text x="74" y="357" text-anchor="middle" fill="#FBBF24" font-family="${SANS}" font-size="11" font-weight="600">Snooze 5m</text>
      <rect x="131" y="338" width="93" height="30" rx="9" fill="#1E293B" stroke="#475569" />
      <text x="177" y="357" text-anchor="middle" fill="#E2E8F0" font-family="${SANS}" font-size="11" font-weight="600">Speak TTS</text>
    </g>
  </svg>`;

  renderSvgToPng(svg, 1024, 500, "store/assets/play-store-feature-graphic.png", true);
}

function generateGitHubSocialPreview(masterUri: string): void {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="640" viewBox="0 0 1280 640">
    <defs>
      <linearGradient id="ghBg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#070B15" />
        <stop offset="55%" stop-color="#0E172E" />
        <stop offset="100%" stop-color="#191021" />
      </linearGradient>
      <radialGradient id="ghGlow" cx="22%" cy="46%" r="48%">
        <stop offset="0%" stop-color="#EF4444" stop-opacity="0.26" />
        <stop offset="100%" stop-color="#EF4444" stop-opacity="0" />
      </radialGradient>
      <clipPath id="ghIconClip">
        <rect x="86" y="138" width="180" height="180" rx="42" />
      </clipPath>
    </defs>

    <rect width="1280" height="640" fill="url(#ghBg)" />
    <rect width="1280" height="640" fill="url(#ghGlow)" />

    <circle cx="176" cy="228" r="156" fill="none" stroke="#EF4444" stroke-opacity="0.16" stroke-width="1.5" />
    <circle cx="176" cy="228" r="228" fill="none" stroke="#EF4444" stroke-opacity="0.09" stroke-width="1.5" />

    <rect x="84" y="136" width="184" height="184" rx="44" fill="none" stroke="#334155" stroke-width="2" />
    <image href="${masterUri}" x="86" y="138" width="180" height="180" clip-path="url(#ghIconClip)" />

    <text x="304" y="202" fill="#F8FAFC" font-family="${SANS}" font-size="82" font-weight="800" letter-spacing="-2">RingOps</text>
    <text x="306" y="250" fill="#E2E8F0" font-family="${SANS}" font-size="24" font-weight="600">Bark-Compatible On-Call Alarms &amp; Call Push</text>
    <text x="306" y="286" fill="#94A3B8" font-family="${SANS}" font-size="18">SwiftUI (iOS 26 AlarmKit) • Kotlin Compose (Android) • Workers / Bun</text>

    <!-- Curl Terminal Card -->
    <rect x="86" y="366" width="760" height="178" rx="18" fill="#0B1120" stroke="#1E293B" stroke-width="2" />
    <circle cx="114" cy="392" r="6" fill="#EF4444" />
    <circle cx="134" cy="392" r="6" fill="#F59E0B" />
    <circle cx="154" cy="392" r="6" fill="#22C55E" />
    <text x="180" y="397" fill="#64748B" font-family="${MONO}" font-size="13">trigger-oncall-alarm.sh</text>
    <g font-family="${MONO}" font-size="16">
      <text x="110" y="434" fill="#94A3B8">$ curl -X POST https://relay.example.com/push -d '{</text>
      <text x="128" y="462" fill="#FCA5A5">"title": "SEV-1: Postgres Primary Down", "mode": "call",</text>
      <text x="128" y="490" fill="#86EFAC">"level": "critical", "sound": "siren", "tts": "1"</text>
      <text x="110" y="518" fill="#94A3B8">}'</text>
    </g>

    <!-- Right-side mini Call Screen -->
    <g transform="translate(918 68)">
      <rect x="0" y="0" width="292" height="504" rx="40" fill="#0A0F1D" stroke="#334155" stroke-width="3" />
      <rect x="14" y="14" width="264" height="476" rx="30" fill="#0B1224" />
      <rect x="104" y="24" width="84" height="18" rx="9" fill="#000000" />
      <text x="146" y="76" text-anchor="middle" fill="#F59E0B" font-family="${SANS}" font-size="11" font-weight="800" letter-spacing="1.8">INCOMING ON-CALL PAGE</text>
      <circle cx="146" cy="166" r="54" fill="none" stroke="#F59E0B" stroke-opacity="0.38" stroke-width="2.5" />
      <circle cx="146" cy="166" r="38" fill="#EF4444" fill-opacity="0.24" />
      <path d="M133 156 C133 153 136 151 139 151 L143 151 L145 159 L140 162 C142 167 145 170 150 172 L153 167 L161 169 L161 173 C161 176 159 179 156 179 C143 179 133 169 133 156 Z" fill="#FFFFFF" />

      <text x="146" y="254" text-anchor="middle" fill="#FFFFFF" font-family="${SANS}" font-size="22" font-weight="700">Alertmanager</text>
      <text x="146" y="280" text-anchor="middle" fill="#F59E0B" font-family="${SANS}" font-size="14" font-weight="600">SEV-1 Redis Memory 99%</text>
      <text x="146" y="308" text-anchor="middle" fill="#94A3B8" font-family="${SANS}" font-size="12">eu-central-1 cache node</text>

      <circle cx="92" cy="404" r="30" fill="#EF4444" />
      <text x="92" y="452" text-anchor="middle" fill="#CBD5E1" font-family="${SANS}" font-size="11">Snooze</text>
      <circle cx="200" cy="404" r="30" fill="#22C55E" />
      <text x="200" y="452" text-anchor="middle" fill="#CBD5E1" font-family="${SANS}" font-size="11">Answer &amp; Ack</text>
    </g>

    <text x="86" y="594" fill="#64748B" font-family="${MONO}" font-size="17">github.com/Cap-go/ringops  •  MIT License  •  Digital Shift OÜ</text>
  </svg>`;

  renderSvgToPng(svg, 1280, 640, "store/assets/github-social-preview.png", true);
}

// ============================================================================
// Reusable App Screen Inner Templates (1020x2040 iOS Screen Space)
// ============================================================================

function iosAlarmScreenContent(): string {
  return `
    <defs>
      <linearGradient id="alarmGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#450A0A" />
        <stop offset="100%" stop-color="#0B0914" />
      </linearGradient>
    </defs>
    <rect width="1020" height="2040" fill="url(#alarmGrad)" />
    <!-- Pulsing Beacon -->
    <circle cx="510" cy="540" r="240" fill="none" stroke="#EF4444" stroke-opacity="0.22" stroke-width="5" />
    <circle cx="510" cy="540" r="185" fill="none" stroke="#EF4444" stroke-opacity="0.40" stroke-width="5" />
    <circle cx="510" cy="540" r="132" fill="#EF4444" fill-opacity="0.26" />
    <g transform="translate(510 540) scale(0.45)">
      <circle cx="0" cy="-148" r="28" fill="none" stroke="#FFFFFF" stroke-width="22" />
      <path d="M 0 -132 C -68 -132 -106 -82 -106 -16 C -106 38 -124 72 -148 96 C -158 106 -151 124 -135 124 L 135 124 C 151 124 158 106 148 96 C 124 72 106 38 106 -16 C 106 -82 68 -132 0 -132 Z" fill="#FFFFFF" />
      <circle cx="0" cy="166" r="32" fill="#FFFFFF" />
    </g>

    <rect x="345" y="810" width="330" height="58" rx="29" fill="#EF4444" />
    <text x="510" y="848" text-anchor="middle" fill="#FFFFFF" font-family="${SANS}" font-size="25" font-weight="800" letter-spacing="2.5">ON-CALL ALARM</text>

    <text x="510" y="962" text-anchor="middle" fill="#FFFFFF" font-family="${SANS}" font-size="56" font-weight="800">SEV-1: Production API</text>
    <text x="510" y="1024" text-anchor="middle" fill="#FFFFFF" font-family="${SANS}" font-size="56" font-weight="800">Outage</text>
    <text x="510" y="1096" text-anchor="middle" fill="#FCA5A5" font-family="${SANS}" font-size="32" font-weight="600">us-east-1 primary cluster</text>
    <text x="510" y="1174" text-anchor="middle" fill="#E2E8F0" font-family="${SANS}" font-size="30">HTTP 503 error rate exceeded 45% for &gt;2m</text>
    <text x="510" y="1218" text-anchor="middle" fill="#E2E8F0" font-family="${SANS}" font-size="30">on api.example.com (inc_2026_001)</text>

    <!-- Action Buttons -->
    <rect x="76" y="1560" width="868" height="122" rx="28" fill="#22C55E" />
    <text x="510" y="1633" text-anchor="middle" fill="#FFFFFF" font-family="${SANS}" font-size="36" font-weight="700">Acknowledge &amp; Silence</text>

    <rect x="76" y="1714" width="420" height="96" rx="24" fill="#1E293B" stroke="#F59E0B" stroke-opacity="0.7" stroke-width="2.5" />
    <text x="286" y="1773" text-anchor="middle" fill="#FBBF24" font-family="${SANS}" font-size="30" font-weight="700">Snooze 5m</text>

    <rect x="524" y="1714" width="420" height="96" rx="24" fill="#1E293B" stroke="#64748B" stroke-width="2.5" />
    <text x="734" y="1773" text-anchor="middle" fill="#F8FAFC" font-family="${SANS}" font-size="30" font-weight="700">Speak TTS</text>
  `;
}

function iosIncomingCallContent(): string {
  return `
    <defs>
      <linearGradient id="callGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#0D1729" />
        <stop offset="100%" stop-color="#060911" />
      </linearGradient>
    </defs>
    <rect width="1020" height="2040" fill="url(#callGrad)" />

    <text x="510" y="250" text-anchor="middle" fill="#F59E0B" font-family="${SANS}" font-size="25" font-weight="800" letter-spacing="3.5">INCOMING ON-CALL PAGE</text>

    <circle cx="510" cy="590" r="240" fill="none" stroke="#F59E0B" stroke-opacity="0.20" stroke-width="5" />
    <circle cx="510" cy="590" r="182" fill="none" stroke="#F59E0B" stroke-opacity="0.45" stroke-width="5" />
    <circle cx="510" cy="590" r="132" fill="#EF4444" fill-opacity="0.24" />
    <path d="M466 558 C466 546 476 538 488 538 L499 538 L507 567 L490 578 C497 596 510 609 528 616 L539 599 L568 607 L568 618 C568 630 560 640 548 640 C503 640 466 603 466 558 Z" fill="#FFFFFF" />

    <text x="510" y="920" text-anchor="middle" fill="#FFFFFF" font-family="${SANS}" font-size="64" font-weight="800">Alertmanager Primary</text>
    <text x="510" y="994" text-anchor="middle" fill="#F59E0B" font-family="${SANS}" font-size="38" font-weight="700">PagerDuty SEV-1 Escalation</text>
    <text x="510" y="1078" text-anchor="middle" fill="#CBD5E1" font-family="${SANS}" font-size="30">Primary PostgreSQL cluster connection pool</text>
    <text x="510" y="1122" text-anchor="middle" fill="#CBD5E1" font-family="${SANS}" font-size="30">exhausted (99.4%). Immediate response required.</text>

    <rect x="260" y="1200" width="500" height="62" rx="31" fill="#141E33" stroke="#334155" stroke-width="2" />
    <text x="510" y="1240" text-anchor="middle" fill="#94A3B8" font-family="${MONO}" font-size="24">TTS Readout + ack_url Active</text>

    <!-- Decline / Answer Circles -->
    <circle cx="290" cy="1660" r="96" fill="#EF4444" />
    <path d="M242 1656 C268 1638 312 1638 338 1656 L332 1676 L312 1672 L308 1660 C296 1656 284 1656 272 1660 L268 1672 L248 1676 Z" fill="#FFFFFF" />
    <text x="290" y="1808" text-anchor="middle" fill="#E2E8F0" font-family="${SANS}" font-size="28" font-weight="600">Decline / Snooze</text>

    <circle cx="730" cy="1660" r="96" fill="#22C55E" />
    <path d="M700 1636 C700 1628 706 1622 714 1622 L722 1622 L727 1642 L716 1649 C721 1661 729 1669 741 1674 L748 1663 L768 1668 L768 1676 C768 1684 762 1690 754 1690 C724 1690 700 1666 700 1636 Z" fill="#FFFFFF" />
    <text x="730" y="1808" text-anchor="middle" fill="#E2E8F0" font-family="${SANS}" font-size="28" font-weight="600">Answer &amp; Ack</text>
  `;
}

function iosTabBar(activeIndex: number): string {
  const tabs = ["Alerts", "Endpoints", "Readiness", "Settings"];
  const items = tabs
    .map((label, idx) => {
      const cx = 128 + idx * 255;
      const active = idx === activeIndex;
      const col = active ? "#EF4444" : "#94A3B8";
      return `
        <circle cx="${cx}" cy="1918" r="14" fill="${col}" fill-opacity="${active ? "1" : "0.55"}" />
        <text x="${cx}" y="1968" text-anchor="middle" fill="${col}" font-family="${SANS}" font-size="22" font-weight="${active ? "700" : "500"}">${label}</text>
      `;
    })
    .join("");
  return `
    <rect x="0" y="1868" width="1020" height="172" fill="#0F172A" fill-opacity="0.96" />
    <line x1="0" y1="1868" x2="1020" y2="1868" stroke="#1E293B" stroke-width="2" />
    ${items}
  `;
}

function iosAlertsFeedContent(): string {
  return `
    <rect width="1020" height="2040" fill="#090D16" />
    <text x="56" y="218" fill="#FFFFFF" font-family="${SANS}" font-size="68" font-weight="800">RingOps</text>

    <!-- Simulator Card -->
    <text x="56" y="294" fill="#94A3B8" font-family="${SANS}" font-size="24" font-weight="700" letter-spacing="1">INSTANT ON-CALL SIMULATOR</text>
    <rect x="44" y="316" width="932" height="132" rx="28" fill="#141E33" />
    <rect x="68" y="340" width="430" height="84" rx="20" fill="#EF4444" />
    <text x="283" y="393" text-anchor="middle" fill="#FFFFFF" font-family="${SANS}" font-size="30" font-weight="700">Test Alarm</text>
    <rect x="522" y="340" width="430" height="84" rx="20" fill="#F59E0B" />
    <text x="737" y="393" text-anchor="middle" fill="#0B1020" font-family="${SANS}" font-size="30" font-weight="700">Test Call</text>

    <!-- Segmented Filter -->
    <rect x="44" y="482" width="932" height="68" rx="20" fill="#141E33" />
    <rect x="52" y="490" width="224" height="52" rx="16" fill="#25324D" />
    <text x="164" y="525" text-anchor="middle" fill="#FFFFFF" font-family="${SANS}" font-size="25" font-weight="700">All</text>
    <text x="392" y="525" text-anchor="middle" fill="#94A3B8" font-family="${SANS}" font-size="25" font-weight="600">Notification</text>
    <text x="622" y="525" text-anchor="middle" fill="#94A3B8" font-family="${SANS}" font-size="25" font-weight="600">Alarm</text>
    <text x="852" y="525" text-anchor="middle" fill="#94A3B8" font-family="${SANS}" font-size="25" font-weight="600">Call</text>

    <text x="56" y="608" fill="#94A3B8" font-family="${SANS}" font-size="24" font-weight="700" letter-spacing="1">INCIDENT TIMELINE (4)</text>

    <!-- Card 1 -->
    <rect x="44" y="632" width="932" height="270" rx="28" fill="#141E33" />
    <rect x="780" y="660" width="160" height="44" rx="22" fill="#EF4444" fill-opacity="0.22" />
    <text x="860" y="690" text-anchor="middle" fill="#FCA5A5" font-family="${SANS}" font-size="22" font-weight="800">ALARM</text>
    <text x="74" y="694" fill="#FFFFFF" font-family="${SANS}" font-size="34" font-weight="700">SEV-1: Production API Down</text>
    <text x="74" y="740" fill="#94A3B8" font-family="${SANS}" font-size="26">us-east-1 health check failed</text>
    <text x="74" y="794" fill="#E2E8F0" font-family="${SANS}" font-size="27">HTTP 503 error rate exceeded 45% for &gt;2m</text>
    <text x="74" y="868" fill="#64748B" font-family="${MONO}" font-size="22">12s ago   •   ID: inc_2026_001</text>

    <!-- Card 2 -->
    <rect x="44" y="926" width="932" height="270" rx="28" fill="#141E33" />
    <rect x="780" y="954" width="160" height="44" rx="22" fill="#F59E0B" fill-opacity="0.22" />
    <text x="860" y="984" text-anchor="middle" fill="#FCD34D" font-family="${SANS}" font-size="22" font-weight="800">CALL</text>
    <text x="74" y="988" fill="#FFFFFF" font-family="${SANS}" font-size="34" font-weight="700">PagerDuty Escalation</text>
    <text x="74" y="1034" fill="#94A3B8" font-family="${SANS}" font-size="26">Caller: Prod Alertmanager</text>
    <text x="74" y="1088" fill="#E2E8F0" font-family="${SANS}" font-size="27">Redis cluster memory utilization at 98.6%</text>
    <text x="74" y="1162" fill="#64748B" font-family="${MONO}" font-size="22">4m ago    •   ID: inc_2026_000</text>

    <!-- Card 3 -->
    <rect x="44" y="1220" width="932" height="270" rx="28" fill="#141E33" />
    <rect x="780" y="1248" width="160" height="44" rx="22" fill="#22C55E" fill-opacity="0.22" />
    <text x="860" y="1278" text-anchor="middle" fill="#86EFAC" font-family="${SANS}" font-size="22" font-weight="800">ACKED</text>
    <text x="74" y="1282" fill="#FFFFFF" font-family="${SANS}" font-size="34" font-weight="700">Database Replica Lag</text>
    <text x="74" y="1328" fill="#94A3B8" font-family="${SANS}" font-size="26">eu-west-1 read-replica-02</text>
    <text x="74" y="1382" fill="#E2E8F0" font-family="${SANS}" font-size="27">WAL replay caught up within threshold (180ms)</text>
    <text x="74" y="1456" fill="#64748B" font-family="${MONO}" font-size="22">28m ago   •   ID: inc_2026_998</text>

    <!-- Card 4 -->
    <rect x="44" y="1514" width="932" height="270" rx="28" fill="#141E33" />
    <rect x="740" y="1542" width="200" height="44" rx="22" fill="#3B82F6" fill-opacity="0.22" />
    <text x="840" y="1572" text-anchor="middle" fill="#93C5FD" font-family="${SANS}" font-size="22" font-weight="800">ACTIVE</text>
    <text x="74" y="1576" fill="#FFFFFF" font-family="${SANS}" font-size="34" font-weight="700">TLS Certificate Renewed</text>
    <text x="74" y="1622" fill="#94A3B8" font-family="${SANS}" font-size="26">relay.capgo.app</text>
    <text x="74" y="1676" fill="#E2E8F0" font-family="${SANS}" font-size="27">Cloudflare edge certificate active for 90d</text>
    <text x="74" y="1750" fill="#64748B" font-family="${MONO}" font-size="22">1h ago    •   ID: deploy_412</text>

    ${iosTabBar(0)}
  `;
}

function iosEndpointsContent(): string {
  return `
    <rect width="1020" height="2040" fill="#090D16" />
    <text x="56" y="218" fill="#FFFFFF" font-family="${SANS}" font-size="68" font-weight="800">Endpoints</text>

    <text x="56" y="294" fill="#94A3B8" font-family="${SANS}" font-size="24" font-weight="700">DEVICE PUSH IDENTITY</text>
    <rect x="44" y="314" width="932" height="176" rx="26" fill="#141E33" />
    <text x="74" y="368" fill="#94A3B8" font-family="${SANS}" font-size="26">Device Key</text>
    <text x="946" y="368" text-anchor="end" fill="#FFFFFF" font-family="${MONO}" font-size="26">Rk8mP9xQ2vTnL4wZ7yBc</text>
    <line x1="74" y1="398" x2="946" y2="398" stroke="#1E293B" stroke-width="2" />
    <text x="74" y="446" fill="#94A3B8" font-family="${SANS}" font-size="26">Relay Server</text>
    <text x="946" y="446" text-anchor="end" fill="#CBD5E1" font-family="${SANS}" font-size="26">https://ringops-relay.capgo.app</text>

    <text x="56" y="544" fill="#94A3B8" font-family="${SANS}" font-size="24" font-weight="700">BARK V1 QUICK URL</text>
    <rect x="44" y="564" width="932" height="186" rx="26" fill="#141E33" />
    <text x="74" y="616" fill="#FCA5A5" font-family="${MONO}" font-size="24">https://ringops-relay.capgo.app/</text>
    <text x="74" y="654" fill="#FCA5A5" font-family="${MONO}" font-size="24">Rk8mP9xQ2vTnL4wZ7yBc/DB%20Down/</text>
    <text x="74" y="692" fill="#86EFAC" font-family="${MONO}" font-size="24">Timeout?mode=alarm&amp;level=critical&amp;sound=siren</text>

    <text x="56" y="804" fill="#94A3B8" font-family="${SANS}" font-size="24" font-weight="700">BARK V2 + RINGOPS CURL</text>
    <rect x="44" y="824" width="932" height="404" rx="26" fill="#141E33" />
    <g font-family="${MONO}" font-size="22">
      <text x="74" y="878" fill="#94A3B8">curl -X POST "https://ringops-relay.capgo.app/push" \</text>
      <text x="74" y="916" fill="#94A3B8">  -H "Content-Type: application/json" -d '{</text>
      <text x="96" y="954" fill="#E2E8F0">"device_key": "Rk8mP9xQ2vTnL4wZ7yBc",</text>
      <text x="96" y="992" fill="#FCA5A5">"title": "SEV-1: Production API Down",</text>
      <text x="96" y="1030" fill="#E2E8F0">"body": "Primary PostgreSQL unreachable",</text>
      <text x="96" y="1068" fill="#FCD34D">"mode": "alarm",  "level": "critical",</text>
      <text x="96" y="1106" fill="#86EFAC">"sound": "siren",  "volume": "10",  "tts": "1"</text>
      <text x="74" y="1144" fill="#94A3B8">}'</text>
      <rect x="74" y="1166" width="320" height="42" rx="14" fill="#EF4444" fill-opacity="0.22" />
      <text x="234" y="1194" text-anchor="middle" fill="#FCA5A5" font-family="${SANS}" font-size="23" font-weight="700">Copy cURL Command</text>
    </g>

    <text x="56" y="1282" fill="#94A3B8" font-family="${SANS}" font-size="24" font-weight="700">QUICK SHARE QR CODE</text>
    <rect x="44" y="1302" width="932" height="516" rx="26" fill="#141E33" />
    ${renderQrSvg(310, 1360, 400)}

    ${iosTabBar(1)}
  `;
}

function iosReadinessContent(): string {
  const checks = [
    { title: "Push Notifications", desc: "Authorized to receive push alerts", badge: "READY" },
    { title: "Time-Sensitive Delivery", desc: "Breaks through Focus & scheduled summaries", badge: "READY" },
    { title: "Critical Alerts Entitlement", desc: "Authorized — bypasses hardware Silent switch", badge: "READY" },
    { title: "iOS 26+ AlarmKit Alarms", desc: "Authorized — system alarm ringthrough active", badge: "iOS 26+" },
  ];
  const checkRows = checks
    .map((c, idx) => {
      const y = 314 + idx * 144;
      return `
        <rect x="44" y="${y}" width="932" height="126" rx="24" fill="#141E33" />
        <circle cx="96" cy="${y + 63}" r="24" fill="#22C55E" fill-opacity="0.22" />
        <path d="M84 ${y + 63} L93 ${y + 72} L109 ${y + 54}" fill="none" stroke="#22C55E" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" />
        <text x="142" y="${y + 54}" fill="#FFFFFF" font-family="${SANS}" font-size="31" font-weight="700">${esc(c.title)}</text>
        <text x="142" y="${y + 92}" fill="#94A3B8" font-family="${SANS}" font-size="24">${esc(c.desc)}</text>
        <rect x="816" y="${y + 42}" width="130" height="42" rx="21" fill="#22C55E" fill-opacity="0.18" />
        <text x="881" y="${y + 70}" text-anchor="middle" fill="#86EFAC" font-family="${SANS}" font-size="20" font-weight="800">${c.badge}</text>
      `;
    })
    .join("");

  const sounds = ["siren.caf", "alarm_urgent.caf", "ringtone_classic.caf", "ringtone_modern.caf", "pager_beep.caf", "chime.caf"];
  const soundRows = sounds
    .map((s, idx) => {
      const y = 964 + idx * 110;
      return `
        <rect x="44" y="${y}" width="932" height="94" rx="20" fill="#141E33" />
        <circle cx="94" cy="${y + 47}" r="18" fill="#22C55E" fill-opacity="0.22" />
        <text x="134" y="${y + 56}" fill="#FFFFFF" font-family="${MONO}" font-size="27">${s}</text>
        <circle cx="920" cy="${y + 47}" r="24" fill="#EF4444" fill-opacity="0.25" />
        <polygon points="914,${y + 36} 934,${y + 47} 914,${y + 58}" fill="#FCA5A5" />
      `;
    })
    .join("");

  return `
    <rect width="1020" height="2040" fill="#090D16" />
    <text x="56" y="218" fill="#FFFFFF" font-family="${SANS}" font-size="68" font-weight="800">Readiness</text>
    <text x="56" y="294" fill="#94A3B8" font-family="${SANS}" font-size="24" font-weight="700">PERMISSION &amp; BYPASS CHECKLIST</text>
    ${checkRows}
    <text x="56" y="942" fill="#94A3B8" font-family="${SANS}" font-size="24" font-weight="700">BUNDLED .CAF RINGTONE TESTER</text>
    ${soundRows}
    ${iosTabBar(2)}
  `;
}

// ============================================================================
// App Store iPhone Screenshots (1290x2796 RGB)
// ============================================================================

function renderIosPhoneScreenshot(opts: {
  outPath: string;
  badge: string;
  headline: string;
  subhead: string;
  screenContent: string;
  uid: string;
}): void {
  const { outPath, badge, headline, subhead, screenContent, uid } = opts;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1290" height="2796" viewBox="0 0 1290 2796">
    <defs>
      <linearGradient id="bg_${uid}" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#070B16" />
        <stop offset="55%" stop-color="#0E172E" />
        <stop offset="100%" stop-color="#191021" />
      </linearGradient>
      <radialGradient id="glow_${uid}" cx="50%" cy="18%" r="55%">
        <stop offset="0%" stop-color="#EF4444" stop-opacity="0.22" />
        <stop offset="100%" stop-color="#EF4444" stop-opacity="0" />
      </radialGradient>
      <clipPath id="screenClip_${uid}">
        <rect x="0" y="0" width="1020" height="2040" rx="116" />
      </clipPath>
    </defs>

    <rect width="1290" height="2796" fill="url(#bg_${uid})" />
    <rect width="1290" height="2796" fill="url(#glow_${uid})" />

    <!-- Top Marketing Header -->
    <rect x="445" y="110" width="400" height="54" rx="27" fill="#EF4444" fill-opacity="0.18" stroke="#EF4444" stroke-opacity="0.5" stroke-width="2" />
    <text x="645" y="146" text-anchor="middle" fill="#FCA5A5" font-family="${SANS}" font-size="24" font-weight="800" letter-spacing="2.2">${esc(badge)}</text>

    <text x="645" y="264" text-anchor="middle" fill="#F8FAFC" font-family="${SANS}" font-size="68" font-weight="800" letter-spacing="-1">${esc(headline)}</text>
    <text x="645" y="336" text-anchor="middle" fill="#94A3B8" font-family="${SANS}" font-size="34" font-weight="500">${esc(subhead)}</text>

    <!-- Titanium iPhone Frame -->
    <g transform="translate(135 430)">
      <rect x="-18" y="-18" width="1056" height="2076" rx="134" fill="#1E293B" stroke="#475569" stroke-width="5" />
      <rect x="-6" y="-6" width="1032" height="2052" rx="122" fill="#04070E" />

      <g clip-path="url(#screenClip_${uid})">
        ${screenContent}

        <!-- iOS Status Bar & Dynamic Island -->
        <text x="114" y="76" fill="#F8FAFC" font-family="${SANS}" font-size="30" font-weight="700">9:41</text>
        <rect x="380" y="34" width="260" height="68" rx="34" fill="#000000" />
        <rect x="860" y="54" width="54" height="26" rx="6" fill="none" stroke="#F8FAFC" stroke-width="3" />
        <rect x="864" y="58" width="42" height="18" rx="3" fill="#22C55E" />
        <rect x="916" y="61" width="5" height="12" rx="2" fill="#F8FAFC" />

        <!-- Home Indicator -->
        <rect x="360" y="2002" width="300" height="11" rx="5.5" fill="#F8FAFC" fill-opacity="0.7" />
      </g>
    </g>

    <text x="645" y="2666" text-anchor="middle" fill="#64748B" font-family="${MONO}" font-size="26">RingOps  •  MIT Open Source  •  app.capgo.ringops</text>
  </svg>`;

  renderSvgToPng(svg, 1290, 2796, outPath, true);
}

// ============================================================================
// App Store iPad 13" Screenshots (2048x2732 RGB)
// ============================================================================

function generateIpadScreenshots(): void {
  // Shot 1: Split Incident Feed + Active Alarm
  const svg1 = `<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="2732" viewBox="0 0 2048 2732">
    <defs>
      <linearGradient id="ipadBg1" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#070B16" />
        <stop offset="100%" stop-color="#191021" />
      </linearGradient>
      <clipPath id="ipadClip1">
        <rect x="0" y="0" width="1800" height="2060" rx="54" />
      </clipPath>
    </defs>
    <rect width="2048" height="2732" fill="url(#ipadBg1)" />
    <rect x="764" y="96" width="520" height="58" rx="29" fill="#EF4444" fill-opacity="0.18" stroke="#EF4444" stroke-opacity="0.5" stroke-width="2" />
    <text x="1024" y="134" text-anchor="middle" fill="#FCA5A5" font-family="${SANS}" font-size="26" font-weight="800" letter-spacing="2">IPAD COMMAND CONSOLE</text>
    <text x="1024" y="256" text-anchor="middle" fill="#F8FAFC" font-family="${SANS}" font-size="82" font-weight="800">Immediate On-Call Escalation</text>
    <text x="1024" y="330" text-anchor="middle" fill="#94A3B8" font-family="${SANS}" font-size="38">Live Incident Feed + Full-Screen AlarmKit Ringthrough on iPadOS</text>

    <g transform="translate(124 430)">
      <rect x="-20" y="-20" width="1840" height="2100" rx="74" fill="#1E293B" stroke="#475569" stroke-width="6" />
      <g clip-path="url(#ipadClip1)">
        <rect width="1800" height="2060" fill="#090D16" />
        <!-- Left Pane: Alerts Feed scaled cleanly -->
        <g transform="translate(0 0) scale(0.88 1.01)">
          ${iosAlertsFeedContent()}
        </g>
        <!-- Divider -->
        <line x1="900" y1="0" x2="900" y2="2060" stroke="#334155" stroke-width="3" />
        <!-- Right Pane: Alarm Overlay -->
        <g transform="translate(900 0) scale(0.883 1.01)">
          ${iosAlarmScreenContent()}
        </g>
      </g>
    </g>
    <text x="1024" y="2638" text-anchor="middle" fill="#64748B" font-family="${MONO}" font-size="28">RingOps for iPhone &amp; iPad  •  Bark v1/v2 Compatible</text>
  </svg>`;
  renderSvgToPng(svg1, 2048, 2732, "store/screenshots/ios-ipad/01-ipad-alarm-overview.png", true);

  // Shot 2: Split Endpoints + Readiness
  const svg2 = `<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="2732" viewBox="0 0 2048 2732">
    <defs>
      <linearGradient id="ipadBg2" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#070B16" />
        <stop offset="100%" stop-color="#0F1B33" />
      </linearGradient>
      <clipPath id="ipadClip2">
        <rect x="0" y="0" width="1800" height="2060" rx="54" />
      </clipPath>
    </defs>
    <rect width="2048" height="2732" fill="url(#ipadBg2)" />
    <rect x="754" y="96" width="540" height="58" rx="29" fill="#22C55E" fill-opacity="0.18" stroke="#22C55E" stroke-opacity="0.5" stroke-width="2" />
    <text x="1024" y="134" text-anchor="middle" fill="#86EFAC" font-family="${SANS}" font-size="26" font-weight="800" letter-spacing="2">WEBHOOKS &amp; DIAGNOSTICS</text>
    <text x="1024" y="256" text-anchor="middle" fill="#F8FAFC" font-family="${SANS}" font-size="82" font-weight="800">Bark API &amp; iOS 26+ AlarmKit</text>
    <text x="1024" y="330" text-anchor="middle" fill="#94A3B8" font-family="${SANS}" font-size="38">Instant cURL Snippets, QR Codes, AES Decryption &amp; Sound Tester</text>

    <g transform="translate(124 430)">
      <rect x="-20" y="-20" width="1840" height="2100" rx="74" fill="#1E293B" stroke="#475569" stroke-width="6" />
      <g clip-path="url(#ipadClip2)">
        <rect width="1800" height="2060" fill="#090D16" />
        <g transform="translate(0 0) scale(0.88 1.01)">
          ${iosEndpointsContent()}
        </g>
        <line x1="900" y1="0" x2="900" y2="2060" stroke="#334155" stroke-width="3" />
        <g transform="translate(900 0) scale(0.883 1.01)">
          ${iosReadinessContent()}
        </g>
      </g>
    </g>
    <text x="1024" y="2638" text-anchor="middle" fill="#64748B" font-family="${MONO}" font-size="28">RingOps  •  Cloudflare Workers + Bun SQLite + APNs</text>
  </svg>`;
  renderSvgToPng(svg2, 2048, 2732, "store/screenshots/ios-ipad/02-ipad-endpoints-readiness.png", true);
}

// ============================================================================
// Google Play Android Phone Screenshots (1080x1920 RGB)
// ============================================================================

function renderAndroidScreenshot(opts: {
  outPath: string;
  badge: string;
  headline: string;
  subhead: string;
  screenSvg: string;
  uid: string;
}): void {
  const { outPath, badge, headline, subhead, screenSvg, uid } = opts;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1080 1920">
    <defs>
      <linearGradient id="abg_${uid}" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#070B16" />
        <stop offset="55%" stop-color="#0E172E" />
        <stop offset="100%" stop-color="#191021" />
      </linearGradient>
      <clipPath id="aclip_${uid}">
        <rect x="0" y="0" width="740" height="1480" rx="58" />
      </clipPath>
    </defs>

    <rect width="1080" height="1920" fill="url(#abg_${uid})" />
    <rect x="330" y="62" width="420" height="44" rx="22" fill="#EF4444" fill-opacity="0.18" stroke="#EF4444" stroke-opacity="0.5" stroke-width="2" />
    <text x="540" y="91" text-anchor="middle" fill="#FCA5A5" font-family="${SANS}" font-size="20" font-weight="800" letter-spacing="2">${esc(badge)}</text>

    <text x="540" y="172" text-anchor="middle" fill="#F8FAFC" font-family="${SANS}" font-size="52" font-weight="800" letter-spacing="-0.8">${esc(headline)}</text>
    <text x="540" y="222" text-anchor="middle" fill="#94A3B8" font-family="${SANS}" font-size="26">${esc(subhead)}</text>

    <!-- Pixel-style Android Bezel (uniform 1:1 740x1480 screen) -->
    <g transform="translate(170 282)">
      <rect x="-14" y="-14" width="768" height="1508" rx="70" fill="#1E293B" stroke="#475569" stroke-width="4" />
      <g clip-path="url(#aclip_${uid})">
        <g transform="scale(0.72549)">
          ${screenSvg}
        </g>
        <!-- Android Status Bar & Punch-Hole Camera -->
        <text x="44" y="42" fill="#F8FAFC" font-family="${SANS}" font-size="21" font-weight="700">09:41</text>
        <circle cx="370" cy="34" r="13" fill="#000000" />
        <rect x="652" y="26" width="38" height="17" rx="4" fill="none" stroke="#F8FAFC" stroke-width="2" />
        <rect x="656" y="30" width="28" height="9" rx="2" fill="#22C55E" />
        <!-- Gesture Pill -->
        <rect x="275" y="1454" width="190" height="7" rx="3.5" fill="#F8FAFC" fill-opacity="0.7" />
      </g>
    </g>

    <text x="540" y="1852" text-anchor="middle" fill="#64748B" font-family="${MONO}" font-size="21">Android  •  USAGE_ALARM + CallStyle + Optional SSE</text>
  </svg>`;

  renderSvgToPng(svg, 1080, 1920, outPath, true);
}

function androidReadinessScreenSvg(): string {
  const checks = [
    { title: "Post Notifications (Android 13+)", desc: "Granted — alerts can be posted" },
    { title: "Full-Screen Intent (Lock Screen)", desc: "Enabled — calls & alarms wake lock screen" },
    { title: "Do Not Disturb Bypass", desc: "Granted — alarm/call channels bypass DND" },
    { title: "Battery Optimization Exemption", desc: "Unrestricted — background service protected" },
  ];
  const cards = checks
    .map((c, idx) => {
      const y = 290 + idx * 170;
      return `
        <rect x="44" y="${y}" width="932" height="146" rx="24" fill="#141E33" />
        <circle cx="98" cy="${y + 73}" r="24" fill="#22C55E" fill-opacity="0.22" />
        <path d="M86 ${y + 73} L95 ${y + 82} L111 ${y + 64}" fill="none" stroke="#22C55E" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" />
        <text x="144" y="${y + 64}" fill="#FFFFFF" font-family="${SANS}" font-size="32" font-weight="700">${esc(c.title)}</text>
        <text x="144" y="${y + 106}" fill="#94A3B8" font-family="${SANS}" font-size="25">${esc(c.desc)}</text>
      `;
    })
    .join("");

  return `
    <rect width="1020" height="2040" fill="#0B1020" />
    <rect x="0" y="0" width="1020" height="220" fill="#141E33" />
    <text x="56" y="176" fill="#FFFFFF" font-family="${SANS}" font-size="58" font-weight="800">Readiness</text>
    ${cards}

    <rect x="44" y="1000" width="932" height="254" rx="26" fill="#141E33" />
    <text x="76" y="1062" fill="#FFFFFF" font-family="${SANS}" font-size="32" font-weight="700">Push Transport &amp; De-Googled Stream</text>
    <text x="76" y="1114" fill="#86EFAC" font-family="${MONO}" font-size="25">SSE Stream: Active (/stream/Rk8mP9xQ2vTnL4wZ7yBc)</text>
    <text x="76" y="1158" fill="#94A3B8" font-family="${SANS}" font-size="25">Works on GrapheneOS / LineageOS without Firebase</text>
    <rect x="76" y="1182" width="868" height="50" rx="25" fill="#EF4444" />
    <text x="510" y="1215" text-anchor="middle" fill="#FFFFFF" font-family="${SANS}" font-size="24" font-weight="700">Ping &amp; Register Device</text>

    <rect x="44" y="1300" width="932" height="130" rx="22" fill="#141E33" />
    <text x="76" y="1376" fill="#FFFFFF" font-family="${MONO}" font-size="29">siren.wav  •  AudioAttributes.USAGE_ALARM</text>
    <rect x="44" y="1450" width="932" height="130" rx="22" fill="#141E33" />
    <text x="76" y="1526" fill="#FFFFFF" font-family="${MONO}" font-size="29">ringtone_classic.wav  •  DND Bypass ON</text>
    ${iosTabBar(2)}
  `;
}

// ============================================================================
// Main Execution
// ============================================================================

console.log("Generating RingOps brand assets & App Store / Play Store screenshots...");
const masterUri = loadMasterLogoDataUri();

generateAppIcons();
generateFeatureGraphic(masterUri);
generateGitHubSocialPreview(masterUri);

// iOS iPhone 6.7"/6.9" Screenshots (1290x2796)
renderIosPhoneScreenshot({
  outPath: "store/screenshots/ios/01-alarm-bypass.png",
  badge: "ALARM BYPASS",
  headline: "Wake Up Through Silent & DND",
  subhead: "iOS 26+ AlarmKit & Critical Alerts cut through Sleep Focus",
  screenContent: iosAlarmScreenContent(),
  uid: "ios1",
});
renderIosPhoneScreenshot({
  outPath: "store/screenshots/ios/02-incoming-call.png",
  badge: "INCOMING-CALL UI",
  headline: "Full-Screen Call Escalation",
  subhead: "30s looping ringtones, TTS incident readout & instant Ack",
  screenContent: iosIncomingCallContent(),
  uid: "ios2",
});
renderIosPhoneScreenshot({
  outPath: "store/screenshots/ios/03-alerts-feed.png",
  badge: "INCIDENT TIMELINE",
  headline: "Every Page In One Timeline",
  subhead: "Filter alarms, calls & notifications with swipe-to-acknowledge",
  screenContent: iosAlertsFeedContent(),
  uid: "ios3",
});
renderIosPhoneScreenshot({
  outPath: "store/screenshots/ios/04-endpoints-bark.png",
  badge: "BARK V1/V2 COMPATIBLE",
  headline: "100% Bark API Compatible",
  subhead: "Drop-in GET/POST URLs, batch device_keys, QR & cURL builder",
  screenContent: iosEndpointsContent(),
  uid: "ios4",
});
renderIosPhoneScreenshot({
  outPath: "store/screenshots/ios/05-readiness-alarmkit.png",
  badge: "READINESS DIAGNOSTICS",
  headline: "Verified Delivery Readiness",
  subhead: "Check AlarmKit, Time-Sensitive, Critical Alerts & .caf tones",
  screenContent: iosReadinessContent(),
  uid: "ios5",
});

// iPad 13" Screenshots (2048x2732)
generateIpadScreenshots();

// Android Google Play Screenshots (1080x1920)
renderAndroidScreenshot({
  outPath: "store/screenshots/android/01-alarm-bypass.png",
  badge: "USAGE_ALARM + WAKE LOCK",
  headline: "Rings Even On Silent & DND",
  subhead: "Alarm stream playback with lock-screen full-screen intent",
  screenSvg: iosAlarmScreenContent(),
  uid: "and1",
});
renderAndroidScreenshot({
  outPath: "store/screenshots/android/02-incoming-call.png",
  badge: "CALLSTYLE ESCALATION",
  headline: "Lock-Screen Call UI & TTS",
  subhead: "Answer triggers ack_url webhook and speaks incident aloud",
  screenSvg: iosIncomingCallContent(),
  uid: "and2",
});
renderAndroidScreenshot({
  outPath: "store/screenshots/android/03-alerts-feed.png",
  badge: "MATERIAL 3 TIMELINE",
  headline: "Unified On-Call Feed",
  subhead: "Simulate alarms/calls locally or track live incident acks",
  screenSvg: iosAlertsFeedContent(),
  uid: "and3",
});
renderAndroidScreenshot({
  outPath: "store/screenshots/android/04-endpoints-webhooks.png",
  badge: "BARK & WEBHOOKS",
  headline: "Drop-In URLs & Webhooks",
  subhead: "Copy v1 push URLs or JSON cURL with AES-CBC / GCM encryption",
  screenSvg: iosEndpointsContent(),
  uid: "and4",
});
renderAndroidScreenshot({
  outPath: "store/screenshots/android/05-readiness-degoogled.png",
  badge: "SELF-HOSTED & DE-GOOGLED",
  headline: "FCM Or Self-Hosted SSE",
  subhead: "Interactive readiness checklist + optional persistent SSE stream",
  screenSvg: androidReadinessScreenSvg(),
  uid: "and5",
});

console.log("Generated all brand icons, banners, and 12 store screenshots cleanly.");
