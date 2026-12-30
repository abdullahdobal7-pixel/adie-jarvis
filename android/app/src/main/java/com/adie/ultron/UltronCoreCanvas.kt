package com.adie.ultron

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

enum class AssistantState(val label: String, val subtitle: String) {
    IDLE("READY", "Tap core or press Talk"),
    LISTENING("LISTENING", "Speak now, ADie"),
    THINKING("THINKING...", "Thinking..."),
    SPEAKING("SPEAKING", "Tap core to stop")
}

@Composable
fun UltronCoreCanvas(
    state: AssistantState,
    audioLevel: Float,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier
) {
    val transition = rememberInfiniteTransition(label = "ultron-core")
    val spin by transition.animateFloat(
        initialValue = 0f,
        targetValue = 360f,
        animationSpec = infiniteRepeatable(
            animation = tween(
                durationMillis = when (state) {
                    AssistantState.THINKING -> 2200
                    AssistantState.SPEAKING -> 3200
                    AssistantState.LISTENING -> 4200
                    AssistantState.IDLE -> 9500
                },
                easing = LinearEasing
            ),
            repeatMode = RepeatMode.Restart
        ),
        label = "spin"
    )
    val pulse by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(
                durationMillis = if (state == AssistantState.SPEAKING) 520 else 1900,
                easing = LinearEasing
            ),
            repeatMode = RepeatMode.Reverse
        ),
        label = "pulse"
    )

    val clampedLevel = audioLevel.coerceIn(0f, 1f)

    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = modifier
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .size(286.dp)
                .clip(CircleShape)
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = onToggle
                )
        ) {
            Canvas(modifier = Modifier.size(286.dp)) {
                val cx = size.width / 2f
                val cy = size.height / 2f
                val center = Offset(cx, cy)
                val baseR = size.minDimension * 0.275f

                val scaleBoost = when (state) {
                    AssistantState.SPEAKING -> 0.03f * pulse + clampedLevel * 0.12f
                    AssistantState.LISTENING -> 0.02f * pulse + clampedLevel * 0.09f
                    AssistantState.THINKING -> 0.025f * pulse
                    AssistantState.IDLE -> 0.015f * pulse
                }
                val coreR = baseR * (1f + scaleBoost)

                // Outer radial crimson bloom
                val bloomR = baseR * when (state) {
                    AssistantState.SPEAKING -> 2.0f + clampedLevel * 0.35f
                    AssistantState.LISTENING -> 1.8f + clampedLevel * 0.25f
                    else -> 1.55f
                }
                val bloomAlpha = when (state) {
                    AssistantState.SPEAKING -> 0.42f + clampedLevel * 0.25f
                    AssistantState.LISTENING -> 0.32f + clampedLevel * 0.18f
                    AssistantState.THINKING -> 0.28f
                    AssistantState.IDLE -> 0.18f
                }
                drawCircle(
                    brush = Brush.radialGradient(
                        colors = listOf(
                            Color(0xFFFF2436).copy(alpha = bloomAlpha),
                            Color(0xFFB40C1E).copy(alpha = bloomAlpha * 0.38f),
                            Color.Transparent
                        ),
                        center = center,
                        radius = bloomR
                    ),
                    radius = bloomR,
                    center = center
                )

                // Subtle outer orbit
                drawCircle(
                    color = if (state == AssistantState.IDLE) Color.White.copy(alpha = 0.09f)
                    else Color(0xFFFF3042).copy(alpha = 0.28f),
                    radius = baseR * 1.46f,
                    center = center,
                    style = Stroke(width = 1.5f)
                )

                // Radial audio-reactive waveform bars
                val barCount = 40
                val tickBaseR = baseR * 1.24f
                for (i in 0 until barCount) {
                    val angleRad = Math.toRadians((i * (360.0 / barCount)) - 90.0)
                    val energy: Float = when (state) {
                        AssistantState.SPEAKING ->
                            ((0.14 + clampedLevel * 0.82) *
                                (0.45 + 0.55 * abs(sin(i * 0.45 + spin * 0.08)))).toFloat()
                        AssistantState.LISTENING ->
                            ((0.08 + clampedLevel * 0.72) *
                                (0.4 + 0.6 * abs(sin(i * 0.38 + spin * 0.06)))).toFloat()
                        AssistantState.THINKING -> {
                            val sweep = sin(angleRad - Math.toRadians(spin.toDouble())).coerceAtLeast(0.0)
                            (0.1 + sweep * sweep * 0.45).toFloat()
                        }
                        AssistantState.IDLE -> 0.06f
                    }
                    val len = 6f + energy * (baseR * 0.3f)
                    val cosA = cos(angleRad).toFloat()
                    val sinA = sin(angleRad).toFloat()
                    drawLine(
                        color = if (state == AssistantState.IDLE)
                            Color(0xFFFF2838).copy(alpha = 0.28f)
                        else Color(0xFFFF2E3E).copy(alpha = (0.38f + energy * 0.6f).coerceIn(0f, 1f)),
                        start = Offset(cx + cosA * tickBaseR, cy + sinA * tickBaseR),
                        end = Offset(cx + cosA * (tickBaseR + len), cy + sinA * (tickBaseR + len)),
                        strokeWidth = if (i % 5 == 0) 4f else 2.6f,
                        cap = StrokeCap.Round
                    )
                }

                // Rotating reactor arc ring
                rotate(degrees = spin, pivot = center) {
                    val arcR = baseR * 1.14f
                    val arcColor = if (state == AssistantState.IDLE)
                        Color(0xFFFF2A3C).copy(alpha = 0.5f)
                    else Color(0xFFFF3E4C).copy(alpha = 0.92f)
                    for (s in 0..2) {
                        drawArc(
                            color = arcColor,
                            startAngle = s * 120f + 12f,
                            sweepAngle = 76f,
                            useCenter = false,
                            topLeft = Offset(cx - arcR, cy - arcR),
                            size = Size(arcR * 2f, arcR * 2f),
                            style = Stroke(width = 4f, cap = StrokeCap.Round)
                        )
                    }
                }

                // Halo + primary glowing red core ring
                drawCircle(
                    color = Color(0xFFFF2436).copy(
                        alpha = if (state == AssistantState.SPEAKING) 0.4f else 0.2f
                    ),
                    radius = coreR,
                    center = center,
                    style = Stroke(width = if (state == AssistantState.SPEAKING) 18f else 12f)
                )
                drawCircle(
                    color = when (state) {
                        AssistantState.SPEAKING -> Color(0xFFFF4D5C)
                        AssistantState.LISTENING -> Color(0xFFFF3344)
                        else -> Color(0xFFE6192D)
                    },
                    radius = coreR,
                    center = center,
                    style = Stroke(width = 6f + clampedLevel * 3f)
                )

                // Molten inner crimson core disc
                val hot = when (state) {
                    AssistantState.SPEAKING -> 0.95f
                    AssistantState.LISTENING -> 0.8f
                    AssistantState.THINKING -> 0.7f
                    AssistantState.IDLE -> 0.54f
                }
                drawCircle(
                    brush = Brush.radialGradient(
                        colors = listOf(
                            Color(0xFFFFE1E1).copy(alpha = hot),
                            Color(0xFFFF2638).copy(alpha = hot),
                            Color(0xFF9B0A18).copy(alpha = 0.8f),
                            Color(0xFF0A0A0E).copy(alpha = 0.96f)
                        ),
                        center = center,
                        radius = coreR * 0.94f
                    ),
                    radius = coreR * 0.93f,
                    center = center
                )
            }
        }

        Spacer(modifier = Modifier.height(6.dp))
        Text(
            text = state.label,
            color = if (state == AssistantState.IDLE) Color(0xFFC9C9D4) else Color(0xFFFF4554),
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            letterSpacing = 3.sp
        )
        Spacer(modifier = Modifier.height(2.dp))
        Text(
            text = state.subtitle,
            color = Color(0xFF8F8F9E),
            fontSize = 12.sp
        )
    }
}
