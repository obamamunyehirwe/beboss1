import { Customer, CustomerPayment } from './types';
import { CustomerAgingEntry } from './analytics';

/** Rows for the complete shop-wide receivables report and customer collection ledger. */
export function buildCustomerDebtReportRows(
  customers: Customer[],
  aging: CustomerAgingEntry[],
  payments: CustomerPayment[],
  shopName: string,
  currency: string,
  generatedAt = Date.now()
): unknown[][] {
  const agingById = new Map(aging.map(entry => [entry.customerId, entry]));
  const total = customers.reduce((sum, customer) => sum + Math.max(0, customer.debtBalance), 0);
  const rows: unknown[][] = [
    ['BeBoss customer receivables report'],
    ['Shop', shopName],
    ['Generated', new Date(generatedAt).toISOString()],
    ['Currency', currency],
    ['Total outstanding', total],
    [],
    ['CUSTOMER RECEIVABLES'],
    ['Customer ID', 'Customer', 'Phone', 'Email', 'Address', 'Category', 'Credit limit',
      'Outstanding', 'Credit utilization %', 'Oldest unpaid days', 'Ageing bucket', 'Over credit limit']
  ];
  for (const customer of [...customers].sort((a, b) => b.debtBalance - a.debtBalance)) {
    const entry = agingById.get(customer.id);
    rows.push([
      customer.id, customer.name, customer.phone, customer.email, customer.address,
      customer.category, customer.creditLimit, customer.debtBalance,
      entry?.creditUtilizationPercent ?? 0, entry?.oldestUnpaidDays ?? 0,
      entry?.agingBucket ?? 'CURRENT', entry?.isOverLimit ? 'YES' : 'NO'
    ]);
  }
  rows.push([], ['CUSTOMER PAYMENT LEDGER'],
    ['Payment ID', 'Customer ID', 'Customer', 'Receipt', 'Date', 'Method',
      'Amount', 'Previous debt', 'Remaining debt', 'Branch', 'Recorded by', 'Notes']);
  for (const payment of [...payments].sort((a, b) => a.paymentDate - b.paymentDate)) {
    rows.push([
      payment.id, payment.customerId, payment.customerName, payment.receiptNumber,
      new Date(payment.paymentDate).toISOString(), payment.paymentMethod, payment.amount,
      payment.previousDebt, payment.remainingDebt, payment.branchId,
      payment.recordedBy, payment.notes
    ]);
  }
  return rows;
}
