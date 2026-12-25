import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCsv,
  buildProductSalesReport,
  buildTimeSeriesReport,
  calculateDirectSaleTotal,
  calculateDueAdjustment,
  calculatePaymentApplication,
  getBestAndWorstProducts,
  resolveStoreStatus,
  sanitizeImageUrl,
  slugifyProductId,
} from './adminLedger';
import { INITIAL_GYPCRAFT_CATALOG } from '../constants/catalog';
import type { DirectSale, StoreAccount, StoreTransaction } from '../types/models';

test('exact payment example: Sale 70 -> Due 70 -> Pay 50 -> Due 20 -> Pay 20 -> Due 0', () => {
  const first = calculatePaymentApplication(70, 50);
  assert.equal(first.ok, true);
  assert.equal(first.appliedToDue, 50);
  assert.equal(first.remainingDue, 20);
  assert.equal(first.excessAdvance, 0);

  const second = calculatePaymentApplication(first.remainingDue, 20);
  assert.equal(second.ok, true);
  assert.equal(second.appliedToDue, 20);
  assert.equal(second.remainingDue, 0);
  assert.equal(second.excessAdvance, 0);
});

test('overpayment credits excess to advance balance without negative due', () => {
  const res = calculatePaymentApplication(20, 50);
  assert.equal(res.ok, true);
  assert.equal(res.appliedToDue, 20);
  assert.equal(res.remainingDue, 0);
  assert.equal(res.excessAdvance, 30);
});

test('rejects invalid zero or negative payments', () => {
  assert.equal(calculatePaymentApplication(100, 0).ok, false);
  assert.equal(calculatePaymentApplication(100, -10).ok, false);
  assert.equal(calculatePaymentApplication(100, Number.NaN).ok, false);
});

test('initial catalog has exact 11 products with matching wholesale and customer prices', () => {
  assert.equal(INITIAL_GYPCRAFT_CATALOG.length, 11);
  const byId = Object.fromEntries(INITIAL_GYPCRAFT_CATALOG.map((p) => [p.id, p]));
  assert.equal(byId['flower-vase-type-1'].wholesalePrice, 70);
  assert.equal(byId['flower-vase-type-1'].customerPrice, 120);
  assert.equal(byId['flower-vase-type-2'].wholesalePrice, 80);
  assert.equal(byId['flower-vase-type-2'].customerPrice, 130);
  assert.equal(byId['candle-jar-type-1'].wholesalePrice, 35);
  assert.equal(byId['candle-jar-type-1'].customerPrice, 50);
  assert.equal(byId['candle-jar-type-1-wax'].wholesalePrice, 30);
  assert.equal(byId['candle-jar-type-1-wax'].customerPrice, 40);
  assert.equal(byId['candle-jar-type-2'].wholesalePrice, 50);
  assert.equal(byId['candle-jar-type-2'].customerPrice, 70);
  assert.equal(byId['candle-jar-type-2-wax'].wholesalePrice, 40);
  assert.equal(byId['candle-jar-type-2-wax'].customerPrice, 50);
  assert.equal(byId['jewelry-box'].wholesalePrice, 60);
  assert.equal(byId['jewelry-box'].customerPrice, 80);
  assert.equal(byId['gypsum-tray-type-1'].wholesalePrice, 40);
  assert.equal(byId['gypsum-tray-type-1'].customerPrice, 50);
  assert.equal(byId['gypsum-tray-type-2'].wholesalePrice, 50);
  assert.equal(byId['gypsum-tray-type-2'].customerPrice, 60);
  assert.equal(byId['gypsum-bowl-type-1'].wholesalePrice, 80);
  assert.equal(byId['gypsum-bowl-type-1'].customerPrice, 120);
  assert.equal(byId['gypsum-bowl-type-2'].wholesalePrice, 70);
  assert.equal(byId['gypsum-bowl-type-2'].customerPrice, 100);
});

test('direct customer sales calculate using customer price and enforce positive integer qty', () => {
  const valid = calculateDirectSaleTotal(3, 120);
  assert.equal(valid.ok, true);
  assert.equal(valid.totalAmount, 360);
  assert.equal(calculateDirectSaleTotal(0, 120).ok, false);
  assert.equal(calculateDirectSaleTotal(1.5, 120).ok, false);
});

test('due adjustment clamps at zero and rejects zero delta', () => {
  assert.equal(calculateDueAdjustment(50, -80).nextDue, 0);
  assert.equal(calculateDueAdjustment(50, -80).appliedDelta, -50);
  assert.equal(calculateDueAdjustment(50, 25).nextDue, 75);
  assert.equal(calculateDueAdjustment(50, 0).ok, false);
});

test('store status resolution respects revokedUsers list immediately', () => {
  const baseStore = {
    storeId: 'u1',
    ownerUid: 'u1',
    accountStatus: 'active',
  } as StoreAccount;
  assert.equal(resolveStoreStatus(baseStore, {}), 'active');
  assert.equal(
    resolveStoreStatus(baseStore, { u1: { uid: 'u1', reason: 'disabled', revokedBy: 'admin1' } }),
    'disabled'
  );
  assert.equal(
    resolveStoreStatus(baseStore, { u1: { uid: 'u1', reason: 'suspended', revokedBy: 'admin1' } }),
    'blacklisted'
  );
});

test('product sales report and best/worst ranking separate store wholesale vs direct customer revenue', () => {
  const now = new Date('2026-12-25T10:00:00Z');
  const txs: StoreTransaction[] = [
    {
      id: 'tx1',
      storeId: 's1',
      type: 'sale',
      productId: 'flower-vase-type-1',
      productName: 'Flower Vase Type 1',
      quantity: 4,
      unitPrice: 70,
      totalAmount: 280,
      dueDelta: 280,
      advanceUsed: 0,
      paymentArrangement: 'pay_after_sale',
      note: '',
      createdBy: 's1',
      createdAt: now,
    },
    {
      id: 'tx2',
      storeId: 's1',
      type: 'supply',
      productId: 'flower-vase-type-1',
      productName: 'Flower Vase Type 1',
      quantity: 10,
      unitPrice: 70,
      totalAmount: 700,
      dueDelta: 0,
      advanceUsed: 0,
      paymentArrangement: 'pay_after_sale',
      note: '',
      createdBy: 'admin',
      createdAt: now,
    },
  ];
  const direct: DirectSale[] = [
    {
      id: 'ds1',
      productId: 'flower-vase-type-1',
      productName: 'Flower Vase Type 1',
      quantity: 2,
      unitPrice: 120,
      totalAmount: 240,
      customerName: 'Walk-in',
      customerPhone: '',
      paymentMethod: 'Cash',
      note: '',
      createdBy: 'admin',
      createdAt: now,
    },
  ];
  const report = buildProductSalesReport([...INITIAL_GYPCRAFT_CATALOG], txs, direct);
  const vase = report.find((p) => p.productId === 'flower-vase-type-1')!;
  assert.equal(vase.storeUnitsSold, 4);
  assert.equal(vase.storeRevenue, 280);
  assert.equal(vase.directUnitsSold, 2);
  assert.equal(vase.directRevenue, 240);
  assert.equal(vase.totalUnitsSold, 6);
  assert.equal(vase.totalRevenue, 520);
  assert.equal(vase.unitsSupplied, 10);

  const { best, worst } = getBestAndWorstProducts(report);
  assert.equal(best[0].productId, 'flower-vase-type-1');
  assert.equal(worst[0].totalUnitsSold, 0);

  const daily = buildTimeSeriesReport(txs, [], direct, 'daily', now);
  assert.equal(daily.length, 14);
  assert.equal(daily[daily.length - 1].storeSales, 280);
  assert.equal(daily[daily.length - 1].directSales, 240);
  assert.equal(daily[daily.length - 1].suppliedValue, 700);
});

test('CSV export neutralizes formula injection and slug/image sanitization blocks unsafe URLs', () => {
  const csv = buildCsv(['Name', 'Amount'], [['=SUM(A1)', 120]]);
  assert.ok(csv.includes('"\'=SUM(A1)"'));
  assert.equal(sanitizeImageUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeImageUrl('/assets/aistudio/x.jpg'), '/assets/aistudio/x.jpg');
  assert.equal(sanitizeImageUrl('https://example.com/a.jpg'), 'https://example.com/a.jpg');
  assert.equal(slugifyProductId('Gypsum Arch Mirror #2!'), 'gypsum-arch-mirror-2');
});
