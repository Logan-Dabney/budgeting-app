import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { buildStores } from '../wiring.ts';

test('app settings: one row per key, replaced in place, removed on their own', () => {
  const { appConfig } = buildStores(openDatabase(':memory:'));
  const rows = () => appConfig.getAppConfigRows().map(({ key, value }) => [key, value]);
  assert.deepEqual(rows(), []);
  appConfig.upsertAppConfigValue('TIMEZONE', 'America/Denver');
  appConfig.upsertAppConfigValue('BACKUP_HOUR', '4');
  appConfig.upsertAppConfigValue('TIMEZONE', 'America/New_York');
  assert.deepEqual(rows(), [
    ['BACKUP_HOUR', '4'],
    ['TIMEZONE', 'America/New_York'],
  ]);
  assert.match(appConfig.getAppConfigRows()[0].updated_at, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  appConfig.deleteAppConfigValue('BACKUP_HOUR');
  appConfig.deleteAppConfigValue('BACKUP_HOUR');
  assert.deepEqual(rows(), [['TIMEZONE', 'America/New_York']]);
});
