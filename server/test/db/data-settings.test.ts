import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, createData } from '../../src/db/index.ts';

test('each settings owner reads and writes only its own keys', () => {
  const db = openDatabase(':memory:');
  const { settings } = createData(db);

  settings.vapid.insert('{"publicKey":"p","privateKey":"secret"}');
  settings.budget.put('investShare', '0.25');
  settings.tax.put('tax_entered_2026', '{"mortgage_interest":10}');

  // The budget part sees budget settings only, never the push keys.
  assert.deepEqual(
    settings.budget.all().map((r) => ({ ...r })),
    [{ key: 'investShare', value: '0.25' }],
  );
  assert.throws(() => settings.budget.put('vapid' as never, '{}'), /Not a budget setting/);
  assert.throws(() => settings.tax.put('retirementPlan' as never, '{}'), /Not a tax setting/);
  assert.throws(() => settings.tax.get('vapid' as never), /Not a tax setting/);
  assert.equal(settings.tax.get('tax_entered_2026'), '{"mortgage_interest":10}');
  assert.equal(settings.tax.get('tax_filing_status'), undefined);

  // Each keyed setting updates in place.
  settings.retirementPlan.put('{"retire_age":60}');
  settings.retirementPlan.put('{"retire_age":62}');
  assert.equal(settings.retirementPlan.get(), '{"retire_age":62}');
  settings.backupStatus.put('{"lastSuccess":"x"}');
  assert.equal(db.prepare("SELECT value FROM settings WHERE key = 'backup.status'").get().value, '{"lastSuccess":"x"}');

  // The push keys are saved once and never overwritten.
  assert.throws(() => settings.vapid.insert('{}'), /UNIQUE|constraint/);
  assert.equal(settings.vapid.get(), '{"publicKey":"p","privateKey":"secret"}');
});
