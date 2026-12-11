package com.beboss.shopmgmt.ui.screens

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.beboss.shopmgmt.R
import com.beboss.shopmgmt.ui.theme.GopherFontFamily
import com.beboss.shopmgmt.ui.theme.OrangePrimary
import com.beboss.shopmgmt.ui.theme.ProfitGreen
import com.beboss.shopmgmt.util.AppLanguage
import com.beboss.shopmgmt.util.Localization
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Crisp BeBoss Brand Reveal Splash Screen featuring a fast sweeping arc
 * around the official BeBoss geometric emblem.
 */
@Composable
fun AppSplashScreen(
    isDarkTheme: Boolean = false,
    language: AppLanguage = AppLanguage.ENGLISH,
    durationMs: Long = 520L,
    startupStatus: String? = null,
    onSplashFinished: () -> Unit = {}
) {
    val logoScale = remember { Animatable(0.86f) }
    val contentAlpha = remember { Animatable(0f) }
    val arcSweep = remember { Animatable(0f) }

    val bgTop = Color(0xFFFFFBF7)
    val bgBottom = Color(0xFFF6F2EC)
    val onBg = Color(0xFF0F172A)
    val muted = Color(0xFF64748B)

    LaunchedEffect(Unit) {
        launch {
            logoScale.animateTo(
                targetValue = 1.0f,
                animationSpec = tween(durationMillis = 280, easing = FastOutSlowInEasing)
            )
        }
        launch {
            contentAlpha.animateTo(
                targetValue = 1.0f,
                animationSpec = tween(durationMillis = 260, easing = FastOutSlowInEasing)
            )
        }
        launch {
            arcSweep.animateTo(
                targetValue = 300f,
                animationSpec = tween(durationMillis = 420, easing = FastOutSlowInEasing)
            )
        }
        delay(durationMs)
        onSplashFinished()
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Brush.verticalGradient(listOf(bgTop, bgBottom)))
            .statusBarsPadding()
            .navigationBarsPadding(),
        contentAlignment = Alignment.Center
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
            modifier = Modifier
                .alpha(contentAlpha.value)
                .padding(bottom = 36.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(134.dp)
                    .scale(logoScale.value),
                contentAlignment = Alignment.Center
            ) {
                Canvas(modifier = Modifier.size(130.dp)) {
                    val strokePx = 4.dp.toPx()
                    drawCircle(
                        color = OrangePrimary.copy(alpha = 0.14f),
                        style = Stroke(width = strokePx)
                    )
                    drawArc(
                        brush = Brush.sweepGradient(
                            colors = listOf(OrangePrimary, ProfitGreen, OrangePrimary),
                            center = Offset(size.width / 2f, size.height / 2f)
                        ),
                        startAngle = -90f,
                        sweepAngle = arcSweep.value,
                        useCenter = false,
                        style = Stroke(width = strokePx, cap = StrokeCap.Round)
                    )
                }

                Surface(
                    shape = RoundedCornerShape(24.dp),
                    color = Color(0xFF0F172A),
                    border = BorderStroke(1.5.dp, OrangePrimary.copy(alpha = 0.55f)),
                    shadowElevation = 10.dp,
                    modifier = Modifier.size(92.dp)
                ) {
                    Image(
                        painter = painterResource(id = R.drawable.beboss_app_icon),
                        contentDescription = Localization.get("splash_emblem_cd", language),
                        modifier = Modifier
                            .fillMaxSize()
                            .clip(RoundedCornerShape(24.dp)),
                        contentScale = ContentScale.Fit
                    )
                }
            }

            Spacer(modifier = Modifier.height(20.dp))

            Text(
                text = Localization.get("app_title", language),
                fontFamily = GopherFontFamily,
                fontWeight = FontWeight.Black,
                fontSize = 28.sp,
                color = onBg,
                letterSpacing = 0.5.sp
            )
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = Localization.get("splash_tagline", language),
                fontFamily = GopherFontFamily,
                fontWeight = FontWeight.Medium,
                fontSize = 12.5.sp,
                color = muted,
                letterSpacing = 0.4.sp
            )

            if (!startupStatus.isNullOrBlank()) {
                Spacer(modifier = Modifier.height(22.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(16.dp),
                        color = OrangePrimary,
                        strokeWidth = 2.dp
                    )
                    Spacer(modifier = Modifier.width(10.dp))
                    Text(
                        text = startupStatus,
                        fontSize = 12.sp,
                        color = muted,
                        fontWeight = FontWeight.Medium
                    )
                }
            }
        }

        Surface(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = 28.dp)
                .alpha(contentAlpha.value),
            shape = RoundedCornerShape(999.dp),
            color = OrangePrimary.copy(alpha = 0.10f),
            border = BorderStroke(1.dp, OrangePrimary.copy(alpha = 0.28f))
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box(
                    modifier = Modifier
                        .size(7.dp)
                        .clip(CircleShape)
                        .background(ProfitGreen)
                )
                Spacer(modifier = Modifier.width(8.dp))
                Text(
                    text = Localization.get("splash_badge", language),
                    fontFamily = GopherFontFamily,
                    fontWeight = FontWeight.Bold,
                    fontSize = 11.sp,
                    color = OrangePrimary,
                    letterSpacing = 1.4.sp
                )
            }
        }
    }
}
