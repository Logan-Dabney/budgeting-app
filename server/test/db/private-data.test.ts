// Private accounts (issue #131): each query that reads the accounts, banks, transactions or investments
// tables themselves, and not the shared_ views (src/db/schema.ts), can show what only one person may see.
// These are the ones that may, and why. A new one is a reason to look: read a shared_ view, or take the
// viewer (src/db/privacy-sql.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const READS_TABLE = /\b(?:FROM|JOIN)\s+(?:accounts|items|transactions|holdings|investment_transactions)\b/gi;

// File: how many, and why they may.
const MAY_READ_TABLES: Record<string, [count: number, why: string]> = {
  'db/schema.ts': [5, 'makes the views'],
  'db/privacy-sql.ts': [2, 'whether a bank is private'],
  // For one person: each has a viewer.
  'db/reports/access-report.ts': [10, 'what a person sees, by id'],
  'db/reports/account-report.ts': [5, 'their accounts'],
  'db/reports/activity-report.ts': [4, 'their Activity'],
  'db/reports/export-report.ts': [12, 'their export'],
  'db/reports/mortgage-report.ts': [5, 'mortgages for one viewer, and whose are private'],
  // For everyone.
  'db/reports/budget-report.ts': [2, 'joined to shared_transactions, and leaves private accounts out'],
  'db/reports/debt-report.ts': [1, 'the bank of a shared account'],
  'db/reports/home-report.ts': [1, 'homes due a new value, also private ones, whose names it leaves out'],
  'db/reports/investment-report.ts': [2, 'the bank and holdings of shared accounts'],
  'db/reports/owed-report.ts': [4, 'paybacks of one charge for its viewer, and totals of what is paid back too much'],
  'db/reports/shared-cost-report.ts': [4, 'only charges someone shared'],
  'db/reports/transaction-report.ts': [4, 'one transaction or account by an id the route checked, and the sync'],
  // One row by an id the route checked, and what a sync needs.
  'db/stores/account-store.ts': [9, 'by id, for a sync, and one person’s private ones'],
  'db/stores/holding-store.ts': [2, 'joined to shared_accounts, and a sync'],
  'db/stores/investment-activity-store.ts': [1, 'whether given accounts have any'],
  'db/stores/link-store.ts': [10, 'banks by id, for a sync, or for a viewer'],
  'db/stores/payback-store.ts': [1, 'the day of a payment, as links are taken apart'],
  'db/stores/simplefin-moved-transaction-store.ts': [1, 'a sync'],
  'db/stores/transaction-store.ts': [18, 'by id, for a sync, or for sorting, which marks what is shared'],
};

const getSourceFiles = (dir = SRC): string[] =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => path.endsWith('.ts') && path !== 'db/legacy.ts');

const withoutComments = (source: string) => source.replace(/^\s*(\/\/|\*|\/\*).*$/gm, '');

test('queries that read past the shared views are all on the list', () => {
  const found = Object.fromEntries(
    getSourceFiles()
      .map((path) => [path, withoutComments(readFileSync(join(SRC, path), 'utf8')).match(READS_TABLE)?.length ?? 0])
      .filter(([, count]) => count),
  );
  const listed = Object.fromEntries(Object.entries(MAY_READ_TABLES).map(([path, [count]]) => [path, count]));
  assert.deepEqual(found, listed);
});
