package app.capgo.ringops.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

/**
 * Neutral surfaces, a near-black ink for controls (near-white in dark mode), and red kept
 * for open incidents and the alarm state. Mirrors the iOS app's Theme.swift.
 */
object RingOpsColors {
    val InkLight = Color(0xFF121724)
    val InkDark = Color(0xFFF0F2F7)
    private val AlarmLight = Color(0xFFC4302B)
    private val AlarmDark = Color(0xFFF05C54)
    private val OkLight = Color(0xFF1E7F3A)
    private val OkDark = Color(0xFF30D158)
    private val WarningLight = Color(0xFFB25E00)
    private val WarningDark = Color(0xFFFF9F0A)

    fun alarm(dark: Boolean) = if (dark) AlarmDark else AlarmLight
    fun ok(dark: Boolean) = if (dark) OkDark else OkLight
    fun warning(dark: Boolean) = if (dark) WarningDark else WarningLight
}

private val LightColors = lightColorScheme(
    primary = RingOpsColors.InkLight,
    onPrimary = Color.White,
    primaryContainer = Color(0xFFE6E8EE),
    onPrimaryContainer = RingOpsColors.InkLight,
    secondary = Color(0xFF4A5060),
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFE6E8EE),
    onSecondaryContainer = RingOpsColors.InkLight,
    tertiary = Color(0xFF4A5060),
    error = RingOpsColors.alarm(false),
    onError = Color.White,
    background = Color(0xFFF6F7F9),
    onBackground = RingOpsColors.InkLight,
    surface = Color(0xFFF6F7F9),
    onSurface = RingOpsColors.InkLight,
    surfaceVariant = Color(0xFFE6E8EE),
    onSurfaceVariant = Color(0xFF5A6070),
    surfaceContainerLowest = Color.White,
    surfaceContainerLow = Color.White,
    surfaceContainer = Color(0xFFEEF0F3),
    surfaceContainerHigh = Color(0xFFE9EBEF),
    surfaceContainerHighest = Color(0xFFE3E5EA),
    outline = Color(0xFF8A90A0),
    outlineVariant = Color(0xFFD5D8DF)
)

private val DarkColors = darkColorScheme(
    primary = RingOpsColors.InkDark,
    onPrimary = RingOpsColors.InkLight,
    primaryContainer = Color(0xFF2A2F3A),
    onPrimaryContainer = RingOpsColors.InkDark,
    secondary = Color(0xFFB8BDC9),
    onSecondary = RingOpsColors.InkLight,
    secondaryContainer = Color(0xFF2A2F3A),
    onSecondaryContainer = RingOpsColors.InkDark,
    tertiary = Color(0xFFB8BDC9),
    error = RingOpsColors.alarm(true),
    onError = RingOpsColors.InkLight,
    background = Color(0xFF0B0E14),
    onBackground = RingOpsColors.InkDark,
    surface = Color(0xFF0B0E14),
    onSurface = RingOpsColors.InkDark,
    surfaceVariant = Color(0xFF232733),
    onSurfaceVariant = Color(0xFFA3A9B7),
    surfaceContainerLowest = Color(0xFF07090D),
    surfaceContainerLow = Color(0xFF151922),
    surfaceContainer = Color(0xFF191D26),
    surfaceContainerHigh = Color(0xFF20242E),
    surfaceContainerHighest = Color(0xFF282C37),
    outline = Color(0xFF6B7180),
    outlineVariant = Color(0xFF2E3340)
)

@Composable
fun RingOpsTheme(darkTheme: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = if (darkTheme) DarkColors else LightColors, content = content)
}

/** True when the current theme is dark, read from the color scheme. */
@Composable
fun isDark(): Boolean = MaterialTheme.colorScheme.background == DarkColors.background
