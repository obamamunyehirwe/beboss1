package com.beboss.shopmgmt

import android.os.SystemClock
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ExampleInstrumentedTest {
    @Test
    fun useAppContext() {
        val appContext = InstrumentationRegistry.getInstrumentation().targetContext
        assertEquals(BuildConfig.APPLICATION_ID, appContext.packageName)
    }

    @Test
    fun mainActivityOpensSecureStorageAndReachesTheMainUi() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            val deadline = SystemClock.elapsedRealtime() + 60_000L
            var ready = false

            while (!ready && SystemClock.elapsedRealtime() < deadline) {
                instrumentation.waitForIdleSync()
                scenario.onActivity { activity ->
                    assertFalse("MainActivity must not be finishing.", activity.isFinishing)
                    assertFalse("MainActivity must not be destroyed.", activity.isDestroyed)
                    ready = activity.isMainUiReady
                }
                if (!ready) SystemClock.sleep(100L)
            }

            assertTrue(
                "BeBoss stayed on its startup splash or displayed a startup error instead of opening the main UI.",
                ready
            )
        }
    }
}
