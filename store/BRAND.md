# Captern Brand & Store Identity Guide

## 1. Naming & Positioning
- **Brand Name**: `Captern`
- **App Store / Google Play Title**: `Captern: On-Call Alarm & Push` (29 / 30 chars)
- **App Store Subtitle**: `Bark-Compatible Pager Alerts` (28 / 30 chars)
- **Short Tagline**: `Wake up for critical incidents—even on Silent or Do Not Disturb.`
- **Organization**: Digital Shift OÜ (Capgo) — MIT Open Source (`https://github.com/Cap-go/captern`)

## 2. Color Palette
| Token | Hex | Usage |
| --- | --- | --- |
| **Midnight Navy** | `#061A42` | Primary dark background & app icon base |
| **Slate Surface** | `#141E33` | Elevated cards, panels, device bezels |
| **Beacon Crimson** | `#EF4444` | Live incidents and alarm states |
| **Lantern Gold** | `#FFBF2F` | Lantern, star and reflection |
| **Escalation Amber** | `#F59E0B` | Incoming-call mode, warning diagnostics |
| **Ack Emerald** | `#22C55E` | Acknowledge buttons, readiness pass badges |
| **Chalk White** | `#F8FAFC` | Primary headlines, lighthouse silhouette |

## 3. Typography
- **Display & UI Headings**: `Avenir Next` / SF Pro (`Bold` / `ExtraBold`, tight tracking)
- **Code & Bark Payloads**: `Menlo` / `SF Mono` monospace

## 4. Visual Asset Inventory
| Asset | Path | Dimensions / Format |
| --- | --- | --- |
| Master Icon Artwork | `store/assets/logo-master.png` | `1024x1024` RGB PNG (no alpha) |
| Vector Emblem | `store/assets/logo.svg` | 32-unit pixel grid |
| Horizontal Wordmark | `store/assets/logo-wordmark.svg` | `460x128` SVG |
| iOS App Store Icon | `ios/RingOps/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png` | `1024x1024` RGB PNG (no alpha) |
| Android Mipmaps | `android/app/src/main/res/mipmap-{mdpi..xxxhdpi}/` | Legacy, Round, Adaptive FG/BG/Monochrome |
| Google Play Icon | `store/assets/play-store-icon.png` | `512x512` RGB PNG (no alpha) |
| Google Play Feature Graphic | `store/assets/play-store-feature-graphic.png` | `1024x500` RGB PNG (no alpha) |
| GitHub Social Preview | `store/assets/github-social-preview.png` | `1280x640` RGB PNG (no alpha) |
| App Store iPhone | `store/screenshots/captern/iphone-6.9/` | `1320x2868` RGB PNG |
| App Store iPad | `store/screenshots/captern/ipad-13/` | `2064x2752` RGB PNG |
| Google Play phone | `store/screenshots/captern/play/` | `1080x1920` RGB PNG |

Run `bun scripts/store-screenshots.ts` to frame native screenshots with the Captern lighthouse. Check the toolbar crop for each source when updating captures. Validate the release files with `bun scripts/asc/prepare-submission.ts --dry-run`.

Run `bun scripts/generate-store-assets.ts --brand-only` to refresh native icons, web marks, and store banners without regenerating screenshots or audio. Requires ImageMagick and rsvg-convert.
