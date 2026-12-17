package app.capgo.ringops.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

/**
 * Ocean surfaces, blue controls by day and gold at night, and red kept
 * for open incidents and the alarm state. Mirrors the iOS app's Theme.swift.
 */
object RingOpsColors {
    val InkLight = Color(0xFF0B1B30)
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
    primary = Color(0xFF123583),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFDFEAFF),
    onPrimaryContainer = RingOpsColors.InkLight,
    secondary = Color(0xFF4A5060),
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFDFEAFF),
    onSecondaryContainer = RingOpsColors.InkLight,
    tertiary = Color(0xFF4A5060),
    error = RingOpsColors.alarm(false),
    onError = Color.White,
    background = Color(0xFFF2F6FF),
    onBackground = RingOpsColors.InkLight,
    surface = Color(0xFFF2F6FF),
    onSurface = RingOpsColors.InkLight,
    surfaceVariant = Color(0xFFDFEAFF),
    onSurfaceVariant = Color(0xFF46566D),
    surfaceContainerLowest = Color.White,
    surfaceContainerLow = Color.White,
    surfaceContainer = Color(0xFFEEF0F3),
    surfaceContainerHigh = Color(0xFFE9EBEF),
    surfaceContainerHighest = Color(0xFFE3E5EA),
    outline = Color(0xFF8A90A0),
    outlineVariant = Color(0xFFD5D8DF)
)

private val DarkColors = darkColorScheme(
    primary = Color(0xFFFFCE87),
    onPrimary = RingOpsColors.InkLight,
    primaryContainer = Color(0xFF183A75),
    onPrimaryContainer = RingOpsColors.InkDark,
    secondary = Color(0xFFB8BDC9),
    onSecondary = RingOpsColors.InkLight,
    secondaryContainer = Color(0xFF183A75),
    onSecondaryContainer = RingOpsColors.InkDark,
    tertiary = Color(0xFFB8BDC9),
    error = RingOpsColors.alarm(true),
    onError = RingOpsColors.InkLight,
    background = Color(0xFF061637),
    onBackground = RingOpsColors.InkDark,
    surface = Color(0xFF061637),
    onSurface = RingOpsColors.InkDark,
    surfaceVariant = Color(0xFF132E5A),
    onSurfaceVariant = Color(0xFFAFBED3),
    surfaceContainerLowest = Color(0xFF07090D),
    surfaceContainerLow = Color(0xFF0A2149),
    surfaceContainer = Color(0xFF102958),
    surfaceContainerHigh = Color(0xFF193665),
    surfaceContainerHighest = Color(0xFF214479),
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
