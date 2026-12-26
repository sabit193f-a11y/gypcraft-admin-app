/**
 * GypCraft Catalog Standardization & Test Store Reset Script (Dry-Run First)
 * ------------------------------------------------------------------------
 * Target project : upheld-glyph-lpz3c
 * Target database: ai-studio-gypcraftstoreown-bd425aeb-22d5-4437-8091-a384a542951b
 * Target store   : qY95gKFaBxRCJFgpQuJz5971vBo1 (Axion Lab test store)
 *
 * SAFETY GUARANTEES:
 *   1. Default mode is --dry-run (zero network requests, zero writes, zero deletes).
 *   2. --inspect performs READ-ONLY listing of exact affected documents and exports a JSON backup.
 *   3. --apply requires explicit --confirm-project, --confirm-database, --confirm-store,
 *      --backup-confirmed, AND a user-supplied FIRESTORE_ACCESS_TOKEN or ADMIN_ID_TOKEN.
 *   4. In --apply mode, a full JSON backup of every affected document is written to disk BEFORE
 *      any mutation executes.
 *   5. Respects `allow delete: if false` on /stores/{storeId}/inventory/{productId}:
 *      the 11 canonical inventory docs and any existing legacy alias inventory docs
 *      (keys of LEGACY_PRODUCT_ID_ALIASES) are reset to 0 instead of deleted;
 *      missing legacy inventory docs are never created.
 *   6. Legacy typo catalog docs (flowre-vase-type-1, flowre-vase-type-2) are marked active: false
 *      (never deleted) so historical records remain traceable.
 *   7. NEVER touches other stores, /admins, /revokedUsers, Auth users, product images, or /directSales.
 *
 * Usage:
 *   npx tsx scripts/migrate-and-reset-test-store.ts
 *   FIRESTORE_ACCESS_TOKEN="<token>" npx tsx scripts/migrate-and-reset-test-store.ts --inspect
 *   FIRESTORE_ACCESS_TOKEN="<token>" npx tsx scripts/migrate-and-reset-test-store.ts --apply \
 *     --confirm-project=upheld-glyph-lpz3c \
 *     --confirm-database=ai-studio-gypcraftstoreown-bd425aeb-22d5-4437-8091-a384a542951b \
 *     --confirm-store=qY95gKFaBxRCJFgpQuJz5971vBo1 \
 *     --backup-confirmed
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  INITIAL_GYPCRAFT_CATALOG,
  LEGACY_PRODUCT_ID_ALIASES,
} from '../src/constants/catalog';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(ROOT_DIR, 'firebase-applet-config.json');
const DEFAULT_TEST_STORE_ID = 'qY95gKFaBxRCJFgpQuJz5971vBo1';
const MAX_BATCH_WRITES = 400;

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId: string;
}

type Mode = 'dry-run' | 'inspect' | 'apply';

interface ParsedArgs {
  mode: Mode;
  storeId: string;
  confirmProject: string;
  confirmDatabase: string;
  confirmStore: string;
  backupConfirmed: boolean;
  keepPayments: boolean;
  backupDir: string;
}

interface FirestoreValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  nullValue?: null;
  timestampValue?: string;
  mapValue?: { fields?: Record<string, FirestoreValue> };
  arrayValue?: { values?: FirestoreValue[] };
}

interface FirestoreDoc {
  name: string;
  fields?: Record<string, FirestoreValue>;
  createTime?: string;
  updateTime?: string;
}

function parseArgs(argv: string[]): ParsedArgs {
  let mode: Mode = 'dry-run';
  let storeId = DEFAULT_TEST_STORE_ID;
  let confirmProject = '';
  let confirmDatabase = '';
  let confirmStore = '';
  let backupConfirmed = false;
  let keepPayments = false;
  let backupDir = path.join(ROOT_DIR, 'backups');

  for (const arg of argv) {
    if (arg === '--dry-run') {
      mode = 'dry-run';
    } else if (arg === '--inspect') {
      mode = 'inspect';
    } else if (arg === '--apply') {
      mode = 'apply';
    } else if (arg.startsWith('--store=')) {
      storeId = arg.slice('--store='.length).trim();
    } else if (arg.startsWith('--confirm-project=')) {
      confirmProject = arg.slice('--confirm-project='.length).trim();
    } else if (arg.startsWith('--confirm-database=')) {
      confirmDatabase = arg.slice('--confirm-database='.length).trim();
    } else if (arg.startsWith('--confirm-store=')) {
      confirmStore = arg.slice('--confirm-store='.length).trim();
    } else if (arg === '--backup-confirmed') {
      backupConfirmed = true;
    } else if (arg === '--keep-payments') {
      keepPayments = true;
    } else if (arg.startsWith('--backup-dir=')) {
      backupDir = path.resolve(arg.slice('--backup-dir='.length).trim());
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (storeId !== DEFAULT_TEST_STORE_ID) {
    throw new Error(
      `Safety lock: this script only targets test store "${DEFAULT_TEST_STORE_ID}". Refusing "${storeId}".`
    );
  }

  return {
    mode,
    storeId,
    confirmProject,
    confirmDatabase,
    confirmStore,
    backupConfirmed,
    keepPayments,
    backupDir,
  };
}

function loadConfig(): FirebaseAppletConfig {
  if (!fs.existsSync(CONFIG_PATH)) {
    throw new Error(`Missing firebase-applet-config.json at ${CONFIG_PATH}`);
  }
  const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as Partial<FirebaseAppletConfig>;
  const projectId = (process.env.FIREBASE_PROJECT_ID || raw.projectId || '').trim();
  const firestoreDatabaseId = (
    process.env.FIREBASE_DATABASE_ID ||
    raw.firestoreDatabaseId ||
    ''
  ).trim();
  if (!projectId || !firestoreDatabaseId) {
    throw new Error('Could not resolve projectId and firestoreDatabaseId.');
  }
  return { projectId, firestoreDatabaseId };
}

function docIdFromName(name: string): string {
  const parts = name.split('/');
  return parts[parts.length - 1] ?? name;
}

function readNumField(doc: FirestoreDoc | undefined, key: string, fallback: number): number {
  const v = doc?.fields?.[key];
  if (!v) return fallback;
  if (typeof v.integerValue === 'string') {
    const n = Number(v.integerValue);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : fallback;
  }
  if (typeof v.doubleValue === 'number' && Number.isFinite(v.doubleValue) && v.doubleValue >= 0) {
    return Math.round(v.doubleValue);
  }
  return fallback;
}

function readStrField(doc: FirestoreDoc | undefined, key: string, fallback: string): string {
  const v = doc?.fields?.[key]?.stringValue;
  return typeof v === 'string' && v.trim() ? v.trim() : fallback;
}

async function fetchDoc(baseUrl: string, token: string, relPath: string): Promise<FirestoreDoc | null> {
  const res = await fetch(`${baseUrl}/${relPath}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`GET ${relPath} failed (${res.status}): ${await res.text()}`);
  }
  return (await res.json()) as FirestoreDoc;
}

async function listCollection(baseUrl: string, token: string, relPath: string): Promise<FirestoreDoc[]> {
  const docs: FirestoreDoc[] = [];
  let pageToken = '';
  do {
    const qs = new URLSearchParams({ pageSize: '300' });
    if (pageToken) qs.set('pageToken', pageToken);
    const res = await fetch(`${baseUrl}/${relPath}?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 404) break;
    if (!res.ok) {
      throw new Error(`LIST ${relPath} failed (${res.status}): ${await res.text()}`);
    }
    const body = (await res.json()) as { documents?: FirestoreDoc[]; nextPageToken?: string };
    if (Array.isArray(body.documents)) {
      docs.push(...body.documents);
    }
    pageToken = body.nextPageToken ?? '';
  } while (pageToken);
  return docs;
}

async function commitWritesInChunks(
  baseUrl: string,
  token: string,
  writes: Record<string, unknown>[]
): Promise<number> {
  let committed = 0;
  for (let i = 0; i < writes.length; i += MAX_BATCH_WRITES) {
    const chunk = writes.slice(i, i + MAX_BATCH_WRITES);
    const res = await fetch(`${baseUrl}:commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ writes: chunk }),
    });
    if (!res.ok) {
      throw new Error(`Firestore commit failed (${res.status}): ${await res.text()}`);
    }
    const json = (await res.json()) as { writeResults?: unknown[] };
    committed += json.writeResults?.length ?? chunk.length;
  }
  return committed;
}

function writeBackupFile(backupDir: string, payload: unknown): string {
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outPath = path.join(backupDir, `gypcraft-reset-backup-${stamp}.json`);
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2), 'utf8');
  return outPath;
}

export function getExistingLegacyInventoryIds(
  existingInventoryIds: Iterable<string>
): string[] {
  const existingSet = new Set(existingInventoryIds);
  return Object.keys(LEGACY_PRODUCT_ID_ALIASES).filter((legacyId) =>
    existingSet.has(legacyId)
  );
}

export function buildInventoryResetWrites(
  baseDocName: string,
  storeId: string,
  existingInventoryIds: Iterable<string>
): Record<string, unknown>[] {
  const writes: Record<string, unknown>[] = [];

  // Reset 11 canonical inventory docs (strict Store Owner App hasOnly schema)
  for (const p of INITIAL_GYPCRAFT_CATALOG) {
    writes.push({
      update: {
        name: `${baseDocName}/stores/${storeId}/inventory/${p.id}`,
        fields: {
          productId: { stringValue: p.id },
          storeId: { stringValue: storeId },
          currentStock: { integerValue: '0' },
          totalSupplied: { integerValue: '0' },
          totalSold: { integerValue: '0' },
          totalDamaged: { integerValue: '0' },
        },
      },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    });
  }

  // Reset existing legacy alias inventory docs only (never create missing ones, never delete)
  for (const legacyId of getExistingLegacyInventoryIds(existingInventoryIds)) {
    writes.push({
      update: {
        name: `${baseDocName}/stores/${storeId}/inventory/${legacyId}`,
        fields: {
          productId: { stringValue: legacyId },
          storeId: { stringValue: storeId },
          currentStock: { integerValue: '0' },
          totalSupplied: { integerValue: '0' },
          totalSold: { integerValue: '0' },
          totalDamaged: { integerValue: '0' },
        },
      },
      updateMask: {
        fieldPaths: [
          'productId',
          'storeId',
          'currentStock',
          'totalSupplied',
          'totalSold',
          'totalDamaged',
        ],
      },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      currentDocument: { exists: true },
    });
  }

  return writes;
}

export function printPlan(
  config: FirebaseAppletConfig,
  storeId: string,
  keepPayments: boolean,
  existingInventoryIds?: Iterable<string>
): void {
  console.log('=== GypCraft Catalog Sync & Test Store Reset Plan ===');
  console.log(`Project ID  : ${config.projectId}`);
  console.log(`Database ID : ${config.firestoreDatabaseId}`);
  console.log(`Target Store: stores/${storeId} (Axion Lab test store ONLY)`);
  console.log('');
  console.log('1) Canonical catalog docs to standardize (preserve live prices/images when present):');
  for (const p of INITIAL_GYPCRAFT_CATALOG) {
    console.log(`   - catalog/${p.id.padEnd(22, ' ')} | ${String(p.wholesalePrice).padStart(2, ' ')} BDT | ${p.name}`);
  }
  console.log('');
  console.log('2) Legacy typo catalog docs to deactivate (active: false, NOT deleted):');
  for (const [legacyId, canonicalId] of Object.entries(LEGACY_PRODUCT_ID_ALIASES)) {
    console.log(`   - catalog/${legacyId} -> maps to catalog/${canonicalId}`);
  }
  console.log('');
  console.log(`3) Test store inventory docs to reset to 0 (allow delete: if false):`);
  for (const p of INITIAL_GYPCRAFT_CATALOG) {
    console.log(`   - stores/${storeId}/inventory/${p.id}`);
  }
  if (existingInventoryIds === undefined) {
    console.log('   Legacy alias inventory docs (reset to 0 ONLY if already present in live Firestore; never created or deleted):');
    for (const legacyId of Object.keys(LEGACY_PRODUCT_ID_ALIASES)) {
      console.log(`   - stores/${storeId}/inventory/${legacyId} (if exists)`);
    }
  } else {
    const existingLegacyIds = getExistingLegacyInventoryIds(existingInventoryIds);
    if (existingLegacyIds.length === 0) {
      console.log('   Legacy alias inventory docs to reset: none found in target store.');
    } else {
      console.log('   Existing legacy alias inventory docs to reset to 0 (never created or deleted):');
      for (const legacyId of existingLegacyIds) {
        console.log(`   - stores/${storeId}/inventory/${legacyId}`);
      }
    }
  }
  console.log('');
  console.log('4) Test store subcollection docs to back up and delete:');
  console.log(`   - stores/${storeId}/transactions/*`);
  console.log(`   - stores/${storeId}/notifications/*`);
  if (!keepPayments) {
    console.log(`   - stores/${storeId}/payments/*`);
    console.log(`   - stores/${storeId}/restockOrders/*`);
  } else {
    console.log('   - (preserving payments and restockOrders due to --keep-payments)');
  }
  console.log('');
  console.log('5) Test store aggregate counters to reset on stores/' + storeId + ':');
  console.log(
    keepPayments
      ? '   - totalStock=0, totalSupplied=0, totalSold=0, totalDamaged=0, totalSalesAmount=0'
      : '   - totalStock=0, totalSupplied=0, totalSold=0, totalDamaged=0, totalSalesAmount=0, totalPaymentsReceived=0, outstandingDue=0, advanceBalance=0'
  );
  console.log('   - Preserved: storeId, ownerUid, storeName, ownerName, email, phone, address, pinHash, pinEnabled, paymentArrangement, whatsappNumber, createdAt');
  console.log('');
  console.log('6) Explicitly untouched:');
  console.log('   - All other stores under /stores/*');
  console.log('   - /admins/*, /revokedUsers/*, Firebase Auth users');
  console.log('   - /directSales/* and all product image files');
  console.log('');
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const config = loadConfig();

  if (args.mode === 'dry-run') {
    printPlan(config, args.storeId, args.keepPayments);
    console.log('DRY RUN complete. Zero network requests made and zero Firestore documents modified.');
    console.log('Next step (read-only live audit + JSON backup):');
    console.log('  FIRESTORE_ACCESS_TOKEN="<token>" npx tsx scripts/migrate-and-reset-test-store.ts --inspect');
    return;
  }

  const token = (process.env.FIRESTORE_ACCESS_TOKEN || process.env.ADMIN_ID_TOKEN || '').trim();
  if (!token) {
    throw new Error(
      'Missing token: set FIRESTORE_ACCESS_TOKEN (GCP OAuth token) or ADMIN_ID_TOKEN (Firebase ID token for /admins/{uid}).'
    );
  }

  const baseDocName = `projects/${config.projectId}/databases/${config.firestoreDatabaseId}/documents`;
  const baseUrl = `https://firestore.googleapis.com/v1/${baseDocName}`;

  console.log('Reading live documents for exact scope verification and backup...');
  const [
    catalogDocs,
    storeDoc,
    inventoryDocs,
    txDocs,
    notifDocs,
    paymentDocs,
    orderDocs,
  ] = await Promise.all([
    listCollection(baseUrl, token, 'catalog'),
    fetchDoc(baseUrl, token, `stores/${args.storeId}`),
    listCollection(baseUrl, token, `stores/${args.storeId}/inventory`),
    listCollection(baseUrl, token, `stores/${args.storeId}/transactions`),
    listCollection(baseUrl, token, `stores/${args.storeId}/notifications`),
    listCollection(baseUrl, token, `stores/${args.storeId}/payments`),
    listCollection(baseUrl, token, `stores/${args.storeId}/restockOrders`),
  ]);

  if (!storeDoc) {
    throw new Error(`Target store stores/${args.storeId} was not found.`);
  }

  const backupPath = writeBackupFile(args.backupDir, {
    exportedAt: new Date().toISOString(),
    projectId: config.projectId,
    firestoreDatabaseId: config.firestoreDatabaseId,
    storeId: args.storeId,
    catalog: catalogDocs,
    store: storeDoc,
    inventory: inventoryDocs,
    transactions: txDocs,
    notifications: notifDocs,
    payments: paymentDocs,
    restockOrders: orderDocs,
  });

  const existingInventoryIds = inventoryDocs.map((d) => docIdFromName(d.name));
  printPlan(config, args.storeId, args.keepPayments, existingInventoryIds);

  console.log(`Backup written: ${backupPath}`);
  console.log('');
  console.log('Live document counts in target scope:');
  console.log(`  catalog                                       : ${catalogDocs.length}`);
  console.log(`  stores/${args.storeId}                        : 1`);
  console.log(`  stores/${args.storeId}/inventory/*            : ${inventoryDocs.length}`);
  console.log(`  stores/${args.storeId}/transactions/*         : ${txDocs.length}`);
  console.log(`  stores/${args.storeId}/notifications/*        : ${notifDocs.length}`);
  console.log(`  stores/${args.storeId}/payments/*             : ${paymentDocs.length}`);
  console.log(`  stores/${args.storeId}/restockOrders/*        : ${orderDocs.length}`);
  console.log('');

  for (const inv of inventoryDocs) {
    const id = docIdFromName(inv.name);
    const embedded = readStrField(inv, 'productId', '(missing)');
    const stock = readNumField(inv, 'currentStock', 0);
    const supplied = readNumField(inv, 'totalSupplied', 0);
    const flag = id !== embedded ? ' [MISMATCH]' : '';
    console.log(`  inventory/${id}: productId=${embedded}, stock=${stock}, supplied=${supplied}${flag}`);
  }

  if (args.mode === 'inspect') {
    console.log('');
    console.log('INSPECT complete. Zero documents modified or deleted.');
    return;
  }

  // Strict --apply safety gates
  if (args.confirmProject !== config.projectId) {
    throw new Error(`Refusing --apply: --confirm-project must equal "${config.projectId}".`);
  }
  if (args.confirmDatabase !== config.firestoreDatabaseId) {
    throw new Error(`Refusing --apply: --confirm-database must equal "${config.firestoreDatabaseId}".`);
  }
  if (args.confirmStore !== args.storeId) {
    throw new Error(`Refusing --apply: --confirm-store must equal "${args.storeId}".`);
  }
  if (!args.backupConfirmed) {
    throw new Error('Refusing --apply: pass --backup-confirmed after reviewing the inspect output and backup.');
  }

  const catalogById = new Map(catalogDocs.map((d) => [docIdFromName(d.name), d]));
  const writes: Record<string, unknown>[] = [];

  // 1) Upsert 11 canonical catalog docs preserving live prices/supply/imagePath when available
  for (const p of INITIAL_GYPCRAFT_CATALOG) {
    const existing = catalogById.get(p.id);
    const legacyId = Object.entries(LEGACY_PRODUCT_ID_ALIASES).find(([, canon]) => canon === p.id)?.[0];
    const legacyDoc = legacyId ? catalogById.get(legacyId) : undefined;
    const source = existing ?? legacyDoc;

    writes.push({
      update: {
        name: `${baseDocName}/catalog/${p.id}`,
        fields: {
          id: { stringValue: p.id },
          name: { stringValue: p.name },
          category: { stringValue: p.category },
          wholesalePrice: { integerValue: String(readNumField(source, 'wholesalePrice', p.wholesalePrice)) },
          customerPrice: { integerValue: String(readNumField(source, 'customerPrice', p.customerPrice ?? p.wholesalePrice)) },
          availableSupply: { integerValue: String(readNumField(source, 'availableSupply', p.availableSupply)) },
          imagePath: { stringValue: readStrField(source, 'imagePath', p.imagePath) },
          sortOrder: { integerValue: String(p.sortOrder) },
          active: { booleanValue: true },
        },
      },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    });
  }

  // 2) Deactivate existing legacy typo catalog docs (never delete)
  for (const legacyId of Object.keys(LEGACY_PRODUCT_ID_ALIASES)) {
    if (!catalogById.has(legacyId)) continue;
    writes.push({
      update: {
        name: `${baseDocName}/catalog/${legacyId}`,
        fields: { active: { booleanValue: false } },
      },
      updateMask: { fieldPaths: ['active'] },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    });
  }

  // 3) Reset 11 canonical inventory docs + any existing legacy alias inventory docs
  writes.push(...buildInventoryResetWrites(baseDocName, args.storeId, existingInventoryIds));

  // 4) Reset test store aggregate counters (preserve profile & auth fields via updateMask)
  const storeResetFields: Record<string, FirestoreValue> = {
    totalStock: { integerValue: '0' },
    totalSupplied: { integerValue: '0' },
    totalSold: { integerValue: '0' },
    totalDamaged: { integerValue: '0' },
    totalSalesAmount: { integerValue: '0' },
  };
  if (!args.keepPayments) {
    storeResetFields.totalPaymentsReceived = { integerValue: '0' };
    storeResetFields.outstandingDue = { integerValue: '0' };
    storeResetFields.advanceBalance = { integerValue: '0' };
  }
  writes.push({
    update: {
      name: `${baseDocName}/stores/${args.storeId}`,
      fields: storeResetFields,
    },
    updateMask: { fieldPaths: Object.keys(storeResetFields) },
    updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
  });

  // 5) Delete test store transactions, notifications (and payments/orders unless --keep-payments)
  const docsToDelete = [
    ...txDocs,
    ...notifDocs,
    ...(args.keepPayments ? [] : [...paymentDocs, ...orderDocs]),
  ];
  for (const d of docsToDelete) {
    writes.push({ delete: d.name });
  }

  const committed = await commitWritesInChunks(baseUrl, token, writes);
  console.log('');
  console.log(
    `SUCCESS: Committed ${committed} operations (${writes.length} planned) on ${config.projectId}/${config.firestoreDatabaseId}.`
  );
  console.log(`Rollback backup saved at: ${backupPath}`);
}

const isDirectRun =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === __filename;

if (isDirectRun) {
  main().catch((err) => {
    console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
