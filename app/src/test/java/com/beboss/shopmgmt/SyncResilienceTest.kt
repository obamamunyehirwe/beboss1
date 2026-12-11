package com.beboss.shopmgmt

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.beboss.shopmgmt.data.db.AppDatabase
import com.beboss.shopmgmt.data.model.AnalyticsPeriod
import com.beboss.shopmgmt.data.model.Product
import com.beboss.shopmgmt.data.model.Sale
import com.beboss.shopmgmt.data.model.SaleItem
import com.beboss.shopmgmt.domain.AnalyticsEngine
import com.beboss.shopmgmt.data.model.ShopProfile
import com.beboss.shopmgmt.data.model.SyncQueueItem
import com.beboss.shopmgmt.data.repository.BeBossRepository
import com.beboss.shopmgmt.util.BeBossLogger
import com.beboss.shopmgmt.util.ClockGuard
import com.beboss.shopmgmt.util.ShopDataTransferManager
import com.beboss.shopmgmt.util.ShopImportSummary
import com.beboss.shopmgmt.util.SupabaseAdminClient
import com.beboss.shopmgmt.util.SupabaseBranchSnapshotDto
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

private const val TEST_SHOP_SHARE_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class SyncResilienceTest {

    @Test
    fun `analytics refreshes after each sale and includes sold item quantities`() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val db = Room.inMemoryDatabaseBuilder(context, AppDatabase::class.java)
            .allowMainThreadQueries()
            .build()

        try {
            val analytics = AnalyticsEngine(db.saleDao())
            val now = System.currentTimeMillis()

            db.saleDao().insertSale(
                Sale(id = "analytics-sale-1", saleDate = now, totalAmount = 100.0, totalCost = 60.0, totalProfit = 40.0)
            )
            db.saleDao().insertSaleItems(
                listOf(SaleItem(id = "analytics-item-1", saleId = "analytics-sale-1", productId = "p1", productName = "Milk", quantitySold = 2.0, subtotal = 100.0, profit = 40.0))
            )

            // Reuse the same Flow after creating a new transaction. Its period query
            // must keep accepting sales recorded after the analytics screen opened.
            val liveSummaryFlow = analytics.getProfitLossForPeriod(AnalyticsPeriod.ALL_TIME)
            val first = liveSummaryFlow.first()
            assertEquals(100.0, first.totalRevenue, 0.001)
            assertEquals(2.0, first.totalItemsSold, 0.001)

            val secondSaleAt = System.currentTimeMillis() + 1L
            db.saleDao().insertSale(
                Sale(id = "analytics-sale-2", saleDate = secondSaleAt, totalAmount = 200.0, totalCost = 120.0, totalProfit = 80.0)
            )
            db.saleDao().insertSaleItems(
                listOf(SaleItem(id = "analytics-item-2", saleId = "analytics-sale-2", productId = "p2", productName = "Sugar", quantitySold = 3.0, subtotal = 200.0, profit = 80.0))
            )

            val updated = liveSummaryFlow.first()
            assertEquals(300.0, updated.totalRevenue, 0.001)
            assertEquals(180.0, updated.totalCost, 0.001)
            assertEquals(120.0, updated.netProfit, 0.001)
            assertEquals(2, updated.totalSalesCount)
            assertEquals(5.0, updated.totalItemsSold, 0.001)
        } finally {
            db.close()
        }
    }

    @Test
    fun `branch analytics use exact branch sales for items top products and category shares`() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val db = Room.inMemoryDatabaseBuilder(context, AppDatabase::class.java)
            .allowMainThreadQueries()
            .build()

        try {
            val analytics = AnalyticsEngine(db.saleDao())
            val now = System.currentTimeMillis()
            db.saleDao().insertSales(
                listOf(
                    Sale(
                        id = "branch-analytics-a",
                        saleDate = now,
                        totalAmount = 100.0,
                        totalCost = 60.0,
                        totalProfit = 40.0,
                        branchId = "branch-a"
                    ),
                    Sale(
                        id = "branch-analytics-b",
                        saleDate = now,
                        totalAmount = 250.0,
                        totalCost = 125.0,
                        totalProfit = 125.0,
                        branchId = "branch-b"
                    )
                )
            )
            db.saleDao().insertSaleItems(
                listOf(
                    SaleItem(
                        id = "branch-analytics-item-a",
                        saleId = "branch-analytics-a",
                        productId = "milk",
                        productName = "Milk",
                        category = "Dairy",
                        quantitySold = 2.0,
                        subtotal = 100.0,
                        profit = 40.0,
                        branchId = "branch-a"
                    ),
                    SaleItem(
                        id = "branch-analytics-item-b",
                        saleId = "branch-analytics-b",
                        productId = "rice",
                        productName = "Rice",
                        category = "Grains",
                        quantitySold = 5.0,
                        subtotal = 250.0,
                        profit = 125.0,
                        branchId = "branch-b"
                    )
                )
            )

            val branchA = analytics.getProfitLossForPeriod(AnalyticsPeriod.ALL_TIME, "branch-a").first()
            assertEquals(100.0, branchA.totalRevenue, 0.001)
            assertEquals(1, branchA.totalSalesCount)
            assertEquals(2.0, branchA.totalItemsSold, 0.001)

            val branchB = analytics.getProfitLossForPeriod(AnalyticsPeriod.ALL_TIME, "branch-b").first()
            assertEquals(250.0, branchB.totalRevenue, 0.001)
            assertEquals(5.0, branchB.totalItemsSold, 0.001)

            val branchATopProducts = analytics.getTopProducts(
                AnalyticsPeriod.ALL_TIME,
                branchIdFilter = "branch-a"
            ).first()
            assertEquals(listOf("milk"), branchATopProducts.map { it.productId })
            assertEquals(2.0, branchATopProducts.single().totalQuantitySold, 0.001)

            val branchACategories = analytics.getCategorySalesBreakdown(
                AnalyticsPeriod.ALL_TIME,
                "branch-a"
            ).first()
            assertEquals(1, branchACategories.size)
            assertEquals("Dairy", branchACategories.single().category)
            assertEquals(100.0, branchACategories.single().percentage, 0.001)

            val allBranches = analytics.getProfitLossForPeriod(AnalyticsPeriod.ALL_TIME).first()
            assertEquals(7.0, allBranches.totalItemsSold, 0.001)
        } finally {
            db.close()
        }
    }

    @Test
    fun `BBSHARE2 token replay protection accepts first use and blocks replay`() {
        val profile = ShopProfile(id = 1L, name = "Owner", shopName = "BeBoss Kigali", phone = "+250788111222")
        val json = ShopDataTransferManager.createExportJson(
            profile = profile,
            users = emptyList(),
            products = emptyList(),
            customers = emptyList(),
            sales = emptyList(),
            saleItems = emptyList(),
            payments = emptyList(),
            exportedByUser = null
        )
        val token = ShopDataTransferManager.createShopScopedShareToken(json, TEST_SHOP_SHARE_SECRET)

        val firstParse = ShopDataTransferManager.parseShopPackageString(token, enforceReplayProtection = true, shopSecret = TEST_SHOP_SHARE_SECRET)
        assertEquals("BeBoss Kigali", firstParse.shopName)
        assertTrue(firstParse.packetNonce.isNotBlank())

        try {
            ShopDataTransferManager.parseShopPackageString(token, enforceReplayProtection = true, shopSecret = TEST_SHOP_SHARE_SECRET)
            fail("Expected replayed BBSHARE2 packet to throw IllegalArgumentException")
        } catch (expected: IllegalArgumentException) {
            assertTrue(expected.message?.contains("replayed", ignoreCase = true) == true)
        }
    }

    @Test
    fun `latest complete snapshot generation includes each peer and excludes stale or partial chunks`() {
        fun snapshot(device: String, generation: String, index: Int, count: Int, updatedAt: Long) =
            SupabaseBranchSnapshotDto(
                id = "$device-$generation-$index",
                shopSyncKey = "shop_123456789",
                deviceId = if (index == 0) device else "$device#c$index",
                syncGeneration = generation,
                chunkIndex = index,
                chunkCount = count,
                branchId = "main",
                branchName = "Main",
                shopName = "Test Shop",
                ownerUsername = "owner",
                payloadToken = "token",
                recordsSummary = "$count chunk(s)",
                updatedAt = updatedAt
            )

        val selected = SupabaseAdminClient.latestCompleteSnapshotChunks(
            listOf(
                snapshot("device-a", "old", 0, 2, 10),
                snapshot("device-a", "old", 1, 2, 11),
                snapshot("device-a", "new", 0, 1, 20),
                snapshot("device-b", "peer", 0, 2, 30),
                snapshot("device-b", "peer", 1, 2, 31),
                snapshot("device-c", "partial", 0, 2, 40)
            )
        )

        assertEquals(listOf("device-a", "device-b", "device-b#c1"), selected.map { it.deviceId })
        assertEquals(listOf("new", "peer", "peer"), selected.map { it.syncGeneration })
    }

    @Test
    fun `latest complete snapshot generation falls back when the newest upload is partial`() {
        fun snapshot(device: String, generation: String, index: Int, count: Int, updatedAt: Long) =
            SupabaseBranchSnapshotDto(
                id = "$device-$generation-$index",
                shopSyncKey = "shop_123456789",
                deviceId = if (index == 0) device else "$device#c$index",
                syncGeneration = generation,
                chunkIndex = index,
                chunkCount = count,
                branchId = "main",
                branchName = "Main",
                shopName = "Test Shop",
                ownerUsername = "owner",
                payloadToken = "token",
                recordsSummary = "$count chunk(s)",
                updatedAt = updatedAt
            )

        val selected = SupabaseAdminClient.latestCompleteSnapshotChunks(
            listOf(
                snapshot("device-a", "previous-complete", 0, 2, 10),
                snapshot("device-a", "previous-complete", 1, 2, 11),
                snapshot("device-a", "newest-interrupted", 0, 2, 20)
            )
        )

        assertEquals(
            listOf("device-a", "device-a#c1"),
            selected.map { it.deviceId }
        )
        assertTrue(selected.all { it.syncGeneration == "previous-complete" })
    }

    @Test
    fun `BeBossLogger scrubs secrets, PINs, passwords, and tokens from logs`() {
        val raw = "Auth failed for pin=4829 password='SuperSecret2026' apikey=sb_live_abc123 " +
            "Bearer eyJhbGciOi.test.sig token=BB2-ALPHA-9999 BB3-UNLOCK-SECRET " +
            "pbkdf2:120000:deadbeef:cafebabe pbkdf2v2:210000:deadbeef:cafebabe " +
            "BBSHARE1:ABCD:payload123 BBSHARE2:EFGH:payload456"
        val clean = BeBossLogger.scrub(raw)

        assertFalse(clean.contains("4829"))
        assertFalse(clean.contains("SuperSecret2026"))
        assertFalse(clean.contains("sb_live_abc123"))
        assertFalse(clean.contains("eyJhbGciOi"))
        assertFalse(clean.contains("BB2-ALPHA-9999"))
        assertFalse(clean.contains("BB3-UNLOCK-SECRET"))
        assertFalse(clean.contains("deadbeef"))
        assertFalse(clean.contains("payload123"))
        assertFalse(clean.contains("payload456"))
        assertTrue(clean.contains("[REDACTED]"))
    }

    @Test
    fun `ClockGuard detects rolled-back wall clock and preserves monotonic high-water timestamp`() {
        val futureServerMs = System.currentTimeMillis() + 3_600_000L // +1 hour ahead of local clock
        ClockGuard.observeTrustedEpoch(futureServerMs)

        assertTrue(ClockGuard.isClockRollbackDetected())
        assertTrue(ClockGuard.effectiveNowMs() >= futureServerMs)
    }

    @Test
    fun `merge conflicts emit SYNC_CONFLICT audit log and dead-letter flow updates reactively`() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val db = Room.inMemoryDatabaseBuilder(context, AppDatabase::class.java)
            .allowMainThreadQueries()
            .build()

        try {
            val repo = BeBossRepository(db)
            val now = System.currentTimeMillis()
            db.productDao().insertProduct(
                Product(id = "p_conf", name = "Sugar 1kg", sellingPrice = 1500.0, updatedAt = now - 5000L)
            )
            val summary = ShopImportSummary(
                shopName = "BeBoss Test",
                exportedAt = now,
                exportedBy = "PeerBranch",
                userCount = 0,
                productCount = 1,
                customerCount = 0,
                saleCount = 0,
                paymentCount = 0,
                users = emptyList(),
                products = listOf(
                    Product(id = "p_conf", name = "Sugar Updated", sellingPrice = 1650.0, updatedAt = now + 5000L)
                ),
                customers = emptyList(),
                sales = emptyList(),
                saleItems = emptyList(),
                payments = emptyList(),
                shopProfile = null
            )

            val mergeRes = repo.mergeShopDataPackageLww(summary)
            assertEquals(1, mergeRes.conflictsResolved)

            val audits = db.localAuditLogDao().getRecentLogsDirect(10)
            assertTrue(audits.any { it.action == "SYNC_CONFLICT" })

            // Verify dead-letter reactive flow
            assertEquals(0, repo.deadLetterSyncCount.first())
            db.syncQueueDao().enqueue(
                SyncQueueItem(
                    id = "sq_dlq_1",
                    tableName = "sales",
                    recordId = "s_1",
                    operation = "UPSERT",
                    payloadJson = "{}",
                    status = "DEAD_LETTER"
                )
            )
            assertEquals(1, repo.deadLetterSyncCount.first())
        } finally {
            db.close()
        }
    }

    @Test
    fun `stock transfer HLC metadata survives backup export and restore`() {
        val now = System.currentTimeMillis()
        val original = com.beboss.shopmgmt.data.model.StockTransfer(
            id = "transfer-hlc-roundtrip",
            transferNumber = "TRF-HLC-ROUNDTRIP",
            productId = "product-1",
            productName = "Rice",
            fromBranchId = "branch-a",
            fromBranchName = "Branch A",
            toBranchId = "branch-b",
            toBranchName = "Branch B",
            quantity = 4.0,
            status = "IN_TRANSIT",
            createdAt = now - 5_000L,
            updatedAt = now,
            hlcTimestamp = com.beboss.shopmgmt.util.HlcClock.pack(now, 7),
            lastModifiedDeviceId = "ANDROID-DEVICE-A"
        )
        val profile = ShopProfile(id = 1L, name = "Owner", shopName = "Transfer HLC Test", phone = "+250788111222")
        val json = ShopDataTransferManager.createExportJson(
            profile = profile,
            users = emptyList(),
            products = emptyList(),
            customers = emptyList(),
            sales = emptyList(),
            saleItems = emptyList(),
            payments = emptyList(),
            exportedByUser = null,
            stockTransfers = listOf(original)
        )
        val token = ShopDataTransferManager.createShopScopedShareToken(json, TEST_SHOP_SHARE_SECRET)
        val restored = ShopDataTransferManager.parseShopPackageString(token, shopSecret = TEST_SHOP_SHARE_SECRET).stockTransfers.single()

        assertEquals(original.id, restored.id)
        assertEquals(original.status, restored.status)
        assertEquals(original.updatedAt, restored.updatedAt)
        assertEquals(original.hlcTimestamp, restored.hlcTimestamp)
        assertEquals(original.lastModifiedDeviceId, restored.lastModifiedDeviceId)
    }

    @Test
    fun `newer cloud transfer lifecycle wins and stale peer transfer cannot revert it`() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val db = Room.inMemoryDatabaseBuilder(context, AppDatabase::class.java)
            .allowMainThreadQueries()
            .build()
        try {
            val now = System.currentTimeMillis()
            val local = com.beboss.shopmgmt.data.model.StockTransfer(
                id = "transfer-hlc-merge",
                transferNumber = "TRF-HLC-MERGE",
                productId = "product-1",
                productName = "Rice",
                fromBranchId = "branch-a",
                fromBranchName = "Branch A",
                toBranchId = "branch-b",
                toBranchName = "Branch B",
                quantity = 3.0,
                status = "IN_TRANSIT",
                createdAt = now - 10_000L,
                updatedAt = now - 2_000L,
                hlcTimestamp = com.beboss.shopmgmt.util.HlcClock.pack(now - 2_000L, 3),
                lastModifiedDeviceId = "DEVICE-A"
            )
            db.stockTransferDao().insertTransfer(local)

            fun packageWith(transfer: com.beboss.shopmgmt.data.model.StockTransfer) = ShopImportSummary(
                shopName = "Transfer HLC Test",
                exportedAt = now,
                exportedBy = "Peer Device",
                userCount = 0,
                productCount = 0,
                customerCount = 0,
                saleCount = 0,
                paymentCount = 0,
                users = emptyList(),
                products = emptyList(),
                customers = emptyList(),
                sales = emptyList(),
                saleItems = emptyList(),
                payments = emptyList(),
                shopProfile = null,
                stockTransfers = listOf(transfer)
            )

            val completed = local.copy(
                status = "COMPLETED",
                receivedBy = "Branch B Manager",
                receivedAt = now + 500L,
                updatedAt = now + 500L,
                hlcTimestamp = com.beboss.shopmgmt.util.HlcClock.pack(now + 500L, 0),
                lastModifiedDeviceId = "DEVICE-B"
            )
            val firstMerge = com.beboss.shopmgmt.util.ConflictResolutionEngine.mergePackage(db, packageWith(completed), "CLOUD-DEVICE-B")
            assertEquals(1, firstMerge.mergedTransfers)
            assertEquals("COMPLETED", db.stockTransferDao().getTransferById(local.id)?.status)

            val stale = local.copy(
                status = "IN_TRANSIT",
                updatedAt = now - 1_000L,
                hlcTimestamp = com.beboss.shopmgmt.util.HlcClock.pack(now - 1_000L, 0),
                lastModifiedDeviceId = "DEVICE-C"
            )
            val secondMerge = com.beboss.shopmgmt.util.ConflictResolutionEngine.mergePackage(db, packageWith(stale), "STALE-DEVICE-C")
            assertEquals(0, secondMerge.mergedTransfers)
            assertEquals("COMPLETED", db.stockTransferDao().getTransferById(local.id)?.status)
        } finally {
            db.close()
        }
    }

}
