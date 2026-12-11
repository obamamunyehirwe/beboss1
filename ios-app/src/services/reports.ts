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
  const rows: unknown[][] = [[
    'Generated at', 'Period', 'Record type', 'Record ID',
    'Branch ID', 'Branch', 'Operational status',
    'Worker ID', 'Worker', 'Customer ID', 'Customer',
    'Date', 'Receipt', 'Payment method', 'Payment status',
    'Sales count', 'Revenue', 'Cost', 'Gross profit', 'Gross margin %',
    'Average order', 'Discounts', 'Paid', 'Outstanding',
    'Performance score', 'Performance rating',
    'Product ID', 'Product', 'Stock quantity', 'Units sold 56 days',
    'Forecast units/day', 'Lead demand', 'Safety stock', 'Reorder point',
    'Suggested order quantity', 'Forecast confidence',
    'Credit limit', 'Oldest unpaid days', 'Aging bucket', 'Over credit limit'
  ]];
  const rating = (score: number) => score >= 90 ? 'Excellent' : score >= 75 ? 'Strong' : score >= 60 ? 'Developing' : 'Needs attention';
  for (const sale of input.sales) {
    rows.push([
      generatedAt, input.period, 'SALE', sale.id,
      sale.branchId, sale.branchName, '',
      sale.cashierId, sale.cashierName, sale.customerId || '', sale.customerName,
      new Date(sale.saleDate).toISOString(), sale.receiptNumber, sale.paymentMethod, sale.paymentStatus,
      1, sale.totalAmount, input.includeFinancials ? sale.totalCost : '',
      input.includeFinancials ? sale.totalProfit : '',
      input.includeFinancials && sale.totalAmount > 0 ? (sale.totalProfit / sale.totalAmount * 100).toFixed(2) : '',
      '', input.includeFinancials ? sale.discountAmount : '',
      sale.amountPaid, Math.max(0, sale.totalAmount - sale.amountPaid), '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''
    ]);
  }
  for (const branch of input.branches) {
    rows.push([
      generatedAt, input.period, 'BRANCH_PERFORMANCE', branch.branchId,
      branch.branchId, branch.branchName, branch.operationalStatus,
      '', '', '', '', '', '', '', '', branch.salesCount, branch.revenue,
      input.includeFinancials ? branch.cost : '', input.includeFinancials ? branch.netProfit : '',
      input.includeFinancials ? branch.marginPercent.toFixed(2) : '',
      '', '', '', '', input.includeFinancials ? branch.performanceScore : '',
      input.includeFinancials ? rating(branch.performanceScore) : '',
      '', '', '', '', '', '', '', '', '', '', '', '', ''
    ]);
  }
  for (const worker of input.workers) {
    rows.push([
      generatedAt, input.period, 'WORKER_PERFORMANCE', worker.cashierId,
      worker.branchId, worker.branchName, '',
      worker.cashierId, worker.cashierName, '', '', '', '', '', '',
      worker.salesCount, worker.revenue,
      input.includeFinancials ? '' : '', input.includeFinancials ? worker.profit : '',
      input.includeFinancials && worker.revenue > 0 ? (worker.profit / worker.revenue * 100).toFixed(2) : '',
      worker.averageOrderValue, input.includeFinancials ? worker.totalDiscountsGiven : '',
      '', '', input.includeFinancials ? worker.performanceScore : '',
      input.includeFinancials ? rating(worker.performanceScore) : '',
      '', '', '', '', '', '', '', '', '', '', '', '', ''
    ]);
  }
  for (const suggestion of input.reorderSuggestions) {
    const { product, forecast } = suggestion;
    rows.push([
      generatedAt, input.period, 'DEMAND_FORECAST', product.id,
      product.branchId, '', '', '', '', '', '', '', '', '', '',
      '', '', '', '', '', '', '', '', '', '', '',
      product.id, product.name, product.quantityInStock, '',
      forecast.forecastDailyDemand.toFixed(3), '', forecast.safetyStock.toFixed(2),
      forecast.reorderPoint.toFixed(2), forecast.suggestedOrderQuantity, forecast.confidence,
      '', '', '', ''
    ]);
  }
  for (const entry of input.receivables) {
    rows.push([
      generatedAt, input.period, 'CUSTOMER_RECEIVABLE', entry.customerId,
      '', '', '', '', '', entry.customerId, entry.customerName,
      '', '', '', '', '', '', '', '', '', '', '', '',
      entry.creditLimit > 0 ? entry.creditLimit : '', entry.oldestUnpaidDays,
      entry.agingBucket, entry.isOverLimit ? 'YES' : 'NO'
    ]);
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
