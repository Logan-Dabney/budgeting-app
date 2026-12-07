import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { buildStores } from '../wiring.ts';
import { SettingStore } from '../../src/db/stores/setting-store.ts';
import { SETTING_DEFAULTS, SETTING_KEYS } from '../../src/config/constants.ts';
import { Database } from '../../src/db/database.ts';

test('each settings owner reads and writes only its own keys', () => {
  const db = openDatabase(':memory:');
  const { settings } = buildStores(db);

  settings.vapid.insertVapidKeys('{"publicKey":"p","privateKey":"secret"}');
  settings.budget.setBudgetSetting('investShare', '0.25');
  settings.tax.setTaxSetting('tax_entered_2026', '{"mortgage_interest":10}');

  // The budget part sees budget settings only, never the push keys.
  assert.deepEqual(
    settings.budget.getSavedBudgetSettings().map((r) => ({ ...r })),
    [{ key: 'investShare', value: '0.25' }],
  );
  assert.throws(() => settings.budget.setBudgetSetting('vapid' as never, '{}'), /Not a budget setting/);
  assert.throws(() => settings.tax.setTaxSetting('retirementPlan' as never, '{}'), /Not a tax setting/);
  assert.throws(() => settings.tax.getTaxSetting('vapid' as never), /Not a tax setting/);
  assert.equal(settings.tax.getTaxSetting('tax_entered_2026'), '{"mortgage_interest":10}');
  assert.equal(settings.tax.getTaxSetting('tax_filing_status'), undefined);

  // Each keyed setting updates in place.
  settings.retirementPlan.setRetirementPlan('{"retire_age":60}');
  settings.retirementPlan.setRetirementPlan('{"retire_age":62}');
  assert.equal(settings.retirementPlan.getRetirementPlan(), '{"retire_age":62}');
  settings.backupStatus.setBackupStatus('{"lastSuccess":"x"}');
  assert.equal(
    db.prepare("SELECT value FROM settings WHERE key = 'backup.status'").get()?.value,
    '{"lastSuccess":"x"}',
  );

  // The push keys are saved once and never overwritten.
  assert.throws(() => settings.vapid.insertVapidKeys('{}'), /UNIQUE|constraint/);
  assert.equal(settings.vapid.getVapidKeys(), '{"publicKey":"p","privateKey":"secret"}');
  // The keys existing databases already hold, pinned with plain SQL.
  const saved = (key: string) => db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value;
  assert.equal(saved('vapid'), '{"publicKey":"p","privateKey":"secret"}');
  assert.equal(saved('retirementPlan'), '{"retire_age":62}');
  assert.equal(saved('investShare'), '0.25');
  assert.equal(saved('tax_entered_2026'), '{"mortgage_interest":10}');
});

test('the settings store: named values land under the right key, any number of keys read at once', () => {
  const db = openDatabase(':memory:');
  const store = new SettingStore(new Database(db));
  store.upsertSetting('a', '1');
  store.upsertSetting('b', '"two"');
  store.upsertSetting('a', '3');
  store.insertSetting('c', 'true');
  // Read back with plain SQL: each value under its own key, none swapped.
  assert.deepEqual(
    db
      .prepare("SELECT key, value FROM settings WHERE key IN ('a', 'b', 'c') ORDER BY key")
      .all()
      .map((r) => ({ ...r })),
    [
      { key: 'a', value: '3' },
      { key: 'b', value: '"two"' },
      { key: 'c', value: 'true' },
    ],
  );
  assert.equal(store.getSettingValue('b'), '"two"');
  assert.equal(store.getSettingValue('missing'), undefined);
  assert.deepEqual(
    store
      .getSettingsWithKeys(['c', 'a', 'missing'])
      .map((r) => r.key)
      .sort(),
    ['a', 'c'],
  );
  assert.deepEqual(store.getSettingsWithKeys([]), []);
  assert.throws(() => store.insertSetting('c', 'false'), /UNIQUE|constraint/);
});

test('settings keys are fixed and never shared between owners', () => {
  // Saved databases hold these keys, so they never change.
  assert.deepEqual(SETTING_KEYS, {
    backupStatus: 'backup.status',
    retirementPlan: 'retirementPlan',
    vapidKeys: 'vapid',
  });
  const keys = [...Object.values(SETTING_KEYS), ...Object.keys(SETTING_DEFAULTS)];
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.every((k) => !k.startsWith('tax_')));
});
