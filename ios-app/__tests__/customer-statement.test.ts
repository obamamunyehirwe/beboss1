import { Buffer } from 'buffer';
import { customerStatementPdf } from '../src/core/customer-statement';
import { Customer, CustomerPayment, Sale } from '../src/core/types';

describe('customer statement PDF', () => {
  it('creates a shareable PDF with customer, sales and payment history', () => {
    const customer = {
      id: 'cust-1', name: 'Amina Shop', phone: '+250788000111', email: 'amina@example.com',
      address: 'Kigali', city: 'Kigali', taxIdOrNin: '', category: 'Wholesale',
      creditLimit: 100000, notes: '', debtBalance: 25000, isDeleted: false, createdAt: 1, updatedAt: 2
    } as Customer;
    const sale = {
      id: 'sale-1', receiptNumber: 'R-001', customerId: 'cust-1', customerName: 'Amina Shop',
      saleDate: 1000, totalAmount: 30000, amountPaid: 5000, totalCost: 10000, totalProfit: 20000,
      discountAmount: 0, paymentMethod: 'MOMO', paymentStatus: 'PARTIAL', notes: '', branchId: 'main',
      branchName: 'Main', cashierId: 'owner', cashierName: 'Owner', items: []
    } as Sale;
    const payment = {
      id: 'pay-1', customerId: 'cust-1', customerName: 'Amina Shop', amount: 5000,
      previousDebt: 30000, remainingDebt: 25000, paymentMethod: 'MOMO', notes: 'Wallet collection',
      receiptNumber: 'CP-1', paymentDate: 2000, recordedBy: 'owner', branchId: 'main'
    } as CustomerPayment;
    const encoded = customerStatementPdf({ shopName: 'BeBoss Kigali', currency: 'RWF', customer, sales: [sale], payments: [payment], generatedAt: 3000 });
    const pdf = Buffer.from(encoded, 'base64').toString('ascii');
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf).toContain('BEBOSS CUSTOMER ACCOUNT STATEMENT');
    expect(pdf).toContain('Amina Shop');
    expect(pdf).toContain('SALES / CREDIT ACTIVITY');
    expect(pdf).toContain('CUSTOMER PAYMENT LEDGER');
    expect(pdf.endsWith('%%EOF')).toBe(true);
  });
});


import { normalizeLanguage, translateBeBoss } from '../src/services/localization';

describe('BeBoss localization regression', () => {
  it.each(['en', 'rw', 'fr', 'sw'] as const)('accepts supported language %s', language => {
    expect(normalizeLanguage(language)).toBe(language);
  });

  it('falls back safely for unsupported language values', () => {
    expect(normalizeLanguage('de')).toBe('en');
    expect(normalizeLanguage(null)).toBe('en');
  });

  it('translates iPhone administration and device states', () => {
    expect(translateBeBoss('Enrolled iPhone', 'rw')).toBe('iPhone yanditswe');
    expect(translateBeBoss('Enrolled iPhone', 'fr')).toBe('iPhone inscrit');
    expect(translateBeBoss('Enrolled iPhone', 'sw')).toBe('iPhone iliyosajiliwa');
  });

  it('preserves dynamic server text when no reviewed translation exists', () => {
    const dynamicText = 'A shop-specific server response';
    expect(translateBeBoss(dynamicText, 'rw')).toBe(dynamicText);
  });
});
