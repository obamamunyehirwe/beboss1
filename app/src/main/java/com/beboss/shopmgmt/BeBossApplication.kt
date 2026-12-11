package com.beboss.shopmgmt

import android.app.Application
import com.beboss.shopmgmt.util.BeBossLogger
import com.beboss.shopmgmt.util.BeBossNotificationManager
import com.beboss.shopmgmt.util.AndroidDeviceCredentialStore
import com.beboss.shopmgmt.util.ClockGuard
import com.beboss.shopmgmt.util.CloudSyncScheduler
import com.beboss.shopmgmt.util.OfflineSubscriptionManager
import com.beboss.shopmgmt.util.LegacyCredentialPepperStore
import io.sentry.Sentry
import io.sentry.SentryLevel
import io.sentry.SentryOptions
import io.sentry.android.core.SentryAndroid
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

class BeBossApplication : Application() {
    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onCreate() {
        super.onCreate()

        // Install diagnostics before any platform, Keystore or preferences initialization.
        // A bootstrap problem should be recorded rather than silently terminating the app.
        installGlobalExceptionHandler()

        // The shared Android/iOS/Desktop invitation and sync path stores opaque
        // access/refresh tokens through this Keystore-wrapped credential store.
        // Initialize its application context before Auth, ViewModel or WorkManager
        // can attempt an enrolled-device request.
        runStartupStep("Android device credential store") {
            AndroidDeviceCredentialStore.initialize(this)
        }

        // Seal old credential material before authentication is initialized. If this device
        // cannot access Keystore, keep credentials fail-closed and allow the UI to explain it.
        runStartupStep("Credential migration") {
            LegacyCredentialPepperStore.initialize(this)
            if (LegacyCredentialPepperStore.migrationStatus() == "TRANSITION_VALUE_AVAILABLE_BUT_NOT_PERSISTED") {
                BeBossLogger.w(
                    "CredentialMigration",
                    "Legacy offline credential material is available but has not been sealed in Android Keystore."
                )
            }
        }
        runStartupStep("Clock guard") { ClockGuard.init(this) }
        runStartupStep("Subscription configuration") { OfflineSubscriptionManager.initConfigCache(this) }

        // Initialize Sentry crash reporting (if configured)
        initializeCrashReporting()

        // Binder IPC and WorkManager database initialization are optional startup services.
        // Isolate each operation: one OEM service failure must not kill the POS process.
        appScope.launch {
            runStartupStep("Notification channels") {
                BeBossNotificationManager.createNotificationChannels(this@BeBossApplication)
            }
            runStartupStep("Background cloud sync scheduling") {
                CloudSyncScheduler.schedulePeriodicSync(this@BeBossApplication)
            }
        }
    }

    private fun runStartupStep(name: String, block: () -> Unit) {
        try {
            block()
        } catch (error: Exception) {
            BeBossLogger.e(
                "Startup",
                "$name initialization failed; BeBoss will continue with this optional service unavailable.",
                error
            )
        }
    }

    private fun installGlobalExceptionHandler() {
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            BeBossLogger.e("BeBossApp", "Uncaught exception on thread=${thread.name}", throwable)
            previous?.uncaughtException(thread, throwable)
        }
    }

    /**
     * Initializes the real Sentry Android SDK only when a DSN is configured.
     * Default PII, screenshots, and view-hierarchy attachments remain disabled.
     * Sentry also installs its uncaught-exception and ANR integrations.
     */
    private fun initializeCrashReporting() {
        val sentryDsn = BuildConfig.SENTRY_DSN?.trim()?.takeIf { it.isNotEmpty() }
        if (sentryDsn == null) {
            BeBossLogger.i("CrashReporting", "Crash reporting is disabled because no Sentry DSN is configured.")
            return
        }

        try {
            SentryAndroid.init(this) { options ->
                options.dsn = sentryDsn
                options.environment = if (BuildConfig.DEBUG) "development" else "production"
                options.release = "${BuildConfig.APPLICATION_ID}@${BuildConfig.VERSION_NAME}+${BuildConfig.VERSION_CODE}"
                options.isSendDefaultPii = false
                options.isAttachScreenshot = false
                options.isAttachViewHierarchy = false
                options.tracesSampleRate = 0.0
                options.isDebug = BuildConfig.DEBUG

                // POS/network breadcrumbs may contain sale references, customer
                // details, local file paths or request metadata. Keep stack traces,
                // release/environment and sanitized component messages; discard
                // automatic breadcrumbs and request/user/extra context.
                options.beforeBreadcrumb = SentryOptions.BeforeBreadcrumbCallback { _, _ -> null }
                options.beforeSend = SentryOptions.BeforeSendCallback { event, _ ->
                    event.setUser(null)
                    event.setRequest(null)
                    event.setExtras(emptyMap())
                    event.setBreadcrumbs(null)
                    event.exceptions?.forEach { exception ->
                        exception.value = "Exception details redacted."
                        exception.setUnknown(null)
                    }
                    event
                }
            }

            BeBossLogger.SentryCrashReporter = { tag, message, throwable ->
                try {
                    Sentry.withScope { scope ->
                        scope.setTag("component", tag.take(64))
                        scope.setExtra("beboss_diagnostic", BeBossLogger.scrub(message).take(1_000))
                        if (throwable != null) {
                            // Preserve the original stack without attaching the original
                            // potentially sensitive message/cause chain to production telemetry.
                            val sanitized = RuntimeException(
                                BeBossLogger.scrub(throwable.message ?: message).take(1_000)
                            )
                            sanitized.stackTrace = throwable.stackTrace
                            Sentry.captureException(sanitized)
                        } else {
                            Sentry.captureMessage(
                                BeBossLogger.scrub(message).take(1_000),
                                SentryLevel.ERROR
                            )
                        }
                    }
                } catch (_: Throwable) {
                    // Diagnostics must never crash the POS or interrupt a business operation.
                }
            }
            BeBossLogger.i("CrashReporting", "Sentry Android SDK initialized.")
        } catch (e: Exception) {
            BeBossLogger.w("CrashReporting", "Sentry initialization failed; local logging remains active.", e)
        }
    }
}
