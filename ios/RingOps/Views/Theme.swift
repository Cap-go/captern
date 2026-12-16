import SwiftUI
import UIKit

/// RingOps visual language: system surfaces and type, an ink-colored control tint,
/// and red reserved for live incidents and the alarm state.
enum Theme {
    /// Interactive tint. Near-black in light mode, near-white in dark mode.
    static let ink = Color(UIColor { trait in
        trait.userInterfaceStyle == .dark
            ? UIColor(red: 0.94, green: 0.95, blue: 0.97, alpha: 1)
            : UIColor(red: 0.045, green: 0.105, blue: 0.19, alpha: 1)
    })

    /// Text on top of an `ink` fill.
    static let onInk = Color(UIColor { trait in
        trait.userInterfaceStyle == .dark
            ? UIColor(red: 0.045, green: 0.105, blue: 0.19, alpha: 1)
            : .white
    })

    /// Incident red. Used for open incidents, alarm mode, and destructive emphasis.
    static let alarm = Color(UIColor { trait in
        trait.userInterfaceStyle == .dark
            ? UIColor(red: 0.94, green: 0.36, blue: 0.33, alpha: 1)
            : UIColor(red: 0.77, green: 0.19, blue: 0.17, alpha: 1)
    })

    static let ok = Color(UIColor.systemGreen)
    static let warning = Color(UIColor.systemOrange)
}

struct BeaconBanner: View {
    var body: some View {
        Color.black
            .aspectRatio(2.5, contentMode: .fit)
            .overlay {
                Image("Beacon").resizable().scaledToFill()
            }
            .overlay(alignment: .bottomLeading) {
                HStack(spacing: 8) {
                    BrandMark(size: 32)
                    Text("RingOps").font(.headline).foregroundStyle(.white)
                }
                .padding(16)
            }
            .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
    }
}

struct BrandMark: View {
    var size: CGFloat = 56

    var body: some View {
        Image("BrandMark")
            .resizable()
            .interpolation(.high)
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

/// Full-width primary action, styled like a system prominent button with the ink tint.
struct PrimaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .frame(maxWidth: .infinity, minHeight: 52)
            .foregroundStyle(Theme.onInk)
            .background(Theme.ink.opacity(isEnabled ? (configuration.isPressed ? 0.8 : 1) : 0.35))
            .clipShape(RoundedRectangle(cornerRadius: 15, style: .continuous))
    }
}

struct SecondaryButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .frame(maxWidth: .infinity, minHeight: 52)
            .foregroundStyle(Theme.ink)
            .background(Color(UIColor.secondarySystemFill).opacity(configuration.isPressed ? 0.6 : 1))
            .clipShape(RoundedRectangle(cornerRadius: 15, style: .continuous))
    }
}

extension AlertMode {
    var symbolName: String {
        switch self {
        case .alarm: return "alarm.fill"
        case .call: return "phone.fill"
        case .notification: return "bell.fill"
        }
    }

    var shortName: String {
        switch self {
        case .alarm: return "Alarm"
        case .call: return "Call"
        case .notification: return "Notification"
        }
    }
}

/// Small status pill used in lists: a colored dot plus a label.
struct StatusDot: View {
    let color: Color
    let label: String

    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(color).frame(width: 8, height: 8)
            Text(label)
        }
        .font(.footnote.weight(.medium))
        .foregroundStyle(.secondary)
    }
}
