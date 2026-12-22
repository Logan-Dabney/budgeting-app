// SimpleFIN sends only a description, no category. The words in it are turned into the same
// category codes Plaid uses, so budgets, taxes and mortgages read both the same way, and into a
// readable merchant name. What no word tells stays Uncategorized: a wrong guess is worse than none.
import type { AccountRow } from '../../db/types/account.ts';
import type { MerchantGuess } from './types/simplefin.ts';

type Codes = [primary: string, detailed: string];

const CARD_PAYMENT: Codes = ['LOAN_PAYMENTS', 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT'];
const GROCERIES: Codes = ['FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES'];
const FAST_FOOD: Codes = ['FOOD_AND_DRINK', 'FOOD_AND_DRINK_FAST_FOOD'];
const COFFEE: Codes = ['FOOD_AND_DRINK', 'FOOD_AND_DRINK_COFFEE'];
const RESTAURANT: Codes = ['FOOD_AND_DRINK', 'FOOD_AND_DRINK_RESTAURANT'];
const GAS: Codes = ['TRANSPORTATION', 'TRANSPORTATION_GAS'];
const RIDES: Codes = ['TRANSPORTATION', 'TRANSPORTATION_TAXIS_AND_RIDE_SHARES'];
const PARKING: Codes = ['TRANSPORTATION', 'TRANSPORTATION_PARKING'];
const ONLINE_SHOP: Codes = ['GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_ONLINE_MARKETPLACES'];
const SUPERSTORE: Codes = ['GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_SUPERSTORES'];
const SHOP: Codes = ['GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE'];
const HARDWARE: Codes = ['HOME_IMPROVEMENT', 'HOME_IMPROVEMENT_HARDWARE'];
const VIDEO: Codes = ['ENTERTAINMENT', 'ENTERTAINMENT_TV_AND_MOVIES'];
const MUSIC: Codes = ['ENTERTAINMENT', 'ENTERTAINMENT_MUSIC_AND_AUDIO'];
const GAMES: Codes = ['ENTERTAINMENT', 'ENTERTAINMENT_VIDEO_GAMES'];
const EVENTS: Codes = ['ENTERTAINMENT', 'ENTERTAINMENT_SPORTING_EVENTS_AMUSEMENT_PARKS_AND_MUSEUMS'];
const PHONE: Codes = ['RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_TELEPHONE'];
const INTERNET: Codes = ['RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_INTERNET_AND_CABLE'];
const POWER: Codes = ['RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_GAS_AND_ELECTRICITY'];
const WATER: Codes = ['RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_WATER'];
const RENT: Codes = ['RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_RENT'];
const INSURANCE: Codes = ['GENERAL_SERVICES', 'GENERAL_SERVICES_INSURANCE'];
const PHARMACY: Codes = ['MEDICAL', 'MEDICAL_PHARMACIES_AND_SUPPLEMENTS'];
const FLIGHT: Codes = ['TRAVEL', 'TRAVEL_FLIGHTS'];
const LODGING: Codes = ['TRAVEL', 'TRAVEL_LODGING'];
const GYM: Codes = ['PERSONAL_CARE', 'PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS'];
const FEE: Codes = ['BANK_FEES', 'BANK_FEES_OTHER_BANK_FEES'];

// Merchants known by name: the words, how the name reads, and the codes. First match wins, so a
// longer name comes before a shorter one it holds ("Uber Eats" before "Uber").
const MERCHANTS: [RegExp, string, Codes][] = [
  [/\bking soopers\b/i, 'King Soopers', GROCERIES],
  [/\bsafeway\b/i, 'Safeway', GROCERIES],
  [/\bkroger\b/i, 'Kroger', GROCERIES],
  [/\btrader joe'?s?\b/i, "Trader Joe's", GROCERIES],
  [/\b(whole ?foods|wholefds)\b/i, 'Whole Foods', GROCERIES],
  [/\bsprouts farm/i, 'Sprouts', GROCERIES],
  [/\bnatural grocers\b/i, 'Natural Grocers', GROCERIES],
  [/\baldi\b/i, 'Aldi', GROCERIES],
  [/\bpublix\b/i, 'Publix', GROCERIES],
  [/\bwegmans\b/i, 'Wegmans', GROCERIES],
  [/\binstacart\b/i, 'Instacart', GROCERIES],
  [/\bcostco gas\b/i, 'Costco Gas', GAS],
  [/\bcostco\b/i, 'Costco', SUPERSTORE],
  [/\bsam'?s ?club\b/i, "Sam's Club", SUPERSTORE],
  [/\b(walmart|wal-mart|wm supercenter)\b/i, 'Walmart', SUPERSTORE],
  [/^target\b|\btarget (t-?|#)?\d|\btarget\.com\b/i, 'Target', SUPERSTORE],
  [/\buber ?\*? ?eats\b/i, 'Uber Eats', RESTAURANT],
  [/\bdoordash\b/i, 'DoorDash', RESTAURANT],
  [/\bgrubhub\b/i, 'Grubhub', RESTAURANT],
  [/\buber\b/i, 'Uber', RIDES],
  [/\blyft\b/i, 'Lyft', RIDES],
  [/\bstarbucks\b/i, 'Starbucks', COFFEE],
  [/\bdunkin\b/i, "Dunkin'", COFFEE],
  [/\bdutch bros\b/i, 'Dutch Bros', COFFEE],
  [/\bmcdonald'?s?\b/i, "McDonald's", FAST_FOOD],
  [/\bchipotle\b/i, 'Chipotle', FAST_FOOD],
  [/\bchick-?fil-?a\b/i, 'Chick-fil-A', FAST_FOOD],
  [/\btaco bell\b/i, 'Taco Bell', FAST_FOOD],
  [/\bwendy'?s\b/i, "Wendy's", FAST_FOOD],
  [/\bburger king\b/i, 'Burger King', FAST_FOOD],
  [/\bpanera\b/i, 'Panera Bread', FAST_FOOD],
  [/\bdomino'?s\b/i, "Domino's", FAST_FOOD],
  [/\bshell (oil|service|gas)\b/i, 'Shell', GAS],
  [/\bchevron\b/i, 'Chevron', GAS],
  [/\bexxon(mobil)?\b/i, 'Exxon', GAS],
  [/\bconoco\b/i, 'Conoco', GAS],
  [/\bmaverik\b/i, 'Maverik', GAS],
  [/\bcircle k\b/i, 'Circle K', GAS],
  [/\bprime video\b/i, 'Prime Video', VIDEO],
  [/\baudible\b/i, 'Audible', MUSIC],
  [/\b(amazon|amzn)\b/i, 'Amazon', ONLINE_SHOP],
  [/\bebay\b/i, 'eBay', ONLINE_SHOP],
  [/\betsy\b/i, 'Etsy', ONLINE_SHOP],
  [/\bbest ?buy\b/i, 'Best Buy', SHOP],
  [/\bapple\.com\/bill\b/i, 'Apple', MUSIC],
  [/\bikea\b/i, 'IKEA', SHOP],
  [/\bhome ?depot\b/i, 'Home Depot', HARDWARE],
  [/\blowe'?s\b/i, "Lowe's", HARDWARE],
  [/\bace hardware\b/i, 'Ace Hardware', HARDWARE],
  [/\bnetflix\b/i, 'Netflix', VIDEO],
  [/\bhulu\b/i, 'Hulu', VIDEO],
  [/\bdisney ?(plus|\+)/i, 'Disney+', VIDEO],
  [/\bspotify\b/i, 'Spotify', MUSIC],
  [/\bsteam ?(games|purchase|powered)/i, 'Steam', GAMES],
  [/\bplaystation\b/i, 'PlayStation', GAMES],
  [/\bnintendo\b/i, 'Nintendo', GAMES],
  [/\bticketmaster\b/i, 'Ticketmaster', EVENTS],
  [/\bverizon\b/i, 'Verizon', PHONE],
  [/\b(t-mobile|tmobile)\b/i, 'T-Mobile', PHONE],
  [/\bat&t\b/i, 'AT&T', PHONE],
  [/\b(comcast|xfinity)\b/i, 'Xfinity', INTERNET],
  [/\bcenturylink\b/i, 'CenturyLink', INTERNET],
  [/\bxcel ?energy\b/i, 'Xcel Energy', POWER],
  [/\bstate farm\b/i, 'State Farm', INSURANCE],
  [/\bgeico\b/i, 'GEICO', INSURANCE],
  [/\ballstate\b/i, 'Allstate', INSURANCE],
  [/\bprogressive (ins|casualty|direct)/i, 'Progressive', INSURANCE],
  [/\bwalgreens\b/i, 'Walgreens', PHARMACY],
  [/\bcvs\b/i, 'CVS', PHARMACY],
  [/\b(united airlines|united\.com)\b/i, 'United Airlines', FLIGHT],
  [/\bdelta air/i, 'Delta', FLIGHT],
  [/\b(southwest air|southwes)/i, 'Southwest', FLIGHT],
  [/\bfrontier air/i, 'Frontier', FLIGHT],
  [/\bamerican air(lines?\b|\s*\d)/i, 'American Airlines', FLIGHT],
  [/\bairbnb\b/i, 'Airbnb', LODGING],
  [/\bmarriott\b/i, 'Marriott', LODGING],
  [/\bplanet fitness\b/i, 'Planet Fitness', GYM],
];

// What kind of place it is, when the merchant isn't known by name.
const PLACES: [RegExp, Codes][] = [
  [/\b(grocery|supermarket|farmers market)\b/i, GROCERIES],
  [/\b(coffee|espresso|cafe)\b/i, COFFEE],
  [
    /\b(restaurant|pizza|pizzeria|grill|sushi|taqueria|diner|bistro|brewery|brewing|burgers?|bbq|steakhouse|eatery)\b/i,
    RESTAURANT,
  ],
  [/\bparking\b/i, PARKING],
  [/\b(gas station|fuel)\b/i, GAS],
  [/\b(pharmacy|drug store)\b/i, PHARMACY],
  [/\b(dental|dentist|orthodont\w*)\b/i, ['MEDICAL', 'MEDICAL_DENTAL_CARE']],
  [/\b(veterinary|vet|(animal|pet|cat|dog|bird) (hospital|clinic))\b/i, ['MEDICAL', 'MEDICAL_VETERINARY_SERVICES']],
  [
    /^(?!.*\b(gift|foundation|cafeteria|parking)\b).*\b(hospital|medical (center|group)|urgent care|pediatrics?)\b/i,
    ['MEDICAL', 'MEDICAL_PRIMARY_CARE'],
  ],
  [/\b(hotel|motel)\b/i, LODGING],
  [/\bairlines?\b/i, FLIGHT],
  [/\b(fitness|gym|yoga)\b/i, GYM],
  [/\b(electric co|power co|energy bill|gas & electric)/i, POWER],
  [/\bwater (dept|department|utility|utilities|district|bill)\b/i, WATER],
  [/\binsurance\b/i, INSURANCE],
  [/\b(apartments?|rent (pmt|payment)|property m(anagement|gmt))\b/i, RENT],
];

// Banks shorten "payment" in many ways.
const PAYMENT =
  /\b(payments?|paymn?ts?|pymn?ts?|pmts?|auto ?pay|e-?pay(ment)?|cc?p[ay]?y?mt|crcardpmt|direct ?pay|bill ?pay|web pay)\b/i;
const CARD_ISSUER =
  /\b(credit ?c(ar)?r?ds?|crd|cardmember|applecard|gsbank|barclaycard|amex|american express|discover|citi(?! ?bike)|citibank|capital one|chase|synchrony|syf|comenity|bk of amer|bank of america|wells fargo)\b/i;
// A purchase paid with the account's own debit card, whatever other words follow.
const DEBIT_CARD_PURCHASE =
  /\b(debit card|check ?card|card purchase|merchant payment|debit purchase|dda pur|dbt crd|debit crd|pos (debit|purchase)|(visa|mastercard) (debit|check)|purchase authorized)\b/i;
// A card's network or the word itself, which make a payment that names a shop one to its card.
const CARD_WORD = /\b(amex|american express|visa|mastercard|card|crd)\b/i;
const CAR_LENDER = /\bauto\b(?! ?pay\b)|\bdealer\b/i;
const REFUND = /\b(refund|return|returned|reversal|chargeback|credit voucher)\b/i;
const TRANSFER = /\b(transfer|xfer|tfr|zelle|venmo|cash ?app)\b|\bpaypal\b.*\binst xfer\b/i;
const INVESTING =
  /\b(moneyline|moneylink|vanguard|fidelity|schwab|robinhood|coinbase|e\*?trade|betterment|wealthfront|acorns)\b/i;

// Money leaving a checking or savings account for a loan or as cash.
const LOANS_AND_CASH: [RegExp, Codes][] = [
  [/\b(mortgage|mtg|home ?loan|home lending)\b/i, ['LOAN_PAYMENTS', 'LOAN_PAYMENTS_MORTGAGE_PAYMENT']],
  [
    /\b(auto|car|vehicle) (loan|finance)\b|\b(toyota|honda|ford|gm|ally) (financial|motor credit|auto)\b/i,
    ['LOAN_PAYMENTS', 'LOAN_PAYMENTS_CAR_PAYMENT'],
  ],
  [
    /\b(student loan|dept\.? (of )?education|nelnet|mohela|aidvantage)\b/i,
    ['LOAN_PAYMENTS', 'LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT'],
  ],
  [/\b(atm|cash) (withdrawal|w\/?d)\b/i, ['TRANSFER_OUT', 'TRANSFER_OUT_WITHDRAWAL']],
];

// Money coming into a checking or savings account.
const DEPOSITS: [RegExp, Codes][] = [
  [/\btax ?(ref(und)?|rfd)\b/i, ['INCOME', 'INCOME_TAX_REFUND']],
  [
    /\b(payroll|payrl|pay ?check|pay ?day(?! ?(loan|advance))|salary|wages?|net pay|(dasher|driver) pay|direct ?dep(osit)?|dir ?dep|gusto|adp|edi pa?ymn?t)\b|\bdes:pay\b/i,
    ['INCOME', 'INCOME_WAGES'],
  ],
  [/\binterest\b|\bint (paid|pymt|payment|earned)\b/i, ['INCOME', 'INCOME_INTEREST_EARNED']],
  [/\bdividends?\b/i, ['INCOME', 'INCOME_DIVIDENDS']],
  [/\b(ssa treas|soc(ial)? sec(urity)?)\b/i, ['INCOME', 'INCOME_RETIREMENT_PENSION']],
  [/\btreas 310\b/i, ['INCOME', 'INCOME_OTHER_INCOME']],
];

const FEES =
  /\b(interest charge|finance charge|(late|annual|overdraft|service|maintenance|foreign transaction|atm) fee|monthly service)\b/i;

const find = (table: [RegExp, Codes][], text: string): Codes | null =>
  table.find(([words]) => words.test(text))?.[1] ?? null;

// Money from a bank account to a card's bank, or to a shop for its store card.
function isCardPayment(text: string, known: Codes | null, place: Codes | null): boolean {
  if (/\b(credit ?card|barclaycard|applecard)\b/i.test(text)) return true;
  if (!PAYMENT.test(text)) return false;
  if (known) {
    const isShop = /^(GENERAL_MERCHANDISE|HOME_IMPROVEMENT)$/.test(known[0]);
    return CARD_WORD.test(text) || (isShop && !/\bprime\b|\.com\b/i.test(text));
  }
  if (place || !CARD_ISSUER.test(text)) return false;
  return CARD_WORD.test(text) || !CAR_LENDER.test(text);
}

function guessCodes(accountType: AccountRow['type'], text: string, amount: number, known: Codes | null): Codes | null {
  const place = known ?? find(PLACES, text);
  const isCard = accountType === 'credit';
  if (amount < 0 && isCard) {
    if (REFUND.test(text)) return place;
    // Money in on a card is you paying it, or money back from the shop.
    return PAYMENT.test(text) || TRANSFER.test(text) || /\bthank you\b/i.test(text) ? CARD_PAYMENT : place;
  }
  if (amount < 0) {
    const deposit = find(DEPOSITS, text);
    if (deposit) return deposit;
    if (INVESTING.test(text) || TRANSFER.test(text)) return ['TRANSFER_IN', 'TRANSFER_IN_ACCOUNT_TRANSFER'];
    // A deposit that names a shop is as likely pay from it as money back, unless it says so.
    return REFUND.test(text) ? place : null;
  }
  if (FEES.test(text)) return FEE;
  if (isCard || DEBIT_CARD_PURCHASE.test(text)) return place;
  const loan = find(LOANS_AND_CASH, text);
  if (loan) return loan;
  if (isCardPayment(text, known, place)) return CARD_PAYMENT;
  if (INVESTING.test(text)) return ['TRANSFER_OUT', 'TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS'];
  if (TRANSFER.test(text)) return ['TRANSFER_OUT', 'TRANSFER_OUT_ACCOUNT_TRANSFER'];
  return place;
}

// "SQ *", "TST*" and the like: the card reader's name, before the shop's.
const PREFIXES =
  /^((sq|tst|sp|py|pp|paypal|in|ckc|fsp|dd)\s?\*\s*|(recurring )?(visa )?(pos|debit card|check ?card|card) ((debit|purchase|payment)\s+)?(authorized on \d\d\/\d\d\s+)?(\d{4}\s+)?|purchase authorized on \d\d\/\d\d\s+)+/i;

// The shop's name out of an unknown description: no reader's name, no numbers after it. null when
// that leaves nothing better than the description itself.
function tidyName(description: string): string | null {
  // After the bank's own words the number is what tells one from another.
  if (/\b(check|bill ?pay|payment|pmt|draft|withdrawal|deposit|debit|ach)\b\s*(#|no\.?)?\s*\d/i.test(description))
    return null;
  const tidy = description
    .replace(PREFIXES, '')
    .replace(/\s+#\s?\d+.*$/, '')
    .replace(/(?:\s+(?=\S*\d{3})\S+)+$/, '')
    .trim();
  if (tidy === description || !/[a-z]{2}/i.test(tidy)) return null;
  // A name all in capitals reads better with only the first letters so.
  return tidy === tidy.toUpperCase() ? tidy.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (c) => c.toUpperCase()) : tidy;
}

/**
 * What a SimpleFIN transaction is for, guessed from its words. `payee` is the name SimpleFIN itself
 * worked out, when it sends one. `amount` is as the app keeps it: positive = money going out.
 */
export function guessMerchant(
  accountType: AccountRow['type'],
  { description, payee, amount }: { description: string; payee: string | null; amount: number },
): MerchantGuess {
  const text = payee ? `${description} ${payee}` : description;
  const merchant = MERCHANTS.find(([words]) => words.test(text));
  const codes = guessCodes(accountType, text, amount, merchant?.[2] ?? null);
  // "AMAZON PAYROLL" or a card payment is not a purchase at that merchant.
  const name = merchant && codes === merchant[2] ? merchant[1] : null;
  const isPlace = !/^(INCOME|TRANSFER|LOAN|BANK)/.test(codes?.[0] ?? '');
  return {
    merchantName: name ?? payee ?? (isPlace ? tidyName(description) : null),
    primary: codes?.[0] ?? null,
    detailed: codes?.[1] ?? null,
  };
}
