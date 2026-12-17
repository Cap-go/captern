#!/usr/bin/env bun
/**
 * App Store Connect metadata validator & submission helper for Captern.
 *
 * Validates store/app-store.md character/byte constraints and AppIcon-1024.png.
 * Pass --dry-run (default if ASC credentials are unset) to run local validation only.
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "../..");
const STORE_MD = resolve(ROOT, "store/app-store.md");
const ICON_PATH = resolve(ROOT, "ios/RingOps/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png");
const LOGO_MASTER = resolve(ROOT, "store/assets/logo-master.png");
const PLAY_ICON = resolve(ROOT, "store/assets/play-store-icon.png");
const PLAY_FEATURE = resolve(ROOT, "store/assets/play-store-feature-graphic.png");
const GITHUB_SOCIAL = resolve(ROOT, "store/assets/github-social-preview.png");

const IOS_SCREENSHOTS = [
  "store/screenshots/ios/01-alarm-bypass.png",
  "store/screenshots/ios/02-incoming-call.png",
  "store/screenshots/ios/03-alerts-feed.png",
  "store/screenshots/ios/04-endpoints-bark.png",
  "store/screenshots/ios/05-readiness-alarmkit.png",
];
const IPAD_SCREENSHOTS = [
  "store/screenshots/ios-ipad/01-ipad-alarm-overview.png",
  "store/screenshots/ios-ipad/02-ipad-endpoints-readiness.png",
];
const ANDROID_SCREENSHOTS = [
  "store/screenshots/android/01-alarm-bypass.png",
  "store/screenshots/android/02-incoming-call.png",
  "store/screenshots/android/03-alerts-feed.png",
  "store/screenshots/android/04-endpoints-webhooks.png",
  "store/screenshots/android/05-readiness-degoogled.png",
];

interface ParsedMetadata {
  name: string;
  subtitle: string;
  promotionalText: string;
  keywords: string;
  description: string;
  whatsNew: string;
}

function extractSection(markdown: string, heading: string): string {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`### ${escaped}[^\\n]*\\n\`\`\`\\n([\\s\\S]*?)\\n\`\`\``, "m");
  const match = markdown.match(regex);
  if (!match) {
    throw new Error(`Missing code-fenced section "### ${heading}" in store/app-store.md`);
  }
  return match[1].trim();
}

function readPngDimensions(path: string): { width: number; height: number; colorType: number } {
  const buf = readFileSync(path);
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < sig.length; i++) {
    if (buf[i] !== sig[i]) {
      throw new Error(`Invalid PNG signature in ${path}`);
    }
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const colorType = buf[25];
  return { width, height, colorType };
}

function parseAndValidate(): ParsedMetadata {
  const md = readFileSync(STORE_MD, "utf8");
  const meta: ParsedMetadata = {
    name: extractSection(md, "App Name"),
    subtitle: extractSection(md, "Subtitle"),
    promotionalText: extractSection(md, "Promotional Text"),
    keywords: extractSection(md, "Keywords"),
    description: extractSection(md, "Description"),
    whatsNew: extractSection(md, "What's New"),
  };

  const errors: string[] = [];

  if (meta.name.length === 0 || meta.name.length > 30) {
    errors.push(`App Name must be 1..30 chars (got ${meta.name.length}: "${meta.name}")`);
  }
  if (meta.subtitle.length === 0 || meta.subtitle.length > 30) {
    errors.push(`Subtitle must be 1..30 chars (got ${meta.subtitle.length}: "${meta.subtitle}")`);
  }
  if (meta.promotionalText.length > 170) {
    errors.push(`Promotional Text must be <= 170 chars (got ${meta.promotionalText.length})`);
  }
  const keywordBytes = Buffer.byteLength(meta.keywords, "utf8");
  if (keywordBytes === 0 || keywordBytes > 100) {
    errors.push(`Keywords must be 1..100 UTF-8 bytes (got ${keywordBytes})`);
  }
  if (meta.description.length > 4000 || meta.description.length < 50) {
    errors.push(`Description must be 50..4000 chars (got ${meta.description.length})`);
  }

  const requiredImages: Array<{ path: string; w: number; h: number; requireNoAlpha: boolean; label: string }> = [
    { path: ICON_PATH, w: 1024, h: 1024, requireNoAlpha: true, label: "iOS AppIcon" },
    { path: LOGO_MASTER, w: 1024, h: 1024, requireNoAlpha: true, label: "Master Logo" },
    { path: PLAY_ICON, w: 512, h: 512, requireNoAlpha: true, label: "Play Store Icon" },
    { path: PLAY_FEATURE, w: 1024, h: 500, requireNoAlpha: true, label: "Play Store Feature Graphic" },
    { path: GITHUB_SOCIAL, w: 1280, h: 640, requireNoAlpha: true, label: "GitHub Social Preview" },
    ...IOS_SCREENSHOTS.map((rel) => ({
      path: resolve(ROOT, rel),
      w: 1290,
      h: 2796,
      requireNoAlpha: true,
      label: rel,
    })),
    ...IPAD_SCREENSHOTS.map((rel) => ({
      path: resolve(ROOT, rel),
      w: 2048,
      h: 2732,
      requireNoAlpha: true,
      label: rel,
    })),
    ...ANDROID_SCREENSHOTS.map((rel) => ({
      path: resolve(ROOT, rel),
      w: 1080,
      h: 1920,
      requireNoAlpha: true,
      label: rel,
    })),
  ];

  for (const spec of requiredImages) {
    if (!existsSync(spec.path)) {
      errors.push(`Missing required asset: ${spec.path} (run "bun run scripts/generate-store-assets.ts")`);
      continue;
    }
    const png = readPngDimensions(spec.path);
    if (png.width !== spec.w || png.height !== spec.h) {
      errors.push(`${spec.label} must be ${spec.w}x${spec.h} (got ${png.width}x${png.height})`);
    }
    if (spec.requireNoAlpha && png.colorType !== 2) {
      errors.push(`${spec.label} must have no alpha channel (colorType 2 RGB, got ${png.colorType})`);
    }
  }

  if (errors.length > 0) {
    for (const err of errors) {
      console.error(`ERROR: ${err}`);
    }
    process.exit(1);
  }

  console.log("Captern App Store Connect & Play Store Metadata Validation Passed:");
  console.log(`  - Name (${meta.name.length}/30 chars): ${meta.name}`);
  console.log(`  - Subtitle (${meta.subtitle.length}/30 chars): ${meta.subtitle}`);
  console.log(`  - Keywords (${keywordBytes}/100 bytes): ${meta.keywords}`);
  console.log(`  - Promotional Text (${meta.promotionalText.length}/170 chars)`);
  console.log(`  - Description (${meta.description.length}/4000 chars)`);
  console.log(`  - Icons & Banners: iOS (1024x1024), Play Icon (512x512), Feature (1024x500), GitHub (1280x640)`);
  console.log(`  - Screenshots verified: ${IOS_SCREENSHOTS.length} iPhone (1290x2796), ${IPAD_SCREENSHOTS.length} iPad (2048x2732), ${ANDROID_SCREENSHOTS.length} Android (1080x1920)`);

  return meta;
}

function base64Url(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

async function generateAscJwt(issuerId: string, keyId: string, pem: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }));
  const payload = base64Url(
    JSON.stringify({
      iss: issuerId,
      iat: now,
      exp: now + 1200,
      aud: "appstoreconnect-v1",
    }),
  );
  const signingInput = `${header}.${payload}`;
  const cleanPem = pem
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, "")
    .replace(/-----END [A-Z0-9 ]+-----/g, "")
    .replace(/\s+/g, "");
  const keyBytes = Uint8Array.from(Buffer.from(cleanPem, "base64"));
  const key = await crypto.subtle.importKey(
    "pkcs8",
    keyBytes,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${base64Url(new Uint8Array(sig))}`;
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const meta = parseAndValidate();

  const issuerId = process.env.ASC_ISSUER_ID;
  const keyId = process.env.ASC_KEY_ID;
  const appId = process.env.ASC_APP_ID;
  const privateKeyPem =
    process.env.ASC_PRIVATE_KEY ??
    (process.env.ASC_PRIVATE_KEY_PATH && existsSync(process.env.ASC_PRIVATE_KEY_PATH)
      ? readFileSync(process.env.ASC_PRIVATE_KEY_PATH, "utf8")
      : undefined);

  if (dryRun || !issuerId || !keyId || !appId || !privateKeyPem) {
    console.log(
      dryRun
        ? "Dry run complete. Skipping App Store Connect API network calls."
        : "ASC_ISSUER_ID / ASC_KEY_ID / ASC_APP_ID / ASC_PRIVATE_KEY not set; dry validation complete.",
    );
    return;
  }

  const jwt = await generateAscJwt(issuerId, keyId, privateKeyPem);
  const res = await fetch(`https://api.appstoreconnect.apple.com/v1/apps/${appId}/appStoreVersions`, {
    headers: { Authorization: `Bearer ${jwt}` },
  });
  if (!res.ok) {
    throw new Error(`App Store Connect API returned ${res.status}: ${await res.text()}`);
  }
  const versions = (await res.json()) as { data: Array<{ id: string; attributes: { versionString: string } }> };
  console.log(
    `Connected to App Store Connect API for app ${appId} (${versions.data.length} version(s) found). Ready to apply "${meta.name}".`,
  );
}

await main();
