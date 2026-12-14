import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

process.env.PACE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pace-heads-test-'));
const { db } = await import('../server/db');

test('bank and category pick-list items never appear in statements', () => {
  const admin = db.getUserByUsername('admin') ?? db.listUsers?.()[0];
  const actor = (admin ?? { id: 'x', displayName: 'Test', role: 'admin' }) as any;
  db.upsertHead({ kind: 'bank', name: 'Dutch Bangla Bank' }, actor);
  db.upsertHead({ kind: 'category', name: 'Fuel' }, actor);
  const kinds = db.getHeads().map((h) => h.kind);
  assert.ok(kinds.includes('bank') && kinds.includes('category'));
  const summary = db.getPeriodSummary('2026-12-01', '2026-12-31', 'Dec');
  const text = JSON.stringify(summary);
  assert.ok(!text.includes('Dutch Bangla Bank'));
  assert.ok(!text.includes('"Fuel"'));
});

test('a bank income entry records the branch; a non-bank channel drops it', async () => {
  const { validateEntryInput } = await import('../server/validation');
  const fundSourceId = db.createFundSource('Test Fund').id;
  const base = { kind: 'income', txDate: '2026-12-01', amount: '100', incomeCategory: 'Service Revenue', personName: 'ABC Customer', method: 'Cash', fundSourceId };
  const bank = validateEntryInput({ ...base, channel: 'Bank', bankName: 'Dutch Bangla', bankBranch: 'Zindabazar' }) as any;
  assert.equal(bank.bankBranch, 'Zindabazar');
  const cash = validateEntryInput({ ...base, channel: 'Hard Cash', bankName: 'X', bankBranch: 'Y' }) as any;
  assert.equal(cash.bankBranch, '');
});
