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
  ['Pay day!', -2262.24, 'Income', null],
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
  ['CHASE HOME LENDING MTG AUTOPAY', 1650, 'Housing', null],
  ['Payment to Chase card ending in 1234', 90, 'Transfers', null],
  ['Online Banking payment to CRD 1234', 90, 'Transfers', null],
  ['BK OF AMER VISA DES:ONLINE PMT', 90, 'Transfers', null],
  ['WELLS FARGO CARD CCPYMT', 90, 'Transfers', null],
  ['CAPITAL ONE MOBILE PYMT', 90, 'Transfers', null],
  ['CARDMEMBER SERV WEB PYMT', 90, 'Transfers', null],
  ['DISCOVER DC PYMNTS', 90, 'Transfers', null],
  ['BARCLAYCARD US CREDITCARD', 90, 'Transfers', null],
  ['SYNCHRONY BANK PAYMENT', 90, 'Transfers', null],
  ['COMENITY PAY VI WEB PYMT', 90, 'Transfers', null],
  ['LOWES SYF PAYMNT', 90, 'Transfers', null],
  ['BEST BUY AUTO PYMT', 90, 'Transfers', null],
  ['VANGUARD BUY INVESTMENT', 90, 'Transfers', null],
  ['RECURRING DEBIT CARD 1234 GEICO AUTOPAY', 90, 'Bills & Services', 'GEICO'],
  ['DEBIT CARD PURCHASE VERIZON WIRELESS PAYMENT', 90, 'Utilities', 'Verizon'],
  ['VISA DEBIT CARD CITY OF DENVER WATER BILL PAYMENT', 90, 'Utilities', 'City Of Denver Water Bill Payment'],
  ['VERIZON WIRELESS AUTO PAYMENT', 90, 'Utilities', 'Verizon'],
  ['XCEL ENERGY AUTO PMT', 90, 'Utilities', 'Xcel Energy'],
  ['BANFIELD PET HOSPITAL', 90, 'Health', null],
  ['BILL PAY #1042 LANDSCAPER', 90, 'Uncategorized', null],
  ['UBER USA 6787 DES:EDI PAYMNT', -300, 'Income', null],
  ['DOORDASH, INC. DES:DASHER PAY', -300, 'Income', null],
  ['LYFT, INC. DES:DRIVER PAY', -300, 'Income', null],
  ['UNIVERSITY HOSPITAL DES:PAYRL', -300, 'Income', null],
  ['SMITH DENTAL GROUP NET PAY', -300, 'Income', null],
  ['STARBUCKS CORP PAYCHECK', -300, 'Income', null],
  ['GUSTO DES:PAY', -300, 'Income', null],
  ['ACME CORP DIRDEP', -300, 'Income', null],
  ['VACP TREAS 310', -300, 'Income', null],
  ['FIDELITY MONEYLINE', -300, 'Transfers', null],
  ['ETSY INC', -300, 'Uncategorized', null],
  ['TARGET 1234 REFUND', -30, 'Shopping', 'Target'],
  ['FIDELITY DIRECT DEP', -300, 'Income', null],
  ['ACME INC PAYROLL TRANSFER', -300, 'Income', null],
  ['ZELLE PAYMENT RETURNED JOES PIZZA', -50, 'Transfers', null],
  ['MERCHANT PAYMENT WAL-MART #1234', 50, 'Shopping', 'Walmart'],
  ['DBT CRD 1234 CAPITAL ONE CAFE PAYMENT', 6, 'Dining Out', null],
  ['AMAZON PRIME PMTS AMZN.COM/BILL', 15, 'Shopping', 'Amazon'],
  ['CAPITAL ONE AUTO PYMT', 300, 'Uncategorized', null],
  ['CHASE AUTO PAYMENT', 300, 'Uncategorized', null],
  ['WELLS FARGO DEALER SVC PAYMENT', 300, 'Uncategorized', null],
  ['CHASE RENT PAYMENT OAK APARTMENTS', 1500, 'Housing', null],
  ['CITI BIKE MONTHLY PAYMENT', 20, 'Uncategorized', null],
  ['GIFT CARD PAYMENT', 20, 'Uncategorized', null],
  ['MARRIOTT BONVOY AMEX PMT', 200, 'Transfers', null],
  ['UNITED.COM CHASE CARD PAYMENT', 200, 'Transfers', null],
  ['KROGER MASTERCARD US BANK PMT', 200, 'Transfers', null],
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
  ["LOWE'S PAYMENT THANK YOU", -600, 'Transfers', null],
  ['TARGET CARD PAYMENT - THANK YOU', -600, 'Transfers', null],
  ['COSTCO ANYWHERE VISA PAYMENT', -600, 'Transfers', null],
  ['ACH DEPOSIT INTERNET TRANSFER FROM ACCOUNT ENDING IN 9999', -600, 'Transfers', null],
  ['DIRECTPAY FULL BALANCE', -600, 'Transfers', null],
  ['PYMNT THANK YOU', -600, 'Transfers', null],
  ['AMERICAN AIR CONDITIONING LLC', 90, 'Uncategorized', null],
  ['PRESBYTERIAN HOSPITAL GIFT SHOP', 9, 'Uncategorized', null],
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

test('long odd descriptions take no time', () => {
  const started = performance.now();
  for (const text of [
    'ORIG' + ' 123456789012'.repeat(20) + ' ACME',
    'CARD '.repeat(60),
    'A1B222'.repeat(50),
    ' '.repeat(300),
  ]) {
    guess('depository', text, 5);
    guess('credit', text, -5);
  }
  assert.ok(performance.now() - started < 1000);
});
