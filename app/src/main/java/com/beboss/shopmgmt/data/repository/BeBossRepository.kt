package com.beboss.shopmgmt.data.repository

import android.content.Context
import com.beboss.shopmgmt.data.db.AppDatabase
import com.beboss.shopmgmt.data.model.AnalyticsPeriod
import com.beboss.shopmgmt.data.model.Branch
import com.beboss.shopmgmt.data.model.CartItem
import com.beboss.shopmgmt.data.model.CategorySalesShare
import com.beboss.shopmgmt.data.model.Customer
import com.beboss.shopmgmt.data.model.CustomerPayment
import com.beboss.shopmgmt.data.model.DailyAnalyticsPoint
import com.beboss.shopmgmt.data.model.DatabaseEngineStats
import com.beboss.shopmgmt.data.model.DatabaseMaintenanceResult
import com.beboss.shopmgmt.data.model.DeadLetterItem
import com.beboss.shopmgmt.data.model.InventoryValuation
import com.beboss.shopmgmt.data.model.PaymentVerificationRequest
import com.beboss.shopmgmt.data.model.Product
import com.beboss.shopmgmt.data.model.ProfitLossSummary
import com.beboss.shopmgmt.data.model.PurchaseRecord
import com.beboss.shopmgmt.data.model.PurchaseSummary
import com.beboss.shopmgmt.data.model.RedeemedVoucher
import com.beboss.shopmgmt.data.model.Sale
import com.beboss.shopmgmt.data.model.SaleItem
import com.beboss.shopmgmt.data.model.SaleWithItems
import com.beboss.shopmgmt.data.model.ShopDevice
import com.beboss.shopmgmt.data.model.ShopProfile
import com.beboss.shopmgmt.data.model.StockTransfer
import com.beboss.shopmgmt.data.model.SyncQueueItem
import com.beboss.shopmgmt.data.model.TopProductReport
import com.beboss.shopmgmt.data.model.User
import com.beboss.shopmgmt.data.model.UserRole
import com.beboss.shopmgmt.domain.AnalyticsEngine
import com.beboss.shopmgmt.domain.BranchTransferManager
import com.beboss.shopmgmt.domain.CustomerDebtManager
import com.beboss.shopmgmt.domain.InventoryManager
import com.beboss.shopmgmt.domain.SalesManager
import com.beboss.shopmgmt.domain.StaffAuthManager
import com.beboss.shopmgmt.domain.SubscriptionManager
import com.beboss.shopmgmt.data.model.LocalAuditLog
import com.beboss.shopmgmt.util.ClockGuard
import com.beboss.shopmgmt.util.CloudSyncManager
import com.beboss.shopmgmt.util.CloudSyncReport
import com.beboss.shopmgmt.util.ConflictResolutionEngine
import com.beboss.shopmgmt.util.EndpointPingResult
import com.beboss.shopmgmt.util.OfflineSubscriptionManager
import com.beboss.shopmgmt.util.PaymentProcessingResult
import com.beboss.shopmgmt.util.SecurityUtils
import com.beboss.shopmgmt.util.ShopDataTransferManager
import com.beboss.shopmgmt.util.ShopImportSummary
import com.beboss.shopmgmt.util.SupabaseAdminClient
import com.beboss.shopmgmt.util.TransferApprovalProof
import com.beboss.shopmgmt.util.SupabaseDeviceTelemetryDto
import com.beboss.shopmgmt.util.SupabaseSyncResult
import com.beboss.shopmgmt.util.SyncAuditLog
import com.beboss.shopmgmt.util.VoucherValidationResult
import com.beboss.shopmgmt.util.safeMessage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.util.Locale
import java.util.UUID

data class BranchMergeResult(
    val mergedBranches: Int = 0,
    val mergedUsers: Int = 0,
    val mergedProducts: Int = 0,
    val mergedCustomers: Int = 0,
    val mergedSales: Int = 0,
    val mergedSaleItems: Int = 0,
    val mergedPayments: Int = 0,
    val mergedPurchases: Int = 0,
    val mergedTransfers: Int = 0,
    val conflictsResolved: Int = 0
) {
    val totalMergedCount: Int
        get() = mergedBranches + mergedUsers + mergedProducts + mergedCustomers +
            mergedSales + mergedSaleItems + mergedPayments + mergedPurchases + mergedTransfers
}

data class JoinShopCloudResult(
    val success: Boolean,
    val message: String,
    val shopName: String = "",
    val signedInUser: User? = null
)

/**
 * Enterprise Repository Facade coordinating Domain Managers, Room DAOs, Cloud Sync, and Local Storage.
 */
class BeBossRepository(private val database: AppDatabase) {

    // DAOs
    private val productDao = database.productDao()
    private val customerDao = database.customerDao()
    private val customerPaymentDao = database.customerPaymentDao()
    private val saleDao = database.saleDao()
    private val shopProfileDao = database.shopProfileDao()
    private val syncQueueDao = database.syncQueueDao()
    private val userDao = database.userDao()
    private val branchDao = database.branchDao()
    private val purchaseDao = database.purchaseDao()
    private val stockTransferDao = database.stockTransferDao()
    private val redeemedVoucherDao = database.redeemedVoucherDao()
    private val paymentVerificationDao = database.paymentVerificationDao()
    private val localAuditLogDao = database.localAuditLogDao()
    private val syncTombstoneDao = database.syncTombstoneDao()
    private val shopDeviceDao = database.shopDeviceDao()

    // Domain Managers
    val salesManager = SalesManager(saleDao, productDao, customerDao, syncQueueDao, database, syncTombstoneDao)
    val inventoryManager = InventoryManager(productDao, purchaseDao, syncQueueDao, syncTombstoneDao, database)
    val customerDebtManager = CustomerDebtManager(customerDao, customerPaymentDao, saleDao, syncQueueDao, syncTombstoneDao, database)
    val staffAuthManager = StaffAuthManager(userDao, syncQueueDao, syncTombstoneDao)
    val branchTransferManager = BranchTransferManager(branchDao, stockTransferDao, productDao, shopProfileDao, syncQueueDao, syncTombstoneDao, database, UUID.randomUUID().toString())
    val subscriptionManager = SubscriptionManager(shopProfileDao, redeemedVoucherDao)
    val analyticsEngine = AnalyticsEngine(saleDao)
    val allSaleItems: Flow<List<SaleItem>> = saleDao.getAllSaleItems()
    val cloudSyncManager = CloudSyncManager(database)

    // Sync Audit Logs & Pending Queue & Dead-Letter Queue & Local Audit Logs
    val syncAuditLogs: StateFlow<List<SyncAuditLog>> = cloudSyncManager.syncAuditLogs
    val pendingSyncCount: Flow<Int> = syncQueueDao.getPendingCount()
    val deadLetterSyncCount: Flow<Int> = syncQueueDao.getDeadLetterCountFlow()
    val pendingSyncQueue: Flow<List<SyncQueueItem>> = syncQueueDao.getPendingQueueFlow()
    val deadLetterSyncQueue: Flow<List<SyncQueueItem>> = syncQueueDao.getDeadLetterQueueFlow()
    val deadLetterItems: Flow<List<DeadLetterItem>> = database.deadLetterDao().getAllItems()
    val localAuditLogs: Flow<List<LocalAuditLog>> = localAuditLogDao.getRecentLogs()

    suspend fun requeueSyncItem(id: String, actor: User? = null) = withContext(Dispatchers.IO) {
        requirePermission(actor, "RETRY_SYNC_RECORD", id) {
            it.role == UserRole.OWNER || it.role == UserRole.MANAGER
        }
        cloudSyncManager.requeueSingleDeadLetter(id)
    }

    suspend fun requeueAllDeadLetters(actor: User? = null): Int = withContext(Dispatchers.IO) {
        requirePermission(actor, "RETRY_ALL_SYNC_RECORDS") {
            it.role == UserRole.OWNER || it.role == UserRole.MANAGER
        }
        val now = System.currentTimeMillis()
        var count = syncQueueDao.requeueDeadLetters(now)
        val dlList = database.deadLetterDao().getAllItemsList()
        for (dl in dlList) {
            cloudSyncManager.requeueSingleDeadLetter(dl.id)
            count++
        }
        count
    }

    suspend fun discardDeadLetterItem(id: String, actor: User? = null) = withContext(Dispatchers.IO) {
        requirePermission(actor, "DISCARD_SYNC_RECORD", id) {
            it.role == UserRole.OWNER || it.role == UserRole.MANAGER
        }
        cloudSyncManager.discardDeadLetter(id)
    }

    suspend fun clearAllPendingSyncQueue(actor: User? = null) = withContext(Dispatchers.IO) {
        requirePermission(actor, "CLEAR_PENDING_SYNC_QUEUE") { it.role == UserRole.OWNER }
        syncQueueDao.clearQueue()
    }

    suspend fun fetchShopTelemetry(shopSyncKey: String): List<SupabaseDeviceTelemetryDto> =
        SupabaseAdminClient.fetchDeviceTelemetryForShop(shopSyncKey)

    suspend fun recordLocalAudit(actorName: String, actorRole: String, action: String, targetId: String = "", details: String = "") {
        localAuditLogDao.insertLog(
            LocalAuditLog(
                actorName = actorName,
                actorRole = actorRole,
                action = action,
                targetId = targetId,
                details = details
            )
        )
    }

    /**
     * Domain-layer RBAC guard (enforced in repository in addition to UI controls).
     */
    private suspend fun requirePermission(
        actor: User?,
        action: String,
        targetId: String = "",
        allowed: (User) -> Boolean
    ) {
        val supplied = actor ?: throw SecurityException(
            "An explicitly signed-in active user is required for $action."
        )
        val principal = userDao.getUserById(supplied.id)
            ?: throw SecurityException("The signed-in account is no longer registered. Sign in again.")
        if (!principal.isActive || !allowed(principal)) {
            recordLocalAudit(
                actorName = principal.name,
                actorRole = principal.role.name,
                action = "RBAC_DENIED",
                targetId = targetId,
                details = "Blocked unauthorized action: $action"
            )
            throw SecurityException("Access denied: '${principal.name}' lacks permission for $action.")
        }
    }

    fun logSyncEvent(type: String, status: String, summary: String, latencyMs: Long = 0L) {
        cloudSyncManager.addAuditLog(type, status, summary, latencyMs)
    }

    suspend fun testServerPing(endpoint: String): EndpointPingResult =
        cloudSyncManager.testEndpointConnection(endpoint)

    suspend fun performSync(
        activeBranchId: String = "main_branch",
        deviceId: String = "DEV-LOCAL",
        context: Context? = null,
        retryDeadLetters: Boolean = false,
        shopShareSecret: String? = null
    ): CloudSyncReport =
        cloudSyncManager.syncAllDataToCloud(
            activeBranchId = activeBranchId,
            deviceId = deviceId,
            context = context,
            retryDeadLetters = retryDeadLetters,
            mergeRemoteSummary = { summary -> mergeShopDataPackageLww(summary) },
            shopShareSecret = shopShareSecret
        )

    // -------------------------------------------------------------
    // PURCHASES & STOCK INFLOW
    // -------------------------------------------------------------
    val allPurchases: Flow<List<PurchaseRecord>> = inventoryManager.allPurchases

    suspend fun recordPurchase(
        productId: String,
        quantity: Double,
        unitCostPrice: Double,
        newSellingPrice: Double?,
        supplierName: String,
        supplierPhone: String,
        paymentStatus: String,
        invoiceNumber: String,
        notes: String,
        branchId: String = "main_branch",
        branchName: String = "Main Store",
        buyerId: String = "",
        buyerName: String = "Store Manager",
        actor: User? = null
    ): PurchaseRecord {
        requirePermission(actor, "RECORD_PURCHASE") {
            it.canManageInventory || it.role == UserRole.OWNER || it.role == UserRole.MANAGER
        }
        return inventoryManager.recordPurchase(
            productId, quantity, unitCostPrice, newSellingPrice, supplierName, supplierPhone,
            paymentStatus, invoiceNumber, notes, branchId, branchName, buyerId, buyerName
        )
    }

    suspend fun recordPurchaseOrder(
        productId: String,
        quantity: Double,
        unitCostPrice: Double,
        newSellingPrice: Double? = null,
        supplierName: String = "",
        supplierPhone: String = "",
        paymentStatus: String = "PAID",
        invoiceNumber: String = "",
        notes: String = "",
        branchId: String = "main_branch",
        branchName: String = "Main Store",
        buyerId: String = "",
        buyerName: String = "Store Manager",
        actor: User? = null
    ): PurchaseRecord = recordPurchase(
        productId, quantity, unitCostPrice, newSellingPrice, supplierName, supplierPhone,
        paymentStatus, invoiceNumber, notes, branchId, branchName, buyerId, buyerName, actor
    )

    suspend fun deletePurchaseRecord(purchaseId: String, actor: User? = null) {
        requirePermission(actor, "DELETE_PURCHASE_RECORD", purchaseId) {
            it.canManageInventory || it.role == UserRole.OWNER || it.role == UserRole.MANAGER
        }
        inventoryManager.deletePurchaseRecord(purchaseId)
    }

    // -------------------------------------------------------------
    // BRANCHES & MULTI-STORE MANAGEMENT
    // -------------------------------------------------------------
    val allBranches: Flow<List<Branch>> = branchTransferManager.allBranches

    suspend fun getAllBranchesList(): List<Branch> = branchTransferManager.getAllBranchesList()

    suspend fun saveBranch(branch: Branch, actor: User? = null) {
        requirePermission(actor, "MANAGE_BRANCHES", branch.id) {
            it.role == UserRole.OWNER || it.role == UserRole.MANAGER || it.canManageShopSettings
        }
        branchTransferManager.saveBranch(branch, actor?.name ?: "System", actor?.role?.name ?: "SYSTEM")
    }

    suspend fun deleteBranch(branchId: String, actor: User? = null) {
        requirePermission(actor, "DELETE_BRANCH", branchId) {
            it.role == UserRole.OWNER || it.canManageShopSettings || it.canDeleteRecords
        }
        branchTransferManager.deleteBranch(branchId, actor?.name ?: "System", actor?.role?.name ?: "SYSTEM")
    }

    suspend fun ensureDefaultBranches(): List<Branch> = branchTransferManager.ensureDefaultBranches()

    suspend fun updateBranchOperationalStatus(branchId: String, status: String, actor: User? = null) {
        requirePermission(actor, "UPDATE_BRANCH_STATUS", branchId) {
            it.role == UserRole.OWNER || it.role == UserRole.MANAGER || it.canManageShopSettings
        }
        branchTransferManager.updateBranchOperationalStatus(
            branchId, status, actor?.name ?: "System", actor?.role?.name ?: "SYSTEM"
        )
    }

    suspend fun refreshAllBranchStockSnapshots() =
        branchTransferManager.refreshAllBranchStockSnapshots()

    suspend fun confirmTransferReceived(transferId: String, receivedBy: String, actor: User? = null): StockTransfer {
        requirePermission(actor, "CONFIRM_TRANSFER", transferId) {
            it.canManageInventory || it.role == UserRole.OWNER || it.role == UserRole.MANAGER
        }
        return branchTransferManager.confirmTransferReceived(transferId, receivedBy)
    }

    suspend fun rejectOrCancelTransfer(
        transferId: String,
        actorName: String,
        reason: String = "",
        actor: User? = null
    ): StockTransfer {
        requirePermission(actor, "CANCEL_TRANSFER", transferId) {
            it.canManageInventory || it.role == UserRole.OWNER || it.role == UserRole.MANAGER
        }
        return branchTransferManager.rejectOrCancelTransfer(transferId, actorName, reason)
    }

    // -------------------------------------------------------------
    // USERS & AUTHENTICATION
    // -------------------------------------------------------------
    val allActiveUsers: Flow<List<User>> = staffAuthManager.allActiveUsers

    suspend fun getUserByPin(pin: String): User? = staffAuthManager.getUserByPin(pin)

    suspend fun getUserByUsername(username: String): User? = staffAuthManager.getUserByUsername(username)

    suspend fun saveUser(user: User, actor: User? = null) {
        val userCount = userDao.getUserCount()
        if (userCount > 0) {
            requirePermission(actor, "MANAGE_STAFF", user.id) {
                it.role == UserRole.OWNER || it.canManageCollaborators
            }
        }
        staffAuthManager.saveUser(user)
    }

    suspend fun deleteUser(userId: String, actor: User? = null) {
        requirePermission(actor, "DELETE_STAFF", userId) {
            it.role == UserRole.OWNER || it.canManageCollaborators || it.canDeleteRecords
        }
        staffAuthManager.deleteUser(userId)
    }

    suspend fun updateLastLogin(userId: String) = staffAuthManager.updateLastLogin(userId)

    suspend fun ensureDefaultAdminUser(): User = staffAuthManager.ensureDefaultAdminUser()

    // -------------------------------------------------------------
    // CUSTOMER PAYMENTS & LEDGER
    // -------------------------------------------------------------
    val allCustomerPayments: Flow<List<CustomerPayment>> = customerDebtManager.allCustomerPayments

    fun getPaymentsForCustomer(customerId: String): Flow<List<CustomerPayment>> =
        customerDebtManager.getPaymentsForCustomer(customerId)

    fun getSalesForCustomer(customerId: String): Flow<List<Sale>> =
        customerDebtManager.getSalesForCustomer(customerId)

    suspend fun recordCustomerPayment(payment: CustomerPayment, actor: User? = null): CustomerPayment {
        requirePermission(actor, "RECORD_CUSTOMER_PAYMENT", payment.customerId) {
            it.canCollectDebt || it.canManageCustomers || it.role == UserRole.OWNER || it.role == UserRole.MANAGER
        }
        return customerDebtManager.recordCustomerPayment(payment)
    }

    // -------------------------------------------------------------
    // SHOP PROFILE
    // -------------------------------------------------------------
    val shopProfile: Flow<ShopProfile> = shopProfileDao.getShopProfile().map {
        it ?: ShopProfile()
    }

    suspend fun getShopProfileDirect(): ShopProfile {
        return shopProfileDao.getShopProfileDirect() ?: ShopProfile()
    }

    suspend fun updateShopProfile(profile: ShopProfile, actor: User? = null) = withContext(Dispatchers.IO) {
        if (userDao.getUserCount() > 0) {
            requirePermission(actor, "UPDATE_SHOP_SETTINGS", profile.id.toString()) {
                it.canManageShopSettings || it.role == UserRole.OWNER
            }
        }
        val updated = profile.copy(updatedAt = System.currentTimeMillis())
        shopProfileDao.insertOrUpdateProfile(updated)
        syncQueueDao.enqueue(
            SyncQueueItem(
                tableName = "shop_profile",
                recordId = updated.id.toString(),
                operation = "UPDATE",
                payloadJson = JSONObject().apply {
                    put("shopName", updated.shopName)
                    put("currency", updated.currencyCode)
                    put("phone", updated.phone)
                    put("updatedAt", updated.updatedAt)
                }.toString()
            )
        )
    }

    // -------------------------------------------------------------
    // PRODUCTS / INVENTORY
    // -------------------------------------------------------------
    val allProducts: Flow<List<Product>> = inventoryManager.allProducts
    val lowStockProducts: Flow<List<Product>> = inventoryManager.lowStockProducts
    val categories: Flow<List<String>> = inventoryManager.categories
    val totalProductCount: Flow<Int> = inventoryManager.totalProductCount
    val lowStockCount: Flow<Int> = inventoryManager.lowStockCount

    fun searchProducts(query: String): Flow<List<Product>> = inventoryManager.searchProducts(query)

    suspend fun getProductById(id: String): Product? = inventoryManager.getProductById(id)

    suspend fun getProductByBarcode(barcode: String): Product? = inventoryManager.getProductByBarcode(barcode)

    suspend fun saveProduct(product: Product, actor: User? = null) {
        requirePermission(actor, "MANAGE_INVENTORY", product.id) { it.canManageInventory }
        inventoryManager.saveProduct(product)
    }

    suspend fun adjustStock(productId: String, adjustmentDelta: Double, reason: String, actor: User? = null) {
        requirePermission(actor, "ADJUST_STOCK", productId) { it.canManageInventory }
        inventoryManager.adjustStock(productId, adjustmentDelta, reason)
    }

    suspend fun deleteProduct(productId: String, actor: User? = null) {
        requirePermission(actor, "DELETE_PRODUCT", productId) {
            it.canDeleteRecords || it.canManageInventory
        }
        inventoryManager.deleteProduct(productId)
    }

    suspend fun restoreProduct(productId: String, actor: User? = null) {
        requirePermission(actor, "RESTORE_PRODUCT", productId) { it.canManageInventory }
        inventoryManager.restoreProduct(productId)
    }

    // -------------------------------------------------------------
    // CUSTOMERS & DEBTS
    // -------------------------------------------------------------
    val allCustomers: Flow<List<Customer>> = customerDebtManager.allCustomers
    val customersWithDebt: Flow<List<Customer>> = customerDebtManager.customersWithDebt
    val totalCustomerCount: Flow<Int> = customerDebtManager.totalCustomerCount
    val totalOutstandingDebt: Flow<Double> = customerDebtManager.totalOutstandingDebt

    fun searchCustomers(query: String): Flow<List<Customer>> = customerDebtManager.searchCustomers(query)

    suspend fun getCustomerById(id: String): Customer? = customerDebtManager.getCustomerById(id)

    suspend fun saveCustomer(customer: Customer, actor: User? = null) {
        requirePermission(actor, "MANAGE_CUSTOMER", customer.id) { it.canManageCustomers }
        customerDebtManager.saveCustomer(customer)
    }

    suspend fun recordDebtPayment(customerId: String, paymentAmount: Double, actor: User? = null) {
        requirePermission(actor, "COLLECT_DEBT", customerId) {
            it.canCollectDebt || it.canManageCustomers
        }
        customerDebtManager.recordDebtPayment(customerId, paymentAmount)
    }

    suspend fun deleteCustomer(customerId: String, actor: User? = null) {
        requirePermission(actor, "DELETE_CUSTOMER", customerId) {
            it.canDeleteRecords || it.canManageCustomers
        }
        customerDebtManager.deleteCustomer(customerId)
    }

    suspend fun restoreCustomer(customerId: String, actor: User? = null) {
        requirePermission(actor, "RESTORE_CUSTOMER", customerId) { it.canManageCustomers }
        customerDebtManager.restoreCustomer(customerId)
    }

    // -------------------------------------------------------------
    // SALES & POINT OF SALE (POS)
    // -------------------------------------------------------------
    val allSales: Flow<List<Sale>> = salesManager.allSales

    suspend fun getSaleWithItems(saleId: String): SaleWithItems? = salesManager.getSaleWithItems(saleId)

    suspend fun processSale(
        items: List<CartItem>,
        customerId: String?,
        customerName: String,
        discountAmount: Double,
        paymentMethod: String,
        amountPaid: Double,
        notes: String,
        branchId: String = "main_branch",
        branchName: String = "Main Store",
        cashierId: String = "",
        cashierName: String = "Shop Operator",
        enforceCreditLimit: Boolean = true,
        actor: User? = null
    ): Sale {
        requirePermission(actor, "PROCESS_SALE", branchId) {
            it.canSellPOS || it.role == UserRole.OWNER || it.role == UserRole.MANAGER
        }
        return salesManager.processSale(
            items = items,
            customerId = customerId,
            customerName = customerName,
            discountAmount = discountAmount,
            paymentMethod = paymentMethod,
            amountPaid = amountPaid,
            notes = notes,
            branchId = branchId,
            branchName = branchName,
            cashierId = cashierId,
            cashierName = cashierName,
            enforceCreditLimit = enforceCreditLimit
        )
    }

    // -------------------------------------------------------------
    // ANALYTICS & REPORTS
    // -------------------------------------------------------------
    fun getInventoryValuation(): Flow<InventoryValuation> = inventoryManager.getInventoryValuation()

    fun getPurchaseSummary(): Flow<PurchaseSummary> = inventoryManager.getPurchaseSummary()

    fun getProfitLossForPeriod(
        period: AnalyticsPeriod,
        branchIdFilter: String = "ALL"
    ): Flow<ProfitLossSummary> =
        analyticsEngine.getProfitLossForPeriod(period, branchIdFilter)

    fun getDailyAnalyticsPoints(
        period: AnalyticsPeriod,
        branchIdFilter: String = "ALL"
    ): Flow<List<DailyAnalyticsPoint>> =
        analyticsEngine.getDailyAnalyticsPoints(period, branchIdFilter)

    fun getTopProducts(
        period: AnalyticsPeriod,
        limit: Int = 10,
        branchIdFilter: String = "ALL"
    ): Flow<List<TopProductReport>> =
        analyticsEngine.getTopProducts(period, limit, branchIdFilter)

    fun getCategorySalesBreakdown(
        period: AnalyticsPeriod,
        branchIdFilter: String = "ALL"
    ): Flow<List<CategorySalesShare>> =
        analyticsEngine.getCategorySalesBreakdown(period, branchIdFilter)

    // -------------------------------------------------------------
    // STOCK TRANSFERS
    // -------------------------------------------------------------
    val allStockTransfers: Flow<List<StockTransfer>> = branchTransferManager.allStockTransfers

    suspend fun recordStockTransfer(
        productId: String,
        fromBranchId: String,
        fromBranchName: String,
        toBranchId: String,
        toBranchName: String,
        quantity: Double,
        notes: String,
        transferredBy: String = "Store Manager",
        transferredByRole: String = "STAFF",
        actor: User? = null,
        approvalProof: TransferApprovalProof? = null,
        transferId: String? = null
    ): StockTransfer {
        requirePermission(actor, "CREATE_STOCK_TRANSFER") {
            it.canManageInventory || it.role == UserRole.OWNER || it.role == UserRole.MANAGER
        }
        return branchTransferManager.recordStockTransfer(
            productId = productId,
            fromBranchId = fromBranchId,
            fromBranchName = fromBranchName,
            toBranchId = toBranchId,
            toBranchName = toBranchName,
            quantity = quantity,
            notes = notes,
            transferredBy = transferredBy,
            transferredByRole = transferredByRole,
            approvalProof = approvalProof,
            transferId = transferId
        )
    }

    suspend fun createStockTransfer(
        productId: String,
        fromBranchId: String,
        fromBranchName: String,
        toBranchId: String,
        toBranchName: String,
        quantity: Double,
        notes: String,
        transferredBy: String = "Store Manager",
        transferredByRole: String = "STAFF",
        actor: User? = null,
        approvalProof: TransferApprovalProof? = null,
        transferId: String? = null
    ): StockTransfer = recordStockTransfer(
        productId = productId,
        fromBranchId = fromBranchId,
        fromBranchName = fromBranchName,
        toBranchId = toBranchId,
        toBranchName = toBranchName,
        quantity = quantity,
        notes = notes,
        transferredBy = transferredBy,
        transferredByRole = transferredByRole,
        actor = actor,
        approvalProof = approvalProof,
        transferId = transferId
    )

    suspend fun deleteStockTransfer(transferId: String, actor: User? = null) {
        requirePermission(actor, "DELETE_STOCK_TRANSFER", transferId) {
            it.role == UserRole.OWNER || it.role == UserRole.MANAGER
        }
        branchTransferManager.deleteStockTransfer(transferId)
    }

    // -------------------------------------------------------------
    // SUBSCRIPTION, VOUCHERS & SUPABASE ADMIN LICENSING
    // -------------------------------------------------------------
    val redeemedVouchers: Flow<List<RedeemedVoucher>> = subscriptionManager.redeemedVouchers
    val allPaymentRequests: Flow<List<PaymentVerificationRequest>> = paymentVerificationDao.getAllRequests()

    // -------------------------------------------------------------
    // SINGLE-SHOP MULTI-DEVICE MANAGEMENT (+1,000 FRw/month/device)
    // -------------------------------------------------------------
    val allShopDevices: Flow<List<ShopDevice>> = shopDeviceDao.getAllDevices()

    suspend fun getAllShopDevicesList(): List<ShopDevice> = shopDeviceDao.getAllDevicesList()

    suspend fun getActiveDevicesCount(): Int = shopDeviceDao.getActiveDevicesCount().coerceAtLeast(1)

    suspend fun ensureOwnerPrimaryDevice(
        deviceId: String,
        shopProfile: ShopProfile,
        ownerUser: User?,
        mainBranch: Branch?
    ): ShopDevice = withContext(Dispatchers.IO) {
        require(deviceId.isNotBlank()) { "A stable device ID is required before cloud registration." }
        val detectedDeviceName = "${android.os.Build.MANUFACTURER} ${android.os.Build.MODEL}"
            .trim().take(120).ifBlank { "Android Owner Terminal" }
        val existing = shopDeviceDao.getAllDevicesList()

        // A paired terminal keeps its own registry row. Never turn a joined cashier/manager
        // phone into the shop owner's primary device.
        existing.firstOrNull { it.deviceId == deviceId }?.let { return@withContext it }

        val existingPrimary = existing.firstOrNull { it.isOwnerPrimary }
        val suppliedOwner = ownerUser
            ?: throw SecurityException("A registered shop owner is required before the primary device can sync.")
        val owner = userDao.getUserById(suppliedOwner.id)
            ?.takeIf { it.isActive && it.role == UserRole.OWNER }
            ?: throw SecurityException("The shop owner account is no longer active. Re-authenticate before registering this terminal.")
        val username = owner.username.trim().lowercase(Locale.ROOT)
        val phone = owner.phone.ifBlank { shopProfile.phone }.trim()
        val normalizedPhone = phone.filter { it.isDigit() }.takeLast(9)
        require(username.length >= 2 && normalizedPhone.length == 9 && shopProfile.shopName.isNotBlank()) {
            "Complete the shop owner's username, shop name and registered 9-digit phone number before cloud sync. Local records remain on this device."
        }
        val shopSyncKey = existingPrimary?.shopSyncKey?.takeIf { it.isNotBlank() }
            ?: SupabaseAdminClient.computeShopSyncKey(username, phone)

        if (existingPrimary != null) {
            // Reinstalling BeBoss creates a new local device ID. Rebind the owner primary
            // only when no existing local row already owns the current device ID.
            val refreshed = existingPrimary.copy(
                shopSyncKey = shopSyncKey,
                deviceId = deviceId,
                assignedUserId = owner.id,
                assignedUsername = username,
                assignedUserName = owner.name,
                deviceName = detectedDeviceName,
                role = owner.role.name,
                branchId = mainBranch?.id ?: existingPrimary.branchId,
                branchName = mainBranch?.name ?: existingPrimary.branchName,
                isActive = true,
                syncedToSupabase = false,
                updatedAt = System.currentTimeMillis()
            )
            shopDeviceDao.insertOrUpdate(refreshed)
            return@withContext refreshed
        }

        val primary = ShopDevice(
            id = "${shopSyncKey}::PRIMARY",
            shopSyncKey = shopSyncKey,
            deviceId = deviceId,
            deviceName = detectedDeviceName,
            joinCode = "OWNER",
            assignedUserId = owner.id,
            assignedUsername = username,
            assignedUserName = owner.name,
            role = owner.role.name,
            branchId = mainBranch?.id ?: "main_branch",
            branchName = mainBranch?.name ?: "Main Store",
            isOwnerPrimary = true,
            isActive = true,
            monthlyFeeAddonRwf = 0
        )
        shopDeviceDao.insertOrUpdate(primary)
        primary
    }

    suspend fun addSecondaryShopDevice(
        deviceName: String,
        assignedUser: User,
        branch: Branch?,
        creatorDeviceId: String,
        actor: User? = null
    ): ShopDevice = withContext(Dispatchers.IO) {
        val allUsers = userDao.getAllUsersDirect()
        val ownerUser = allUsers.firstOrNull { it.role == UserRole.OWNER && it.isActive }
        val principal = actor ?: ownerUser ?: allUsers.firstOrNull { it.isActive }
            ?: throw SecurityException("An active shop user is required before adding devices.")
        val targetBranch = branch
            ?: branchDao.getBranchById(assignedUser.assignedBranchId)
            ?: branchDao.getMainBranch()
            ?: branchDao.getAllActiveBranchesList().firstOrNull()
            ?: throw IllegalStateException("Create an active branch before registering a device.")
        val staff = allUsers.firstOrNull { it.id == assignedUser.id }
            ?: throw SecurityException("The selected staff member does not belong to this shop.")
        require(staff.isActive && staff.role != UserRole.OWNER) {
            "Select an active Manager or Cashier account for this terminal."
        }
        require(targetBranch.isActive) { "The selected branch is inactive." }
        require(staff.assignedBranchId.isBlank() || staff.assignedBranchId == targetBranch.id) {
            "The selected staff account is assigned to a different branch."
        }

        requirePermission(actor, "ADD_SHOP_DEVICE", deviceName) {
            it.role == UserRole.OWNER || it.role == UserRole.MANAGER
        }
        if (principal.role != UserRole.OWNER) {
            require(
                principal.role == UserRole.MANAGER &&
                    (principal.assignedBranchId == targetBranch.id || targetBranch.managerUserId == principal.id)
            ) { "A branch manager can only register terminals for the branch they manage." }
            require(staff.assignedBranchId == targetBranch.id) {
                "A branch manager may assign only staff explicitly assigned to their branch."
            }
        }

        require(SupabaseAdminClient.isConfigured()) {
            "Connect to the internet before registering a terminal. No device or join code was created."
        }
        require(creatorDeviceId.isNotBlank()) { "This terminal has no registered device identity. Sign in again." }

        val profile = getShopProfileDirect()
        val primaryDevice = shopDeviceDao.getAllDevicesList().firstOrNull { it.isOwnerPrimary }
        val ownerUsername = ownerUser?.username?.trim()?.lowercase(Locale.ROOT)
            ?: primaryDevice?.assignedUsername?.trim()?.lowercase(Locale.ROOT).orEmpty()
        val ownerPhone = ownerUser?.phone?.ifBlank { profile.phone } ?: profile.phone
        require(ownerUsername.length >= 2 && ownerUsername.matches(Regex("[a-z0-9._-]{2,80}")) &&
            ownerPhone.filter { it.isDigit() }.takeLast(9).length == 9 && profile.shopName.isNotBlank()) {
            "Complete the registered shop owner's username, phone and shop name before adding another device."
        }
        val shopSyncKey = primaryDevice?.shopSyncKey?.takeIf { it.isNotBlank() }
            ?: SupabaseAdminClient.computeShopSyncKey(ownerUsername, ownerPhone)
        val issuerDevice = shopDeviceDao.getByDeviceId(creatorDeviceId)
            ?: throw SecurityException("This terminal is not registered to the signed-in shop account.")
        require(issuerDevice.isActive && issuerDevice.assignedUserId == principal.id) {
            "The current terminal is not assigned to the signed-in shop user."
        }
        require(issuerDevice.shopSyncKey == shopSyncKey) {
            "The current terminal is registered to a different shop."
        }

        // Publish authoritative actor, staff and branch metadata before asking the
        // database to authorize the invitation. All cloud writes must succeed.
        require(SupabaseAdminClient.upsertShopAccount(
            shopProfile = profile,
            ownerUser = ownerUser,
            branchCount = branchDao.getBranchCount().coerceAtLeast(1),
            workerCount = allUsers.count { it.isActive }.coerceAtLeast(1),
            deviceCount = shopDeviceDao.getActiveDevicesCount().coerceAtLeast(1),
            shopSyncKeyOverride = shopSyncKey,
            shopOwnerUsernameOverride = ownerUsername
        )) { "The shop account could not be verified in BeBoss Cloud. Check your connection and sync again." }
        require(SupabaseAdminClient.upsertShopUsers(shopSyncKey, profile.shopName, allUsers)) {
            "Staff permissions could not be synchronized to the cloud. No device was registered."
        }
        val activeBranches = branchDao.getAllActiveBranchesList()
        require(SupabaseAdminClient.upsertShopBranches(shopSyncKey, profile.shopName, activeBranches)) {
            "Branch assignments could not be synchronized to the cloud. No device was registered."
        }
        require(SupabaseAdminClient.upsertShopDevice(shopSyncKey, profile.shopName, issuerDevice)) {
            "The issuing terminal could not be verified in the cloud. No device was registered."
        }

        val now = System.currentTimeMillis()
        val joinCode = SupabaseAdminClient.generateShopDeviceJoinCode()
        val newDev = ShopDevice(
            id = UUID.randomUUID().toString(),
            shopSyncKey = shopSyncKey,
            deviceId = "",
            deviceName = deviceName.trim().ifBlank { "${staff.name}'s Terminal" },
            joinCode = joinCode,
            assignedUserId = staff.id,
            assignedUsername = staff.username.trim().lowercase(Locale.ROOT),
            assignedUserName = staff.name,
            role = staff.role.name,
            branchId = targetBranch.id,
            branchName = targetBranch.name,
            isOwnerPrimary = false,
            isActive = true,
            monthlyFeeAddonRwf = OfflineSubscriptionManager.PER_EXTRA_DEVICE_FEE_RWF,
            syncedToSupabase = false,
            createdAt = now,
            updatedAt = now
        )

        // Register the empty device slot first (the cloud column never receives the
        // plaintext invite), then atomically issue its SHA-256-only invitation.
        require(SupabaseAdminClient.upsertShopDevice(shopSyncKey, profile.shopName, newDev)) {
            "The device slot could not be saved in Supabase. No local device was created."
        }
        val inviteIssued = SupabaseAdminClient.issueShopDeviceInvite(
            shopSyncKey = shopSyncKey,
            deviceRecordId = newDev.id,
            joinCode = joinCode,
            createdByDeviceId = creatorDeviceId,
            createdByUserId = principal.id,
            branchId = targetBranch.id,
            expiresAt = now + 60L * 60L * 1000L
        )
        if (!inviteIssued) {
            SupabaseAdminClient.deleteShopDeviceInCloud(shopSyncKey, newDev.id)
            throw IllegalStateException(
                "Supabase rejected the device invitation. Verify your branch manager assignment, staff role and cloud sync, then retry."
            )
        }

        val branchesCount = activeBranches.size.coerceAtLeast(1)
        val workersCount = allUsers.count { it.isActive }.coerceAtLeast(1)
        val devicesCount = (shopDeviceDao.getActiveDevicesCount() + 1).coerceAtLeast(1)
        val newPricing = OfflineSubscriptionManager.calculateSubscriptionPrice(
            branchCount = branchesCount,
            workerCount = workersCount,
            durationMonths = 1,
            deviceCount = devicesCount
        )
        val updatedProf = profile.copy(
            monthlyFeeRwf = newPricing.monthlySubtotal,
            deviceCountLimit = maxOf(profile.deviceCountLimit, devicesCount),
            updatedAt = now
        )
        if (!SupabaseAdminClient.upsertShopAccount(
            shopProfile = updatedProf,
            ownerUser = ownerUser,
            branchCount = branchesCount,
            workerCount = workersCount,
            deviceCount = devicesCount,
            shopSyncKeyOverride = shopSyncKey,
            shopOwnerUsernameOverride = ownerUsername
        )) {
            SupabaseAdminClient.revokeShopDeviceInvites(shopSyncKey, newDev.id, creatorDeviceId, principal.id)
            SupabaseAdminClient.deleteShopDeviceInCloud(shopSyncKey, newDev.id)
            throw IllegalStateException("The shop device count could not be updated in Supabase. The invitation was cancelled.")
        }

        // Only now expose the device as registered in Room/UI.
        val registered = newDev.copy(syncedToSupabase = true)
        shopDeviceDao.insertOrUpdate(registered)
        shopProfileDao.insertOrUpdateProfile(updatedProf)
        recordLocalAudit(
            actorName = principal.name,
            actorRole = principal.role.name,
            action = "ADD_SHOP_DEVICE",
            targetId = registered.deviceName,
            details = "Registered cloud device for @${registered.assignedUsername} on branch ${targetBranch.code}."
        )
        registered
    }

    suspend fun toggleShopDeviceActive(
        deviceId: String,
        isActive: Boolean,
        actor: User? = null,
        actorDeviceId: String = ""
    ) = withContext(Dispatchers.IO) {
        requirePermission(actor, "TOGGLE_SHOP_DEVICE", deviceId) {
            it.role == UserRole.OWNER || it.role == UserRole.MANAGER
        }
        val existing = shopDeviceDao.getDeviceById(deviceId) ?: return@withContext
        if (existing.isOwnerPrimary) return@withContext
        val principal = actor ?: userDao.getAllUsersDirect().firstOrNull { it.role == UserRole.OWNER }
            ?: throw SecurityException("A signed-in shop user is required.")
        val branch = branchDao.getBranchById(existing.branchId)
            ?: throw IllegalStateException("The device's assigned branch no longer exists.")
        if (principal.role != UserRole.OWNER) {
            require(principal.role == UserRole.MANAGER &&
                (principal.assignedBranchId == branch.id || branch.managerUserId == principal.id)) {
                "A branch manager can only manage terminals in the branch they manage."
            }
        }
        require(SupabaseAdminClient.isConfigured()) {
            "Connect to the internet before changing a cloud device's status."
        }
        val profile = getShopProfileDirect()
        val users = userDao.getAllUsersDirect()
        val ownerUser = users.firstOrNull { it.role == UserRole.OWNER }
        val now = System.currentTimeMillis()
        val updated = existing.copy(isActive = isActive, syncedToSupabase = false, updatedAt = now)
        require(SupabaseAdminClient.setShopDeviceActive(
            shopSyncKey = existing.shopSyncKey,
            deviceRecordId = existing.id,
            actorDeviceId = actorDeviceId,
            actorUserId = principal.id,
            isActive = isActive
        )) {
            "Supabase rejected this device status change. Check your branch assignment and cloud connection."
        }
        val devicesCount = (shopDeviceDao.getActiveDevicesCount() +
            if (existing.isActive != isActive) if (isActive) 1 else -1 else 0).coerceAtLeast(1)
        val branchesCount = branchDao.getBranchCount().coerceAtLeast(1)
        val workersCount = users.count { it.isActive }.coerceAtLeast(1)
        val newPricing = OfflineSubscriptionManager.calculateSubscriptionPrice(
            branchesCount, workersCount, 1, devicesCount
        )
        val updatedProf = profile.copy(monthlyFeeRwf = newPricing.monthlySubtotal, updatedAt = now)
        require(SupabaseAdminClient.upsertShopAccount(
            shopProfile = updatedProf,
            ownerUser = ownerUser,
            branchCount = branchesCount,
            workerCount = workersCount,
            deviceCount = devicesCount,
            shopSyncKeyOverride = existing.shopSyncKey,
            shopOwnerUsernameOverride = ownerUser?.username
        )) { "The device status changed, but the subscription summary could not be synchronized." }
        shopDeviceDao.insertOrUpdate(updated.copy(syncedToSupabase = true))
        shopProfileDao.insertOrUpdateProfile(updatedProf)
        recordLocalAudit(
            actorName = principal.name,
            actorRole = principal.role.name,
            action = if (isActive) "ENABLE_SHOP_DEVICE" else "PAUSE_SHOP_DEVICE",
            targetId = existing.deviceName,
            details = "Device status set to ${if (isActive) "ACTIVE" else "PAUSED"} in branch ${branch.name}."
        )
    }

    suspend fun deleteShopDevice(
        deviceRecordId: String,
        actor: User? = null,
        actorDeviceId: String = ""
    ) = withContext(Dispatchers.IO) {
        requirePermission(actor, "DELETE_SHOP_DEVICE", deviceRecordId) {
            it.role == UserRole.OWNER || it.role == UserRole.MANAGER
        }
        val existing = shopDeviceDao.getDeviceById(deviceRecordId) ?: return@withContext
        if (existing.isOwnerPrimary) return@withContext
        val principal = actor ?: userDao.getAllUsersDirect().firstOrNull { it.role == UserRole.OWNER }
            ?: throw SecurityException("A signed-in shop user is required.")
        val branch = branchDao.getBranchById(existing.branchId)
            ?: throw IllegalStateException("The device's assigned branch no longer exists.")
        if (principal.role != UserRole.OWNER) {
            require(principal.role == UserRole.MANAGER &&
                (principal.assignedBranchId == branch.id || branch.managerUserId == principal.id)) {
                "A branch manager can only remove terminals in the branch they manage."
            }
        }
        require(SupabaseAdminClient.isConfigured()) {
            "Connect to the internet before removing a registered cloud device."
        }
        require(actorDeviceId.isNotBlank()) { "This terminal has no registered device identity." }
        require(SupabaseAdminClient.deleteShopDeviceAuthorized(
            shopSyncKey = existing.shopSyncKey,
            deviceRecordId = deviceRecordId,
            actorDeviceId = actorDeviceId,
            actorUserId = principal.id
        )) {
            "Supabase rejected device removal. Check that you manage this branch and that the cloud is reachable."
        }

        val profile = getShopProfileDirect()
        val users = userDao.getAllUsersDirect()
        val ownerUser = users.firstOrNull { it.role == UserRole.OWNER }
        val primaryDevice = shopDeviceDao.getAllDevicesList().firstOrNull { it.isOwnerPrimary }
        val devicesCount = (shopDeviceDao.getActiveDevicesCount() - if (existing.isActive) 1 else 0).coerceAtLeast(1)
        val branchesCount = branchDao.getBranchCount().coerceAtLeast(1)
        val workersCount = users.count { it.isActive }.coerceAtLeast(1)
        val newPricing = OfflineSubscriptionManager.calculateSubscriptionPrice(
            branchesCount, workersCount, 1, devicesCount
        )
        val updatedProf = profile.copy(monthlyFeeRwf = newPricing.monthlySubtotal, updatedAt = System.currentTimeMillis())
        shopDeviceDao.deleteById(deviceRecordId)
        shopProfileDao.insertOrUpdateProfile(updatedProf)
        require(SupabaseAdminClient.upsertShopAccount(
            shopProfile = updatedProf,
            ownerUser = ownerUser,
            branchCount = branchesCount,
            workerCount = workersCount,
            deviceCount = devicesCount,
            shopSyncKeyOverride = existing.shopSyncKey,
            shopOwnerUsernameOverride = primaryDevice?.assignedUsername
        )) { "The device was removed, but the shop device count could not be synchronized." }
        recordLocalAudit(
            actorName = principal.name,
            actorRole = principal.role.name,
            action = "DELETE_SHOP_DEVICE",
            targetId = existing.deviceName,
            details = "Removed terminal from branch ${branch.name}."
        )
    }

    /**
     * Pairs a new Android phone/tablet to an existing shop in Supabase using the shop owner's
     * username, registered phone, and Device Join Code generated by the shop owner (+1,000 FRw/device/mo).
     * Pulls all shop products, branches, sales, customers, users, and subscription state automatically.
     */
    suspend fun joinExistingShopFromCloud(
        context: Context,
        ownerUsername: String,
        ownerPhone: String,
        deviceJoinCode: String,
        thisDeviceName: String,
        assignedPin: String,
        assignedPassword: String
    ): JoinShopCloudResult = withContext(Dispatchers.IO) {
        if (!SupabaseAdminClient.isConfigured()) {
            return@withContext JoinShopCloudResult(
                success = false,
                message = "Supabase cloud configuration is required to pair this device."
            )
        }
        try {
            val cleanUser = ownerUsername.trim().lowercase(Locale.ROOT)
            val cleanPhone = ownerPhone.trim()
            val cleanJoin = deviceJoinCode.trim().uppercase(Locale.ROOT)
            val shopSyncKey = SupabaseAdminClient.computeShopSyncKey(cleanUser, cleanPhone)

            val hardwareDeviceId = SupabaseAdminClient.getOrCreateDeviceId(context)
            // The shared enrollment endpoint validates the owner identity + one-time
            // invitation, binds this exact installation to its pre-assigned staff and
            // branch slot, and stores a revocable device token in Android Keystore
            // before any tenant data is read. This also works after legacy sync is retired.
            val matchedDevice = SupabaseAdminClient.redeemAndEnrollAndroidStaffDevice(
                ownerUsername = cleanUser,
                ownerPhone = cleanPhone,
                joinCode = cleanJoin,
                hardwareDeviceId = hardwareDeviceId,
                deviceName = thisDeviceName
            ) ?: return@withContext JoinShopCloudResult(
                success = false,
                message = "BeBoss could not validate this Join Existing Shop invitation or securely enroll this Android device. Check the shop username, registered phone, one-time code, network and assigned branch."
            )
            val remoteShop = SupabaseAdminClient.fetchShopAccountById(shopSyncKey)
                ?: return@withContext JoinShopCloudResult(
                    success = false,
                    message = "The invitation was redeemed and this Android device was securely registered, but the cloud shop profile could not yet be loaded. Retry Join Existing Shop on this same device; the single-use code remains bound to this installation."
                )
            val remoteDevices = SupabaseAdminClient.fetchShopDevicesForShop(shopSyncKey)
                .filterNot { it.id == matchedDevice.id } + matchedDevice
            val appCfg = SupabaseAdminClient.fetchPublicAppConfig()
            if (appCfg != null) {
                OfflineSubscriptionManager.saveDynamicPaymentConfig(context, appCfg)
            }

            // Recover only complete, newest snapshot generations from the registered devices.
            // Merging arbitrary rows from an incomplete backup can silently omit branch records.
            val receivedSnapshots = SupabaseAdminClient.fetchShopBranchSnapshots(shopSyncKey)
            val snapshots = SupabaseAdminClient.latestCompleteSnapshotChunks(receivedSnapshots)
            val sourceDeviceIds = receivedSnapshots
                .map { it.deviceId.replace(Regex("#c\\d+$"), "") }
                .filter { it.isNotBlank() }
                .toSet()
            val recoveredDeviceIds = snapshots
                .map { it.deviceId.replace(Regex("#c\\d+$"), "") }
                .filter { it.isNotBlank() }
                .toSet()

            if (snapshots.isEmpty() || recoveredDeviceIds != sourceDeviceIds) {
                val incompleteCount = (sourceDeviceIds - recoveredDeviceIds).size
                val reason = if (receivedSnapshots.isEmpty()) {
                    "No cloud backup has been uploaded for this shop yet."
                } else if (incompleteCount > 0) {
                    "Cloud backups for $incompleteCount registered device(s) are incomplete or corrupt."
                } else {
                    "No complete cloud backup generation is available for this shop."
                }
                return@withContext JoinShopCloudResult(
                    success = false,
                    message = "$reason Keep the original device safe, connect it to the internet, run a full Sync, and then retry recovery. No local shop profile or business records were changed."
                )
            }

            // Decode every selected chunk before merging any of them. A malformed final
            // chunk must not leave a first-time installation with a knowingly partial restore.
            val decodedSnapshots = snapshots.map { snap ->
                ShopDataTransferManager.parseShopPackageString(snap.payloadToken)
            }
            decodedSnapshots.forEach { decoded ->
                mergeShopDataPackageLww(decoded)
            }

            // Ensure ShopProfile exists and mirrors cloud subscription state
            val existingProfile = shopProfileDao.getShopProfileDirect() ?: ShopProfile()
            val now = System.currentTimeMillis()
            val syncedProfile = existingProfile.copy(
                id = 1L,
                shopName = remoteShop.shopName,
                businessType = com.beboss.shopmgmt.util.BusinessCatalog.normalize(remoteShop.businessType),
                name = remoteShop.ownerName.ifBlank { existingProfile.name },
                email = "${remoteShop.ownerUsername.ifBlank { cleanUser }}@beboss.rw",
                phone = remoteShop.ownerPhone.ifBlank { cleanPhone },
                subscriptionStatus = remoteShop.subscriptionStatus,
                subscriptionExpiresAt = remoteShop.subscriptionExpiresAt,
                monthlyFeeRwf = remoteShop.monthlyFeeRwf,
                deviceCountLimit = remoteShop.deviceLimit,
                adminWhatsAppNumber = remoteShop.adminWhatsApp.ifBlank { appCfg?.adminWhatsAppNumber.orEmpty() },
                autoUnlockedAt = remoteShop.autoUnlockedAt,
                lastAppliedCloudUnlockAt = remoteShop.autoUnlockedAt,
                // This device is joining an established shop. Use that shop's cloud
                // update as its licensing baseline, not this fresh installation's
                // unregistered local trial-start timestamp.
                trialStartedAt = remoteShop.updatedAt,
                lastSyncedAt = now,
                updatedAt = now
            )
            shopProfileDao.insertOrUpdateProfile(syncedProfile)

            // Sync remote devices list locally and register this hardware ID on the matched slot
            for (rd in remoteDevices) {
                val isMine = rd.id == matchedDevice.id
                val localDev = ShopDevice(
                    id = rd.id,
                    shopSyncKey = rd.shopSyncKey,
                    deviceId = if (isMine) hardwareDeviceId else rd.deviceId,
                    deviceName = if (isMine) thisDeviceName.trim().ifBlank { rd.deviceName } else rd.deviceName,
                    // The plaintext invite exists only on the issuing terminal's local
                    // Room row. It is never returned from Supabase or copied to a joined device.
                    joinCode = if (isMine || rd.deviceId.isNotBlank()) "" else shopDeviceDao.getDeviceById(rd.id)?.joinCode.orEmpty(),
                    assignedUserId = rd.assignedUserId,
                    assignedUsername = rd.assignedUsername,
                    assignedUserName = rd.assignedUserName,
                    role = rd.role,
                    branchId = rd.branchId,
                    branchName = rd.branchName,
                    isOwnerPrimary = rd.isOwnerPrimary,
                    isActive = rd.isActive,
                    monthlyFeeAddonRwf = rd.monthlyFeeAddonRwf,
                    lastSyncedAt = if (isMine) now else rd.lastSyncedAt,
                    syncedToSupabase = true,
                    createdAt = rd.createdAt,
                    updatedAt = if (isMine) now else rd.updatedAt
                )
                shopDeviceDao.insertOrUpdate(localDev)
                if (isMine) {
                    SupabaseAdminClient.upsertShopDevice(shopSyncKey, syncedProfile.shopName, localDev)
                }
            }

            // Create / update the assigned staff user on this terminal with the operator's chosen PIN & password
            val parsedRole = try { UserRole.valueOf(matchedDevice.role) } catch (_: Exception) { UserRole.CASHIER }
            val existingUser = userDao.getUserById(matchedDevice.assignedUserId)
                ?: userDao.getUserByUsername(matchedDevice.assignedUsername)
            val baseUser = User.defaultForRole(
                name = matchedDevice.assignedUserName.ifBlank { matchedDevice.assignedUsername },
                username = matchedDevice.assignedUsername.ifBlank { "staff" },
                role = parsedRole,
                pin = "",
                phone = ""
            )
            val pairedUser = (existingUser ?: baseUser).copy(
                id = existingUser?.id ?: matchedDevice.assignedUserId.ifBlank { baseUser.id },
                name = matchedDevice.assignedUserName.ifBlank { existingUser?.name ?: "Staff" },
                username = matchedDevice.assignedUsername.ifBlank { existingUser?.username ?: "staff" },
                role = parsedRole,
                assignedBranchId = matchedDevice.branchId.ifBlank { "main_branch" },
                assignedBranchName = matchedDevice.branchName.ifBlank { "Main Store" },
                pinHash = SecurityUtils.hashPin(assignedPin),
                password = SecurityUtils.hashPassword(assignedPassword),
                isActive = true,
                updatedAt = now
            )
            userDao.insertUser(pairedUser)
            ensureDefaultBranches()

            JoinShopCloudResult(
                success = true,
                message = "Device paired to '${remoteShop.shopName}'! All products, branches, sales & customers synced automatically.",
                shopName = remoteShop.shopName,
                signedInUser = pairedUser
            )
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            JoinShopCloudResult(
                success = false,
                message = "Cloud pairing failed: ${e.safeMessage("Unable to pair with shop right now.")}"
            )
        }
    }

    suspend fun redeemVoucher(
        voucherCode: String,
        shopProfile: ShopProfile,
        branchCount: Int,
        workerCount: Int,
        ownerUsername: String = "",
        ownerPhoneOverride: String = "",
        ownerUser: User? = null
    ): VoucherValidationResult {
        val rawCode = voucherCode.trim()
        val isBb3 = rawCode.startsWith("BB3-", ignoreCase = true)
        val normalizedCode = if (isBb3) rawCode else rawCode.uppercase()
        val effectiveUser = ownerUsername.ifBlank { ownerUser?.username.orEmpty() }
        val effectivePhone = ownerPhoneOverride.ifBlank { shopProfile.phone }

        // Legacy BB2 has its own online verifier which checks the exact ISSUED row and
        // atomically redeems it. Do not pre-claim it here or the legacy verifier would
        // see REDEEMED and reject the first legitimate redemption.
        // New BB3 can be claimed online for cross-device anti-replay, while still
        // supporting offline public-key verification when the cloud is unreachable.
        val cloudRecord = if (
            SupabaseAdminClient.isConfigured() &&
            isBb3 &&
            effectiveUser.isNotBlank() &&
            effectivePhone.isNotBlank()
        ) {
            SupabaseAdminClient.verifyAndMarkCodeRedeemedInCloud(
                unlockCode = normalizedCode,
                username = effectiveUser,
                phone = effectivePhone
            )
        } else null

        when (cloudRecord?.status) {
            "REVOKED" -> return VoucherValidationResult(
                isValid = false,
                daysToAdd = 0,
                message = "This unlock code was revoked by BeBoss Admin and cannot be activated.",
                planName = ""
            )
            "REDEEMED" -> return VoucherValidationResult(
                isValid = false,
                daysToAdd = 0,
                message = "This BB3 unlock code has already been redeemed on another device.",
                planName = ""
            )
            "CLAIM_FAILED" -> return VoucherValidationResult(
                isValid = false,
                daysToAdd = 0,
                message = "BeBoss could not securely reserve this code online. Check your connection and retry before activating it.",
                planName = ""
            )
        }

        val res = subscriptionManager.redeemVoucher(
            voucherCode = normalizedCode,
            shopProfile = shopProfile,
            branchCount = branchCount,
            workerCount = workerCount,
            ownerUsername = effectiveUser,
            ownerPhoneOverride = effectivePhone
        )
        if (res.isValid) {
            val existingReqs = paymentVerificationDao.getAllRequestsList()
            existingReqs.filter { request ->
                if (isBb3) {
                    request.generatedUnlockCode.trim() == normalizedCode
                } else {
                    request.generatedUnlockCode.equals(normalizedCode, ignoreCase = true)
                }
            }.forEach { request ->
                paymentVerificationDao.updateCloudApproval(
                    request.id,
                    "REDEEMED",
                    normalizedCode,
                    request.approvalMode
                )
            }
            if (SupabaseAdminClient.isConfigured()) {
                val updatedProf = shopProfileDao.getShopProfileDirect() ?: shopProfile
                val activeDevices = getActiveDevicesCount()
                val primaryDevice = shopDeviceDao.getAllDevicesList().firstOrNull { it.isOwnerPrimary }
                val canonicalOwnerUsername = primaryDevice?.assignedUsername?.takeIf { it.isNotBlank() }
                    ?: ownerUser?.takeIf { it.role == UserRole.OWNER }?.username.orEmpty()
                val canonicalShopKey = primaryDevice?.shopSyncKey?.takeIf { it.isNotBlank() }
                    ?: SupabaseAdminClient.computeShopSyncKey(canonicalOwnerUsername, updatedProf.phone)
                SupabaseAdminClient.upsertShopAccount(
                    shopProfile = updatedProf,
                    ownerUser = ownerUser?.takeIf { it.role == UserRole.OWNER },
                    branchCount = branchCount,
                    workerCount = workerCount,
                    deviceCount = activeDevices,
                    shopSyncKeyOverride = canonicalShopKey,
                    shopOwnerUsernameOverride = canonicalOwnerUsername
                )
            }
        }
        return res
    }

    suspend fun submitPaymentVerificationRequest(
        request: PaymentVerificationRequest,
        shopProfile: ShopProfile,
        ownerUser: User?
    ): Boolean = withContext(Dispatchers.IO) {
        val suppliedOwner = ownerUser
            ?: throw SecurityException("Only the signed-in shop owner can submit subscription payment proof.")
        val owner = userDao.getUserById(suppliedOwner.id)
            ?.takeIf { it.isActive && it.role == UserRole.OWNER }
            ?: throw SecurityException("The shop owner account is inactive or no longer registered.")
        val primaryDevice = shopDeviceDao.getAllDevicesList().firstOrNull {
            it.isOwnerPrimary && it.isActive && it.assignedUserId == owner.id
        } ?: throw SecurityException("A registered active primary-owner terminal is required to submit payment proof.")

        // 1. Always persist offline-first in Room only after checking the owner and terminal.
        paymentVerificationDao.insertOrUpdate(request)

        // 2. Sync to Supabase if configured & reachable
        if (SupabaseAdminClient.isConfigured()) {
            val uploaded = SupabaseAdminClient.submitPaymentRequest(request)
            val primaryDevice = shopDeviceDao.getAllDevicesList().firstOrNull { it.isOwnerPrimary }
            val canonicalOwnerUsername = primaryDevice?.assignedUsername?.takeIf { it.isNotBlank() }
                ?: ownerUser?.takeIf { it.role == UserRole.OWNER }?.username.orEmpty()
            val canonicalShopKey = primaryDevice?.shopSyncKey?.takeIf { it.isNotBlank() }
                ?: SupabaseAdminClient.computeShopSyncKey(canonicalOwnerUsername, shopProfile.phone)
            val accountUploaded = SupabaseAdminClient.upsertShopAccount(
                shopProfile = shopProfile,
                ownerUser = owner,
                branchCount = request.branchCount,
                workerCount = request.workerCount,
                deviceCount = request.deviceCount.coerceAtLeast(1),
                shopSyncKeyOverride = canonicalShopKey,
                shopOwnerUsernameOverride = canonicalOwnerUsername
            )
            if (uploaded && accountUploaded) {
                paymentVerificationDao.markSynced(request.id)
            }
            return@withContext uploaded && accountUploaded
        }
        false
    }

    suspend fun syncPendingAdminDataWithSupabase(
        shopProfile: ShopProfile,
        ownerUser: User?,
        branchCount: Int,
        workerCount: Int,
        deviceCount: Int = 1,
        context: Context? = null
    ): SupabaseSyncResult = withContext(Dispatchers.IO) {
        if (!SupabaseAdminClient.isConfigured()) {
            return@withContext SupabaseSyncResult(
                success = false,
                message = "Supabase credentials are not configured. Verification saved offline."
            )
        }
        try {
            val identityPrimary = shopDeviceDao.getAllDevicesList().firstOrNull { it.isOwnerPrimary }
            val registeredOwner = ownerUser?.takeIf { it.role == UserRole.OWNER }
            val username = registeredOwner?.username?.trim()?.lowercase(Locale.ROOT)
                ?: identityPrimary?.assignedUsername?.trim()?.lowercase(Locale.ROOT).orEmpty()
            val phone = registeredOwner?.phone?.ifBlank { shopProfile.phone }?.trim() ?: shopProfile.phone.trim()
            val phoneDigits = phone.filter { it.isDigit() }.takeLast(9)
            if (username.length < 2 || !username.matches(Regex("[a-z0-9._-]{2,80}")) ||
                phoneDigits.length != 9 || shopProfile.shopName.isBlank()) {
                return@withContext SupabaseSyncResult(
                    success = false,
                    message = "Cloud sync paused: complete the registered shop owner's name, username and 9-digit phone on this device. No placeholder shop identity was uploaded."
                )
            }
            val shopSyncKey = identityPrimary?.shopSyncKey?.takeIf { it.isNotBlank() }
                ?: SupabaseAdminClient.computeShopSyncKey(username, phone)

            // Never query or apply subscription state merely because this installation
            // can derive an owner's tenant key. A registered active terminal assigned
            // to an active local shop user must exist first.
            val currentHardwareId = context?.let { SupabaseAdminClient.getOrCreateDeviceId(it) }
            val currentTerminal = if (!currentHardwareId.isNullOrBlank()) {
                shopDeviceDao.getByDeviceId(currentHardwareId)
            } else {
                identityPrimary
            }
            val terminalUser = currentTerminal?.let { userDao.getUserById(it.assignedUserId) }
            if (currentTerminal == null ||
                !currentTerminal.isActive ||
                !currentTerminal.isOwnerPrimary ||
                currentTerminal.shopSyncKey != shopSyncKey ||
                terminalUser == null ||
                !terminalUser.isActive ||
                terminalUser.role != UserRole.OWNER ||
                terminalUser.role.name != currentTerminal.role ||
                ownerUser?.id != terminalUser.id
            ) {
                return@withContext SupabaseSyncResult(
                    success = false,
                    message = "Cloud licensing was not checked because this installation is not paired to an active shop user."
                )
            }

            var directAutoUnlocked = false
            var allDevicesUploaded = false
            var allPaymentRequestsUploaded = true

            var effectiveProfile = shopProfile
            // Remember when the shop row already carries the license extension
            // so the payment-request fallback below cannot add the same days twice.
            var cloudSubscriptionAlreadyUpdated = false

            // 1. Fetch Admin's global live WhatsApp & MoMo/Airtel USSD numbers
            val appCfg = SupabaseAdminClient.fetchPublicAppConfig()
            if (appCfg != null) {
                OfflineSubscriptionManager.saveDynamicPaymentConfig(context, appCfg)
                if (appCfg.adminWhatsAppNumber.isNotBlank() && appCfg.adminWhatsAppNumber != effectiveProfile.adminWhatsAppNumber) {
                    effectiveProfile = effectiveProfile.copy(adminWhatsAppNumber = appCfg.adminWhatsAppNumber)
                    shopProfileDao.insertOrUpdateProfile(effectiveProfile)
                }
            }

            // 2. Fetch remote shop account & apply Admin direct auto-unlock / expiry extension / lock
            val remoteShop = SupabaseAdminClient.fetchShopAccountById(shopSyncKey)
            if (remoteShop != null) {
                ClockGuard.observeTrustedEpoch(remoteShop.updatedAt)
                // The cloud account must have changed at or after this local shop's
                // trial baseline. A newly registered shop reusing an old owner key must
                // not inherit an older shop's subscription expiry or admin-unlock marker.
                val cloudUpdateBelongsToThisShop = remoteShop.updatedAt > effectiveProfile.trialStartedAt
                val isDirectUnlockUpdate = cloudUpdateBelongsToThisShop &&
                    remoteShop.autoUnlockedAt > effectiveProfile.lastAppliedCloudUnlockAt &&
                    remoteShop.autoUnlockedAt >= effectiveProfile.trialStartedAt &&
                    remoteShop.autoUnlockedAt <= ClockGuard.effectiveNowMs()
                val isRemoteExtension = cloudUpdateBelongsToThisShop &&
                    remoteShop.subscriptionStatus == ShopProfile.STATUS_ACTIVE &&
                    remoteShop.subscriptionExpiresAt > effectiveProfile.subscriptionExpiresAt + 60_000L
                val isRemoteLock = cloudUpdateBelongsToThisShop &&
                    (remoteShop.subscriptionStatus == ShopProfile.STATUS_SUSPENDED ||
                        remoteShop.subscriptionStatus == ShopProfile.STATUS_EXPIRED) &&
                    remoteShop.updatedAt > effectiveProfile.updatedAt &&
                    remoteShop.autoUnlockedAt <= effectiveProfile.lastAppliedCloudUnlockAt
                cloudSubscriptionAlreadyUpdated = isDirectUnlockUpdate || isRemoteExtension

                if (cloudUpdateBelongsToThisShop &&
                    (isDirectUnlockUpdate || isRemoteExtension || isRemoteLock || remoteShop.updatedAt > effectiveProfile.updatedAt)
                ) {
                    // A normal paid BB3 code also extends the cloud license. Only
                    // the direct-auto marker should produce a direct-unlock notice.
                    if (
                        isDirectUnlockUpdate &&
                        remoteShop.autoUnlockedAt >= effectiveProfile.trialStartedAt &&
                        remoteShop.autoUnlockedAt <= ClockGuard.effectiveNowMs() &&
                        effectiveProfile.shopName.isNotBlank()
                    ) {
                        directAutoUnlocked = true
                    }
                    effectiveProfile = effectiveProfile.copy(
                        subscriptionStatus = if (isDirectUnlockUpdate || isRemoteExtension) ShopProfile.STATUS_ACTIVE else remoteShop.subscriptionStatus,
                        subscriptionExpiresAt = if (isRemoteLock) remoteShop.subscriptionExpiresAt else maxOf(effectiveProfile.subscriptionExpiresAt, remoteShop.subscriptionExpiresAt),
                        deviceCountLimit = maxOf(effectiveProfile.deviceCountLimit, remoteShop.deviceLimit),
                        adminWhatsAppNumber = remoteShop.adminWhatsApp.ifBlank { effectiveProfile.adminWhatsAppNumber },
                        autoUnlockedAt = maxOf(effectiveProfile.autoUnlockedAt, remoteShop.autoUnlockedAt),
                        lastAppliedCloudUnlockAt = if (isDirectUnlockUpdate) remoteShop.autoUnlockedAt else effectiveProfile.lastAppliedCloudUnlockAt,
                        lastPaymentRef = if (isDirectUnlockUpdate) "ADMIN-DIRECT-UNLOCK" else effectiveProfile.lastPaymentRef,
                        updatedAt = maxOf(effectiveProfile.updatedAt, remoteShop.updatedAt)
                    )
                    shopProfileDao.insertOrUpdateProfile(effectiveProfile)
                }
            }

            // 3. Bidirectional Shop Devices sync (+1,000 FRw/device billing)
            val remoteDevices = SupabaseAdminClient.fetchShopDevicesForShop(shopSyncKey)
            val remoteDeviceIds = remoteDevices.map { it.id }.toSet()
            for (rd in remoteDevices) {
                val localDev = shopDeviceDao.getDeviceById(rd.id)
                if (localDev == null || rd.updatedAt > localDev.updatedAt) {
                    shopDeviceDao.insertOrUpdate(
                        ShopDevice(
                            id = rd.id,
                            shopSyncKey = rd.shopSyncKey,
                            deviceId = rd.deviceId,
                            deviceName = rd.deviceName,
                            // The invitation secret is retained only on the issuing device.
                            joinCode = if (rd.deviceId.isBlank()) localDev?.joinCode.orEmpty() else "",
                            assignedUserId = rd.assignedUserId,
                            assignedUsername = rd.assignedUsername,
                            assignedUserName = rd.assignedUserName,
                            role = rd.role,
                            branchId = rd.branchId,
                            branchName = rd.branchName,
                            isOwnerPrimary = rd.isOwnerPrimary,
                            isActive = rd.isActive,
                            monthlyFeeAddonRwf = rd.monthlyFeeAddonRwf,
                            lastSyncedAt = rd.lastSyncedAt,
                            syncedToSupabase = true,
                            createdAt = rd.createdAt,
                            updatedAt = rd.updatedAt
                        )
                    )
                }
            }
            val effectiveDeviceCount = maxOf(deviceCount, shopDeviceDao.getActiveDevicesCount()).coerceAtLeast(1)
            val localDevices = shopDeviceDao.getAllDevicesList()
            allDevicesUploaded = localDevices.isNotEmpty()
            for (ld in localDevices) {
                if (!ld.syncedToSupabase || ld.id !in remoteDeviceIds) {
                    if (SupabaseAdminClient.upsertShopDevice(shopSyncKey, effectiveProfile.shopName, ld)) {
                        shopDeviceDao.insertOrUpdate(ld.copy(syncedToSupabase = true))
                    } else {
                        // Keep the local row pending so a later WorkManager run retries it.
                        allDevicesUploaded = false
                    }
                }
            }

            // 4. Pull Admin-updated staff user roles / active states
            val remoteUsers = SupabaseAdminClient.fetchShopUsersForShop(shopSyncKey)
            for (ru in remoteUsers) {
                val localUser = userDao.getUserById(ru.userId) ?: continue
                if (ru.updatedAt > localUser.updatedAt) {
                    val parsedRole = try { UserRole.valueOf(ru.role) } catch (_: Exception) { localUser.role }
                    userDao.updateUser(
                        localUser.copy(
                            role = parsedRole,
                            isActive = ru.isActive,
                            assignedBranchId = ru.assignedBranchId.ifBlank { localUser.assignedBranchId },
                            assignedBranchName = ru.assignedBranchName.ifBlank { localUser.assignedBranchName },
                            updatedAt = ru.updatedAt
                        )
                    )
                }
            }

            // 5. Push shop account & user directory cleanly to Supabase.
            // A returned false is a failed cloud write, not a successful sync.
            val accountUploaded = SupabaseAdminClient.upsertShopAccount(
                shopProfile = effectiveProfile,
                ownerUser = registeredOwner,
                branchCount = branchCount,
                workerCount = workerCount,
                deviceCount = effectiveDeviceCount,
                shopSyncKeyOverride = shopSyncKey,
                shopOwnerUsernameOverride = username
            )
            val localUsers = userDao.getAllUsersDirect()
            val usersUploaded = localUsers.isNotEmpty() &&
                SupabaseAdminClient.upsertShopUsers(
                    shopSyncKey = shopSyncKey,
                    shopName = effectiveProfile.shopName,
                    users = localUsers
                )

            // 6. Push all unsynced offline payment requests
            val unsynced = paymentVerificationDao.getUnsyncedRequests()
            var pushed = 0
            for (req in unsynced) {
                if (SupabaseAdminClient.submitPaymentRequest(req)) {
                    paymentVerificationDao.markSynced(req.id)
                    pushed++
                } else {
                    // Leave the request in Room's unsynced list for the next retry.
                    allPaymentRequestsUploaded = false
                }
            }

            // 7. Pull approved requests (payment-linked BB3 code OR Admin Direct Auto-Unlock)
            val approvedDtos = SupabaseAdminClient.fetchApprovedRequestsForUser(username, phone)
            for (dto in approvedDtos) {
                val local = paymentVerificationDao.getRequestById(dto.id)
                if (local != null) {
                    paymentVerificationDao.updateCloudApproval(
                        id = dto.id,
                        status = dto.status,
                        unlockCode = dto.generatedUnlockCode,
                        approvalMode = dto.approvalMode,
                        updatedAt = dto.updatedAt
                    )
                } else {
                    paymentVerificationDao.insertOrUpdate(
                        PaymentVerificationRequest(
                            id = dto.id,
                            shopName = dto.shopName,
                            ownerUsername = dto.ownerUsername,
                            ownerPhone = dto.ownerPhone,
                            deviceChallenge = dto.deviceChallenge,
                            provider = dto.provider,
                            ussdCode = dto.ussdCode,
                            payerPhone = dto.payerPhone,
                            payerFullName = dto.payerFullName,
                            amountRwf = dto.amountRwf,
                            durationMonths = dto.durationMonths,
                            branchCount = dto.branchCount,
                            workerCount = dto.workerCount,
                            deviceCount = dto.deviceCount,
                            paymentTimeMs = dto.paymentTimeMs,
                            paymentNote = dto.paymentNote,
                            feePerDeviceRwf = dto.feePerDeviceRwf,
                            status = dto.status,
                            approvalMode = dto.approvalMode,
                            generatedUnlockCode = dto.generatedUnlockCode,
                            syncedToSupabase = true,
                            createdAt = dto.createdAt,
                            updatedAt = dto.updatedAt
                        )
                    )
                }

                // If Admin chose Option 2 (DIRECT_AUTO_UNLOCK), ensure local ShopProfile is unlocked even without a BB3 code!
                if (dto.approvalMode == "DIRECT_AUTO_UNLOCK" && dto.updatedAt > effectiveProfile.lastAppliedCloudUnlockAt && !cloudSubscriptionAlreadyUpdated) {
                    val now = System.currentTimeMillis()
                    val daysAdded = dto.durationMonths.coerceAtLeast(1) * 30L
                    val minExpiry = maxOf(effectiveProfile.subscriptionExpiresAt, now) + daysAdded * 86_400_000L
                    val cloudExpiry = remoteShop?.subscriptionExpiresAt ?: 0L
                    effectiveProfile = effectiveProfile.copy(
                        subscriptionStatus = ShopProfile.STATUS_ACTIVE,
                        subscriptionExpiresAt = maxOf(minExpiry, cloudExpiry),
                        lastPaymentRef = "ADMIN-DIRECT-UNLOCK",
                        lastPaymentAmount = dto.amountRwf,
                        lastPaymentDate = dto.updatedAt,
                        deviceCountLimit = maxOf(effectiveProfile.deviceCountLimit, dto.deviceCount),
                        autoUnlockedAt = dto.updatedAt,
                        lastAppliedCloudUnlockAt = dto.updatedAt,
                        updatedAt = now
                    )
                    shopProfileDao.insertOrUpdateProfile(effectiveProfile)
                    directAutoUnlocked = true
                }
            }

            // Return success only after every required cloud write has actually completed.
            // The WorkManager worker uses this signal to schedule a retry on a later run.
            val failedUploads = buildList {
                if (!accountUploaded) add("shop account")
                if (!allDevicesUploaded) add("device registry")
                if (!usersUploaded) add("staff directory")
                if (!allPaymentRequestsUploaded) add("payment request(s)")
            }
            if (failedUploads.isNotEmpty()) {
                return@withContext SupabaseSyncResult(
                    success = false,
                    message = "Cloud sync pending: could not upload ${failedUploads.joinToString()}. Local records remain saved and will be retried."
                )
            }

            val codeReadyCount = approvedDtos.count { it.generatedUnlockCode.isNotBlank() }
            val msg = when {
                directAutoUnlocked -> "Subscription Auto-Unlocked directly by BeBoss Admin! All features are now active."
                codeReadyCount > 0 -> "Synced $pushed request(s). $codeReadyCount approved unlock code(s) ready from Admin!"
                else -> "Synced shop account, $effectiveDeviceCount device(s), and $pushed request(s) with Supabase Cloud."
            }
            SupabaseSyncResult(
                success = true,
                message = msg,
                approvedCodesFound = approvedDtos,
                directAutoUnlocked = directAutoUnlocked
            )
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            SupabaseSyncResult(
                success = false,
                message = "Supabase sync pending: ${e.safeMessage("Cloud server unreachable")}"
            )
        }
    }

    suspend fun recordDirectMoMoPayment(
        shopProfile: ShopProfile,
        payerPhone: String,
        provider: String,
        branchCount: Int,
        workerCount: Int,
        durationMonths: Int
    ): PaymentProcessingResult = subscriptionManager.recordDirectMoMoPayment(
        shopProfile, payerPhone, provider, branchCount, workerCount, durationMonths
    )

    // -------------------------------------------------------------
    // DATA RESTORE & COMPLETE BRANCH SNAPSHOT HELPERS
    // -------------------------------------------------------------
    suspend fun getAllSaleItemsList(): List<SaleItem> = withContext(Dispatchers.IO) {
        saleDao.getAllSaleItemsList()
    }

    suspend fun getAllPurchasesList(): List<PurchaseRecord> = withContext(Dispatchers.IO) {
        purchaseDao.getAllPurchasesList()
    }

    suspend fun getAllTransfersList(): List<StockTransfer> = withContext(Dispatchers.IO) {
        stockTransferDao.getAllTransfersList()
    }

    suspend fun getAllTombstonesList(): List<com.beboss.shopmgmt.data.model.SyncTombstone> = withContext(Dispatchers.IO) {
        syncTombstoneDao.getAllTombstonesList()
    }

    suspend fun importShopDataPackage(
        summary: ShopImportSummary,
        actor: User? = null
    ): BranchMergeResult = withContext(Dispatchers.IO) {
        requirePermission(actor, "IMPORT_DATA", summary.shopName) {
            it.canExportImportData || it.role == UserRole.OWNER || it.role == UserRole.MANAGER
        }
        mergeShopDataPackageLww(summary)
    }

    /**
     * Causal + Ledger-CRDT conflict-resolving merge across branches & devices.
     */
    suspend fun mergeShopDataPackageLww(summary: ShopImportSummary): BranchMergeResult =
        ConflictResolutionEngine.mergePackage(database, summary, "DataShare")

    // DATABASE STATS & MAINTENANCE
    // -------------------------------------------------------------
    suspend fun getDatabaseStats(context: Context): DatabaseEngineStats = withContext(Dispatchers.IO) {
        val prodCount = productDao.getProductCountDirect()
        val sCount = saleDao.getSaleCount()
        val siCount = saleDao.getSaleItemCount()
        val cCount = customerDao.getCustomerCountDirect()
        val pCount = customerPaymentDao.getPaymentCount()
        val purCount = purchaseDao.getPurchaseCount()
        val bCount = branchDao.getBranchCount()
        val uCount = userDao.getUserCount()
        val syncCount = syncQueueDao.getPendingQueueDirect().size

        val totalRecords = prodCount + sCount + siCount + cCount + pCount + purCount + bCount + uCount + syncCount

        val dbFile = context.getDatabasePath(AppDatabase.DATABASE_NAME)
        val sizeBytes = if (dbFile.exists()) dbFile.length() else 0L
        val formattedSize = if (sizeBytes > 1024 * 1024) {
            String.format("%.2f MB", sizeBytes / (1024.0 * 1024.0))
        } else {
            String.format("%.1f KB", sizeBytes / 1024.0)
        }

        val writableDb = database.openHelper.writableDatabase
        val journalMode = queryPragmaString(writableDb, "PRAGMA journal_mode").uppercase().ifBlank { "WAL" }
        val pageSize = queryPragmaLong(writableDb, "PRAGMA page_size").takeIf { it > 0L } ?: 4096L
        val pageCount = queryPragmaLong(writableDb, "PRAGMA page_count")

        DatabaseEngineStats(
            productCount = prodCount,
            salesCount = sCount,
            saleItemsCount = siCount,
            customerCount = cCount,
            paymentsCount = pCount,
            purchasesCount = purCount,
            branchesCount = bCount,
            usersCount = uCount,
            syncQueueCount = syncCount,
            totalRecordsCount = totalRecords,
            fileSizeBytes = sizeBytes,
            fileSizeFormatted = formattedSize,
            journalMode = journalMode,
            pageSize = pageSize,
            pageCount = pageCount,
            integrityStatus = "VERIFIED",
            lastOptimizedAt = System.currentTimeMillis()
        )
    }

    suspend fun optimizeDatabase(context: Context): DatabaseMaintenanceResult = withContext(Dispatchers.IO) {
        val start = System.currentTimeMillis()
        try {
            syncQueueDao.purgeSyncedItems()
            val writableDb = database.openHelper.writableDatabase
            writableDb.query("PRAGMA wal_checkpoint(TRUNCATE)").use { it.moveToFirst() }
            writableDb.query("PRAGMA optimize").use { it.moveToFirst() }
            val stats = getDatabaseStats(context)
            val duration = System.currentTimeMillis() - start
            recordLocalAudit("System", "MAINTENANCE", "DB_OPTIMIZE", "beboss_database.db", "WAL checkpoint & PRAGMA optimize in ${duration}ms")
            DatabaseMaintenanceResult(
                success = true,
                message = "SQLite WAL checkpoint & query planner optimized in ${duration}ms!",
                durationMs = duration,
                stats = stats
            )
        } catch (e: Exception) {
            DatabaseMaintenanceResult(
                success = false,
                message = "Optimization error: ${e.safeMessage("Database optimization failed")}",
                durationMs = System.currentTimeMillis() - start
            )
        }
    }

    suspend fun verifyDatabaseIntegrity(): DatabaseMaintenanceResult = withContext(Dispatchers.IO) {
        val start = System.currentTimeMillis()
        try {
            val writableDb = database.openHelper.writableDatabase
            val status = queryPragmaString(writableDb, "PRAGMA integrity_check").ifBlank { "unknown" }
            val duration = System.currentTimeMillis() - start
            val ok = status.equals("ok", ignoreCase = true)
            recordLocalAudit("System", "MAINTENANCE", "DB_INTEGRITY", "beboss_database.db", "PRAGMA integrity_check = $status (${duration}ms)")
            DatabaseMaintenanceResult(
                success = ok,
                message = if (ok) "SQLite PRAGMA integrity_check passed (OK) in ${duration}ms" else "Integrity check reported: $status",
                durationMs = duration
            )
        } catch (e: Exception) {
            DatabaseMaintenanceResult(
                success = false,
                message = "Integrity check failed: ${e.safeMessage("Integrity check failed")}",
                durationMs = System.currentTimeMillis() - start
            )
        }
    }

    private fun queryPragmaString(db: androidx.sqlite.db.SupportSQLiteDatabase, sql: String): String {
        return try {
            db.query(sql).use { cursor ->
                if (cursor.moveToFirst() && cursor.columnCount > 0) cursor.getString(0).orEmpty() else ""
            }
        } catch (_: Exception) {
            ""
        }
    }

    private fun queryPragmaLong(db: androidx.sqlite.db.SupportSQLiteDatabase, sql: String): Long {
        return try {
            db.query(sql).use { cursor ->
                if (cursor.moveToFirst() && cursor.columnCount > 0) cursor.getLong(0) else 0L
            }
        } catch (_: Exception) {
            0L
        }
    }

    suspend fun clearTransactionalDataOnly(actor: User? = null) = withContext(Dispatchers.IO) {
        requirePermission(actor, "CLEAR_TRANSACTION_HISTORY") { it.role == UserRole.OWNER }
        clearAllSalesData(actor)
    }

    suspend fun clearAllProducts(actor: User? = null) = withContext(Dispatchers.IO) {
        requirePermission(actor, "CLEAR_PRODUCT_CATALOG") { it.role == UserRole.OWNER }
        inventoryManager.clearAllProducts()
    }

    suspend fun clearAllCustomers(actor: User? = null) = withContext(Dispatchers.IO) {
        requirePermission(actor, "CLEAR_CUSTOMER_LEDGER") { it.role == UserRole.OWNER }
        customerDebtManager.clearAllCustomers()
    }

    suspend fun deleteSale(saleId: String, actor: User? = null) = withContext(Dispatchers.IO) {
        requirePermission(actor, "DELETE_SALE", saleId) {
            it.canDeleteRecords || it.role == UserRole.OWNER || it.role == UserRole.MANAGER
        }
        salesManager.deleteSale(saleId)
    }

    suspend fun clearAllSalesData(actor: User? = null) = withContext(Dispatchers.IO) {
        requirePermission(actor, "CLEAR_ALL_SALES_DATA") { it.role == UserRole.OWNER }
        salesManager.clearAllSales()
        customerPaymentDao.clearAllPayments()
        purchaseDao.clearAllPurchases()
        stockTransferDao.clearAllTransfers()
        syncQueueDao.clearQueue()
    }

    suspend fun resetWholeApp(context: Context, actor: User? = null) = withContext(Dispatchers.IO) {
        requirePermission(actor, "FACTORY_RESET") { it.role == UserRole.OWNER }
        // 1. Wipe all transactional records
        salesManager.clearAllSales()
        customerPaymentDao.clearAllPayments()
        purchaseDao.clearAllPurchases()
        stockTransferDao.clearAllTransfers()
        syncQueueDao.clearQueue()
        redeemedVoucherDao.clearAllVouchers()

        // 2. Wipe master products and customers
        inventoryManager.clearAllProducts()
        customerDebtManager.clearAllCustomers()

        // 3. Reset shop profile to clean fresh 4-day trial store
        val now = com.beboss.shopmgmt.util.ClockGuard.effectiveNowMs()
        val freshProfile = ShopProfile(
            id = 1L,
            name = "",
            phone = "",
            email = "",
            shopName = "",
            address = "",
            currencyCode = "RWF",
            currencySymbol = "FRw",
            taxRate = 18.0,
            tinNumber = "",
            receiptFooter = "Thank you for shopping with us!",
            isOnlineSyncEnabled = true,
            backendServerUrl = "",
            subscriptionStatus = ShopProfile.STATUS_TRIAL,
            monthlyFeeRwf = 5000,
            subscriptionExpiresAt = now + ShopProfile.FREE_TRIAL_DURATION_MS,
            trialStartedAt = now,
            lastPaymentRef = "FREE-TRIAL-4D",
            lastPaymentAmount = 0
        )
        shopProfileDao.insertOrUpdateProfile(freshProfile)

        // 4. Ensure fresh default admin user & primary branch
        ensureDefaultAdminUser()
        ensureDefaultBranches()
    }

    // -------------------------------------------------------------
    // INITIALIZATION
    // -------------------------------------------------------------
    suspend fun initDatabase() = withContext(Dispatchers.IO) {
        val existingProfile = shopProfileDao.getShopProfileDirect()
        if (existingProfile == null) {
            val now = com.beboss.shopmgmt.util.ClockGuard.effectiveNowMs()
            val defaultProfile = ShopProfile(
                id = 1L,
                name = "",
                phone = "",
                email = "",
                shopName = "",
                address = "",
                currencyCode = "RWF",
                currencySymbol = "FRw",
                taxRate = 18.0,
                tinNumber = "",
                receiptFooter = "Murakoze cyane! Thank you for shopping with us.",
                isOnlineSyncEnabled = true,
                backendServerUrl = "",
                subscriptionStatus = ShopProfile.STATUS_TRIAL,
                monthlyFeeRwf = 5000,
                subscriptionExpiresAt = now + ShopProfile.FREE_TRIAL_DURATION_MS,
                trialStartedAt = now,
                lastPaymentRef = "FREE-TRIAL-4D",
                lastPaymentAmount = 0
            )
            shopProfileDao.insertOrUpdateProfile(defaultProfile)
        }

        ensureDefaultAdminUser()
        ensureDefaultBranches()
        refreshAllBranchStockSnapshots()
    }
}
