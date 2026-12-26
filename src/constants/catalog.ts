import type { CatalogProduct, PaymentArrangement, ProductCategory } from '../types/models';

export const GYPCRAFT_LOGO_PATH = '/assets/aistudio/1791129259279_14fcb9d2.jpg';
export const GYPCRAFT_WHATSAPP_NUMBER = '8801933513146';
export const GYPCRAFT_WHATSAPP_DISPLAY = '+8801933513146';

export const PRODUCT_CATEGORIES: ProductCategory[] = [
  'Flower Vase',
  'Candle Jar',
  'Jewelry Box',
  'Gypsum Tray',
  'Gypsum Bowl',
  'Other',
];

export const PAYMENT_METHODS = ['Cash', 'bKash', 'Nagad', 'Bank Transfer', 'Rocket', 'Other'] as const;

export const BUNDLED_PRODUCT_IMAGES: { label: string; path: string }[] = [
  { label: 'Flower Vase Type 1', path: '/assets/aistudio/IMG_20261222_214508_9587dd40.png' },
  { label: 'Flower Vase Type 2', path: '/assets/aistudio/IMG_20261222_214943_bd744ab4.png' },
  { label: 'Candle Jar Type 1', path: '/assets/aistudio/IMG_20261222_210244_436e2afe.png' },
  { label: 'Candle Jar Type 1 (With wax, without lid)', path: '/assets/aistudio/IMG_20261222_210337_81af926b.jpg' },
  { label: 'Candle Jar Type 2', path: '/assets/aistudio/IMG_20261222_210620_bd9b20aa.jpg' },
  { label: 'Candle Jar Type 2 (With wax, without lid)', path: '/assets/aistudio/IMG_20261222_210757_e1d2db29.jpg' },
  { label: 'Jewelry Box', path: '/assets/aistudio/IMG_20261222_205850_71b9b429.jpg' },
  { label: 'Gypsum Tray Type 1', path: '/assets/aistudio/IMG_20261222_205442_b4ceb80f.jpg' },
  { label: 'Gypsum Tray Type 2', path: '/assets/aistudio/IMG_20261222_205613_48150a32.jpg' },
  { label: 'Gypsum Bowl Type 1', path: '/assets/aistudio/IMG_20261222_214050_f69109dc.jpg' },
  { label: 'Gypsum Bowl Type 2', path: '/assets/aistudio/IMG_20261222_214239_91c90b7a.jpg' },
];

/**
 * Exact initial 11 GypCraft products and prices (in BDT).
 * Product IDs match the existing Store Owner App catalog for seamless cross-app compatibility.
 * Admin can edit any price, quantity, photo, or availability after initialization.
 */
export const INITIAL_GYPCRAFT_CATALOG: readonly CatalogProduct[] = [
  {
    id: 'flower-vase-type-1',
    name: 'Flower Vase Type 1',
    category: 'Flower Vase',
    wholesalePrice: 70,
    customerPrice: 120,
    availableSupply: 120,
    imagePath: '/assets/aistudio/IMG_20261222_214508_9587dd40.png',
    sortOrder: 1,
    active: true,
  },
  {
    id: 'flower-vase-type-2',
    name: 'Flower Vase Type 2',
    category: 'Flower Vase',
    wholesalePrice: 80,
    customerPrice: 130,
    availableSupply: 95,
    imagePath: '/assets/aistudio/IMG_20261222_214943_bd744ab4.png',
    sortOrder: 2,
    active: true,
  },
  {
    id: 'candle-jar-type-1',
    name: 'Candle Jar Type 1',
    category: 'Candle Jar',
    wholesalePrice: 35,
    customerPrice: 50,
    availableSupply: 200,
    imagePath: '/assets/aistudio/IMG_20261222_210244_436e2afe.png',
    sortOrder: 3,
    active: true,
  },
  {
    id: 'candle-jar-type-1-wax',
    name: 'Candle Jar Type 1 (With wax, without lid)',
    category: 'Candle Jar',
    wholesalePrice: 30,
    customerPrice: 40,
    availableSupply: 150,
    imagePath: '/assets/aistudio/IMG_20261222_210337_81af926b.jpg',
    sortOrder: 4,
    active: true,
  },
  {
    id: 'candle-jar-type-2',
    name: 'Candle Jar Type 2',
    category: 'Candle Jar',
    wholesalePrice: 50,
    customerPrice: 70,
    availableSupply: 140,
    imagePath: '/assets/aistudio/IMG_20261222_210620_bd9b20aa.jpg',
    sortOrder: 5,
    active: true,
  },
  {
    id: 'candle-jar-type-2-wax',
    name: 'Candle Jar Type 2 (With wax, without lid)',
    category: 'Candle Jar',
    wholesalePrice: 40,
    customerPrice: 50,
    availableSupply: 110,
    imagePath: '/assets/aistudio/IMG_20261222_210757_e1d2db29.jpg',
    sortOrder: 6,
    active: true,
  },
  {
    id: 'jewelry-box',
    name: 'Jewelry Box',
    category: 'Jewelry Box',
    wholesalePrice: 60,
    customerPrice: 80,
    availableSupply: 85,
    imagePath: '/assets/aistudio/IMG_20261222_205850_71b9b429.jpg',
    sortOrder: 7,
    active: true,
  },
  {
    id: 'gypsum-tray-type-1',
    name: 'Gypsum Tray Type 1',
    category: 'Gypsum Tray',
    wholesalePrice: 40,
    customerPrice: 50,
    availableSupply: 160,
    imagePath: '/assets/aistudio/IMG_20261222_205442_b4ceb80f.jpg',
    sortOrder: 8,
    active: true,
  },
  {
    id: 'gypsum-tray-type-2',
    name: 'Gypsum Tray Type 2',
    category: 'Gypsum Tray',
    wholesalePrice: 50,
    customerPrice: 60,
    availableSupply: 130,
    imagePath: '/assets/aistudio/IMG_20261222_205613_48150a32.jpg',
    sortOrder: 9,
    active: true,
  },
  {
    id: 'gypsum-bowl-type-1',
    name: 'Gypsum Bowl Type 1',
    category: 'Gypsum Bowl',
    wholesalePrice: 80,
    customerPrice: 120,
    availableSupply: 75,
    imagePath: '/assets/aistudio/IMG_20261222_214050_f69109dc.jpg',
    sortOrder: 10,
    active: true,
  },
  {
    id: 'gypsum-bowl-type-2',
    name: 'Gypsum Bowl Type 2',
    category: 'Gypsum Bowl',
    wholesalePrice: 70,
    customerPrice: 100,
    availableSupply: 90,
    imagePath: '/assets/aistudio/IMG_20261222_214239_91c90b7a.jpg',
    sortOrder: 11,
    active: true,
  },
];

export const INITIAL_CUSTOMER_PRICE_BY_ID: Record<string, number> = Object.fromEntries(
  INITIAL_GYPCRAFT_CATALOG.filter(
    (p): p is CatalogProduct & { customerPrice: number } => p.customerPrice !== null
  ).map((p) => [p.id, p.customerPrice])
);

/**
 * Read-only backward-compatible alias map for historical catalog ID typos.
 * Used for canonical report grouping and legacy ID warnings only.
 * Never mutates Firestore or redirects live writes automatically.
 */
export const LEGACY_PRODUCT_ID_ALIASES: Readonly<Record<string, string>> = {
  'flowre-vase-type-1': 'flower-vase-type-1',
  'flowre-vase-type-2': 'flower-vase-type-2',
};

export const PAYMENT_ARRANGEMENT_LABELS: Record<
  PaymentArrangement,
  { label: string; shortLabel: string }
> = {
  pay_after_sale: { label: 'Pay After Sale', shortLabel: 'Pay After Sale' },
  partial_advance: { label: 'Partial Advance', shortLabel: 'Partial Advance' },
  prepaid: { label: 'Full Prepaid', shortLabel: 'Full Prepaid' },
};

export const DIRECT_SALES_RULES_SNIPPET = `    function isValidPaymentMethod(val) {
      return val in ['Cash', 'bKash', 'Nagad', 'Bank Transfer', 'Rocket', 'Other'];
    }
    function isValidCustomerPhone(val) {
      return val is string
        && val.size() <= 24
        && (val.size() == 0 || val.matches('^[0-9+\\\\-()\\\\s]{6,24}$'));
    }

    function isValidDirectSale(data, saleId) {
      return data.keys().hasAll([
          'id', 'productId', 'productName', 'quantity', 'unitPrice',
          'totalAmount', 'customerName', 'customerPhone', 'paymentMethod',
          'note', 'stockDeducted', 'stockDeductedQty', 'createdBy', 'createdAt'
        ])
        && data.keys().hasOnly([
          'id', 'productId', 'productName', 'quantity', 'unitPrice',
          'totalAmount', 'customerName', 'customerPhone', 'paymentMethod',
          'note', 'stockDeducted', 'stockDeductedQty', 'createdBy', 'createdAt'
        ])
        && data.id == saleId
        && isValidId(data.productId)
        && isNonEmptyString(data.productName, 1, 120)
        && isPositiveInt(data.quantity)
        && (data.unitPrice is int || data.unitPrice is float) && data.unitPrice > 0
        && data.totalAmount == data.quantity * data.unitPrice
        && data.customerName is string && data.customerName.size() <= 100
        && isValidCustomerPhone(data.customerPhone)
        && isValidPaymentMethod(data.paymentMethod)
        && data.note is string && data.note.size() <= 300
        && data.stockDeducted is bool
        && data.stockDeductedQty is int && data.stockDeductedQty >= 0 && data.stockDeductedQty <= 100000
        && (
          (data.stockDeducted == true && data.stockDeductedQty == data.quantity)
          || (data.stockDeducted == false && data.stockDeductedQty == 0)
        )
        && data.createdBy == request.auth.uid;
    }

    // New collection for GypCraft Admin Direct Customer Sales (retail selling price)
    match /directSales/{saleId} {
      allow get: if isValidId(saleId) && isAdmin();
      allow list: if isAdmin();
      allow create: if isValidId(saleId)
        && isAdmin()
        && isValidDirectSale(incoming(), saleId)
        && incoming().createdAt == request.time;
      allow update: if false;
      allow delete: if isValidId(saleId) && isAdmin();
    }`;
