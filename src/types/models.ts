export type PaymentArrangement = 'pay_after_sale' | 'partial_advance' | 'prepaid';
export type TransactionType = 'supply' | 'sale' | 'damage' | 'payment' | 'due_adjustment' | 'correction';
export type NotificationCategory = 'supply' | 'payment' | 'due' | 'order' | 'correction' | 'announcement';
export type RestockOrderStatus = 'whatsapp_draft' | 'confirmed' | 'dispatched' | 'cancelled';
export type StoreAccountStatus = 'active' | 'disabled';
export type RevocationReason = 'deleted' | 'disabled' | 'suspended' | 'security_revocation';
export type ProductCategory = 'Flower Vase' | 'Candle Jar' | 'Jewelry Box' | 'Gypsum Tray' | 'Gypsum Bowl' | 'Other';

export interface CatalogProduct {
  id: string;
  embeddedId?: string;
  name: string;
  category: ProductCategory | string;
  wholesalePrice: number;
  customerPrice: number | null;
  availableSupply: number;
  imagePath: string;
  sortOrder: number;
  active: boolean;
  updatedAt?: Date | null;
}

export interface StoreAccount {
  storeId: string;
  ownerUid: string;
  storeName: string;
  ownerName: string;
  email: string;
  phone: string;
  address: string;
  paymentArrangement: PaymentArrangement;
  outstandingDue: number;
  advanceBalance: number;
  totalStock: number;
  totalSupplied: number;
  totalSold: number;
  totalDamaged: number;
  totalSalesAmount: number;
  totalPaymentsReceived: number;
  whatsappNumber: string;
  pinHash: string;
  pinEnabled: boolean;
  accountStatus?: StoreAccountStatus;
  accountStatusReason?: string;
  disabledAt?: Date | null;
  isArchived?: boolean;
  fcmToken?: string;
  createdAt?: Date | null;
  updatedAt?: Date | null;
}

export interface RevokedUser {
  uid: string;
  reason: RevocationReason;
  revokedBy: string;
  revokedAt?: Date | null;
}

export interface AdminMember {
  uid: string;
  email?: string;
  role: 'super_admin' | 'admin';
}

export interface StoreInventoryItem {
  docId?: string;
  productId: string;
  storeId: string;
  currentStock: number;
  totalSupplied: number;
  totalSold: number;
  totalDamaged: number;
  updatedAt?: Date | null;
}

export interface StoreTransaction {
  id: string;
  storeId: string;
  storeName?: string;
  type: TransactionType;
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  dueDelta: number;
  advanceUsed: number;
  paymentArrangement: PaymentArrangement;
  note: string;
  createdBy: string;
  createdAt: Date;
  globalSupplyDeducted?: boolean;
}

export interface StorePayment {
  id: string;
  storeId: string;
  storeName?: string;
  amount: number;
  previousDue: number;
  remainingDue: number;
  method: string;
  reference: string;
  note: string;
  confirmedBy: string;
  createdAt: Date;
}

export interface RestockOrder {
  id: string;
  storeId: string;
  storeName: string;
  itemsSummary: string;
  totalUnits: number;
  estimatedTotal: number;
  status: RestockOrderStatus;
  whatsappNumber: string;
  createdAt: Date;
}

export interface StoreNotification {
  id: string;
  storeId: string;
  category: NotificationCategory;
  title: string;
  body: string;
  read: boolean;
  createdAt: Date;
}

export interface DirectSale {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  customerName: string;
  customerPhone: string;
  paymentMethod: string;
  note: string;
  createdBy: string;
  createdAt: Date | null;
  stockDeducted?: boolean;
  stockDeductedQty?: number;
}

export type AdminTab =
  | 'overview'
  | 'stores'
  | 'products'
  | 'supply'
  | 'payments'
  | 'corrections'
  | 'direct-sales'
  | 'reports'
  | 'settings';

export interface ToastMessage {
  id: string;
  kind: 'success' | 'error' | 'info';
  text: string;
}

export interface StoreSubData {
  inventory: StoreInventoryItem[];
  transactions: StoreTransaction[];
  payments: StorePayment[];
  restockOrders: RestockOrder[];
}

export interface CorrectionRequest {
  id: string;
  storeId: string;
  storeName: string;
  transactionId: string;
  transactionType: 'sale' | 'damage' | 'supply' | 'payment';
  productId: string;
  productName: string;
  quantity: number;
  totalAmount: number;
  dueDelta: number;
  advanceUsed: number;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: Date;
  reviewedAt?: Date | null;
  reviewedBy?: string;
  reviewNote?: string;
  correctionTransactionId?: string;
  /** Original supply metadata; undefined means a legacy record needs admin reconciliation. */
  originalGlobalSupplyDeducted?: boolean;
}
