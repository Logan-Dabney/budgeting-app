// What SimpleFIN's descriptions are turned into: a category and a readable name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guessMerchant } from '../../src/domains/accounts/simplefin-categories.ts';
import { plaidCategoryName } from '../../src/domains/transactions/rule-service.ts';

const guess = (type: string, description: string, amount: number, payee: string | null = null) => {
  const g = guessMerchant(type, { description, payee, amount });
  return [plaidCategoryName(g.primary, g.detailed), g.merchantName];
};

// Description, amount (positive = money going out), category, name.
const CHECKING: [string, number, string, string | null][] = [
  ['ACME CORP PAYROLL PPD ID: 9123456', -2600, 'Income', null],
  ['AMAZON.COM SVCS PAYROLL', -2600, 'Income', null],
  ['INTEREST PAYMENT', -1.2, 'Income', null],
  ['IRS TREAS 310 TAX REF', -900, 'Income', null],
  ['Online Transfer from SAV ...1234', -200, 'Transfers', null],
  ['Zelle payment to Pat', 50, 'Transfers', null],
  ['ONLINE TRANSFER TO SAVINGS', 300, 'Transfers', null],
  ['CHASE CREDIT CRD AUTOPAY', 600, 'Transfers', null],
  ['AMERICAN EXPRESS ACH PMT', 410, 'Transfers', null],
  ['CAPITAL ONE MOBILE PMT', 75, 'Transfers', null],
  ['DISCOVER E-PAYMENT', 88, 'Transfers', null],
  ['APPLECARD GSBANK PAYMENT', 88, 'Transfers', null],
  ['CITI AUTOPAY PAYMENT', 120, 'Transfers', null],
  ['ROCKET MORTGAGE PMT', 1650, 'Housing', null],
  ['TOYOTA FINANCIAL', 385, 'Transportation', null],
  ['ATM WITHDRAWAL', 60, 'Transfers', null],
  ['MONTHLY SERVICE FEE', 12, 'Bills & Services', null],
  ['CHECK 1042', 500, 'Uncategorized', null],
  ['MOBILE DEPOSIT', -500, 'Uncategorized', null],
  ['XCEL ENERGY', 84, 'Utilities', 'Xcel Energy'],
];
const CARD: [string, number, string, string | null][] = [
  ['KING SOOPERS #0012 DENVER CO', 98, 'Groceries', 'King Soopers'],
  ['SQ *BLUE SPRUCE COFFEE', 6, 'Dining Out', 'Blue Spruce Coffee'],
  ['TST* THE LOCAL', 40, 'Uncategorized', 'The Local'],
  ['UBER *EATS', 25, 'Dining Out', 'Uber Eats'],
  ['UBER *TRIP', 25, 'Transportation', 'Uber'],
  ['AMZN MKTP US*2K4', -31, 'Shopping', 'Amazon'],
  ['AUTOMATIC PAYMENT - THANK YOU', -600, 'Transfers', null],
  ['ONLINE PAYMENT', -600, 'Transfers', null],
  ['INTEREST CHARGE ON PURCHASES', 21, 'Bills & Services', null],
  ['CORNER BOOKS 80202', 12, 'Uncategorized', 'Corner Books'],
  ['DISCOVERY PARK ADMISSION', 12, 'Uncategorized', null],
  ['CARDINAL HARDWARE PAYMENTS', 12, 'Uncategorized', null],
];

test('money in and out of a bank account: pay, transfers, card payments, loans, and no guess when unsure', () => {
  for (const [text, amount, category, name] of CHECKING) {
    assert.deepEqual(guess('depository', text, amount), [category, name], text);
  }
});

test('a card: shops, refunds, fees, and paying the card is a transfer', () => {
  for (const [text, amount, category, name] of CARD) {
    assert.deepEqual(guess('credit', text, amount), [category, name], text);
  }
});

test("SimpleFIN's own name for the merchant is used when the app knows none", () => {
  assert.deepEqual(guess('credit', 'BLSPR 8841 CO', 9, 'Blue Spruce Cafe'), ['Dining Out', 'Blue Spruce Cafe']);
});
