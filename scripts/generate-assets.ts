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

import { mkdirSync, writeFileSync } from "node:fs";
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

function encodePng(
  width: number,
  height: number,
  rgba: Uint8Array,
  includeAlpha: boolean,
): Uint8Array {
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

  const out = new Uint8Array(
    signature.length + ihdrChunk.length + idatChunk.length + iendChunk.length,
  );
  let offset = 0;
  for (const part of [signature, ihdrChunk, idatChunk, iendChunk]) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

// ============================================================================
// Vector / SDF Rasterizer for Captern Emblem & Feature Graphic
// ============================================================================

type Rgba = [number, number, number, number];

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function blendPixel(
  buf: Float32Array,
  width: number,
  height: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  a: number,
): void {
  if (x < 0 || x >= width || y < 0 || y >= height || a <= 0) return;
  const idx = (y * width + x) * 4;
  const sa = clamp01(a);
  const da = buf[idx + 3];
  const outA = sa + da * (1 - sa);
  if (outA <= 1e-6) return;
  buf[idx] = (r * sa + buf[idx] * da * (1 - sa)) / outA;
  buf[idx + 1] = (g * sa + buf[idx + 1] * da * (1 - sa)) / outA;
  buf[idx + 2] = (b * sa + buf[idx + 2] * da * (1 - sa)) / outA;
  buf[idx + 3] = outA;
}

function sdCircle(px: number, py: number, cx: number, cy: number, r: number): number {
  return Math.hypot(px - cx, py - cy) - r;
}

function sdRing(px: number, py: number, cx: number, cy: number, r: number, thickness: number): number {
  return Math.abs(Math.hypot(px - cx, py - cy) - r) - thickness * 0.5;
}

function sdRoundedBox(
  px: number,
  py: number,
  cx: number,
  cy: number,
  hw: number,
  hh: number,
  radius: number,
): number {
  const dx = Math.abs(px - cx) - hw + radius;
  const dy = Math.abs(py - cy) - hh + radius;
  const qx = Math.max(dx, 0);
  const qy = Math.max(dy, 0);
  return Math.hypot(qx, qy) + Math.min(Math.max(dx, dy), 0) - radius;
}

function sdSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  radius: number,
): number {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const denom = bax * bax + bay * bay;
  const h = denom > 0 ? clamp01((pax * bax + pay * bay) / denom) : 0;
  return Math.hypot(pax - bax * h, pay - bay * h) - radius;
}

/**
 * Signed distance to the Captern bell silhouette centered around (0, 0) in normalized space.
 */
function sdBell(nx: number, ny: number, scale: number): number {
  const x = nx / scale;
  const y = ny / scale;

  // Top handle loop
  const handle = sdRing(x, y, 0, -0.30, 0.068, 0.036);

  // Bell dome (upper hemisphere)
  const dome = sdCircle(x, y, 0, -0.075, 0.215);

  // Bell body: gently flared trapezoid from y=-0.08 to y=+0.15
  let bodyDist = 1e9;
  if (y >= -0.085 && y <= 0.165) {
    const t = clamp01((y + 0.085) / 0.25);
    const halfW = mix(0.215, 0.285, t * t * 0.7 + t * 0.3);
    const dx = Math.abs(x) - halfW;
    const dy = Math.max(-0.085 - y, y - 0.165);
    bodyDist = Math.max(dx, dy);
  } else {
    const clampedY = Math.max(-0.085, Math.min(0.165, y));
    const t = clamp01((clampedY + 0.085) / 0.25);
    const halfW = mix(0.215, 0.285, t * t * 0.7 + t * 0.3);
    const dx = Math.max(Math.abs(x) - halfW, 0);
    const dy = y < -0.085 ? -0.085 - y : y - 0.165;
    bodyDist = Math.hypot(dx, dy);
  }

  // Bottom lip / skirt bar
  const lip = sdRoundedBox(x, y, 0, 0.168, 0.315, 0.042, 0.04);

  // Clapper ball at bottom (separated by subtle gap)
  const clapper = sdCircle(x, y, 0, 0.278, 0.072);

  return Math.min(handle, dome, bodyDist, lip, clapper) * scale;
}

/**
 * Signed distance to symmetric side alert signal arcs around the bell.
 */
function sdSignalArcs(nx: number, ny: number, scale: number): number {
  const x = Math.abs(nx) / scale;
  const y = ny / scale + 0.03;
  const angle = Math.atan2(y, x);
  // Keep arcs in [-38deg, +38deg] cone on left and right sides
  const maxAngle = 0.66;
  const r1 = 0.39;
  const r2 = 0.51;
  const stroke = 0.044;

  const arcDist = (r: number) => {
    if (Math.abs(angle) <= maxAngle) {
      return Math.abs(Math.hypot(x, y) - r) - stroke * 0.5;
    }
    const edgeAngle = angle > 0 ? maxAngle : -maxAngle;
    const ex = Math.cos(edgeAngle) * r;
    const ey = Math.sin(edgeAngle) * r;
    return Math.hypot(x - ex, y - ey) - stroke * 0.5;
  };

  return Math.min(arcDist(r1), arcDist(r2)) * scale;
}

interface IconRenderOptions {
  size: number;
  mask: "square" | "rounded" | "circle" | "transparent";
  drawBackground: boolean;
  monochrome: boolean;
  emblemScale: number;
}

function renderIconRGBA(opts: IconRenderOptions): Uint8Array {
  const { size, mask, drawBackground, monochrome, emblemScale } = opts;
  const out = new Uint8Array(size * size * 4);
  const aa = 1.5 / size;

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      // Normalized coords in [-0.5, 0.5]
      const nx = (px + 0.5) / size - 0.5;
      const ny = (py + 0.5) / size - 0.5;
      const distCenter = Math.hypot(nx, ny);

      // Compute outer alpha mask
      let maskAlpha = 1;
      if (mask === "circle") {
        const d = distCenter - 0.48;
        maskAlpha = 1 - smoothstep(-aa, aa, d);
      } else if (mask === "rounded") {
        const d = sdRoundedBox(nx, ny, 0, 0, 0.46, 0.46, 0.105);
        maskAlpha = 1 - smoothstep(-aa, aa, d);
      }
      if (maskAlpha <= 0.001) continue;

      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      if (drawBackground) {
        // Obsidian-navy radial gradient (#141E33 center -> #0B1020 edge)
        const radT = clamp01(distCenter / 0.65);
        r = mix(22, 11, radT);
        g = mix(32, 16, radT);
        b = mix(56, 32, radT);
        a = 1;

        // Subtle crimson atmospheric halo behind emblem
        const glow = Math.exp(-Math.pow(distCenter / (0.38 * emblemScale), 2)) * 0.24;
        r = mix(r, 239, glow);
        g = mix(g, 68, glow);
        b = mix(b, 68, glow);
      }

      if (!monochrome) {
        // Vivid crimson accent ring
        const ringDist = sdRing(nx, ny, 0, 0, 0.365 * emblemScale, 0.042 * emblemScale);
        const ringAlpha = 1 - smoothstep(-aa, aa, ringDist);
        if (ringAlpha > 0) {
          const ringR = 239;
          const ringG = 68;
          const ringB = 68;
          if (drawBackground) {
            r = mix(r, ringR, ringAlpha);
            g = mix(g, ringG, ringAlpha);
            b = mix(b, ringB, ringAlpha);
          } else {
            const outA = ringAlpha + a * (1 - ringAlpha);
            r = (ringR * ringAlpha + r * a * (1 - ringAlpha)) / outA;
            g = (ringG * ringAlpha + g * a * (1 - ringAlpha)) / outA;
            b = (ringB * ringAlpha + b * a * (1 - ringAlpha)) / outA;
            a = outA;
          }
        }

        // Coral-crimson side signal arcs
        const arcsDist = sdSignalArcs(nx, ny, 0.56 * emblemScale);
        const arcsAlpha = 1 - smoothstep(-aa, aa, arcsDist);
        if (arcsAlpha > 0) {
          const ar = 248;
          const ag = 113;
          const ab = 113;
          if (drawBackground) {
            r = mix(r, ar, arcsAlpha * 0.92);
            g = mix(g, ag, arcsAlpha * 0.92);
            b = mix(b, ab, arcsAlpha * 0.92);
          } else {
            const sa = arcsAlpha * 0.92;
            const outA = sa + a * (1 - sa);
            r = (ar * sa + r * a * (1 - sa)) / outA;
            g = (ag * sa + g * a * (1 - sa)) / outA;
            b = (ab * sa + b * a * (1 - sa)) / outA;
            a = outA;
          }
        }
      } else {
        // Monochrome: crisp white outer ring + arcs + bell
        const ringDist = sdRing(nx, ny, 0, 0, 0.365 * emblemScale, 0.036 * emblemScale);
        const arcsDist = sdSignalArcs(nx, ny, 0.56 * emblemScale);
        const combAlpha = 1 - smoothstep(-aa, aa, Math.min(ringDist, arcsDist));
        if (combAlpha > 0) {
          const outA = combAlpha + a * (1 - combAlpha);
          r = (255 * combAlpha + r * a * (1 - combAlpha)) / outA;
          g = (255 * combAlpha + g * a * (1 - combAlpha)) / outA;
          b = (255 * combAlpha + b * a * (1 - combAlpha)) / outA;
          a = outA;
        }
      }

      // Crisp white on-call bell in center
      const bellDist = sdBell(nx, ny, 0.62 * emblemScale);
      const bellAlpha = 1 - smoothstep(-aa, aa, bellDist);
      if (bellAlpha > 0) {
        if (drawBackground) {
          r = mix(r, 255, bellAlpha);
          g = mix(g, 255, bellAlpha);
          b = mix(b, 255, bellAlpha);
        } else {
          const outA = bellAlpha + a * (1 - bellAlpha);
          r = (255 * bellAlpha + r * a * (1 - bellAlpha)) / outA;
          g = (255 * bellAlpha + g * a * (1 - bellAlpha)) / outA;
          b = (255 * bellAlpha + b * a * (1 - bellAlpha)) / outA;
          a = outA;
        }
      }

      const finalA = a * maskAlpha;
      const idx = (py * size + px) * 4;
      out[idx] = Math.round(r);
      out[idx + 1] = Math.round(g);
      out[idx + 2] = Math.round(b);
      out[idx + 3] = Math.round(clamp01(finalA) * 255);
    }
  }

  return out;
}

// ============================================================================
// Play Store Feature Graphic (1024x500 RGB)
// ============================================================================

// Clean 5x7 bitmap font for feature graphic banner text
const FONT_5X7: Record<string, string[]> = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01110"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  "&": ["01100", "10010", "10100", "01000", "10101", "10010", "01101"],
  "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
};

function drawBitmapText(
  fbuf: Float32Array,
  width: number,
  height: number,
  text: string,
  startX: number,
  startY: number,
  pixelScale: number,
  spacing: number,
  color: [number, number, number],
  alpha = 1,
): void {
  let cursorX = startX;
  for (const ch of text) {
    const glyph = FONT_5X7[ch] ?? FONT_5X7[" "];
    for (let gy = 0; gy < 7; gy++) {
      for (let gx = 0; gx < 5; gx++) {
        if (glyph[gy][gx] === "1") {
          for (let sy = 0; sy < pixelScale; sy++) {
            for (let sx = 0; sx < pixelScale; sx++) {
              const px = Math.round(cursorX + gx * pixelScale + sx);
              const py = Math.round(startY + gy * pixelScale + sy);
              blendPixel(fbuf, width, height, px, py, color[0], color[1], color[2], alpha);
            }
          }
        }
      }
    }
    cursorX += 5 * pixelScale + spacing;
  }
}

function renderFeatureGraphic(): Uint8Array {
  const width = 1024;
  const height = 500;
  const fbuf = new Float32Array(width * height * 4);

  // Backdrop gradient + radar concentric circles + crimson glow
  const emblemCx = 215;
  const emblemCy = 250;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const hx = x / width;
      const hy = y / height;
      let r = mix(11, 20, hx * 0.7 + hy * 0.3);
      let g = mix(16, 30, hx * 0.7 + hy * 0.3);
      let b = mix(32, 54, hx * 0.7 + hy * 0.3);

      // Subtle radar glow around emblem
      const d = Math.hypot(x - emblemCx, y - emblemCy);
      const glow = Math.exp(-Math.pow(d / 180, 2)) * 0.25;
      r = mix(r, 239, glow);
      g = mix(g, 68, glow);
      b = mix(b, 68, glow);

      // Faint concentric radar grid rings
      for (const ringR of [150, 230, 310, 410]) {
        const rd = Math.abs(d - ringR);
        if (rd < 1.2) {
          const lineA = (1 - rd / 1.2) * 0.14;
          r = mix(r, 148, lineA);
          g = mix(g, 163, lineA);
          b = mix(b, 184, lineA);
        }
      }

      // Subtle vertical grid accents on right
      if (x > 360 && x % 48 === 0) {
        r = mix(r, 56, 0.08);
        g = mix(g, 189, 0.08);
        b = mix(b, 248, 0.08);
      }

      fbuf[idx] = r;
      fbuf[idx + 1] = g;
      fbuf[idx + 2] = b;
      fbuf[idx + 3] = 1;
    }
  }

  // Stamp the Captern emblem centered at (215, 250)
  const emblemSize = 256;
  const emblem = renderIconRGBA({
    size: emblemSize,
    mask: "rounded",
    drawBackground: true,
    monochrome: false,
    emblemScale: 1.0,
  });
  const ox = emblemCx - emblemSize / 2;
  const oy = emblemCy - emblemSize / 2;
  for (let y = 0; y < emblemSize; y++) {
    for (let x = 0; x < emblemSize; x++) {
      const si = (y * emblemSize + x) * 4;
      const a = emblem[si + 3] / 255;
      if (a > 0) {
        blendPixel(
          fbuf,
          width,
          height,
          ox + x,
          oy + y,
          emblem[si],
          emblem[si + 1],
          emblem[si + 2],
          a,
        );
      }
    }
  }

  // Geometric waveform bars along bottom-right
  const barCount = 26;
  const barStartX = 405;
  const barGap = 21;
  const barBaseY = 408;
  for (let i = 0; i < barCount; i++) {
    const bx = barStartX + i * barGap;
    const wave =
      Math.abs(Math.sin(i * 0.55) * 0.65 + Math.cos(i * 1.1) * 0.35) * 46 + 10;
    const isHot = i % 5 === 2 || i % 7 === 3;
    const col: [number, number, number] = isHot ? [239, 68, 68] : [59, 130, 246];
    for (let dy = -Math.round(wave / 2); dy <= Math.round(wave / 2); dy++) {
      for (let dx = 0; dx < 10; dx++) {
        blendPixel(
          fbuf,
          width,
          height,
          bx + dx,
          barBaseY + dy,
          col[0],
          col[1],
          col[2],
          isHot ? 0.92 : 0.55,
        );
      }
    }
  }

  // Crisp title & subtitle text
  drawBitmapText(fbuf, width, height, "CAPTERN", 402, 135, 13, 14, [248, 250, 252], 1);
  drawBitmapText(
    fbuf,
    width,
    height,
    "ON-CALL ALARM & PUSH",
    405,
    265,
    4,
    5,
    [248, 113, 113],
    0.95,
  );

  // Convert float buffer to RGB-ready RGBA Uint8Array
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = Math.round(Math.max(0, Math.min(255, fbuf[i * 4])));
    rgba[i * 4 + 1] = Math.round(Math.max(0, Math.min(255, fbuf[i * 4 + 1])));
    rgba[i * 4 + 2] = Math.round(Math.max(0, Math.min(255, fbuf[i * 4 + 2])));
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

// ============================================================================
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
    } else if (cycleT >= 0.30 && cycleT < 0.52) {
      active = true;
      localT = cycleT - 0.30;
    } else if (cycleT >= 0.60 && cycleT < 0.82) {
      active = true;
      localT = cycleT - 0.60;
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
  const starts = [0.0, 0.16, 0.32, 0.48, 0.70, 1.50, 1.66, 1.82, 1.98, 2.20];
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
  const beeps = [0.0, 0.14, 0.28, 0.42, 0.90, 1.04, 1.18, 1.32];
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
  writeFileEnsureDir(
    "ios/RingOps/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png",
    encodePng(1024, 1024, icon1024, false),
  );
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
    // Background layer (obsidian radial)
    const bg = renderIconRGBA({
      size: d.adaptiveSize,
      mask: "square",
      drawBackground: true,
      monochrome: false,
      emblemScale: 0.001, // effectively only background radial gradient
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
    writeFileEnsureDir(
      `${dir}/ic_launcher_round.png`,
      encodePng(d.legacySize, d.legacySize, round, true),
    );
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
  writeFileEnsureDir(
    "android/app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml",
    adaptiveXml,
  );

  const statusBarXml = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFFFF"
        android:pathData="M12,2C10.9,2 10,2.9 10,4V4.29C7.03,5.17 5,7.9 5,11V16L3,18V19H21V18L19,16V11C19,7.9 16.97,5.17 14,4.29V4C14,2.9 13.1,2 12,2ZM10,20C10,21.1 10.9,22 12,22C13.1,22 14,21.1 14,20H10Z" />
</vector>
`;
  writeFileEnsureDir("android/app/src/main/res/drawable/ic_stat_ringops.xml", statusBarXml);
}

function generateStoreGraphics(): void {
  const playIcon = renderIconRGBA({
    size: 512,
    mask: "square",
    drawBackground: true,
    monochrome: false,
    emblemScale: 1.0,
  });
  writeFileEnsureDir("store/assets/play-store-icon.png", encodePng(512, 512, playIcon, false));

  const feature = renderFeatureGraphic();
  writeFileEnsureDir(
    "store/assets/play-store-feature-graphic.png",
    encodePng(1024, 500, feature, false),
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
generateIosIcons();
generateAndroidIcons();
generateStoreGraphics();
generateAudioAssets();
console.log("Done generating all Captern assets.");
