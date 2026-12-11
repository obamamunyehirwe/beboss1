package com.beboss.shopmgmt.domain

import com.beboss.shopmgmt.data.model.AnalyticsPeriod
import com.beboss.shopmgmt.data.model.Branch
import com.beboss.shopmgmt.data.model.Sale
import com.beboss.shopmgmt.data.model.User
import com.beboss.shopmgmt.data.model.UserRole
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class EnterpriseBranchAnalyticsTest {
    private fun branch(id: String, active: Boolean = true) = Branch(
        id = id,
        name = "Branch $id",
        code = id.uppercase(),
        isActive = active,
        operationalStatus = if (active) "OPEN" else "CLOSED",
        dailySalesTargetRwf = 100_000L,
        monthlyTargetRwf = 2_000_000L
    )

    private fun cashier(id: String, branchId: String) = User.defaultForRole(
        name = "Worker $id",
        username = "worker_$id",
        role = UserRole.CASHIER
    ).copy(id = id, assignedBranchId = branchId, assignedBranchName = "Branch $branchId")

    private fun sale(id: String, branchId: String, cashierId: String, amount: Double = 100.0) = Sale(
        id = id,
        saleDate = System.currentTimeMillis(),
        receiptNumber = "R-$id",
        totalAmount = amount,
        totalCost = amount * 0.7,
        totalProfit = amount * 0.3,
        branchId = branchId,
        branchName = "Branch $branchId",
        cashierId = cashierId,
        cashierName = "Worker $cashierId"
    )

    @Test
    fun historicalBranchReportIncludesClosedBranches() {
        val closed = branch("closed-01", active = false)
        val metrics = AnalyticsEngine.computeBranchPerformance(
            branches = listOf(closed),
            sales = listOf(sale("sale-01", closed.id, "worker-01")),
            products = emptyList(),
            period = AnalyticsPeriod.ALL_TIME
        )

        assertEquals(1, metrics.size)
        assertEquals("closed-01", metrics.single().branchId)
        assertEquals("CLOSED", metrics.single().operationalStatus)
        assertEquals(1, metrics.single().salesCount)
        assertEquals(70, metrics.single().performanceScore)
    }

    @Test
    fun staffReportIncludesZeroSalesWorkersAndSeparatesBranches() {
        val first = branch("branch-01")
        val second = branch("branch-02")
        val workerWithSales = cashier("worker-01", first.id)
        val workerWithoutSales = cashier("worker-02", first.id)
        val sameNameOtherBranch = cashier("worker-03", second.id)
        val metrics = AnalyticsEngine.computeStaffPerformance(
            sales = listOf(sale("sale-01", first.id, workerWithSales.id)),
            period = AnalyticsPeriod.ALL_TIME,
            branchIdFilter = "ALL",
            branches = listOf(first, second),
            workers = listOf(workerWithSales, workerWithoutSales, sameNameOtherBranch)
        )

        assertEquals(3, metrics.size)
        val noSales = metrics.single { it.cashierId == workerWithoutSales.id }
        assertEquals(0, noSales.salesCount)
        assertEquals(0.0, noSales.revenue, 0.0)
        assertEquals(0, noSales.performanceScore)
        assertTrue(metrics.all { it.branchName.startsWith("Branch ") })
        assertEquals(2, metrics.count { it.branchId == first.id })
        assertEquals(1, metrics.count { it.branchId == second.id })
    }
}
