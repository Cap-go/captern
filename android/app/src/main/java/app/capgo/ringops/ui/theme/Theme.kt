package app.capgo.ringops.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val ObsidianBg = Color(0xFF0B1020)
val ObsidianSurface = Color(0xFF141E33)
val ObsidianSurfaceVariant = Color(0xFF1E293B)
val CrimsonPrimary = Color(0xFFEF4444)
val AmberWarning = Color(0xFFF59E0B)
val EmeraldOk = Color(0xFF22C55E)
val SlateTextMuted = Color(0xFF94A3B8)

private val DarkColors = darkColorScheme(
    primary = CrimsonPrimary,
    onPrimary = Color.White,
    secondary = AmberWarning,
    onSecondary = Color.Black,
    tertiary = EmeraldOk,
    background = ObsidianBg,
    onBackground = Color(0xFFF8FAFC),
    surface = ObsidianSurface,
    onSurface = Color(0xFFF8FAFC),
    surfaceVariant = ObsidianSurfaceVariant,
    onSurfaceVariant = SlateTextMuted
)

@Composable
fun RingOpsTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = DarkColors,
        content = content
    )
}
