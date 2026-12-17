#!/usr/bin/env bun
/**
 * Procedural Asset Generator for Captern (zero external dependencies).
 *
 * Generates:
 *  - iOS AppIcon 1024x1024 (RGB, no alpha) + Asset Catalog JSON
 *  - Android launcher mipmap densities (mdpi..xxxhdpi) + adaptive layers + v26 XML + status bar vector
 *  - Google Play Store 512x512 icon + 1024x500 feature graphic
 *  - 6 synthesized 44.1kHz mono 16-bit PCM alert sounds exported as both .caf (iOS) and .wav (Android)
 */

import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { deflateSync } from "node:zlib";

const ROOT = resolve(import.meta.dir, "..");
const SAMPLE_RATE = 44100;

// ============================================================================
// Pure TypeScript PNG Encoder (Color Type 2 RGB & Color Type 6 RGBA)
// ============================================================================

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc, false);
  return chunk;
}

function encodePng(width: number, height: number, rgba: Uint8Array, includeAlpha: boolean): Uint8Array {
  const channels = includeAlpha ? 4 : 3;
  const colorType = includeAlpha ? 6 : 2;
  const stride = 1 + width * channels;
  const raw = new Uint8Array(stride * height);

  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter type None
    for (let x = 0; x < width; x++) {
      const srcIdx = (y * width + x) * 4;
      const dstIdx = rowStart + 1 + x * channels;
      if (includeAlpha) {
        raw[dstIdx] = rgba[srcIdx];
        raw[dstIdx + 1] = rgba[srcIdx + 1];
        raw[dstIdx + 2] = rgba[srcIdx + 2];
        raw[dstIdx + 3] = rgba[srcIdx + 3];
      } else {
        // Composite over dark obsidian background #0B1020 if alpha < 255
        const a = rgba[srcIdx + 3] / 255;
        const inv = 1 - a;
        raw[dstIdx] = Math.round(rgba[srcIdx] * a + 11 * inv);
        raw[dstIdx + 1] = Math.round(rgba[srcIdx + 1] * a + 16 * inv);
        raw[dstIdx + 2] = Math.round(rgba[srcIdx + 2] * a + 32 * inv);
      }
    }
  }

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = colorType;
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const idatData = new Uint8Array(deflateSync(raw, { level: 9 }));

  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrChunk = makePngChunk("IHDR", ihdr);
  const idatChunk = makePngChunk("IDAT", idatData);
  const iendChunk = makePngChunk("IEND", new Uint8Array(0));

  const out = new Uint8Array(signature.length + ihdrChunk.length + idatChunk.length + iendChunk.length);
  let offset = 0;
  for (const part of [signature, ihdrChunk, idatChunk, iendChunk]) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

// ============================================================================
// Lighthouse icon generator
// ============================================================================

interface IconRenderOptions {
  size: number;
  mask: "square" | "rounded" | "circle" | "transparent";
  drawBackground: boolean;
  monochrome: boolean;
  emblemScale: number;
}

// One 32-unit pixel grid drives native vectors, web art and raster icons.
const ivory = "#fff5df",
  gold = "#ffbf2f";
const blocks: [string, number, number, number, number][] = [
  [gold, 6, 2, 1, 3],
  [gold, 5, 3, 3, 1],
  [ivory, 15, 1, 2, 1],
  [ivory, 14, 2, 4, 1],
  [ivory, 13, 3, 6, 1],
  [ivory, 12, 4, 8, 2],
  [ivory, 13, 6, 1, 4],
  [ivory, 18, 6, 1, 4],
  [gold, 15, 7, 2, 2],
  [ivory, 12, 10, 8, 1],
  [ivory, 13, 11, 6, 5],
  [ivory, 12, 16, 8, 6],
  ["#99512a", 9, 23, 14, 2],
  ["#99512a", 8, 24, 16, 1],
  ["#89b744", 10, 22, 12, 1],
  ...[9, 13, 17, 21].map((x) => ["#89b744", x, 23, 2, 1] as [string, number, number, number, number]),
  ["#169aff", 3, 25, 26, 1],
  [gold, 12, 27, 8, 1],
  [gold, 14, 30, 4, 1],
];

function generateMarks() {
  const paths = blocks.map(([color, x, y, w, h]) => ({ color, d: `M${x} ${y}h${w}v${h}h-${w}Z` }));
  const art = paths.map(({ color, d }) => `<path fill="${color}" d="${d}"/>`).join("\n");
  const mark = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 32 32">${art}</svg>\n`;
  const wordmark = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 460 128" width="460" height="128"><rect width="460" height="128" rx="20" fill="#061a42"/><g transform="translate(16 8) scale(3.5)">${art}</g><text x="146" y="90" font-family="Helvetica Neue,Arial,sans-serif" font-size="76" font-weight="bold" letter-spacing="-3" fill="white">Captern</text></svg>\n`;
  for (const dir of ["website/public/images", "store/assets"]) {
    writeFileEnsureDir(dir + "/logo.svg", mark);
    writeFileEnsureDir(dir + "/logo-wordmark.svg", wordmark);
  }
  for (const name of ["mark", "lighthouse-mark"])
    writeFileEnsureDir("website/public/images/" + name + ".svg", mark);
  writeFileEnsureDir("ios/RingOps/Assets.xcassets/BrandMark.imageset/mark.svg", mark);
  const vector = (
    mono: boolean,
  ) => `<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="${mono ? 24 : 128}dp" android:height="${mono ? 24 : 128}dp" android:viewportWidth="32" android:viewportHeight="32">
${paths.map(({ color, d }) => `    <path android:fillColor="${mono ? "#ffffff" : color}" android:pathData="${d}"/>`).join("\n")}
</vector>\n`;
  writeFileEnsureDir("android/app/src/main/res/drawable/brand_mark.xml", vector(false));
  writeFileEnsureDir("android/app/src/main/res/drawable/ic_stat_ringops.xml", vector(true));
}

function renderIconRGBA({
  size,
  mask,
  drawBackground,
  monochrome,
  emblemScale,
}: IconRenderOptions): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const scale = (size * 0.75 * emblemScale) / 32;
  const edge = (u: number) => Math.round(size / 2 + (u - 16) * scale);
  if (drawBackground) {
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const dx = Math.abs((x + 0.5) / size - 0.5),
          dy = Math.abs((y + 0.5) / size - 0.5);
        if (mask === "circle" && Math.hypot(dx, dy) > 0.5) continue;
        if (mask === "rounded" && Math.hypot(Math.max(0, dx - 0.28), Math.max(0, dy - 0.28)) > 0.22) continue;
        const t = (1 - y / size) ** 2;
        out.set([2 + 6 * t, 15 + 42 * t, 43 + 89 * t, 255], 4 * (y * size + x));
      }
  }
  if (emblemScale > 0)
    for (const [color, x, y, w, h] of blocks) {
      const rgb = monochrome ? 0xffffff : parseInt(color.slice(1), 16);
      const pixel = [rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255];
      for (let j = edge(y); j < edge(y + h); j++)
        for (let i = edge(x); i < edge(x + w); i++) out.set(pixel, 4 * (j * size + i));
    }
  return out;
}
// Synthesized Alert Audio (44.1kHz Mono 16-bit PCM -> .wav & .caf)
// ============================================================================

function envelopeFade(samples: Int16Array, fadeSamples = 440): void {
  const n = Math.min(fadeSamples, Math.floor(samples.length / 4));
  for (let i = 0; i < n; i++) {
    const g = i / n;
    samples[i] = Math.round(samples[i] * g);
    samples[samples.length - 1 - i] = Math.round(samples[samples.length - 1 - i] * g);
  }
}

function toInt16(floatSamples: Float64Array): Int16Array {
  const out = new Int16Array(floatSamples.length);
  for (let i = 0; i < floatSamples.length; i++) {
    const s = Math.max(-1, Math.min(1, floatSamples[i]));
    out[i] = Math.round(s * 28000); // ~ -1.3 dBFS headroom, zero clipping
  }
  envelopeFade(out);
  return out;
}

function synthSiren(): Int16Array {
  const duration = 3.0;
  const len = Math.floor(SAMPLE_RATE * duration);
  const buf = new Float64Array(len);
  let phase1 = 0;
  let phase2 = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE;
    const sweep = 0.5 - 0.5 * Math.cos(2 * Math.PI * (t / 1.5));
    const f1 = 620 + sweep * 560; // 620 Hz -> 1180 Hz
    const f2 = f1 * 1.5;
    phase1 += (2 * Math.PI * f1) / SAMPLE_RATE;
    phase2 += (2 * Math.PI * f2) / SAMPLE_RATE;
    const raw = 0.65 * Math.sin(phase1) + 0.25 * Math.sin(phase2) + 0.1 * Math.sin(phase1 * 2);
    buf[i] = raw * 0.9;
  }
  return toInt16(buf);
}

function synthAlarmUrgent(): Int16Array {
  const duration = 2.4;
  const len = Math.floor(SAMPLE_RATE * duration);
  const buf = new Float64Array(len);
  // 3 urgent pulses per 1.2s cycle
  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE;
    const cycleT = t % 1.2;
    let active = false;
    let localT = 0;
    const pulseDur = 0.22;
    if (cycleT < 0.22) {
      active = true;
      localT = cycleT;
    } else if (cycleT >= 0.3 && cycleT < 0.52) {
      active = true;
      localT = cycleT - 0.3;
    } else if (cycleT >= 0.6 && cycleT < 0.82) {
      active = true;
      localT = cycleT - 0.6;
    }
    if (active) {
      const env = Math.min(1, localT / 0.012) * Math.min(1, (pulseDur - localT) / 0.015);
      const s =
        0.55 * Math.sin(2 * Math.PI * 880 * t) +
        0.35 * Math.sin(2 * Math.PI * 1318.5 * t) +
        0.15 * Math.sin(2 * Math.PI * 1760 * t);
      buf[i] = s * env * 0.92;
    }
  }
  return toInt16(buf);
}

function synthRingtoneClassic(): Int16Array {
  const duration = 3.5;
  const len = Math.floor(SAMPLE_RATE * duration);
  const buf = new Float64Array(len);
  // US/UK-inspired crisp double-ring cadence (0..1.4s ring, 1.4..3.5s silence)
  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_RATE;
    const ringOn = t < 0.55 || (t >= 0.72 && t < 1.35);
    if (ringOn) {
      const segStart = t < 0.55 ? 0 : 0.72;
      const segEnd = t < 0.55 ? 0.55 : 1.35;
      const lt = t - segStart;
      const env = Math.min(1, lt / 0.01) * Math.min(1, (segEnd - t) / 0.015);
      const warble = 0.5 + 0.5 * Math.sin(2 * Math.PI * 20 * t);
      const tone = 0.5 * Math.sin(2 * Math.PI * 440 * t) + 0.5 * Math.sin(2 * Math.PI * 480 * t);
      buf[i] = tone * (0.45 + 0.55 * warble) * env * 0.9;
    }
  }
  return toInt16(buf);
}

function synthRingtoneModern(): Int16Array {
  const duration = 3.2;
  const len = Math.floor(SAMPLE_RATE * duration);
  const buf = new Float64Array(len);
  // Bright 5-note marimba/synth arpeggio motif repeated twice
  const notes = [587.33, 739.99, 880.0, 1174.66, 880.0]; // D5, F#5, A5, D6, A5
  const starts = [0.0, 0.16, 0.32, 0.48, 0.7, 1.5, 1.66, 1.82, 1.98, 2.2];
  const freqs = [...notes, ...notes];
  for (let n = 0; n < starts.length; n++) {
    const startIdx = Math.floor(starts[n] * SAMPLE_RATE);
    const noteLen = Math.floor(0.38 * SAMPLE_RATE);
    const f = freqs[n];
    for (let j = 0; j < noteLen && startIdx + j < len; j++) {
      const lt = j / SAMPLE_RATE;
      const env = Math.min(1, lt / 0.008) * Math.exp(-lt * 7.5);
      const sample =
        0.72 * Math.sin(2 * Math.PI * f * lt) +
        0.22 * Math.sin(2 * Math.PI * f * 2 * lt) +
        0.08 * Math.sin(2 * Math.PI * f * 3 * lt);
      buf[startIdx + j] += sample * env * 0.75;
    }
  }
  return toInt16(buf);
}

function synthPagerBeep(): Int16Array {
  const duration = 2.0;
  const len = Math.floor(SAMPLE_RATE * duration);
  const buf = new Float64Array(len);
  const beeps = [0.0, 0.14, 0.28, 0.42, 0.9, 1.04, 1.18, 1.32];
  const beepDur = 0.085;
  for (const start of beeps) {
    const startIdx = Math.floor(start * SAMPLE_RATE);
    const beepLen = Math.floor(beepDur * SAMPLE_RATE);
    for (let j = 0; j < beepLen && startIdx + j < len; j++) {
      const lt = j / SAMPLE_RATE;
      const env = Math.min(1, lt / 0.004) * Math.min(1, (beepDur - lt) / 0.006);
      const s = 0.78 * Math.sin(2 * Math.PI * 2048 * lt) + 0.22 * Math.sin(2 * Math.PI * 4096 * lt);
      buf[startIdx + j] = s * env * 0.85;
    }
  }
  return toInt16(buf);
}

function synthChime(): Int16Array {
  const duration = 1.8;
  const len = Math.floor(SAMPLE_RATE * duration);
  const buf = new Float64Array(len);
  const hits: Array<[number, number]> = [
    [0.02, 587.33], // D5
    [0.24, 880.0], // A5
  ];
  for (const [start, freq] of hits) {
    const startIdx = Math.floor(start * SAMPLE_RATE);
    for (let j = 0; startIdx + j < len; j++) {
      const lt = j / SAMPLE_RATE;
      const env = Math.min(1, lt / 0.006) * Math.exp(-lt * 3.8);
      const s =
        0.75 * Math.sin(2 * Math.PI * freq * lt) +
        0.2 * Math.sin(2 * Math.PI * freq * 2 * lt) +
        0.05 * Math.sin(2 * Math.PI * freq * 3 * lt);
      buf[startIdx + j] += s * env * 0.72;
    }
  }
  return toInt16(buf);
}

function encodeWav(samples: Int16Array, sampleRate = SAMPLE_RATE): Uint8Array {
  const dataBytes = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // "RIFF"
  view.setUint32(4, 36 + dataBytes, true);
  bytes.set([0x57, 0x41, 0x56, 0x45], 8); // "WAVE"
  bytes.set([0x66, 0x6d, 0x74, 0x20], 12); // "fmt "
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  bytes.set([0x64, 0x61, 0x74, 0x61], 36); // "data"
  view.setUint32(40, dataBytes, true);

  for (let i = 0; i < samples.length; i++) {
    view.setInt16(44 + i * 2, samples[i], true);
  }
  return bytes;
}

/**
 * Core Audio Format (CAF v1) writer with big-endian 16-bit linear PCM ('lpcm').
 */
function encodeCaf(samples: Int16Array, sampleRate = SAMPLE_RATE): Uint8Array {
  const dataBytes = samples.length * 2;
  // Header (8) + desc header (12) + desc body (32) + data header (12) + editCount (4) + pcm
  const totalBytes = 8 + 12 + 32 + 12 + 4 + dataBytes;
  const buf = new ArrayBuffer(totalBytes);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  // CAFFileHeader
  bytes.set([0x63, 0x61, 0x66, 0x66], 0); // 'caff'
  view.setUint16(4, 1, false); // version 1
  view.setUint16(6, 0, false); // flags 0

  // 'desc' chunk
  bytes.set([0x64, 0x65, 0x73, 0x63], 8); // 'desc'
  view.setBigInt64(12, 32n, false);
  view.setFloat64(20, sampleRate, false); // mSampleRate
  bytes.set([0x6c, 0x70, 0x63, 0x6d], 28); // 'lpcm'
  view.setUint32(32, 0, false); // mFormatFlags (0 = big-endian signed int16)
  view.setUint32(36, 2, false); // mBytesPerPacket
  view.setUint32(40, 1, false); // mFramesPerPacket
  view.setUint32(44, 1, false); // mChannelsPerFrame
  view.setUint32(48, 16, false); // mBitsPerChannel

  // 'data' chunk
  bytes.set([0x64, 0x61, 0x74, 0x61], 52); // 'data'
  view.setBigInt64(56, BigInt(4 + dataBytes), false);
  view.setUint32(64, 0, false); // mEditCount

  for (let i = 0; i < samples.length; i++) {
    view.setInt16(68 + i * 2, samples[i], false); // big-endian signed int16
  }
  return bytes;
}

// ============================================================================
// File Writing Helpers & Main Execution
// ============================================================================

function writeFileEnsureDir(relPath: string, content: Uint8Array | string): void {
  const absPath = join(ROOT, relPath);
  mkdirSync(dirname(absPath), { recursive: true });
  writeFileSync(absPath, content);
}

function generateIosIcons(): void {
  const icon1024 = renderIconRGBA({
    size: 1024,
    mask: "square",
    drawBackground: true,
    monochrome: false,
    emblemScale: 1.0,
  });
  writeFileEnsureDir(
    "ios/RingOps/Assets.xcassets/Contents.json",
    JSON.stringify({ info: { author: "xcode", version: 1 } }, null, 2) + "\n",
  );
  writeFileEnsureDir(
    "ios/RingOps/Assets.xcassets/AppIcon.appiconset/Contents.json",
    JSON.stringify(
      {
        images: [
          {
            filename: "AppIcon-1024.png",
            idiom: "universal",
            platform: "ios",
            size: "1024x1024",
          },
        ],
        info: { author: "xcode", version: 1 },
      },
      null,
      2,
    ) + "\n",
  );
  const png = encodePng(1024, 1024, icon1024, false);
  writeFileEnsureDir("ios/RingOps/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png", png);
  for (const dir of ["store/assets", "website/public/images"])
    writeFileEnsureDir(dir + "/logo-master.png", png);
}

function generateAndroidIcons(): void {
  const densities: Array<{ name: string; legacySize: number; adaptiveSize: number }> = [
    { name: "mdpi", legacySize: 48, adaptiveSize: 108 },
    { name: "hdpi", legacySize: 72, adaptiveSize: 162 },
    { name: "xhdpi", legacySize: 96, adaptiveSize: 216 },
    { name: "xxhdpi", legacySize: 144, adaptiveSize: 324 },
    { name: "xxxhdpi", legacySize: 192, adaptiveSize: 432 },
  ];

  for (const d of densities) {
    const dir = `android/app/src/main/res/mipmap-${d.name}`;
    const legacy = renderIconRGBA({
      size: d.legacySize,
      mask: "rounded",
      drawBackground: true,
      monochrome: false,
      emblemScale: 1.0,
    });
    const round = renderIconRGBA({
      size: d.legacySize,
      mask: "circle",
      drawBackground: true,
      monochrome: false,
      emblemScale: 1.0,
    });
    // Background layer (midnight blue)
    const bg = renderIconRGBA({
      size: d.adaptiveSize,
      mask: "square",
      drawBackground: true,
      monochrome: false,
      emblemScale: 0,
    });
    // Foreground layer (emblem scaled to 66% safe zone)
    const fg = renderIconRGBA({
      size: d.adaptiveSize,
      mask: "transparent",
      drawBackground: false,
      monochrome: false,
      emblemScale: 0.68,
    });
    const mono = renderIconRGBA({
      size: d.adaptiveSize,
      mask: "transparent",
      drawBackground: false,
      monochrome: true,
      emblemScale: 0.68,
    });

    writeFileEnsureDir(`${dir}/ic_launcher.png`, encodePng(d.legacySize, d.legacySize, legacy, true));
    writeFileEnsureDir(`${dir}/ic_launcher_round.png`, encodePng(d.legacySize, d.legacySize, round, true));
    writeFileEnsureDir(
      `${dir}/ic_launcher_background.png`,
      encodePng(d.adaptiveSize, d.adaptiveSize, bg, false),
    );
    writeFileEnsureDir(
      `${dir}/ic_launcher_foreground.png`,
      encodePng(d.adaptiveSize, d.adaptiveSize, fg, true),
    );
    writeFileEnsureDir(
      `${dir}/ic_launcher_monochrome.png`,
      encodePng(d.adaptiveSize, d.adaptiveSize, mono, true),
    );
  }

  const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@mipmap/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome" />
</adaptive-icon>
`;
  writeFileEnsureDir("android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml", adaptiveXml);
  writeFileEnsureDir("android/app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml", adaptiveXml);
}

function generateStoreGraphics(): void {
  const playIcon = renderIconRGBA({
    size: 512,
    mask: "square",
    drawBackground: true,
    monochrome: false,
    emblemScale: 1.0,
  });
  const icon = encodePng(512, 512, playIcon, false);
  writeFileEnsureDir("store/assets/play-store-icon.png", icon);
  // Keep the relay standalone and avoid external requests from private test URLs.
  writeFileEnsureDir(
    "server/src/test-icon.ts",
    `// Generated by scripts/generate-assets.ts
export const testIcon = "data:image/png;base64,${Buffer.from(icon).toString("base64")}";
`,
  );

  // The store generator renders this landscape from the website artwork.
  copyFileSync(
    join(ROOT, "website/public/images/play-store-feature-graphic.png"),
    join(ROOT, "store/assets/play-store-feature-graphic.png"),
  );
}

function generateAudioAssets(): void {
  const tracks: Array<{ name: string; synth: () => Int16Array }> = [
    { name: "siren", synth: synthSiren },
    { name: "alarm_urgent", synth: synthAlarmUrgent },
    { name: "ringtone_classic", synth: synthRingtoneClassic },
    { name: "ringtone_modern", synth: synthRingtoneModern },
    { name: "pager_beep", synth: synthPagerBeep },
    { name: "chime", synth: synthChime },
  ];

  for (const track of tracks) {
    const pcm = track.synth();
    const wav = encodeWav(pcm);
    const caf = encodeCaf(pcm);
    writeFileEnsureDir(`android/app/src/main/res/raw/${track.name}.wav`, wav);
    writeFileEnsureDir(`ios/Resources/Sounds/${track.name}.caf`, caf);
    console.log(
      `[audio] ${track.name}: ${(pcm.length / SAMPLE_RATE).toFixed(2)}s | wav=${wav.length}B | caf=${caf.length}B`,
    );
  }
}

console.log("Generating Captern procedural icons and audio assets...");
generateMarks();
generateIosIcons();
generateAndroidIcons();
generateStoreGraphics();
if (!process.argv.includes("--icons-only")) generateAudioAssets();
console.log("Done generating all Captern assets.");
