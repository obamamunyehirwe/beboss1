import { buildCustomerDebtReportRows } from '../src/core/customer-reports';
import { Customer, CustomerPayment } from '../src/core/types';
import { CustomerAgingEntry } from '../src/core/analytics';

describe('customer receivables report', () => {
  const customer = {
    id: 'cust-1', name: 'Amina Shop', phone: '+250788000111', email: 'amina@example.com',
    address: 'Kigali', city: 'Kigali', taxIdOrNin: '', category: 'Wholesale',
    creditLimit: 100000, notes: '', debtBalance: 25000, isDeleted: false, createdAt: 1, updatedAt: 2
  } as Customer;
  const aging = {
    customerId: 'cust-1', customerName: 'Amina Shop', phone: '+250788000111',
    debtBalance: 25000, creditLimit: 100000, creditUtilizationPercent: 25,
    isOverLimit: false, oldestUnpaidDays: 42, agingBucket: '31-60d', category: 'Wholesale'
  } as CustomerAgingEntry;
  const payment = {
    id: 'pay-1', customerId: 'cust-1', customerName: 'Amina Shop', amount: 5000,
    previousDebt: 30000, remainingDebt: 25000, paymentMethod: 'MOMO',
    notes: 'Wallet collection', receiptNumber: 'CP-1', paymentDate: 1000, recordedBy: 'owner', branchId: 'main'
  } as CustomerPayment;

  it('exports account balances, receivables ageing and payment ledger details', () => {
    const rows = buildCustomerDebtReportRows([customer], [aging], [payment], 'BeBoss Kigali', 'RWF', 2000);
    expect(rows).toContainEqual(expect.arrayContaining(['Customer ID', 'Customer', 'Credit limit', 'Outstanding', 'Ageing bucket']));
    expect(rows).toContainEqual(expect.arrayContaining(['cust-1', 'Amina Shop', '+250788000111', 'amina@example.com']));
    expect(rows).toContainEqual(expect.arrayContaining(['pay-1', 'cust-1', 'Amina Shop', 'CP-1']));
    expect(rows).toContainEqual(expect.arrayContaining([5000, 30000, 25000]));
  });
});
