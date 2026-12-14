import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureRemarksBeforeAmount } from '../src/utils/entryStepOrder';

test('income entry wizard always places Remarks before Amount', () => {
  const cases = [
    ['kind', 'incomeCategory', 'channel', 'source', 'fund', 'amount', 'remarks', 'review'],
    ['kind', 'incomeCategory', 'payer', 'loan', 'amount', 'remarks', 'review'],
    ['kind', 'incomeCategory', 'originalExpense', 'amount', 'channel', 'source', 'fund', 'remarks', 'review'],
  ];

  for (const steps of cases) {
    const ordered = ensureRemarksBeforeAmount(steps);
    assert.ok(ordered.indexOf('amount') >= 0);
    assert.ok(ordered.indexOf('remarks') >= 0 && ordered.indexOf('remarks') < ordered.indexOf('amount'));
    assert.equal(ordered.indexOf('remarks') + 1, ordered.indexOf('amount'));
  }
});

test('income entry step ordering leaves flows without Remarks unchanged', () => {
  const steps = ['kind', 'incomeCategory', 'payer', 'loan', 'amount', 'review'];
  assert.deepEqual(ensureRemarksBeforeAmount(steps), steps);
});
