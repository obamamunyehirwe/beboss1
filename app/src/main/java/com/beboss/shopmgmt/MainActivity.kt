package com.beboss.shopmgmt

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.core.content.FileProvider
import androidx.compose.material3.AlertDialog
import androidx.compose.runtime.rememberCoroutineScope
import com.beboss.shopmgmt.util.AndroidAppRelease
import com.beboss.shopmgmt.util.SupabaseAdminClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.io.File
import android.os.Build
import android.os.SystemClock
import android.os.Bundle
import android.view.MotionEvent
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CloudOff
import androidx.compose.material.icons.filled.SyncProblem
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.windowsizeclass.ExperimentalMaterial3WindowSizeClassApi
import androidx.compose.material3.windowsizeclass.WindowWidthSizeClass
import androidx.compose.material3.windowsizeclass.calculateWindowSizeClass
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.beboss.shopmgmt.util.safeMessage
import androidx.lifecycle.viewmodel.compose.viewModel
import com.beboss.shopmgmt.data.db.AppDatabase
import com.beboss.shopmgmt.ui.components.BeBossBlurLoadingContainer
import com.beboss.shopmgmt.ui.components.BeBossBottomNav
import com.beboss.shopmgmt.ui.components.BeBossNavigationRail
import com.beboss.shopmgmt.ui.components.BeBossTopBar
import com.beboss.shopmgmt.ui.components.PermissionRequestDialog
import com.beboss.shopmgmt.ui.components.QuickCustomSaleDialog
import com.beboss.shopmgmt.ui.components.QuickSpeedDialSheet
import com.beboss.shopmgmt.ui.components.ReceiptDialog
import com.beboss.shopmgmt.ui.components.UniversalSearchDialog
import com.beboss.shopmgmt.ui.screens.AnalyticsScreen
import com.beboss.shopmgmt.ui.screens.AppSplashScreen
import com.beboss.shopmgmt.ui.screens.AuthLockScreen
import com.beboss.shopmgmt.ui.screens.CustomersScreen
import com.beboss.shopmgmt.ui.screens.DashboardScreen
import com.beboss.shopmgmt.ui.screens.InventoryScreen
import com.beboss.shopmgmt.ui.screens.SalesHistoryScreen
import com.beboss.shopmgmt.ui.screens.SalesPosScreen
import com.beboss.shopmgmt.ui.screens.SettingsScreen
import com.beboss.shopmgmt.ui.screens.ShopRegistrationScreen
import com.beboss.shopmgmt.ui.theme.MyApplicationTheme
import com.beboss.shopmgmt.ui.viewmodel.AppScreen
import com.beboss.shopmgmt.ui.viewmodel.BeBossViewModel
import com.beboss.shopmgmt.util.AppLanguage
import com.beboss.shopmgmt.util.BiometricAuthManager
import com.beboss.shopmgmt.util.AndroidDeviceCredentialStore
import com.beboss.shopmgmt.util.ClockGuard
import com.beboss.shopmgmt.util.ConnectivityStatus
import com.beboss.shopmgmt.util.Localization
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.TimeoutCancellationException
import java.util.concurrent.atomic.AtomicLong

private const val ANDROID_UPDATE_RECHECK_INTERVAL_MS = 5L * 60L * 1000L

class MainActivity : ComponentActivity() {

    @Volatile
    private var activeViewModel: BeBossViewModel? = null

    /** True only after encrypted storage and the AndroidViewModel have initialized. */
    internal val isMainUiReady: Boolean
        get() = activeViewModel != null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // AndroidDeviceCredentialStore is initialized once by BeBossApplication inside
        // its guarded startup boundary. Keep activity startup focused on the recoverable
        // database/UI bootstrap instead of repeating application initialization.
        // ClockGuard is initialized by BeBossApplication inside its guarded startup boundary.
        // Enterprise hardening: FLAG_SECURE, screenshot prevention and touch filtering apply to
        // release builds. Debug builds keep virtual-display rendering enabled so emulator previews
        // and local debugging can display the app instead of a black FLAG_SECURE surface.
        if (!BuildConfig.DEBUG) {
            window.setFlags(
                WindowManager.LayoutParams.FLAG_SECURE,
                WindowManager.LayoutParams.FLAG_SECURE
            )
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                setRecentsScreenshotEnabled(false)
            }
            window.decorView.rootView.filterTouchesWhenObscured = true
        }
        enableEdgeToEdge()

        setContent {
            var startupViewModel by remember { mutableStateOf<BeBossViewModel?>(null) }
            var startupError by remember { mutableStateOf<String?>(null) }
            var startupAttempt by remember { mutableStateOf(0) }

            // Room.databaseBuilder(...).build() is lazy: it does not open SQLCipher
            // or run Room migrations. Force the real encrypted open and quick_check
            // before constructing any screen state, and keep both steps inside this
            // recoverable startup boundary.
            LaunchedEffect(startupAttempt) {
                startupViewModel = null
                startupError = null
                try {
                    withTimeout(60_000L) {
                        withContext(Dispatchers.IO) {
                            AppDatabase.openAndVerify(applicationContext)
                        }
                        // AndroidViewModel construction can itself initialize device,
                        // repository and security state. Do it here so platform failures
                        // become a visible recovery screen instead of a process crash.
                        startupViewModel = ViewModelProvider(this@MainActivity)[BeBossViewModel::class.java]
                    }
                } catch (error: TimeoutCancellationException) {
                    startupError = "Secure local storage did not finish opening within 60 seconds. Your saved shop files were not deleted. Retry or contact BeBoss support."
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Throwable) {
                    startupError = error.safeMessage(error.javaClass.simpleName)
                }
            }

            if (startupViewModel != null) {
                val viewModel = requireNotNull(startupViewModel)
                val isDarkTheme by viewModel.isDarkTheme.collectAsState(initial = false)
                SideEffect {
                    val controller = WindowCompat.getInsetsController(window, window.decorView)
                    controller.isAppearanceLightStatusBars = !isDarkTheme
                    controller.isAppearanceLightNavigationBars = !isDarkTheme
                }
                MyApplicationTheme(darkTheme = isDarkTheme) {
                    Surface(
                        modifier = Modifier.fillMaxSize(),
                        color = MaterialTheme.colorScheme.background
                    ) {
                        activeViewModel = viewModel
                        BeBossApp(viewModel = viewModel, initialShowSplash = false)
                    }
                }
            } else if (startupError == null) {
                SideEffect {
                    val controller = WindowCompat.getInsetsController(window, window.decorView)
                    controller.isAppearanceLightStatusBars = true
                    controller.isAppearanceLightNavigationBars = true
                }
                MyApplicationTheme(darkTheme = false) {
                    AppSplashScreen(
                        durationMs = 0L,
                        startupStatus = "Preparing encrypted local storage…",
                        onSplashFinished = {}
                    )
                }
            } else {
                MyApplicationTheme(darkTheme = false) {
                    Surface(
                        modifier = Modifier.fillMaxSize(),
                        color = MaterialTheme.colorScheme.background
                    ) {
                        Column(
                            modifier = Modifier
                                .fillMaxSize()
                                .padding(28.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.Center
                        ) {
                            Icon(
                                imageVector = Icons.Filled.Warning,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.error,
                                modifier = Modifier.size(42.dp)
                            )
                            Text(
                                "BeBoss could not finish startup",
                                fontSize = 19.sp,
                                fontWeight = FontWeight.Bold,
                                textAlign = TextAlign.Center,
                                modifier = Modifier.padding(top = 16.dp)
                            )
                            Text(
                                startupError.orEmpty(),
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                textAlign = TextAlign.Center,
                                modifier = Modifier.padding(vertical = 12.dp)
                            )
                            Text(
                                "Your saved shop data has not been deleted. Check available storage and retry.",
                                textAlign = TextAlign.Center
                            )
                            TextButton(onClick = { startupAttempt++ }) {
                                Text("Try again")
                            }
                        }
                    }
                }
            }
        }
    }


    override fun dispatchTouchEvent(ev: MotionEvent?): Boolean {
        if (ev != null) {
            activeViewModel?.onUserInteraction()
        }
        return super.dispatchTouchEvent(ev)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            window.decorView.post { hideSystemNavigationBars() }
        }
    }

    /**
     * Automatically hides the phone bottom navigation bar (home, back, recent tasks)
     * in immersive mode so the app behaves like an enterprise hardware POS terminal.
     */
    private fun hideSystemNavigationBars() {
        try {
            val windowInsetsController = WindowCompat.getInsetsController(window, window.decorView)
            windowInsetsController.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            windowInsetsController.hide(WindowInsetsCompat.Type.navigationBars())
        } catch (e: Exception) {
            // Graceful fallback on older vendor skins
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        activeViewModel = null
    }
}

@Composable
fun BeBossApp(
    viewModel: BeBossViewModel = viewModel(),
    initialShowSplash: Boolean = false
) {
    val isDarkTheme by viewModel.isDarkTheme.collectAsState()
    val currentLanguage by viewModel.currentLanguage.collectAsState()
    var showSplashScreen by remember { mutableStateOf(initialShowSplash) }

    if (showSplashScreen) {
        AppSplashScreen(
            isDarkTheme = isDarkTheme,
            language = currentLanguage,
            durationMs = 300L,
            onSplashFinished = { showSplashScreen = false }
        )
    } else {
        BeBossMainContent(
            viewModel = viewModel,
            isDarkTheme = isDarkTheme,
            onShowSplashScreen = { showSplashScreen = true }
        )
    }
}

@OptIn(ExperimentalMaterial3WindowSizeClassApi::class)
@Composable
private fun BeBossMainContent(
    viewModel: BeBossViewModel,
    isDarkTheme: Boolean,
    onShowSplashScreen: () -> Unit
) {
    val context = LocalContext.current
    val updateScope = rememberCoroutineScope()
    val lifecycleOwner = LocalLifecycleOwner.current
    val lastAutomaticAndroidUpdateCheck = remember(context.packageName) { AtomicLong(0L) }
    var currentPublicAndroidRelease by remember { mutableStateOf<AndroidAppRelease?>(null) }
    var installedAndroidVersionCode by remember { mutableStateOf(0L) }
    var installedAndroidVersionName by remember { mutableStateOf("") }
    var showAndroidUpdateDialog by remember { mutableStateOf(false) }
    var isCheckingAndroidUpdate by remember { mutableStateOf(false) }
    var isDownloadingAndroidUpdate by remember { mutableStateOf(false) }
    var downloadedAndroidUpdate by remember { mutableStateOf<File?>(null) }
    var androidUpdateError by remember { mutableStateOf("") }
    var androidUpdateStatus by remember { mutableStateOf("Checking for the latest public Android release…") }
    var dismissedAndroidUpdateId by remember { mutableStateOf("") }

    suspend fun checkForAndroidUpdate() {
        if (isCheckingAndroidUpdate || isDownloadingAndroidUpdate) return
        lastAutomaticAndroidUpdateCheck.set(SystemClock.elapsedRealtime())
        isCheckingAndroidUpdate = true
        androidUpdateError = ""
        try {
            val installedInfo = context.packageManager.getPackageInfo(context.packageName, 0)
            installedAndroidVersionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                installedInfo.longVersionCode
            } else {
                @Suppress("DEPRECATION")
                installedInfo.versionCode.toLong()
            }
            installedAndroidVersionName = installedInfo.versionName.orEmpty()

            val previousRelease = currentPublicAndroidRelease
            val release = SupabaseAdminClient.fetchCurrentPublicAndroidRelease()
            if (previousRelease?.id != release?.id || previousRelease?.versionCode != release?.versionCode) {
                downloadedAndroidUpdate = null
                dismissedAndroidUpdateId = ""
            }
            currentPublicAndroidRelease = release
            androidUpdateStatus = when {
                release == null -> "No public Android update is currently available."
                release.isNewerThan(installedAndroidVersionCode) -> "A new BeBoss update is available and ready to verify."
                else -> "BeBoss is up to date."
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            androidUpdateError = error.message ?: "BeBoss could not check for updates."
            androidUpdateStatus = "Update check could not complete. Your shop data and offline work are unchanged."
        } finally {
            isCheckingAndroidUpdate = false
        }
    }

    LaunchedEffect(context.packageName) {
        checkForAndroidUpdate()
        while (true) {
            delay(ANDROID_UPDATE_RECHECK_INTERVAL_MS)
            checkForAndroidUpdate()
        }
    }

    // Recheck official releases when the shop returns to the foreground. A
    // six-hour throttle also covers long-running checkout sessions without
    // interrupting an active sale or asking Android to install anything.
    DisposableEffect(lifecycleOwner, context.packageName) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_START) {
                val now = SystemClock.elapsedRealtime()
                val previous = lastAutomaticAndroidUpdateCheck.get()
                if (now - previous >= ANDROID_UPDATE_RECHECK_INTERVAL_MS &&
                    lastAutomaticAndroidUpdateCheck.compareAndSet(previous, now)
                ) {
                    updateScope.launch { checkForAndroidUpdate() }
                }
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    val updateAvailable = currentPublicAndroidRelease?.isNewerThan(installedAndroidVersionCode) == true
    val hostActivity = context as? Activity
    val widthSizeClass = if (hostActivity != null) {
        calculateWindowSizeClass(hostActivity).widthSizeClass
    } else {
        WindowWidthSizeClass.Compact
    }
    val useNavRail = widthSizeClass != WindowWidthSizeClass.Compact
    val currentScreen by viewModel.currentScreen.collectAsState()
    val shopProfile by viewModel.shopProfile.collectAsState()
    val allProducts by viewModel.allProducts.collectAsState()
    val lowStockProducts by viewModel.lowStockProducts.collectAsState()
    val categories by viewModel.categories.collectAsState()
    val inventoryValuation by viewModel.inventoryValuation.collectAsState()
    val customers by viewModel.customers.collectAsState()
    val totalOutstandingDebt by viewModel.totalOutstandingDebt.collectAsState()
    val cartState by viewModel.cartState.collectAsState()
    val heldCarts by viewModel.heldCarts.collectAsState()
    val deviceIntegrityStatus by viewModel.deviceIntegrityStatus.collectAsState()
    val allSales by viewModel.allSales.collectAsState()
    val allPurchases by viewModel.allPurchases.collectAsState()
    val purchaseSummary by viewModel.purchaseSummary.collectAsState()
    val allCustomerPayments by viewModel.allCustomerPayments.collectAsState()
    val todaySummary by viewModel.todaySummary.collectAsState()
    val profitLossSummary by viewModel.profitLossSummary.collectAsState()
    val dailyChartPoints by viewModel.dailyChartPoints.collectAsState()
    val topProducts by viewModel.topProducts.collectAsState()
    val categoryBreakdown by viewModel.categoryBreakdown.collectAsState()
    val selectedPeriod by viewModel.selectedAnalyticsPeriod.collectAsState()
    val pendingSyncCount by viewModel.pendingSyncCount.collectAsState()
    val deadLetterSyncCount by viewModel.deadLetterSyncCount.collectAsState()
    val startupIntegrityOk by viewModel.startupIntegrityOk.collectAsState()
    val isSyncing by viewModel.isSyncing.collectAsState()
    val activeReceipt by viewModel.activeReceiptSale.collectAsState()

    // Auth, Theme & Language state
    val currentUser by viewModel.currentUser.collectAsState()
    val allUsers by viewModel.allUsers.collectAsState()
    val branches by viewModel.branches.collectAsState()
    val shopDevices by viewModel.shopDevices.collectAsState()
    val selectedBranchId by viewModel.selectedBranchId.collectAsState()
    val connectivityStatus by viewModel.connectivityStatus.collectAsState()
    val cloudSyncReport by viewModel.cloudSyncReport.collectAsState()
    val localServerStatus by viewModel.localServerStatus.collectAsState()
    val localServerIp by viewModel.localServerIp.collectAsState()
    val localConnectedClients by viewModel.localConnectedClients.collectAsState()
    val localLastReceivedPacket by viewModel.localLastReceivedPacket.collectAsState()
    val isP2pSyncing by viewModel.isP2pSyncing.collectAsState()
    val syncAuditLogs by viewModel.syncAuditLogs.collectAsState()
    val isLocked by viewModel.isLocked.collectAsState()
    val isRegistrationNeeded by viewModel.isRegistrationNeeded.collectAsState()
    val authError by viewModel.authError.collectAsState()
    val currentLanguage by viewModel.currentLanguage.collectAsState()
    val databaseStats by viewModel.databaseStats.collectAsState()
    val isOptimizingDb by viewModel.isOptimizingDb.collectAsState()
    val stockTransfers by viewModel.allStockTransfers.collectAsState()
    val transferApprovalPolicy by viewModel.transferApprovalPolicy.collectAsState()
    val paymentVerificationRequests by viewModel.paymentVerificationRequests.collectAsState()
    val discoveredHubs by viewModel.discoveredHubs.collectAsState()
    val isDiscoveringHubs by viewModel.isDiscoveringHubs.collectAsState()
    val peerSyncEvents by viewModel.peerSyncEvents.collectAsState()
    val adminSession by viewModel.adminSession.collectAsState()
    val adminAuthError by viewModel.adminAuthError.collectAsState()
    val isAdminAuthenticating by viewModel.isAdminAuthenticating.collectAsState()
    val adminPaymentRequests by viewModel.adminPaymentRequests.collectAsState()
    val adminShopAccounts by viewModel.adminShopAccounts.collectAsState()
    val adminShopUsers by viewModel.adminShopUsers.collectAsState()
    val adminShopDevices by viewModel.adminShopDevices.collectAsState()
    val adminBranchSnapshots by viewModel.adminBranchSnapshots.collectAsState()
    val adminUnlockCodes by viewModel.adminUnlockCodes.collectAsState()
    val adminAuditLogs by viewModel.adminAuditLogs.collectAsState()
    val adminDeviceTelemetry by viewModel.adminDeviceTelemetry.collectAsState()
    val adminCloudActivity by viewModel.adminCloudActivity.collectAsState()
    val localAuditLogs by viewModel.localAuditLogs.collectAsState()
    val adminPaymentConfig by viewModel.adminPaymentConfig.collectAsState()
    val isAdminLoading by viewModel.isAdminLoading.collectAsState()
    val adminLastSyncedAt by viewModel.adminLastSyncedAt.collectAsState()
    val idleLockMinutes by viewModel.idleLockMinutes.collectAsState()
    val blurLoadingState by viewModel.blurLoadingState.collectAsState()
    val clockTamperStatus by viewModel.clockTamperStatus.collectAsState()
    val lastCapturedLocation by viewModel.lastCapturedLocation.collectAsState()
    val messageDispatchRecords by viewModel.messageDispatchRecords.collectAsState()

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                viewModel.onAppResumedSecurityCheck()
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    val snackbarHostState = remember { SnackbarHostState() }
    var showQuickSpeedDialSheet by remember { mutableStateOf(false) }
    var showQuickCustomSaleDialog by remember { mutableStateOf(false) }
    var showUniversalSearchDialog by remember { mutableStateOf(false) }
    var showPermissionOnboardingDialog by remember { mutableStateOf(false) }
    var showPaywallAdminConsole by remember { mutableStateOf(false) }

    val debtorsCount = remember(customers) { customers.count { it.debtBalance > 0 } }
    val activeTamperRollback = clockTamperStatus.rollbackDetected || clockTamperStatus.activeTamperLock || deviceIntegrityStatus.clockRollbackDetected

    // Proactively check crucial hardware and phone permissions right after splash
    LaunchedEffect(Unit) {
        if (!com.beboss.shopmgmt.util.PermissionManager.hasAllCrucialPermissions(context)) {
            showPermissionOnboardingDialog = true
        } else {
            viewModel.onPermissionsUpdated()
        }
    }

    LaunchedEffect(Unit) {
        viewModel.snackbarMessage.collectLatest { msg ->
            snackbarHostState.showSnackbar(
                message = msg,
                duration = SnackbarDuration.Short
            )
        }
    }

    BeBossBlurLoadingContainer(loadingState = blurLoadingState) {
    if (isRegistrationNeeded) {
        ShopRegistrationScreen(
            language = currentLanguage,
            isDarkTheme = isDarkTheme,
            authError = authError,
            onRegister = { shopName, businessType, currencyCode, currencySymbol, address, phone, ownerName, username, pin, password ->
                viewModel.registerNewShopAndOwner(
                    shopName = shopName,
                    businessType = businessType,
                    currencyCode = currencyCode,
                    currencySymbol = currencySymbol,
                    address = address,
                    phone = phone,
                    ownerFullName = ownerName,
                    username = username,
                    pin = pin,
                    password = password
                )
            },
            onJoinExistingShop = { ownerUsername, ownerPhone, deviceJoinCode, thisDeviceName, pin, password ->
                viewModel.joinExistingShopFromCloud(
                    ownerUsername = ownerUsername,
                    ownerPhone = ownerPhone,
                    deviceJoinCode = deviceJoinCode,
                    thisDeviceName = thisDeviceName,
                    pin = pin,
                    password = password
                )
            },
            onClearError = { viewModel.clearAuthError() },
            onCancel = { viewModel.cancelRegistration() },
            onToggleLanguage = { viewModel.toggleLanguage() },
            onSelectLanguage = { lang -> viewModel.setLanguage(lang) },
            onToggleTheme = { viewModel.toggleDarkMode() },
            updateAvailable = updateAvailable,
            updateVersion = currentPublicAndroidRelease?.versionName.orEmpty(),
            onCheckForUpdates = {
                showAndroidUpdateDialog = true
                updateScope.launch { checkForAndroidUpdate() }
            }
        )
    } else if (isLocked) {
        val activity = context as? Activity
        AuthLockScreen(
            currentUser = currentUser,
            allUsers = allUsers,
            shopProfile = shopProfile,
            authError = authError,
            language = currentLanguage,
            isDarkTheme = isDarkTheme,
            onUnlockWithPin = { pin -> viewModel.unlockAppWithPin(pin) },
            onLoginWithCredentials = { user, pass -> viewModel.loginWithCredentials(user, pass) },
            onBiometricUnlock = {
                if (activity != null && BiometricAuthManager.isBiometricAvailable(context)) {
                    BiometricAuthManager.promptBiometric(
                        activity = activity,
                        title = Localization.get("biometric_prompt_title", currentLanguage),
                        subtitle = Localization.get("biometric_prompt_subtitle", currentLanguage),
                        negativeButtonText = Localization.get("biometric_use_pin", currentLanguage),
                        onSuccess = { viewModel.unlockWithBiometric(verifiedByHardware = true) },
                        onError = { msg -> viewModel.reportBiometricError(msg) },
                        onFailed = { viewModel.reportBiometricCancelled() }
                    )
                } else {
                    viewModel.reportBiometricError(
                        Localization.get("biometric_unavailable", currentLanguage)
                    )
                }
            },
            onSelectUser = { user -> viewModel.selectLockedOperator(user) },
            onClearError = { viewModel.clearAuthError() },
            onToggleLanguage = { viewModel.toggleLanguage() },
            onSelectLanguage = { lang -> viewModel.setLanguage(lang) },
            onToggleTheme = { viewModel.toggleDarkMode() },
            onOpenRegister = { viewModel.showRegistrationScreen() },
            updateAvailable = updateAvailable,
            updateVersion = currentPublicAndroidRelease?.versionName.orEmpty(),
            onCheckForUpdates = {
                showAndroidUpdateDialog = true
                updateScope.launch { checkForAndroidUpdate() }
            }
        )
    } else {
        Scaffold(
            modifier = Modifier.fillMaxSize(),
            snackbarHost = { SnackbarHost(snackbarHostState) },
            topBar = {
                Column {
                    if (updateAvailable && currentPublicAndroidRelease?.id != dismissedAndroidUpdateId) {
                        Surface(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 12.dp, vertical = 6.dp),
                            shape = RoundedCornerShape(16.dp),
                            color = MaterialTheme.colorScheme.secondaryContainer,
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                            tonalElevation = 1.dp
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 13.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Surface(
                                    shape = RoundedCornerShape(7.dp),
                                    color = MaterialTheme.colorScheme.primary
                                ) {
                                    Text(
                                        "NEW",
                                        modifier = Modifier.padding(horizontal = 7.dp, vertical = 5.dp),
                                        color = MaterialTheme.colorScheme.onPrimary,
                                        fontSize = 9.sp,
                                        fontWeight = FontWeight.Bold
                                    )
                                }
                                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                    Text(
                                        "BeBoss ${currentPublicAndroidRelease?.versionName.orEmpty()} is ready",
                                        style = MaterialTheme.typography.titleSmall,
                                        fontWeight = FontWeight.Bold
                                    )
                                    Text(
                                        "Install over this app. Your shop data and pending sync work stay on this device.",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                                TextButton(onClick = {
                                    dismissedAndroidUpdateId = currentPublicAndroidRelease?.id.orEmpty()
                                }) {
                                    Text("Later")
                                }
                                TextButton(onClick = {
                                    showAndroidUpdateDialog = true
                                    updateScope.launch { checkForAndroidUpdate() }
                                }) {
                                    Text("Update")
                                }
                            }
                        }
                    }
                    BeBossTopBar(
                    currentScreen = currentScreen,
                    shopProfile = shopProfile,
                    currentUser = currentUser,
                    pendingSyncCount = pendingSyncCount,
                    isSyncing = isSyncing,
                    language = currentLanguage,
                    isDarkTheme = isDarkTheme,
                    onToggleLanguage = { viewModel.toggleLanguage() },
                    onToggleTheme = { viewModel.toggleDarkMode() },
                    onSearchClick = { showUniversalSearchDialog = true },
                    onQuickActionsClick = { showQuickSpeedDialSheet = true },
                    onSettingsClick = { viewModel.navigateTo(AppScreen.SETTINGS) },
                    onSyncClick = { viewModel.performSync() },
                    onHistoryClick = { viewModel.navigateTo(AppScreen.SALES_HISTORY) },
                    onLockClick = { viewModel.lockApp() },
                    updateAvailable = updateAvailable,
                    updateVersion = currentPublicAndroidRelease?.versionName.orEmpty(),
                    onUpdateClick = {
                        showAndroidUpdateDialog = true
                        updateScope.launch { checkForAndroidUpdate() }
                    }
                    )
                }
            },
            bottomBar = {
                if (!useNavRail) {
                    BeBossBottomNav(
                        currentScreen = currentScreen,
                        cartItemCount = cartState.items.size,
                        lowStockCount = lowStockProducts.size,
                        debtorCount = debtorsCount,
                        language = currentLanguage,
                        onNavigate = { screen -> viewModel.navigateTo(screen) },
                        onOpenQuickActions = { showQuickSpeedDialSheet = true }
                    )
                }
            }
        ) { innerPadding ->
            Row(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
            ) {
                if (useNavRail) {
                    BeBossNavigationRail(
                        currentScreen = currentScreen,
                        cartItemCount = cartState.items.size,
                        lowStockCount = lowStockProducts.size,
                        debtorCount = debtorsCount,
                        language = currentLanguage,
                        onNavigate = { screen -> viewModel.navigateTo(screen) },
                        onOpenQuickActions = { showQuickSpeedDialSheet = true }
                    )
                }
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxSize(),
                    contentAlignment = Alignment.TopCenter
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxSize()
                            .widthIn(max = 1140.dp)
                    ) {
                        BeBossRuntimeStatusBanner(
                            connectivityStatus = connectivityStatus,
                            pendingSyncCount = pendingSyncCount,
                            deadLetterSyncCount = deadLetterSyncCount,
                            startupIntegrityOk = startupIntegrityOk,
                            clockRollbackDetected = activeTamperRollback,
                            tamperIncidentCount = clockTamperStatus.incidentCount,
                            language = currentLanguage,
                            onRetrySync = { viewModel.performSync() },
                            onVerifyShield = { viewModel.reInspectSecurityPosture(syncTrustedTime = true) },
                            onOpenSettings = { viewModel.navigateTo(AppScreen.SETTINGS) }
                        )
                        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                            AnimatedContent(
                                targetState = currentScreen,
                                transitionSpec = {
                                    fadeIn(animationSpec = tween(140)) togetherWith fadeOut(animationSpec = tween(90))
                                },
                                label = "ScreenTransition"
                            ) { targetScreen ->
                    when (targetScreen) {
                        AppScreen.DASHBOARD -> {
                            DashboardScreen(
                                shopProfile = shopProfile,
                                todaySummary = todaySummary,
                                inventoryValuation = inventoryValuation,
                                lowStockProducts = lowStockProducts,
                                recentSales = allSales,
                                hasProducts = allProducts.isNotEmpty(),
                                currentUser = currentUser,
                                language = currentLanguage,
                                branches = branches,
                                selectedBranchId = selectedBranchId,
                                connectivityStatus = connectivityStatus,
                                isSyncing = isSyncing,
                                cloudSyncReport = cloudSyncReport,
                                onSelectBranch = { branchId -> viewModel.selectBranch(branchId) },
                                onNavigate = { screen -> viewModel.navigateTo(screen) },
                                onOpenReceipt = { saleId -> viewModel.openReceipt(saleId) },
                                onRestockClick = { product ->
                                    viewModel.navigateTo(AppScreen.INVENTORY)
                                },
                                onAddProductClick = {
                                    viewModel.navigateTo(AppScreen.INVENTORY)
                                }
                            )
                        }

                        AppScreen.SALES_POS -> {
                            SalesPosScreen(
                                products = allProducts,
                                categories = categories,
                                customers = customers,
                                cartState = cartState,
                                heldCarts = heldCarts,
                                shopProfile = shopProfile,
                                language = currentLanguage,
                                onAddToCart = { p -> viewModel.addToCart(p) },
                                onUpdateQuantity = { pId, qty -> viewModel.updateCartItemQuantity(pId, qty) },
                                onRemoveItem = { pId -> viewModel.removeCartItem(pId) },
                                onClearCart = { viewModel.clearCart() },
                                onSelectCustomer = { c -> viewModel.setCartCustomer(c) },
                                onSetPaymentMethod = { m -> viewModel.setCartPaymentMethod(m) },
                                onSetDiscount = { d -> viewModel.setCartDiscount(d) },
                                onSetAmountPaid = { a -> viewModel.setCartAmountPaidInput(a) },
                                onSetSplitCash = { s -> viewModel.setCartSplitCashInput(s) },
                                onSetSplitMomo = { s -> viewModel.setCartSplitMomoInput(s) },
                                onSetNotes = { n -> viewModel.setCartNotes(n) },
                                onHoldCart = { lbl -> viewModel.holdCurrentCart(lbl) },
                                onResumeHeldCart = { id -> viewModel.resumeHeldCart(id) },
                                onDeleteHeldCart = { id -> viewModel.deleteHeldCart(id) },
                                onCheckout = { viewModel.checkoutSale() },
                                onQuickAddProduct = { viewModel.navigateTo(AppScreen.INVENTORY) }
                            )
                        }

                        AppScreen.INVENTORY -> {
                            InventoryScreen(
                                products = allProducts,
                                categories = categories,
                                inventoryValuation = inventoryValuation,
                                shopProfile = shopProfile,
                                purchases = allPurchases,
                                purchaseSummary = purchaseSummary,
                                language = currentLanguage,
                                onSaveProduct = { p -> viewModel.saveProduct(p) },
                                onAdjustStock = { pId, delta, reason -> viewModel.adjustStock(pId, delta, reason) },
                                onDeleteProduct = { pId -> viewModel.deleteProduct(pId) },
                                onClearAllProducts = { viewModel.clearAllProducts() },
                                onRecordPurchase = { prodId, qty, cost, sellPrice, supplier, phone, status, inv, notes ->
                                    viewModel.recordPurchaseOrder(
                                        productId = prodId,
                                        quantity = qty,
                                        unitCostPrice = cost,
                                        newSellingPrice = sellPrice,
                                        supplierName = supplier,
                                        supplierPhone = phone,
                                        paymentStatus = status,
                                        invoiceNumber = inv,
                                        notes = notes
                                    )
                                },
                                onDeletePurchase = { pId -> viewModel.deletePurchaseRecord(pId) }
                            )
                        }

                        AppScreen.ANALYTICS -> {
                            AnalyticsScreen(
                                selectedPeriod = selectedPeriod,
                                summary = profitLossSummary,
                                chartPoints = dailyChartPoints,
                                topProducts = topProducts,
                                categoryShares = categoryBreakdown,
                                products = allProducts,
                                shopProfile = shopProfile,
                                language = currentLanguage,
                                onPeriodSelected = { p -> viewModel.setAnalyticsPeriod(p) }
                            )
                        }

                        AppScreen.CUSTOMERS -> {
                            CustomersScreen(
                                customers = customers,
                                totalOutstandingDebt = totalOutstandingDebt,
                                shopProfile = shopProfile,
                                allSales = allSales,
                                allPayments = allCustomerPayments,
                                language = currentLanguage,
                                onSaveCustomer = { c -> viewModel.saveCustomer(c) },
                                onRecordPayment = { cId, amt, method -> viewModel.recordDebtPayment(cId, amt, method) },
                                onDeleteCustomer = { cId -> viewModel.deleteCustomer(cId) },
                                onClearAllCustomers = { viewModel.clearAllCustomers() }
                            )
                        }

                        AppScreen.SALES_HISTORY -> {
                            SalesHistoryScreen(
                                sales = allSales,
                                shopProfile = shopProfile,
                                language = currentLanguage,
                                onOpenReceipt = { saleId -> viewModel.openReceipt(saleId) },
                                onDeleteSale = { saleId, reason -> viewModel.deleteSale(saleId, reason) }
                            )
                        }

                        AppScreen.SETTINGS -> {
                            SettingsScreen(
                                shopProfile = shopProfile,
                                currentUser = currentUser,
                                allUsers = allUsers,
                                branches = branches,
                                shopDevices = shopDevices,
                                livePaymentConfig = adminPaymentConfig,
                                products = allProducts,
                                stockTransfers = stockTransfers,
                                transferApprovalThresholdRwf = transferApprovalPolicy?.thresholdRwf,
                                customers = customers,
                                sales = allSales,
                                customerPayments = allCustomerPayments,
                                pendingSyncCount = pendingSyncCount,
                                isSyncing = isSyncing,
                                connectivityStatus = connectivityStatus,
                                cloudSyncReport = cloudSyncReport,
                                databaseStats = databaseStats,
                                isOptimizingDb = isOptimizingDb,
                                language = currentLanguage,
                                isDarkTheme = isDarkTheme,
                                localServerStatus = localServerStatus,
                                localServerIp = localServerIp,
                                localConnectedClients = localConnectedClients,
                                localLastReceivedPacket = localLastReceivedPacket,
                                isP2pSyncing = isP2pSyncing,
                                syncAuditLogs = syncAuditLogs,
                                onToggleLanguage = { viewModel.toggleLanguage() },
                                onToggleTheme = { viewModel.toggleDarkMode() },
                                onSaveProfile = { prof -> viewModel.updateShopProfile(prof) },
                                onSyncNow = { viewModel.performSync() },
                                onSyncToCloudNow = { viewModel.syncToCloudNow() },
                                onSyncCloudWithEndpoint = { endpoint -> viewModel.syncToCloudWithEndpoint(endpoint) },
                                onTestPing = { endpoint, cb -> viewModel.testEndpointPing(endpoint, cb) },
                                onToggleLocalServer = { enable -> viewModel.toggleLocalSyncServer(enable) },
                                onSyncWithLocalHub = { hubIp -> viewModel.syncWithLocalMasterHub(hubIp) },
                                onRefreshDatabaseStats = { viewModel.refreshDatabaseStats() },
                                onOptimizeDatabase = { viewModel.optimizeDatabase() },
                                onVerifyDatabaseIntegrity = { viewModel.verifyDatabaseIntegrity() },
                                onClearTransactionalData = { viewModel.clearTransactionalDataOnly() },
                                onClearAllProducts = { viewModel.clearAllProducts() },
                                onClearAllCustomers = { viewModel.clearAllCustomers() },
                                onResetWholeApp = { viewModel.resetWholeApp() },
                                onSaveBranch = { b -> viewModel.saveBranch(b) },
                                onDeleteBranch = { bId -> viewModel.deleteBranch(bId) },
                                onAddShopDevice = { deviceName, assignedUser, branch, onCreated ->
                                    viewModel.addSecondaryShopDevice(deviceName, assignedUser, branch, onCreated)
                                },
                                onToggleShopDeviceActive = { deviceId, isActive ->
                                    viewModel.toggleShopDeviceActive(deviceId, isActive)
                                },
                                onDeleteShopDevice = { deviceId ->
                                    viewModel.deleteShopDevice(deviceId)
                                },
                                onCreateStockTransfer = { prodId, fromId, fromName, toId, toName, qty, notes, ownerPin, approvalReason ->
                                    viewModel.createStockTransfer(prodId, fromId, fromName, toId, toName, qty, notes, ownerPin, approvalReason)
                                },
                                onDeleteStockTransfer = { id -> viewModel.deleteStockTransfer(id) },
                                selectedBranchId = selectedBranchId,
                                onSelectActiveBranch = { branchId -> viewModel.selectBranch(branchId) },
                                onSaveUser = { u -> viewModel.saveUser(u) },
                                onDeleteUser = { uId -> viewModel.deleteUser(uId) },
                                onCreateCashierInvite = { fullName, username, phone, onCreated ->
                                    viewModel.createBranchCashierInvitation(fullName, username, phone, onCreated)
                                },
                                onImportPackage = { summary -> viewModel.importShopPackage(summary) },
                                onImportBranchToken = { token, onDone -> viewModel.importBranchShareToken(token, onDone) },
                                onRequestLegacyShareOtp = { onDone -> viewModel.requestLegacyBranchShareOtp(onDone) },
                                onImportLegacyShareToken = { token, otp, onDone ->
                                    viewModel.importLegacyBranchShareToken(token, otp, onDone)
                                },
                                onLockApp = { viewModel.lockApp() },
                                onLogout = { viewModel.logoutUser() },
                                onSwitchUser = { u -> viewModel.switchUser(u) },
                                onActivateVoucher = { code -> viewModel.activateSubscriptionVoucher(code) },
                                onProcessDirectPayment = { provider, phone, durationMonths, userRef, onSuccess ->
                                    viewModel.processDirectSubscriptionPayment(
                                        provider = provider,
                                        phone = phone,
                                        durationMonths = durationMonths,
                                        userReference = userRef,
                                        onResult = onSuccess
                                    )
                                },
                                deadLetterSyncCount = deadLetterSyncCount,
                                deviceIntegrityStatus = deviceIntegrityStatus,
                                paymentVerificationRequests = paymentVerificationRequests,
                                discoveredHubs = discoveredHubs,
                                isDiscoveringHubs = isDiscoveringHubs,
                                peerSyncEvents = peerSyncEvents,
                                onStartLanDiscovery = { viewModel.startLanDiscovery() },
                                onStopLanDiscovery = { viewModel.stopLanDiscovery() },
                                onGenerateBranchShareToken = { branchFilter, onReady ->
                                    viewModel.createBranchShareToken(branchFilter, onReady)
                                },
                                onExportFullBranchPackage = { branchFilter, onReady ->
                                    viewModel.exportFullBranchPackage(context, branchFilter, onReady)
                                },
                                onSubmitPaymentVerification = { provider, payerPhone, payerFullName, username, regPhone, months, branchCount, workerCount, deviceCount, paymentNote, onDone ->
                                    viewModel.submitUssdPaymentProof(
                                        provider = provider,
                                        payerPhone = payerPhone,
                                        username = username,
                                        registeredPhone = regPhone,
                                        durationMonths = months,
                                        branchCount = branchCount,
                                        workerCount = workerCount,
                                        payerFullName = payerFullName,
                                        deviceCount = deviceCount,
                                        paymentNote = paymentNote,
                                        onSubmitted = onDone
                                    )
                                },
                                onCheckCloudApproval = { viewModel.checkCloudUnlockApprovals() },
                                adminSession = adminSession,
                                adminAuthError = adminAuthError,
                                isAdminAuthenticating = isAdminAuthenticating,
                                adminPaymentRequests = adminPaymentRequests,
                                adminShopAccounts = adminShopAccounts,
                                adminShopUsers = adminShopUsers,
                                adminShopDevices = adminShopDevices,
                                adminBranchSnapshots = adminBranchSnapshots,
                                adminUnlockCodes = adminUnlockCodes,
                                adminAuditLogs = adminAuditLogs,
                                adminDeviceTelemetry = adminDeviceTelemetry,
                                adminCloudActivity = adminCloudActivity,
                                onLoadMoreAdminCloudActivity = { viewModel.loadMoreAdminCloudActivity() },
                                localAuditLogs = localAuditLogs,
                                isAdminLoading = isAdminLoading,
                                onAdminSignIn = { email, password -> viewModel.signInSupabaseAdmin(email, password) },
                                onAdminSignUp = { email, password, fullName -> viewModel.signUpSupabaseAdmin(email, password, fullName) },
                                onAdminSignOut = { viewModel.signOutSupabaseAdmin() },
                                onRefreshAdminDashboard = { viewModel.refreshAdminDashboardData() },
                                onAdminApprovePayment = { req, verificationNote, onDone ->
                                    viewModel.adminApproveAndGenerateCode(req, verificationNote, onDone)
                                },
                                onAdminSavePaymentConfig = { cfg, onDone ->
                                    viewModel.adminSavePaymentConfig(cfg, onDone)
                                },
                                onAdminToggleShopDevice = { dev, active ->
                                    viewModel.adminToggleShopDeviceActive(dev, active)
                                },
                                onAdminDeleteShopDevice = { dev ->
                                    viewModel.adminDeleteShopDevice(dev)
                                },
                                onAdminRejectPayment = { req, reason ->
                                    viewModel.adminRejectPayment(req, reason)
                                },
                                onAdminRevokeCode = { codeDto ->
                                    viewModel.adminRevokeCode(codeDto)
                                },
                                onAdminExtendShopSubscription = { shop, addDays ->
                                    viewModel.adminExtendShopSubscription(shop, addDays)
                                },
                                onAdminResetShopTrial = { shop ->
                                    viewModel.adminResetShopTrial(shop)
                                },
                                onAdminSetShopStatus = { shop, status ->
                                    viewModel.adminSetShopStatus(shop, status)
                                },
                                onAdminUpdateShopLimits = { shop, branchLimit, workerLimit, deviceLimit ->
                                    viewModel.adminUpdateShopLimits(shop, branchLimit, workerLimit, deviceLimit)
                                },
                                onAdminDeleteShopAccount = { shop ->
                                    viewModel.adminDeleteShopAccount(shop)
                                },
                                onAdminUpdateShopUserRole = { user, role ->
                                    viewModel.adminUpdateShopUserRole(user, role)
                                },
                                onAdminToggleShopUserActive = { user, active ->
                                    viewModel.adminToggleShopUserActive(user, active)
                                },
                                onAdminDeleteShopUser = { user ->
                                    viewModel.adminDeleteShopUser(user)
                                },
                                onAdminDeleteBranchSnapshot = { snap ->
                                    viewModel.adminDeleteBranchSnapshot(snap)
                                },
                                onShareAdminWebPortal = { viewModel.shareAdminWebPortal(context) },
                                onShowSplashScreen = onShowSplashScreen,
                                onTestNotification = { type -> viewModel.testNotification(type) },
                                onRequestPermissions = { showPermissionOnboardingDialog = true },
                                onSelectLanguage = { lang -> viewModel.setLanguage(lang) },
                                idleLockMinutes = idleLockMinutes,
                                onSetIdleLockMinutes = { mins -> viewModel.setIdleLockMinutes(mins) },
                                adminLastSyncedAt = adminLastSyncedAt,
                                clockTamperStatus = clockTamperStatus,
                                capturedLocation = lastCapturedLocation,
                                messageRecords = messageDispatchRecords,
                                onReInspectSecurity = { viewModel.reInspectSecurityPosture(syncTrustedTime = true) },
                                onCaptureLocation = { viewModel.captureCurrentLocationNow() }
                            )
                        }
                    }
                            }
                        }
                    }
                }
            }
        }
    }

    // Universal Permission Request Dialog (Proactive on first launch + On-Demand from Settings/Features)
    if (showPermissionOnboardingDialog) {
        PermissionRequestDialog(
            language = currentLanguage,
            onDismiss = { showPermissionOnboardingDialog = false },
            onPermissionGranted = { viewModel.onPermissionsUpdated() }
        )
    }

    // Quick Speed Dial Sheet (Fast Actions)
    if (showQuickSpeedDialSheet) {
        QuickSpeedDialSheet(
            language = currentLanguage,
            onDismiss = { showQuickSpeedDialSheet = false },
            onQuickCustomSale = { showQuickCustomSaleDialog = true },
            onQuickAddProduct = { viewModel.navigateTo(AppScreen.INVENTORY) },
            onQuickNewCustomer = { viewModel.navigateTo(AppScreen.CUSTOMERS) },
            onUniversalSearch = { showUniversalSearchDialog = true },
            onShareDailySummary = { viewModel.shareDailyWhatsAppSummary(context) },
            onViewLastReceipt = { viewModel.openLastReceipt() }
        )
    }

    // Quick Custom Sale / Cashier Instant Checkout Modal
    if (showQuickCustomSaleDialog) {
        QuickCustomSaleDialog(
            currency = shopProfile.currencySymbol,
            language = currentLanguage,
            onDismiss = { showQuickCustomSaleDialog = false },
            onCompleteQuickSale = { desc, amt, method, isDirect ->
                viewModel.performQuickCustomSale(desc, amt, method, isDirect)
            }
        )
    }

    // Instant Universal Search Modal
    if (showUniversalSearchDialog) {
        UniversalSearchDialog(
            products = allProducts,
            customers = customers,
            sales = allSales,
            purchases = allPurchases,
            shopProfile = shopProfile,
            language = currentLanguage,
            onDismiss = { showUniversalSearchDialog = false },
            onAddToCart = { p ->
                viewModel.addToCart(p)
                viewModel.navigateTo(AppScreen.SALES_POS)
            },
            onOpenReceipt = { id -> viewModel.openReceipt(id) },
            onSelectCustomer = { c ->
                viewModel.setCartCustomer(c)
                viewModel.navigateTo(AppScreen.SALES_POS)
            },
            onQuickRestock = { p ->
                viewModel.navigateTo(AppScreen.INVENTORY)
            }
        )
    }

    // Active Subscription Hard-Lock Paywall (Non-dismissible after 4-day free trial or remote lock)
    if (shopProfile.shopName.isNotBlank() && !shopProfile.isSubscriptionActive && !isRegistrationNeeded) {
        com.beboss.shopmgmt.ui.screens.SubscriptionPaywallDialog(
            shopProfile = shopProfile,
            branches = branches,
            allUsers = allUsers,
            shopDevices = shopDevices,
            currentUser = currentUser,
            paymentRequests = paymentVerificationRequests,
            livePaymentConfig = adminPaymentConfig,
            language = currentLanguage,
            onActivateVoucher = { code -> viewModel.activateSubscriptionVoucher(code) },
            onProcessDirectPayment = { provider, phone, durationMonths, userRef, onSuccess ->
                viewModel.processDirectSubscriptionPayment(
                    provider = provider,
                    phone = phone,
                    durationMonths = durationMonths,
                    userReference = userRef,
                    onResult = onSuccess
                )
            },
            onSubmitPaymentVerification = { provider, payerPhone, payerFullName, username, regPhone, months, branchCount, workerCount, deviceCount, paymentNote, onDone ->
                viewModel.submitUssdPaymentProof(
                    provider = provider,
                    payerPhone = payerPhone,
                    username = username,
                    registeredPhone = regPhone,
                    durationMonths = months,
                    branchCount = branchCount,
                    workerCount = workerCount,
                    paymentNote = paymentNote,
                    payerFullName = payerFullName,
                    deviceCount = deviceCount,
                    onSubmitted = onDone
                )
            },
            onCheckCloudApproval = { viewModel.checkCloudUnlockApprovals() },
            onOpenAdminConsole = null
        )
    }

    // Master Admin Console accessible even when a terminal is on the Subscription Hard-Lock Paywall
    if (showPaywallAdminConsole) {
        com.beboss.shopmgmt.ui.screens.AdminVerificationConsoleDialog(
            shopProfile = shopProfile,
            adminSession = adminSession,
            adminAuthError = adminAuthError,
            isAdminAuthenticating = isAdminAuthenticating,
            paymentRequests = adminPaymentRequests,
            shopAccounts = adminShopAccounts,
            shopUsers = adminShopUsers,
            shopDevices = adminShopDevices,
            branchSnapshots = adminBranchSnapshots,
            unlockCodes = adminUnlockCodes,
            auditLogs = adminAuditLogs,
            localAuditLogs = localAuditLogs,
            paymentConfig = adminPaymentConfig,
            isLoading = isAdminLoading,
            language = currentLanguage,
            lastSyncedAt = adminLastSyncedAt,
            onSignInAdmin = { email, password -> viewModel.signInSupabaseAdmin(email, password) },
            onSignUpAdmin = { email, password, fullName -> viewModel.signUpSupabaseAdmin(email, password, fullName) },
            onSignOutAdmin = { viewModel.signOutSupabaseAdmin() },
            onRefresh = { viewModel.refreshAdminDashboardData() },
            onApprovePayment = { req, verificationNote, onDone -> viewModel.adminApproveAndGenerateCode(req, verificationNote, onDone) },
            onSavePaymentConfig = { cfg, onDone -> viewModel.adminSavePaymentConfig(cfg, onDone) },
            onToggleShopDeviceActive = { dev, active -> viewModel.adminToggleShopDeviceActive(dev, active) },
            onDeleteShopDevice = { dev -> viewModel.adminDeleteShopDevice(dev) },
            onRejectPayment = { req, reason -> viewModel.adminRejectPayment(req, reason) },
            onRevokeCode = { codeDto -> viewModel.adminRevokeCode(codeDto) },
            onExtendShopSubscription = { shop, addDays -> viewModel.adminExtendShopSubscription(shop, addDays) },
            onResetShopTrial = { shop -> viewModel.adminResetShopTrial(shop) },
            onSetShopStatus = { shop, status -> viewModel.adminSetShopStatus(shop, status) },
            onUpdateShopLimits = { shop, branchLimit, workerLimit, deviceLimit ->
                viewModel.adminUpdateShopLimits(shop, branchLimit, workerLimit, deviceLimit)
            },
            onDeleteShopAccount = { shop -> viewModel.adminDeleteShopAccount(shop) },
            onUpdateShopUserRole = { user, role -> viewModel.adminUpdateShopUserRole(user, role) },
            onToggleShopUserActive = { user, active -> viewModel.adminToggleShopUserActive(user, active) },
            onDeleteShopUser = { user -> viewModel.adminDeleteShopUser(user) },
            onDeleteBranchSnapshot = { snap -> viewModel.adminDeleteBranchSnapshot(snap) },
            onShareWebPortal = { viewModel.shareAdminWebPortal(context) },
            deviceTelemetry = adminDeviceTelemetry,
            cloudActivity = adminCloudActivity,
            onLoadMoreCloudActivity = { viewModel.loadMoreAdminCloudActivity() },
            clockTamperStatus = clockTamperStatus,
            capturedLocation = lastCapturedLocation,
            messageRecords = messageDispatchRecords,
            onReInspectSecurity = { viewModel.reInspectSecurityPosture(syncTrustedTime = true) },
            onDismiss = { showPaywallAdminConsole = false }
        )
    }

    if (showAndroidUpdateDialog) {
        val release = currentPublicAndroidRelease
        val hasNewerRelease = release?.isNewerThan(installedAndroidVersionCode) == true
        AlertDialog(
            onDismissRequest = {
                if (!isDownloadingAndroidUpdate && !isCheckingAndroidUpdate) showAndroidUpdateDialog = false
            },
            title = { Text("BeBoss software updates", fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
                    Text("Installed version: ${installedAndroidVersionName.ifBlank { "Unknown" }} · build ${installedAndroidVersionCode}")
                    Text("Install this release over your existing BeBoss app. Do not uninstall BeBoss or clear its storage; Android keeps your shop database, settings and queued offline work when the app ID and signing certificate remain the same.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    if (isCheckingAndroidUpdate) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            CircularProgressIndicator(modifier = Modifier.size(19.dp), strokeWidth = 2.dp)
                            Text("Checking the official release service…", modifier = Modifier.padding(start = 10.dp))
                        }
                    } else {
                        Text(androidUpdateStatus, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    if (release != null && hasNewerRelease) {
                        Text("Available version: ${release.versionName} · build ${release.versionCode}", fontWeight = FontWeight.SemiBold)
                        Text(
                            "Package size: ${"%.1f".format(release.sizeBytes / (1024.0 * 1024.0))} MB · Minimum: ${release.minimumAndroid.ifBlank { "As declared by Android package" }}",
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        if (release.releaseNotes.isNotBlank()) {
                            Text(release.releaseNotes, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                    if (isDownloadingAndroidUpdate) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                            Text("Downloading and verifying the official APK…", modifier = Modifier.padding(start = 10.dp))
                        }
                    }
                    if (downloadedAndroidUpdate != null && hasNewerRelease) {
                        Text(
                            "APK verified: release checksum, file size, application ID and internal version all match. Android will perform the final signing-certificate check.",
                            color = MaterialTheme.colorScheme.primary
                        )
                    }
                    if (androidUpdateError.isNotBlank()) {
                        Text(androidUpdateError, color = MaterialTheme.colorScheme.error)
                    }
                    if (downloadedAndroidUpdate != null &&
                        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                        !context.packageManager.canRequestPackageInstalls()) {
                        Text(
                            "Android requires permission to install updates from BeBoss. Enable this source in the next Settings screen, return here, and tap Install update.",
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    enabled = !isDownloadingAndroidUpdate && !isCheckingAndroidUpdate,
                    onClick = {
                        val verifiedFile = downloadedAndroidUpdate
                        when {
                            release == null || !hasNewerRelease -> {
                                updateScope.launch { checkForAndroidUpdate() }
                            }
                            verifiedFile == null -> {
                                updateScope.launch {
                                    isDownloadingAndroidUpdate = true
                                    androidUpdateError = ""
                                    try {
                                        downloadedAndroidUpdate = withContext(Dispatchers.IO) {
                                            SupabaseAdminClient.downloadPublicAndroidRelease(context, release)
                                        }
                                    } catch (error: Exception) {
                                        androidUpdateError = error.message ?: "The BeBoss update could not be downloaded."
                                    } finally {
                                        isDownloadingAndroidUpdate = false
                                    }
                                }
                            }
                            else -> {
                                try {
                                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                                        !context.packageManager.canRequestPackageInstalls()) {
                                        val permissionIntent = Intent(
                                            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                            Uri.parse("package:${context.packageName}")
                                        )
                                        context.startActivity(permissionIntent)
                                        androidUpdateError = "Allow installs from BeBoss, return here, and tap Install update again."
                                    } else {
                                        val apkUri = FileProvider.getUriForFile(
                                            context,
                                            "${context.packageName}.fileprovider",
                                            verifiedFile
                                        )
                                        val installerIntent = Intent(Intent.ACTION_VIEW).apply {
                                            setDataAndType(apkUri, "application/vnd.android.package-archive")
                                            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                        }
                                        context.startActivity(installerIntent)
                                    }
                                } catch (error: Exception) {
                                    androidUpdateError = error.message ?: "Android could not open the package installer."
                                }
                            }
                        }
                    }
                ) {
                    Text(
                        when {
                            isCheckingAndroidUpdate -> "Checking…"
                            isDownloadingAndroidUpdate -> "Verifying update…"
                            release == null || !hasNewerRelease -> "Check again"
                            downloadedAndroidUpdate != null -> "Install update"
                            else -> "Download update"
                        }
                    )
                }
            },
            dismissButton = {
                TextButton(
                    enabled = !isDownloadingAndroidUpdate && !isCheckingAndroidUpdate,
                    onClick = { showAndroidUpdateDialog = false }
                ) {
                    Text("Close")
                }
            }
        )
    }

    // Active Interactive Receipt Dialog
    activeReceipt?.let { receipt ->
        val receiptCustomerPhone = remember(receipt, customers) {
            customers.firstOrNull { it.id == receipt.sale.customerId }?.phone.orEmpty()
        }
        ReceiptDialog(
            saleWithItems = receipt,
            shopProfile = shopProfile,
            language = currentLanguage,
            customerPhone = receiptCustomerPhone,
            onDismiss = { viewModel.closeReceipt() }
        )
    }
    }
}

@Composable
private fun BeBossRuntimeStatusBanner(
    connectivityStatus: ConnectivityStatus,
    pendingSyncCount: Int,
    deadLetterSyncCount: Int,
    startupIntegrityOk: Boolean?,
    clockRollbackDetected: Boolean,
    tamperIncidentCount: Int = 0,
    language: AppLanguage,
    onRetrySync: () -> Unit,
    onVerifyShield: () -> Unit = {},
    onOpenSettings: () -> Unit
) {
    val isOfflineWithQueue = connectivityStatus != ConnectivityStatus.AVAILABLE && pendingSyncCount > 0
    val showBanner = startupIntegrityOk == false || clockRollbackDetected || deadLetterSyncCount > 0 || isOfflineWithQueue
    AnimatedVisibility(visible = showBanner) {
        val isCritical = startupIntegrityOk == false || clockRollbackDetected || deadLetterSyncCount > 0
        val containerColor = if (isCritical) {
            MaterialTheme.colorScheme.errorContainer
        } else {
            MaterialTheme.colorScheme.secondaryContainer
        }
        val contentColor = if (isCritical) {
            MaterialTheme.colorScheme.onErrorContainer
        } else {
            MaterialTheme.colorScheme.onSecondaryContainer
        }
        val icon = when {
            startupIntegrityOk == false || clockRollbackDetected -> Icons.Default.Warning
            deadLetterSyncCount > 0 -> Icons.Default.SyncProblem
            else -> Icons.Default.CloudOff
        }
        val message = when {
            startupIntegrityOk == false -> Localization.get("banner_db_warning", language)
            clockRollbackDetected -> buildString {
                append(Localization.get("banner_clock_rollback", language))
                if (tamperIncidentCount > 0) append(" ($tamperIncidentCount)")
            }
            deadLetterSyncCount > 0 -> "${Localization.get("banner_dead_letter", language)} ($deadLetterSyncCount)"
            else -> "${Localization.get("banner_offline_queue", language)} ($pendingSyncCount)"
        }
        val actionLabel = when {
            clockRollbackDetected -> "Verify Shield"
            deadLetterSyncCount > 0 -> Localization.get("retry", language)
            isCritical -> Localization.get("inspect", language)
            else -> null
        }

        Surface(
            color = containerColor,
            contentColor = contentColor,
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 4.dp)
                .testTag("runtime_status_banner")
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Icon(icon, contentDescription = null, modifier = Modifier.size(18.dp))
                Text(
                    text = message,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                    modifier = Modifier.weight(1f)
                )
                if (actionLabel != null) {
                    TextButton(
                        onClick = {
                            when {
                                clockRollbackDetected -> onVerifyShield()
                                deadLetterSyncCount > 0 -> onRetrySync()
                                else -> onOpenSettings()
                            }
                        },
                        modifier = Modifier
                            .heightIn(min = 48.dp)
                            .testTag(if (clockRollbackDetected) "banner_verify_shield_btn" else "banner_action_btn")
                    ) {
                        Text(actionLabel, fontWeight = FontWeight.Bold, fontSize = 12.sp)
                    }
                }
            }
        }
    }
}
