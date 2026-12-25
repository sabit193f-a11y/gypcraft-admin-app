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
  parseAuthoritativeCustomerPrice,
  planDirectSaleStockDeduction,
  resolveStockRestoreQty,
  resolveStoreStatus,
  sanitizeImageUrl,
  slugifyProductId,
  validateDirectSaleInput,
} from './adminLedger';
import { INITIAL_GYPCRAFT_CATALOG, PAYMENT_METHODS } from '../constants/catalog';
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

test('missing, empty, negative, or zero customerPrice is strictly rejected (never falls back to wholesale)', () => {
  assert.equal(parseAuthoritativeCustomerPrice(undefined), null);
  assert.equal(parseAuthoritativeCustomerPrice(null), null);
  assert.equal(parseAuthoritativeCustomerPrice(''), null);
  assert.equal(parseAuthoritativeCustomerPrice('   '), null);
  assert.equal(parseAuthoritativeCustomerPrice('abc'), null);
  assert.equal(parseAuthoritativeCustomerPrice(-10), null);
  assert.equal(parseAuthoritativeCustomerPrice(Number.NaN), null);
  assert.equal(parseAuthoritativeCustomerPrice(true), null);
  assert.equal(parseAuthoritativeCustomerPrice(120), 120);
  assert.equal(parseAuthoritativeCustomerPrice('120'), 120);
  assert.equal(parseAuthoritativeCustomerPrice(0), 0);

  assert.equal(calculateDirectSaleTotal(2, null).ok, false);
  assert.equal(calculateDirectSaleTotal(2, undefined).ok, false);
  assert.equal(calculateDirectSaleTotal(2, 0).ok, false);
  assert.equal(calculateDirectSaleTotal(2, -50).ok, false);
  assert.equal(calculateDirectSaleTotal(2, 0.4).ok, false);

  const rounded = calculateDirectSaleTotal(3, 120.6);
  assert.equal(rounded.ok, true);
  assert.equal(rounded.unitPrice, 121);
  assert.equal(rounded.totalAmount, 363);
  assert.equal(calculateDirectSaleTotal(100001, 120).ok, false);
});

test('validateDirectSaleInput validates productId, productName, phone, paymentMethod, and field lengths', () => {
  const ok = validateDirectSaleInput({
    productId: 'flower-vase-type-1',
    productName: 'Flower Vase Type 1',
    quantity: 2,
    customerName: ' Rahim ',
    customerPhone: '+880 1711-000000',
    paymentMethod: 'bKash',
    note: ' Gift wrapped ',
    allowedPaymentMethods: PAYMENT_METHODS,
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.value.customerName, 'Rahim');
    assert.equal(ok.value.note, 'Gift wrapped');
  }

  assert.equal(
    validateDirectSaleInput({
      productId: 'bad id with space',
      productName: 'Vase',
      quantity: 1,
      customerName: '',
      customerPhone: '',
      paymentMethod: 'Cash',
      note: '',
      allowedPaymentMethods: PAYMENT_METHODS,
    }).ok,
    false
  );
  assert.equal(
    validateDirectSaleInput({
      productId: 'vase-1',
      productName: '   ',
      quantity: 1,
      customerName: '',
      customerPhone: '',
      paymentMethod: 'Cash',
      note: '',
      allowedPaymentMethods: PAYMENT_METHODS,
    }).ok,
    false
  );
  assert.equal(
    validateDirectSaleInput({
      productId: 'vase-1',
      productName: 'Vase',
      quantity: 1,
      customerName: '',
      customerPhone: 'not-a-phone',
      paymentMethod: 'Cash',
      note: '',
      allowedPaymentMethods: PAYMENT_METHODS,
    }).ok,
    false
  );
  assert.equal(
    validateDirectSaleInput({
      productId: 'vase-1',
      productName: 'Vase',
      quantity: 1,
      customerName: '',
      customerPhone: '',
      paymentMethod: 'Crypto',
      note: '',
      allowedPaymentMethods: PAYMENT_METHODS,
    }).ok,
    false
  );
  assert.equal(
    validateDirectSaleInput({
      productId: 'vase-1',
      productName: 'Vase',
      quantity: 1,
      customerName: 'a'.repeat(101),
      customerPhone: '',
      paymentMethod: 'Cash',
      note: '',
      allowedPaymentMethods: PAYMENT_METHODS,
    }).ok,
    false
  );
});

test('stock deduction rejects missing catalog product and overselling, and tracks exact deduction flag', () => {
  assert.equal(
    planDirectSaleStockDeduction({
      catalogExists: false,
      availableSupply: 10,
      quantity: 1,
      deductGlobalSupply: true,
    }).ok,
    false
  );
  assert.equal(
    planDirectSaleStockDeduction({
      catalogExists: true,
      availableSupply: 5,
      quantity: 6,
      deductGlobalSupply: true,
    }).ok,
    false
  );

  const exact = planDirectSaleStockDeduction({
    catalogExists: true,
    availableSupply: 5,
    quantity: 5,
    deductGlobalSupply: true,
  });
  assert.equal(exact.ok, true);
  if (exact.ok) {
    assert.equal(exact.stockDeducted, true);
    assert.equal(exact.stockDeductedQty, 5);
    assert.equal(exact.nextAvailableSupply, 0);
  }

  const untracked = planDirectSaleStockDeduction({
    catalogExists: true,
    availableSupply: 2,
    quantity: 10,
    deductGlobalSupply: false,
  });
  assert.equal(untracked.ok, true);
  if (untracked.ok) {
    assert.equal(untracked.stockDeducted, false);
    assert.equal(untracked.stockDeductedQty, 0);
    assert.equal(untracked.nextAvailableSupply, 2);
  }
});

test('stock restoration restores only when sale actually deducted stock (legacy records return 0)', () => {
  assert.equal(resolveStockRestoreQty({ stockDeducted: true, stockDeductedQty: 4 }), 4);
  assert.equal(resolveStockRestoreQty({ stockDeducted: false, stockDeductedQty: 0 }), 0);
  assert.equal(resolveStockRestoreQty({ stockDeducted: false, stockDeductedQty: 4 }), 0);
  assert.equal(resolveStockRestoreQty({}), 0);
  assert.equal(resolveStockRestoreQty({ stockDeducted: true }), 0);
  assert.equal(resolveStockRestoreQty({ stockDeducted: true, stockDeductedQty: 1.5 }), 0);
  assert.equal(resolveStockRestoreQty({ stockDeducted: true, stockDeductedQty: -3 }), 0);
});

test('idempotent create and delete flow prevents double deduction and restores stock once', () => {
  const catalog = new Map<string, { availableSupply: number; customerPrice: number | null }>([
    ['vase-1', { availableSupply: 10, customerPrice: 120 }],
  ]);
  const sales = new Map<string, { productId: string; stockDeducted: boolean; stockDeductedQty: number; totalAmount: number }>();

  const createSale = (saleId: string, qty: number, deduct: boolean) => {
    if (sales.has(saleId)) return { duplicate: true, sale: sales.get(saleId)! };
    const prod = catalog.get('vase-1');
    const plan = planDirectSaleStockDeduction({
      catalogExists: Boolean(prod),
      availableSupply: prod?.availableSupply ?? 0,
      quantity: qty,
      deductGlobalSupply: deduct,
    });
    if (!plan.ok || !prod) throw new Error(plan.ok ? 'Missing product' : plan.error);
    const price = calculateDirectSaleTotal(qty, prod.customerPrice);
    if (!price.ok) throw new Error(price.error);
    const rec = {
      productId: 'vase-1',
      stockDeducted: plan.stockDeducted,
      stockDeductedQty: plan.stockDeductedQty,
      totalAmount: price.totalAmount,
    };
    sales.set(saleId, rec);
    if (plan.stockDeducted) prod.availableSupply = plan.nextAvailableSupply;
    return { duplicate: false, sale: rec };
  };

  const removeSale = (saleId: string) => {
    const rec = sales.get(saleId);
    if (!rec) return 0;
    const restore = resolveStockRestoreQty(rec);
    sales.delete(saleId);
    const prod = catalog.get(rec.productId);
    if (restore > 0 && prod) prod.availableSupply += restore;
    return restore;
  };

  // Initial sale deducts 3 units (10 -> 7)
  const first = createSale('dsale_1', 3, true);
  assert.equal(first.duplicate, false);
  assert.equal(catalog.get('vase-1')!.availableSupply, 7);

  // Network-timeout retry with SAME saleId does NOT double-deduct (stays 7)
  const retry = createSale('dsale_1', 3, true);
  assert.equal(retry.duplicate, true);
  assert.equal(catalog.get('vase-1')!.availableSupply, 7);

  // Overselling is rejected without mutating stock (stays 7)
  assert.throws(() => createSale('dsale_2', 8, true));
  assert.equal(catalog.get('vase-1')!.availableSupply, 7);

  // Sale without stock deduction leaves stock unchanged
  createSale('dsale_3', 5, false);
  assert.equal(catalog.get('vase-1')!.availableSupply, 7);
  assert.equal(removeSale('dsale_3'), 0);
  assert.equal(catalog.get('vase-1')!.availableSupply, 7);

  // Deleting sale that deducted stock restores exact 3 units (7 -> 10)
  assert.equal(removeSale('dsale_1'), 3);
  assert.equal(catalog.get('vase-1')!.availableSupply, 10);
  assert.equal(removeSale('dsale_1'), 0);
  assert.equal(catalog.get('vase-1')!.availableSupply, 10);
});

test('product sales report does not copy retail price into wholesalePrice for deleted products and skips null dates', () => {
  const report = buildProductSalesReport(
    [],
    [],
    [
      {
        id: 'ds_deleted',
        productId: 'old-product',
        productName: 'Old Product',
        quantity: 2,
        unitPrice: 120,
        totalAmount: 240,
        customerName: '',
        customerPhone: '',
        paymentMethod: 'Cash',
        note: '',
        createdBy: 'admin',
        createdAt: null,
      },
    ]
  );
  assert.equal(report.length, 1);
  assert.equal(report[0].wholesalePrice, null);
  assert.equal(report[0].customerPrice, 120);

  const series = buildTimeSeriesReport(
    [],
    [],
    [
      {
        id: 'ds_null_date',
        productId: 'old-product',
        productName: 'Old Product',
        quantity: 1,
        unitPrice: 120,
        totalAmount: 120,
        customerName: '',
        customerPhone: '',
        paymentMethod: 'Cash',
        note: '',
        createdBy: 'admin',
        createdAt: null,
      },
    ],
    'weekly',
    new Date('2026-12-25T10:00:00Z')
  );
  assert.equal(series.reduce((sum, pt) => sum + pt.directSales, 0), 0);
});
