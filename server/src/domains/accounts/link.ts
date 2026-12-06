// Linking a bank, brokerage or lender through Plaid, and removing a link.
import { encrypt } from '../../utils/crypto.ts';
import { syncItem, readAccessToken } from './sync.ts';
import type { Data } from '../../db/index.ts';
import type { IPlaidClient, IPlaidLink } from '../../clients/plaid/interfaces/plaid-client.ts';

const LINK_PRODUCTS: Record<string, { products: string[]; optional_products?: string[] }> = {
  // Liabilities is optional: banks that hold your mortgage, card or student
  // loan send its rate, payment and due date; others link just the same.
  bank: { products: ['transactions'], optional_products: ['liabilities'] },
  // Brokerages like Robinhood: holdings and balances rather than spending.
  investments: { products: ['investments'] },
  // Mortgage lenders and loan servicers, which often have no transactions.
  liabilities: { products: ['liabilities'] },
};
const linkKind = (k) => (Object.hasOwn(LINK_PRODUCTS, k) ? k : 'bank');

// Step 1 of linking: a link token the app opens Plaid Link with. Banks send
// two years of transactions on the first sync.
export function createLinkToken(link: IPlaidLink, kind, { redirectUri }: { redirectUri?: string } = {}) {
  const k = linkKind(kind);
  return link.createLinkToken({
    ...LINK_PRODUCTS[k],
    ...(k === 'bank' ? { days_requested: 730 } : {}),
    ...(redirectUri ? { redirect_uri: redirectUri } : {}),
  });
}

// Step 2 of linking: Plaid Link hands back a public token, which is swapped
// for a long-lived access token, stored encrypted, and synced right away.
export async function linkConnection(
  data: Data,
  plaid: IPlaidClient,
  { publicToken, institution, kind },
  { encryptionKey, timezone }: { encryptionKey: Buffer; timezone?: string },
) {
  const { read, link } = data.accounts;
  const linked = await plaid.link.exchangePublicToken(publicToken);
  link.save(
    linked.item_id,
    encrypt(linked.access_token, encryptionKey),
    institution?.institution_id ?? null,
    institution?.name ?? null,
    linkKind(kind),
  );
  const item = read.item(linked.item_id);
  const sync = await syncItem(data, plaid.sync, encryptionKey, item, { timezone });
  return { item_id: linked.item_id, sync };
}

// Removes a linked connection and tells Plaid, when it can. Returns null when
// there is no such connection (accounts you enter yourself aren't one).
export async function removeConnection(data: Data, link: IPlaidLink, encryptionKey: Buffer, itemId) {
  const item = data.accounts.read.item(itemId);
  if (!item || item.kind === 'manual') return null;
  const accessToken = readAccessToken(item, encryptionKey);
  // A connection saved under an old ENCRYPTION_KEY can't be read, so Plaid can't
  // be told. Remove it here anyway so it can be linked again; it can be
  // disconnected at Plaid through my.plaid.com.
  // Demo connections were never at Plaid.
  const atPlaid = Boolean(accessToken) && !item.item_id.startsWith('demo-');
  if (atPlaid) await link.removeItem(accessToken);
  data.accounts.link.remove(item.item_id);
  return { removed: item.item_id, plaid_notified: atPlaid };
}
