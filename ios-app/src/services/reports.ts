import RNFS from 'react-native-fs';
import Share from 'react-native-share';
import { Branch, Product, Sale, ShopProfile, Customer, CustomerPayment } from '../core/types';
import { BranchPerformanceMetric, CustomerAgingEntry, StaffPerformanceMetric } from '../core/analytics';
import { buildCustomerDebtReportRows } from '../core/customer-reports';

function cell(value: unknown): string {
  const raw = String(value ?? '');
  // Prevent spreadsheet formula injection from names, notes and other user-controlled cells.
  const text = /^[\s\u0000-\u001f]*[=+\-@]/.test(raw) ? "'" + raw : raw;
  return '"' + text.replace(/"/g, '""') + '"';
}

async function saveAndShareCsv(name: string, rows: unknown[][]): Promise<string> {
  const csv = '\uFEFF' + rows.map(row => row.map(cell).join(',')).join('\r\n');
  const path = RNFS.DocumentDirectoryPath + '/' + name + '_' + new Date().toISOString().replace(/[:.]/g, '-') + '.csv';
  await RNFS.writeFile(path, csv, 'utf8');
  await Share.open({ url: 'file://' + path, type: 'text/csv', title: 'Export BeBoss report' });
  return path;
}

export async function exportSalesCsv(sales: Sale[], profile: ShopProfile, includeFinancials = true): Promise<string> {
  const rows: unknown[][] = [[
    'Receipt', 'Date', 'Shop', 'Branch', 'Cashier', 'Customer', 'Payment method',
    'Payment breakdown', 'Payment status', 'Subtotal', 'Discount', 'Total',
    'Paid', 'Outstanding', 'Cost', 'Profit', 'Notes'
  ]];
  for (const sale of sales) {
    rows.push([
      sale.receiptNumber, new Date(sale.saleDate).toISOString(), profile.shopName,
      sale.branchName, sale.cashierName, sale.customerName, sale.paymentMethod,
      sale.paymentBreakdown?.map(part => part.method + ':' + part.amount).join(' | ') || '',
      sale.paymentStatus, sale.totalAmount + sale.discountAmount, sale.discountAmount,
      sale.totalAmount, sale.amountPaid, Math.max(0, sale.totalAmount - sale.amountPaid),
      includeFinancials ? sale.totalCost : '', includeFinancials ? sale.totalProfit : '', sale.notes
    ]);
  }
  rows.push([]);
  rows.push(['Receipt line items']);
  rows.push(['Receipt', 'Product', 'Category', 'Unit', 'Quantity', 'Unit price', 'Line total', 'Cost', 'Profit', 'Branch']);
  for (const sale of sales) {
    for (const line of sale.items) {
      rows.push([
        sale.receiptNumber, line.productName, line.category, line.unit,
        line.quantitySold, line.unitPriceAtSale, line.subtotal,
        includeFinancials ? line.costPriceAtSale * line.quantitySold : '', includeFinancials ? line.profit : '', line.branchId
      ]);
    }
  }
  return saveAndShareCsv('BeBoss_sales_report', rows);
}

export async function exportInventoryCsv(products: Product[], branches: Branch[], profile: ShopProfile, includeFinancials = true): Promise<string> {
  const branchNames = new Map(branches.map(branch => [branch.id, branch.name]));
  const rows: unknown[][] = [[
    'Shop', 'Product ID', 'Product', 'Barcode', 'Category', 'Unit', 'Branch',
    'Selling price', 'Cost price', 'Stock quantity', 'Stock cost value',
    'Reorder level', 'Low stock', 'Archived', 'Updated'
  ]];
  for (const product of products) {
    rows.push([
      profile.shopName, product.id, product.name, product.barcode, product.category,
      product.unit, branchNames.get(product.branchId) || product.branchId,
      product.sellingPrice, includeFinancials ? product.costPrice : '', product.quantityInStock,
      includeFinancials ? product.costPrice * product.quantityInStock : '', product.lowStockThreshold,
      product.quantityInStock <= product.lowStockThreshold ? 'YES' : 'NO',
      product.isDeleted ? 'YES' : 'NO', new Date(product.updatedAt).toISOString()
    ]);
  }
  return saveAndShareCsv('BeBoss_inventory_report', rows);
}

export type EnterpriseReorderReportRow = {
  product: Product;
  forecast: {
    forecastDailyDemand: number;
    safetyStock: number;
    reorderPoint: number;
    suggestedOrderQuantity: number;
    confidence: string;
  };
};

export async function exportEnterpriseBusinessIntelligenceCsv(input: {
  sales: Sale[];
  branches: BranchPerformanceMetric[];
  workers: StaffPerformanceMetric[];
  receivables: CustomerAgingEntry[];
  reorderSuggestions: EnterpriseReorderReportRow[];
  profile: ShopProfile;
  period: string;
  includeFinancials: boolean;
}): Promise<string> {
  const generatedAt = new Date().toISOString();
  const columns = [
    'Generated at', 'Period', 'Record type', 'Record ID',
    'Branch ID', 'Branch', 'Operational status',
    'Worker ID', 'Worker', 'Customer ID', 'Customer', 'Customer phone',
    'Date', 'Receipt', 'Payment method', 'Payment status',
    'Sales count', 'Revenue', 'Cost', 'Gross profit', 'Gross margin %',
    'Average order', 'Discounts', 'Paid', 'Outstanding',
    'Performance score', 'Performance rating',
    'Stock value at cost', 'Daily target', 'Monthly target', 'Target progress %',
    'Product ID', 'Product', 'Stock quantity', 'Units sold 56 days',
    'Forecast units/day', 'Lead demand', 'Safety stock', 'Reorder point',
    'Suggested order quantity', 'Stock cover days', 'Forecast confidence',
    'Credit limit', 'Oldest unpaid days', 'Aging bucket', 'Over credit limit'
  ];
  const rows: unknown[][] = [columns];
  const rating = (score: number) => score >= 90 ? 'Excellent' : score >= 75 ? 'Strong' : score >= 60 ? 'Developing' : 'Needs attention';
  const pushRecord = (record: Record<string, unknown>) => {
    rows.push(columns.map(column => record[column] ?? ''));
  };
  const context = { 'Generated at': generatedAt, Period: input.period };
  for (const sale of input.sales) {
    pushRecord({
      ...context, 'Record type': 'SALE', 'Record ID': sale.id,
      'Branch ID': sale.branchId, Branch: sale.branchName,
      'Worker ID': sale.cashierId, Worker: sale.cashierName,
      'Customer ID': sale.customerId || '', Customer: sale.customerName,
      Date: new Date(sale.saleDate).toISOString(), Receipt: sale.receiptNumber,
      'Payment method': sale.paymentBreakdown?.map(part => part.method + ':' + part.amount).join(' | ') || sale.paymentMethod,
      'Payment status': sale.paymentStatus, 'Sales count': 1,
      Revenue: sale.totalAmount, Cost: input.includeFinancials ? sale.totalCost : '',
      'Gross profit': input.includeFinancials ? sale.totalProfit : '',
      'Gross margin %': input.includeFinancials && sale.totalAmount > 0 ? (sale.totalProfit / sale.totalAmount * 100).toFixed(2) : '',
      Discounts: input.includeFinancials ? sale.discountAmount : '',
      Paid: sale.amountPaid, Outstanding: Math.max(0, sale.totalAmount - sale.amountPaid)
    });
  }
  for (const branch of input.branches) {
    pushRecord({
      ...context, 'Record type': 'BRANCH_PERFORMANCE', 'Record ID': branch.branchId,
      'Branch ID': branch.branchId, Branch: branch.branchName, 'Operational status': branch.operationalStatus,
      'Sales count': branch.salesCount, Revenue: branch.revenue,
      Cost: input.includeFinancials ? branch.cost : '',
      'Gross profit': input.includeFinancials ? branch.netProfit : '',
      'Gross margin %': input.includeFinancials ? branch.marginPercent.toFixed(2) : '',
      'Performance score': input.includeFinancials ? branch.performanceScore : '',
      'Performance rating': input.includeFinancials ? rating(branch.performanceScore) : '',
      'Stock value at cost': input.includeFinancials ? branch.stockValueRwf : '',
      'Daily target': branch.dailyTargetRwf, 'Monthly target': branch.monthlyTargetRwf,
      'Target progress %': branch.targetProgressPercent.toFixed(2)
    });
  }
  for (const worker of input.workers) {
    pushRecord({
      ...context, 'Record type': 'WORKER_PERFORMANCE', 'Record ID': worker.cashierId,
      'Branch ID': worker.branchId, Branch: worker.branchName,
      'Worker ID': worker.cashierId, Worker: worker.cashierName,
      'Sales count': worker.salesCount, Revenue: worker.revenue,
      'Gross profit': input.includeFinancials ? worker.profit : '',
      'Gross margin %': input.includeFinancials && worker.revenue > 0 ? (worker.profit / worker.revenue * 100).toFixed(2) : '',
      'Average order': worker.averageOrderValue,
      Discounts: input.includeFinancials ? worker.totalDiscountsGiven : '',
      'Performance score': input.includeFinancials ? worker.performanceScore : '',
      'Performance rating': input.includeFinancials ? rating(worker.performanceScore) : ''
    });
  }
  for (const suggestion of input.reorderSuggestions) {
    const { product, forecast } = suggestion;
    pushRecord({
      ...context, 'Record type': 'DEMAND_FORECAST', 'Record ID': product.id,
      'Branch ID': product.branchId, 'Product ID': product.id, Product: product.name,
      'Stock quantity': product.quantityInStock,
      'Forecast units/day': forecast.forecastDailyDemand.toFixed(3),
      'Safety stock': forecast.safetyStock.toFixed(2),
      'Reorder point': forecast.reorderPoint.toFixed(2),
      'Suggested order quantity': forecast.suggestedOrderQuantity,
      'Forecast confidence': forecast.confidence
    });
  }
  for (const entry of input.receivables) {
    pushRecord({
      ...context, 'Record type': 'CUSTOMER_RECEIVABLE', 'Record ID': entry.customerId,
      'Customer ID': entry.customerId, Customer: entry.customerName, 'Customer phone': entry.phone,
      'Credit limit': entry.creditLimit, 'Oldest unpaid days': entry.oldestUnpaidDays,
      'Aging bucket': entry.agingBucket, 'Over credit limit': entry.isOverLimit ? 'YES' : 'NO',
      Outstanding: entry.debtBalance
    });
  }
  return saveAndShareCsv('BeBoss_enterprise_business_intelligence', rows);
}

export async function exportCustomerDebtCsv(
  customers: Customer[],
  aging: CustomerAgingEntry[],
  payments: CustomerPayment[],
  profile: ShopProfile
): Promise<string> {
  const rows = buildCustomerDebtReportRows(
    customers, aging, payments, profile.shopName, profile.currencyCode || profile.currencySymbol
  );
  return saveAndShareCsv('BeBoss_customer_receivables', rows);
}
