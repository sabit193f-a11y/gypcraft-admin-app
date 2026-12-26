import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INITIAL_GYPCRAFT_CATALOG,
  LEGACY_PRODUCT_ID_ALIASES,
} from '../src/constants/catalog';
import {
  buildInventoryResetWrites,
  getExistingLegacyInventoryIds,
  printPlan,
} from './migrate-and-reset-test-store';

const BASE_DOC_NAME =
  'projects/upheld-glyph-lpz3c/databases/ai-studio-gypcraftstoreown-bd425aeb-22d5-4437-8091-a384a542951b/documents';
const STORE_ID = 'qY95gKFaBxRCJFgpQuJz5971vBo1';
const CONFIG = {
  projectId: 'upheld-glyph-lpz3c',
  firestoreDatabaseId: 'ai-studio-gypcraftstoreown-bd425aeb-22d5-4437-8091-a384a542951b',
};

function capturePrintPlan(existingInventoryIds?: string[]): string {
  const lines: string[] = [];
  const origLog = console.log;
  console.log = (...args: unknown[]) => {
    lines.push(args.join(' '));
  };
  try {
    printPlan(CONFIG, STORE_ID, false, existingInventoryIds);
  } finally {
    console.log = origLog;
  }
  return lines.join('\n');
}

test('getExistingLegacyInventoryIds returns only existing keys from LEGACY_PRODUCT_ID_ALIASES', () => {
  assert.deepEqual(getExistingLegacyInventoryIds([]), []);
  assert.deepEqual(
    getExistingLegacyInventoryIds(['flower-vase-type-1', 'candle-jar-type-1', 'custom-other-id']),
    []
  );
  assert.deepEqual(
    getExistingLegacyInventoryIds(['flower-vase-type-1', 'flowre-vase-type-2']),
    ['flowre-vase-type-2']
  );
  assert.deepEqual(
    getExistingLegacyInventoryIds([
      'flowre-vase-type-2',
      'flowre-vase-type-1',
      'flowre-vase-type-1',
      'flower-vase-type-1',
    ]),
    Object.keys(LEGACY_PRODUCT_ID_ALIASES)
  );
});

test('buildInventoryResetWrites resets all 11 canonical docs and never creates missing legacy docs', () => {
  const writes = buildInventoryResetWrites(BASE_DOC_NAME, STORE_ID, [
    'flower-vase-type-1',
    'candle-jar-type-1',
  ]);

  assert.equal(writes.length, INITIAL_GYPCRAFT_CATALOG.length);
  for (const w of writes) {
    assert.equal('delete' in w, false);
    const update = w.update as { name: string; fields: Record<string, unknown> };
    assert.equal(update.name.includes('flowre-vase-type-'), false);
    assert.deepEqual(update.fields.currentStock, { integerValue: '0' });
    assert.deepEqual(update.fields.totalSupplied, { integerValue: '0' });
    assert.deepEqual(update.fields.totalSold, { integerValue: '0' });
    assert.deepEqual(update.fields.totalDamaged, { integerValue: '0' });
    assert.deepEqual(update.fields.storeId, { stringValue: STORE_ID });
    assert.deepEqual(w.updateTransforms, [
      { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
    ]);
  }
});

test('buildInventoryResetWrites resets only existing legacy inventory docs with exact schema fields and exists precondition', () => {
  const writes = buildInventoryResetWrites(BASE_DOC_NAME, STORE_ID, [
    'flower-vase-type-1',
    'flowre-vase-type-1',
    'unrelated-legacy-id',
  ]);

  assert.equal(writes.length, INITIAL_GYPCRAFT_CATALOG.length + 1);

  const legacyWrite = writes[writes.length - 1];
  assert.equal('delete' in legacyWrite, false);

  const update = legacyWrite.update as {
    name: string;
    fields: Record<string, unknown>;
  };
  assert.equal(update.name, `${BASE_DOC_NAME}/stores/${STORE_ID}/inventory/flowre-vase-type-1`);
  assert.deepEqual(update.fields, {
    productId: { stringValue: 'flowre-vase-type-1' },
    storeId: { stringValue: STORE_ID },
    currentStock: { integerValue: '0' },
    totalSupplied: { integerValue: '0' },
    totalSold: { integerValue: '0' },
    totalDamaged: { integerValue: '0' },
  });
  assert.deepEqual(legacyWrite.updateMask, {
    fieldPaths: [
      'productId',
      'storeId',
      'currentStock',
      'totalSupplied',
      'totalSold',
      'totalDamaged',
    ],
  });
  assert.deepEqual(legacyWrite.updateTransforms, [
    { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
  ]);
  assert.deepEqual(legacyWrite.currentDocument, { exists: true });

  // Missing legacy alias doc must NOT be written or created
  assert.equal(
    writes.some((w) =>
      String((w.update as { name?: string } | undefined)?.name ?? '').endsWith(
        '/inventory/flowre-vase-type-2'
      )
    ),
    false
  );
});

test('printPlan displays exact legacy inventory reset scope for dry-run, none, and partial/full existing docs', () => {
  const dryRunOut = capturePrintPlan(undefined);
  assert.ok(dryRunOut.includes(`stores/${STORE_ID}/inventory/flowre-vase-type-1 (if exists)`));
  assert.ok(dryRunOut.includes(`stores/${STORE_ID}/inventory/flowre-vase-type-2 (if exists)`));

  const noneOut = capturePrintPlan(['flower-vase-type-1']);
  assert.ok(noneOut.includes('Legacy alias inventory docs to reset: none found in target store.'));
  assert.equal(noneOut.includes(`stores/${STORE_ID}/inventory/flowre-vase-type-1`), false);
  assert.equal(noneOut.includes(`stores/${STORE_ID}/inventory/flowre-vase-type-2`), false);

  const partialOut = capturePrintPlan(['flower-vase-type-1', 'flowre-vase-type-2']);
  assert.ok(partialOut.includes(`stores/${STORE_ID}/inventory/flowre-vase-type-2`));
  assert.equal(partialOut.includes(`stores/${STORE_ID}/inventory/flowre-vase-type-1`), false);
});
