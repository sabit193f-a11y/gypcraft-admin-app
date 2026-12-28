import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditCatalogAndInventoryIds,
  buildCsv,
  buildProductSalesReport,
  buildTimeSeriesReport,
  calculateDirectSaleTotal,
  calculateDueAdjustment,
  calculatePaymentApplication,
  checkLegacySupplyBlock,
  classifyCorrectionTx,
  computeSuppliedValue,
  findInventoryByProductId,
  getBestAndWorstProducts,
  getLegacyCanonicalId,
  parseAuthoritativeCustomerPrice,
  planDirectSaleStockDeduction,
  planSupplyInventoryUpdate,
  resolveCanonicalProductId,
  resolveStockRestoreQty,
  resolveStoreStatus,
  sanitizeImageUrl,
  slugifyProductId,
  validateDirectSaleInput,
  validateSupplyInput,
} from './adminLedger';
import {
  INITIAL_GYPCRAFT_CATALOG,
  LEGACY_PRODUCT_ID_ALIASES,
  PAYMENT_METHODS,
} from '../constants/catalog';
import type { DirectSale, StoreAccount, StoreInventoryItem, StoreTransaction } from '../types/models';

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

test('store status resolution uses the store account status only', () => {
  const baseStore = {
    storeId: 'u1',
    ownerUid: 'u1',
    accountStatus: 'active',
  } as StoreAccount;
  assert.equal(resolveStoreStatus(baseStore), 'active');
  assert.equal(resolveStoreStatus({ ...baseStore, accountStatus: 'disabled' }), 'disabled');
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

test('validateSupplyInput checks IDs, integer quantity bounds, and note trimming/default', () => {
  const valid = validateSupplyInput({
    storeId: 'store_axion_01',
    productId: 'flower-vase-type-1',
    txId: 'sup_1735100000_abc123',
    quantity: 3,
    note: '  Evening batch delivery  ',
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.value.storeId, 'store_axion_01');
    assert.equal(valid.value.productId, 'flower-vase-type-1');
    assert.equal(valid.value.txId, 'sup_1735100000_abc123');
    assert.equal(valid.value.quantity, 3);
    assert.equal(valid.value.note, 'Evening batch delivery');
  }

  const defaultNote = validateSupplyInput({
    storeId: 'store_1',
    productId: 'flower-vase-type-1',
    txId: 'sup_1',
    quantity: 1,
    note: '   ',
  });
  assert.equal(defaultNote.ok, true);
  if (defaultNote.ok) {
    assert.equal(defaultNote.value.note, 'Stock supply confirmed by GypCraft Admin.');
  }

  const longNote = validateSupplyInput({
    storeId: 'store_1',
    productId: 'flower-vase-type-1',
    txId: 'sup_1',
    quantity: 1,
    note: 'x'.repeat(350),
  });
  assert.equal(longNote.ok, true);
  if (longNote.ok) {
    assert.equal(longNote.value.note.length, 300);
  }

  assert.equal(
    validateSupplyInput({ storeId: 'bad id', productId: 'vase-1', txId: 'sup_1', quantity: 3 }).ok,
    false
  );
  assert.equal(
    validateSupplyInput({ storeId: 'store_1', productId: 'bad/id', txId: 'sup_1', quantity: 3 }).ok,
    false
  );
  assert.equal(
    validateSupplyInput({ storeId: 'store_1', productId: 'vase-1', txId: '', quantity: 3 }).ok,
    false
  );
  assert.equal(
    validateSupplyInput({ storeId: 'store_1', productId: 'vase-1', txId: 'sup_1', quantity: 0 }).ok,
    false
  );
  assert.equal(
    validateSupplyInput({ storeId: 'store_1', productId: 'vase-1', txId: 'sup_1', quantity: -2 }).ok,
    false
  );
  assert.equal(
    validateSupplyInput({ storeId: 'store_1', productId: 'vase-1', txId: 'sup_1', quantity: 2.5 }).ok,
    false
  );
  assert.equal(
    validateSupplyInput({ storeId: 'store_1', productId: 'vase-1', txId: 'sup_1', quantity: 100001 }).ok,
    false
  );
});

test('planSupplyInventoryUpdate starts new doc at quantity and increments existing stock without overwriting counters', () => {
  const initial = planSupplyInventoryUpdate({
    existingInv: null,
    storeId: 'axion-lab',
    productId: 'flower-vase-type-1',
    quantity: 3,
  });
  assert.deepEqual(initial, {
    productId: 'flower-vase-type-1',
    storeId: 'axion-lab',
    currentStock: 3,
    totalSupplied: 3,
    totalSold: 0,
    totalDamaged: 0,
  });

  const incremented = planSupplyInventoryUpdate({
    existingInv: {
      currentStock: 5,
      totalSupplied: 10,
      totalSold: 4,
      totalDamaged: 1,
    },
    storeId: 'axion-lab',
    productId: 'flower-vase-type-1',
    quantity: 3,
  });
  assert.deepEqual(incremented, {
    productId: 'flower-vase-type-1',
    storeId: 'axion-lab',
    currentStock: 8,
    totalSupplied: 13,
    totalSold: 4,
    totalDamaged: 1,
  });

  const sanitized = planSupplyInventoryUpdate({
    existingInv: {
      currentStock: Number.NaN,
      totalSupplied: -4,
      totalSold: '2',
      totalDamaged: undefined,
    },
    storeId: 'axion-lab',
    productId: 'flower-vase-type-1',
    quantity: 3,
  });
  assert.deepEqual(sanitized, {
    productId: 'flower-vase-type-1',
    storeId: 'axion-lab',
    currentStock: 3,
    totalSupplied: 3,
    totalSold: 2,
    totalDamaged: 0,
  });
});

test('idempotent supply retry avoids double stock addition and merge write preserves Store Owner fields', () => {
  const inventory = new Map<string, Record<string, unknown>>([
    [
      'axion-lab/flower-vase-type-1',
      {
        productId: 'flower-vase-type-1',
        storeId: 'axion-lab',
        currentStock: 2,
        totalSupplied: 5,
        totalSold: 3,
        totalDamaged: 0,
        customOwnerTag: 'top-shelf',
      },
    ],
  ]);
  const transactions = new Set<string>();
  const notifications = new Set<string>();

  const applySupply = (params: { storeId: string; productId: string; txId: string; quantity: number }) => {
    const validated = validateSupplyInput(params);
    if (!validated.ok) throw new Error(validated.error);
    const key = `${validated.value.storeId}/${validated.value.productId}`;
    const existing = inventory.get(key) ?? null;
    if (transactions.has(validated.value.txId)) {
      return {
        duplicate: true,
        currentStock: Number(existing?.currentStock ?? 0),
        totalSupplied: Number(existing?.totalSupplied ?? 0),
      };
    }
    const nextInv = planSupplyInventoryUpdate({
      existingInv: existing,
      storeId: validated.value.storeId,
      productId: validated.value.productId,
      quantity: validated.value.quantity,
    });
    // Simulate Firestore tx.set(..., { merge: true })
    inventory.set(key, { ...(existing ?? {}), ...nextInv });
    transactions.add(validated.value.txId);
    notifications.add(`notif_${validated.value.txId}`);
    return {
      duplicate: false,
      currentStock: nextInv.currentStock,
      totalSupplied: nextInv.totalSupplied,
    };
  };

  const first = applySupply({
    storeId: 'axion-lab',
    productId: 'flower-vase-type-1',
    txId: 'sup_retry_1',
    quantity: 3,
  });
  assert.deepEqual(first, { duplicate: false, currentStock: 5, totalSupplied: 8 });
  assert.equal(inventory.get('axion-lab/flower-vase-type-1')?.customOwnerTag, 'top-shelf');
  assert.equal(notifications.size, 1);

  const retry = applySupply({
    storeId: 'axion-lab',
    productId: 'flower-vase-type-1',
    txId: 'sup_retry_1',
    quantity: 3,
  });
  assert.deepEqual(retry, { duplicate: true, currentStock: 5, totalSupplied: 8 });
  assert.equal(inventory.get('axion-lab/flower-vase-type-1')?.currentStock, 5);
  assert.equal(inventory.get('axion-lab/flower-vase-type-1')?.totalSupplied, 8);
  assert.equal(inventory.get('axion-lab/flower-vase-type-1')?.totalSold, 3);
  assert.equal(inventory.get('axion-lab/flower-vase-type-1')?.customOwnerTag, 'top-shelf');
  assert.equal(notifications.size, 1);
  assert.equal(transactions.size, 1);
});

test('auditCatalogAndInventoryIds flags mismatched doc IDs, duplicate names, and orphan inventory docs', () => {
  const products = [
    {
      id: 'flower-vase-type-1',
      embeddedId: 'vase-1',
      name: 'Flower Vase Type 1',
      category: 'Flower Vase',
      wholesalePrice: 70,
      customerPrice: 120,
      availableSupply: 10,
      imagePath: '',
      sortOrder: 1,
      active: true,
    },
    {
      id: 'candle-jar-type-2-wax',
      embeddedId: 'candle-jar-type-2-wax',
      name: 'Candle Jar Type 2 (With Candle)',
      category: 'Candle Jar',
      wholesalePrice: 40,
      customerPrice: 50,
      availableSupply: 10,
      imagePath: '',
      sortOrder: 6,
      active: true,
    },
    {
      id: 'candle-jar-type-2-with-candle',
      embeddedId: 'candle-jar-type-2-with-candle',
      name: '  candle jar type 2 (with candle) ',
      category: 'Candle Jar',
      wholesalePrice: 40,
      customerPrice: 50,
      availableSupply: 5,
      imagePath: '',
      sortOrder: 12,
      active: true,
    },
  ];
  const inventory = [
    {
      docId: 'flower-vase-type-1',
      productId: 'flower-vase-type-1',
      storeId: 'axion-lab',
      currentStock: 5,
      totalSupplied: 5,
      totalSold: 0,
      totalDamaged: 0,
    },
    {
      docId: 'candle-jar-type-1',
      productId: 'jar-type-1',
      storeId: 'axion-lab',
      currentStock: 5,
      totalSupplied: 5,
      totalSold: 0,
      totalDamaged: 0,
    },
  ];

  const audit = auditCatalogAndInventoryIds(products, inventory);
  assert.equal(audit.catalogMismatches.get('flower-vase-type-1'), 'vase-1');
  assert.equal(audit.duplicateNameIds.has('candle-jar-type-2-wax'), true);
  assert.equal(audit.duplicateNameIds.has('candle-jar-type-2-with-candle'), true);
  assert.equal(audit.duplicateNameIds.has('flower-vase-type-1'), false);

  const mismatchedInv = audit.inventoryIssuesByKey.get('axion-lab:candle-jar-type-1:jar-type-1') ?? [];
  assert.ok(mismatchedInv.some((i) => i.kind === 'inventory_id_mismatch'));
  assert.ok(mismatchedInv.some((i) => i.kind === 'orphan_inventory_id'));
  assert.equal(audit.inventoryIssuesByKey.get('axion-lab:flower-vase-type-1:flower-vase-type-1'), undefined);
});

test('legacy Flower Vase ID aliases resolve canonically and merge historical records in product reports', () => {
  assert.equal(getLegacyCanonicalId('flowre-vase-type-1'), 'flower-vase-type-1');
  assert.equal(getLegacyCanonicalId('flowre-vase-type-2'), 'flower-vase-type-2');
  assert.equal(getLegacyCanonicalId('flower-vase-type-1'), null);
  assert.equal(getLegacyCanonicalId('toString'), null);
  assert.equal(resolveCanonicalProductId('flowre-vase-type-1'), 'flower-vase-type-1');
  assert.equal(resolveCanonicalProductId(' flowre-vase-type-2 '), 'flower-vase-type-2');
  assert.equal(resolveCanonicalProductId('flower-vase-type-1'), 'flower-vase-type-1');

  const now = new Date('2026-12-25T10:00:00Z');
  const products = [
    // Legacy inactive doc listed BEFORE canonical doc to verify canonical wins regardless of order
    {
      id: 'flowre-vase-type-1',
      name: 'Flower Vase Type 1 (Legacy)',
      category: 'Flower Vase',
      wholesalePrice: 70,
      customerPrice: 120,
      availableSupply: 10,
      imagePath: '',
      sortOrder: 1,
      active: false,
    },
    {
      id: 'flower-vase-type-1',
      name: 'Flower Vase Type 1',
      category: 'Flower Vase',
      wholesalePrice: 70,
      customerPrice: 120,
      availableSupply: 20,
      imagePath: '/assets/v1.png',
      sortOrder: 1,
      active: true,
    },
    // Only legacy doc exists for Type 2 — should still report under canonical ID
    {
      id: 'flowre-vase-type-2',
      name: 'Flower Vase Type 2',
      category: 'Flower Vase',
      wholesalePrice: 80,
      customerPrice: 130,
      availableSupply: 5,
      imagePath: '/assets/v2.png',
      sortOrder: 2,
      active: true,
    },
  ];
  const txs: StoreTransaction[] = [
    {
      id: 'tx_legacy_sup',
      storeId: 'axion',
      type: 'supply',
      productId: 'flowre-vase-type-1',
      productName: 'Flower Vase Type 1',
      quantity: 3,
      unitPrice: 70,
      totalAmount: 210,
      dueDelta: 0,
      advanceUsed: 0,
      paymentArrangement: 'pay_after_sale',
      note: '',
      createdBy: 'admin',
      createdAt: now,
    },
    {
      id: 'tx_canon_sup',
      storeId: 'axion',
      type: 'supply',
      productId: 'flower-vase-type-1',
      productName: 'Flower Vase Type 1',
      quantity: 5,
      unitPrice: 70,
      totalAmount: 350,
      dueDelta: 0,
      advanceUsed: 0,
      paymentArrangement: 'pay_after_sale',
      note: '',
      createdBy: 'admin',
      createdAt: now,
    },
    {
      id: 'tx_legacy_sale',
      storeId: 'axion',
      type: 'sale',
      productId: 'flowre-vase-type-2',
      productName: 'Flower Vase Type 2',
      quantity: 2,
      unitPrice: 80,
      totalAmount: 160,
      dueDelta: 160,
      advanceUsed: 0,
      paymentArrangement: 'pay_after_sale',
      note: '',
      createdBy: 'axion',
      createdAt: now,
    },
  ];
  const direct: DirectSale[] = [
    {
      id: 'ds_legacy_v1',
      productId: 'flowre-vase-type-1',
      productName: 'Flower Vase Type 1',
      quantity: 1,
      unitPrice: 120,
      totalAmount: 120,
      customerName: 'Walk-in',
      customerPhone: '',
      paymentMethod: 'Cash',
      note: '',
      createdBy: 'admin',
      createdAt: now,
    },
    {
      id: 'ds_canon_v1',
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

  const report = buildProductSalesReport(products, txs, direct);
  assert.equal(report.length, 2);

  const v1 = report.find((r) => r.productId === 'flower-vase-type-1')!;
  assert.equal(v1.name, 'Flower Vase Type 1');
  assert.equal(v1.imagePath, '/assets/v1.png');
  assert.equal(v1.unitsSupplied, 8);
  assert.equal(v1.directUnitsSold, 3);
  assert.equal(v1.directRevenue, 360);
  assert.equal(v1.totalUnitsSold, 3);
  assert.equal(v1.totalRevenue, 360);

  const v2 = report.find((r) => r.productId === 'flower-vase-type-2')!;
  assert.equal(v2.storeUnitsSold, 2);
  assert.equal(v2.storeRevenue, 160);
  assert.equal(v2.totalUnitsSold, 2);
  assert.equal(v2.totalRevenue, 160);
});

test('all 11 canonical product IDs and names match the Store Owner App contract with zero active typos', () => {
  const expected: readonly [string, string, number][] = [
    ['flower-vase-type-1', 'Flower Vase Type 1', 70],
    ['flower-vase-type-2', 'Flower Vase Type 2', 80],
    ['candle-jar-type-1', 'Candle Jar Type 1', 35],
    ['candle-jar-type-1-wax', 'Candle Jar Type 1 (With wax, without lid)', 30],
    ['candle-jar-type-2', 'Candle Jar Type 2', 50],
    ['candle-jar-type-2-wax', 'Candle Jar Type 2 (With wax, without lid)', 40],
    ['jewelry-box', 'Jewelry Box', 60],
    ['gypsum-tray-type-1', 'Gypsum Tray Type 1', 40],
    ['gypsum-tray-type-2', 'Gypsum Tray Type 2', 50],
    ['gypsum-bowl-type-1', 'Gypsum Bowl Type 1', 80],
    ['gypsum-bowl-type-2', 'Gypsum Bowl Type 2', 70],
  ];

  assert.equal(INITIAL_GYPCRAFT_CATALOG.length, expected.length);
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();

  for (let i = 0; i < expected.length; i++) {
    const [id, name, wholesalePrice] = expected[i];
    const prod = INITIAL_GYPCRAFT_CATALOG[i];
    assert.equal(prod.id, id);
    assert.equal(prod.name, name);
    assert.equal(prod.wholesalePrice, wholesalePrice);
    assert.equal(prod.active, true);
    assert.equal(prod.id.includes('flowre'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(LEGACY_PRODUCT_ID_ALIASES, prod.id), false);
    assert.equal(seenIds.has(prod.id), false);
    assert.equal(seenNames.has(prod.name.toLowerCase()), false);
    seenIds.add(prod.id);
    seenNames.add(prod.name.toLowerCase());
  }
});

test('supplying 5 units of all 11 products synchronizes cleanly to Store Owner inventory and blocks legacy alias IDs', () => {
  const storeId = 'qY95gKFaBxRCJFgpQuJz5971vBo1';
  const inventoryDocs = new Map<string, StoreInventoryItem>();
  const seenTxIds = new Set<string>();

  // Simulate corrupted pre-existing embedded productId fields as audited in Axion Lab
  inventoryDocs.set('candle-jar-type-2-wax', {
    docId: 'candle-jar-type-2-wax',
    productId: 'candle-jar-type-1-wax',
    storeId,
    currentStock: 0,
    totalSupplied: 0,
    totalSold: 0,
    totalDamaged: 0,
  });
  inventoryDocs.set('flower-vase-type-2', {
    docId: 'flower-vase-type-2',
    productId: 'flowre-vase-type-2',
    storeId,
    currentStock: 0,
    totalSupplied: 0,
    totalSold: 0,
    totalDamaged: 0,
  });

  // Lookup by authoritative docId finds the exact document even when embedded productId is corrupted
  const foundJar2Wax = findInventoryByProductId(Array.from(inventoryDocs.values()), 'candle-jar-type-2-wax');
  assert.equal(foundJar2Wax?.docId, 'candle-jar-type-2-wax');
  assert.equal(findInventoryByProductId(Array.from(inventoryDocs.values()), 'candle-jar-type-1-wax'), null);

  // Supply 5 units of every canonical product (with a duplicate retry of each)
  for (const product of INITIAL_GYPCRAFT_CATALOG) {
    assert.equal(checkLegacySupplyBlock(product.id).blocked, false);
    const txId = `sup_test_${product.id}`;
    const valid = validateSupplyInput({ storeId, productId: product.id, txId, quantity: 5 });
    assert.equal(valid.ok, true);

    for (let attempt = 0; attempt < 2; attempt++) {
      if (seenTxIds.has(txId)) continue; // idempotent duplicate guard
      seenTxIds.add(txId);
      const prev = inventoryDocs.get(product.id) ?? null;
      const next = planSupplyInventoryUpdate({
        existingInv: prev ? { ...prev } : null,
        storeId,
        productId: product.id,
        quantity: 5,
      });
      inventoryDocs.set(product.id, { docId: product.id, ...next });
    }
  }

  // Verify Store Owner App sees exactly 5 supplied / 5 available for every one of the 11 products
  const invMapByDocId = new Map(
    Array.from(inventoryDocs.values()).map((inv) => [inv.docId ?? inv.productId, inv])
  );
  assert.equal(invMapByDocId.size, 11);
  for (const product of INITIAL_GYPCRAFT_CATALOG) {
    const inv = invMapByDocId.get(product.id);
    assert.ok(inv, `Missing inventory doc for ${product.id}`);
    assert.equal(inv.productId, product.id, `Embedded productId must match docId for ${product.id}`);
    assert.equal(inv.storeId, storeId);
    assert.equal(inv.currentStock, 5);
    assert.equal(inv.totalSupplied, 5);
    assert.equal(inv.totalSold, 0);
    assert.equal(inv.totalDamaged, 0);
  }

  // Verify supply balance after sale (-2) and damage (-1)
  const vase = invMapByDocId.get('flower-vase-type-1')!;
  const afterSaleAndDamage = {
    currentStock: vase.currentStock - 2 - 1,
    totalSupplied: vase.totalSupplied,
    totalSold: vase.totalSold + 2,
    totalDamaged: vase.totalDamaged + 1,
  };
  assert.equal(afterSaleAndDamage.currentStock, 2);
  assert.equal(
    afterSaleAndDamage.totalSupplied - afterSaleAndDamage.totalSold - afterSaleAndDamage.totalDamaged,
    afterSaleAndDamage.currentStock
  );

  // Legacy typo IDs must be strictly blocked from receiving new supply
  const block1 = checkLegacySupplyBlock('flowre-vase-type-1');
  const block2 = checkLegacySupplyBlock('flowre-vase-type-2');
  assert.equal(block1.blocked, true);
  assert.equal(block1.canonicalId, 'flower-vase-type-1');
  assert.equal(block2.blocked, true);
  assert.equal(block2.canonicalId, 'flower-vase-type-2');
});

test('classifyCorrectionTx correctly classifies sale, damage, supply, payment, and non-correction records', () => {
  const base: StoreTransaction = {
    id: 'tx_1',
    storeId: 's1',
    type: 'correction',
    productId: 'p1',
    productName: 'Sale Reversal · Vase',
    quantity: 2,
    unitPrice: 100,
    totalAmount: 200,
    dueDelta: -200,
    advanceUsed: 0,
    paymentArrangement: 'pay_after_sale',
    note: 'Approved correction for sale sale_1.',
    createdBy: 'admin',
    createdAt: new Date('2026-12-20T10:00:00Z'),
  };

  assert.equal(classifyCorrectionTx({ ...base, type: 'sale' }), null);
  assert.equal(classifyCorrectionTx(base), 'sale');
  assert.equal(classifyCorrectionTx({ ...base, productName: 'Damage Reversal · Vase', note: 'Approved correction for damage d1' }), 'damage');
  assert.equal(classifyCorrectionTx({ ...base, productName: 'Supply Reversal · Vase', note: 'Approved correction for supply sp1' }), 'supply');
  assert.equal(classifyCorrectionTx({ ...base, productName: 'Payment Reversal', note: 'Approved correction for payment paytx_1' }), 'payment');
});

test('reports and supplied value subtract approved correction reversals and clamp at zero', () => {
  const now = new Date();
  const product = INITIAL_GYPCRAFT_CATALOG[0];
  const txList: StoreTransaction[] = [
    {
      id: 'sup_1',
      storeId: 's1',
      type: 'supply',
      productId: product.id,
      productName: product.name,
      quantity: 10,
      unitPrice: product.wholesalePrice,
      totalAmount: product.wholesalePrice * 10,
      dueDelta: 0,
      advanceUsed: 0,
      paymentArrangement: 'pay_after_sale',
      note: '',
      createdBy: 'admin',
      createdAt: now,
    },
    {
      id: 'corr_sup_1',
      storeId: 's1',
      type: 'correction',
      productId: product.id,
      productName: `Supply Reversal · ${product.name}`,
      quantity: 3,
      unitPrice: product.wholesalePrice,
      totalAmount: product.wholesalePrice * 3,
      dueDelta: 0,
      advanceUsed: 0,
      paymentArrangement: 'pay_after_sale',
      note: 'Approved correction for supply sup_1',
      createdBy: 'admin',
      createdAt: now,
    },
    {
      id: 'sale_1',
      storeId: 's1',
      type: 'sale',
      productId: product.id,
      productName: product.name,
      quantity: 4,
      unitPrice: product.wholesalePrice,
      totalAmount: product.wholesalePrice * 4,
      dueDelta: product.wholesalePrice * 4,
      advanceUsed: 0,
      paymentArrangement: 'pay_after_sale',
      note: '',
      createdBy: 'owner',
      createdAt: now,
    },
    {
      id: 'corr_sale_1',
      storeId: 's1',
      type: 'correction',
      productId: product.id,
      productName: `Sale Reversal · ${product.name}`,
      quantity: 2,
      unitPrice: product.wholesalePrice,
      totalAmount: product.wholesalePrice * 2,
      dueDelta: -(product.wholesalePrice * 2),
      advanceUsed: 0,
      paymentArrangement: 'pay_after_sale',
      note: 'Approved correction for sale sale_1',
      createdBy: 'admin',
      createdAt: now,
    },
    {
      id: 'corr_sale_excess',
      storeId: 's1',
      type: 'correction',
      productId: product.id,
      productName: `Sale Reversal · ${product.name}`,
      quantity: 10,
      unitPrice: product.wholesalePrice,
      totalAmount: product.wholesalePrice * 10,
      dueDelta: 0,
      advanceUsed: 0,
      paymentArrangement: 'pay_after_sale',
      note: 'Approved correction for sale old_sale',
      createdBy: 'admin',
      createdAt: now,
    },
    {
      id: 'dmg_1',
      storeId: 's1',
      type: 'damage',
      productId: product.id,
      productName: product.name,
      quantity: 3,
      unitPrice: 0,
      totalAmount: 0,
      dueDelta: 0,
      advanceUsed: 0,
      paymentArrangement: 'pay_after_sale',
      note: '',
      createdBy: 'owner',
      createdAt: now,
    },
    {
      id: 'corr_dmg_1',
      storeId: 's1',
      type: 'correction',
      productId: product.id,
      productName: `Damage Reversal · ${product.name}`,
      quantity: 1,
      unitPrice: 0,
      totalAmount: 0,
      dueDelta: 0,
      advanceUsed: 0,
      paymentArrangement: 'pay_after_sale',
      note: 'Approved correction for damage dmg_1',
      createdBy: 'admin',
      createdAt: now,
    },
  ];

  // Supplied value: 10 supplied - 3 reversed = 7 * wholesalePrice
  assert.equal(computeSuppliedValue(txList, [], [...INITIAL_GYPCRAFT_CATALOG]), product.wholesalePrice * 7);

  // Product sales report clamps net store sales at >= 0 and subtracts damage reversal (3 - 1 = 2)
  const report = buildProductSalesReport([product], txList, []);
  assert.equal(report[0].storeUnitsSold, 0);
  assert.equal(report[0].storeRevenue, 0);
  assert.equal(report[0].unitsDamaged, 2);

  // Time series subtracts sale reversal and payment reversal cleanly (and clamps at >= 0)
  const series = buildTimeSeriesReport(
    [
      txList[2],
      txList[3],
      {
        id: 'corr_pay_1',
        storeId: 's1',
        type: 'correction',
        productId: '',
        productName: 'Payment Reversal',
        quantity: 0,
        unitPrice: 0,
        totalAmount: 150,
        dueDelta: 150,
        advanceUsed: 0,
        paymentArrangement: 'pay_after_sale',
        note: 'Approved correction for payment paytx_1',
        createdBy: 'admin',
        createdAt: now,
      },
    ],
    [
      {
        id: 'p1',
        storeId: 's1',
        amount: 400,
        method: 'Cash',
        reference: '',
        note: '',
        previousDue: 400,
        remainingDue: 0,
        confirmedBy: 'admin',
        createdAt: now,
      },
    ],
    [],
    'weekly',
  );
  const currentBucket = series.find((b) => b.storeSales > 0 || b.payments > 0);
  assert.ok(currentBucket);
  assert.equal(currentBucket.storeSales, product.wholesalePrice * 2);
  assert.equal(currentBucket.payments, 250);
});

