# Captern Brand & Store Identity Guide

## 1. Naming & Positioning
- **Brand Name**: `Captern`
- **App Store / Google Play Title**: `Captern: On-Call Alarm & Push` (29 / 30 chars)
- **App Store Subtitle**: `Bark-Compatible Pager Alerts` (28 / 30 chars)
- **Short Tagline**: `Wake up for critical incidents—even on Silent or Do Not Disturb.`
- **Organization**: Digital Shift OÜ (Capgo) — MIT Open Source (`https://github.com/Cap-go/ringops`)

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
| App Store iPhone 6.7"/6.9" Screenshots (5) | `store/screenshots/ios/01..05-*.png` | `1290x2796` RGB PNG (no alpha) |
| App Store iPad 13" Screenshots (2) | `store/screenshots/ios-ipad/01..02-*.png` | `2048x2732` RGB PNG (no alpha) |
| Google Play Phone Screenshots (5) | `store/screenshots/android/01..05-*.png` | `1080x1920` RGB PNG (no alpha) |

Run `bun scripts/generate-store-assets.ts --brand-only` to refresh native icons, web marks, and store banners without regenerating screenshots or audio. Requires ImageMagick and rsvg-convert.
