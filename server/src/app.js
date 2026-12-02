import express from 'express';
import { timingSafeEqual, createHash } from 'node:crypto';
import { encrypt, decrypt } from './crypto.js';
import { syncAll, syncItem } from './sync.js';
import { describePlaidError } from './plaid.js';

const LINK_PRODUCTS = {
  bank: { products: ['transactions'] },
  // Brokerages like Robinhood: holdings and balances rather than spending.
  investments: { products: ['investments'] },
};

function sameSecret(a, b) {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function createApp({ db, plaid, config }) {
  const app = express();
  app.use(express.json());

  if (config.corsOrigin) {
    app.use((req, res, next) => {
      res.set('Access-Control-Allow-Origin', config.corsOrigin);
      res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.set('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      if (req.method === 'OPTIONS') return res.sendStatus(204);
      next();
    });
  }

  app.get('/api/health', (req, res) => res.json({ ok: true, plaidEnv: config.plaidEnv }));

  // Single-user app: every other route needs the passcode as a bearer token.
  app.use('/api', (req, res, next) => {
    const header = req.get('authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token || !sameSecret(token, config.appPasscode)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    next();
  });

  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (err) {
      // Never log the raw error: Plaid's axios errors include the API secret header.
      console.error(describePlaidError(err));
      res.status(500).json({ error: describePlaidError(err) });
    }
  };

  // Step 1 of linking: the app asks for a link token and opens Plaid Link with it.
  app.post('/api/link/token', wrap(async (req, res) => {
    const kind = req.body?.kind === 'investments' ? 'investments' : 'bank';
    const { data } = await plaid.linkTokenCreate({
      user: { client_user_id: 'owner' },
      client_name: 'Budget',
      language: 'en',
      country_codes: ['US'],
      ...LINK_PRODUCTS[kind],
      ...(kind === 'bank' ? { transactions: { days_requested: 730 } } : {}),
      ...(config.plaidRedirectUri ? { redirect_uri: config.plaidRedirectUri } : {}),
    });
    res.json({ link_token: data.link_token, expiration: data.expiration });
  }));

  // Step 2 of linking: Plaid Link hands back a public token, which we swap for
  // a long-lived access token, store encrypted, and sync right away.
  app.post('/api/link/exchange', wrap(async (req, res) => {
    const { public_token: publicToken, institution, kind: rawKind } = req.body || {};
    if (!publicToken) return res.status(400).json({ error: 'public_token is required' });
    const kind = rawKind === 'investments' ? 'investments' : 'bank';
    const { data } = await plaid.itemPublicTokenExchange({ public_token: publicToken });
    db.prepare(`
      INSERT INTO items (item_id, access_token_enc, institution_id, institution_name, kind)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(item_id) DO UPDATE SET access_token_enc = excluded.access_token_enc`)
      .run(data.item_id, encrypt(data.access_token, config.encryptionKey),
        institution?.institution_id ?? null, institution?.name ?? null, kind);
    const item = db.prepare('SELECT * FROM items WHERE item_id = ?').get(data.item_id);
    const sync = await syncItem(db, plaid, config.encryptionKey, item);
    res.json({ item_id: data.item_id, sync });
  }));

  app.post('/api/sync', wrap(async (req, res) => {
    res.json(await syncAll(db, plaid, config.encryptionKey));
  }));

  app.get('/api/items', (req, res) => {
    res.json(db.prepare(`
      SELECT item_id, institution_name, kind, last_synced_at, last_error, created_at FROM items
      ORDER BY created_at`).all());
  });

  app.delete('/api/items/:itemId', wrap(async (req, res) => {
    const item = db.prepare('SELECT * FROM items WHERE item_id = ?').get(req.params.itemId);
    if (!item) return res.status(404).json({ error: 'Not found' });
    await plaid.itemRemove({ access_token: decrypt(item.access_token_enc, config.encryptionKey) });
    db.prepare('DELETE FROM items WHERE item_id = ?').run(item.item_id);
    res.json({ removed: item.item_id });
  }));

  app.get('/api/accounts', (req, res) => {
    res.json(db.prepare(`
      SELECT a.*, i.institution_name, i.kind FROM accounts a JOIN items i USING (item_id)
      ORDER BY i.institution_name, a.name`).all());
  });

  app.get('/api/transactions', (req, res) => {
    const { from, to, account_id: accountId } = req.query;
    const limit = Math.min(Number(req.query.limit) || 200, 2000);
    const where = [];
    const params = [];
    if (from) { where.push('t.date >= ?'); params.push(from); }
    if (to) { where.push('t.date <= ?'); params.push(to); }
    if (accountId) { where.push('t.account_id = ?'); params.push(accountId); }
    const sql = `
      SELECT t.*, a.name AS account_name FROM transactions t JOIN accounts a USING (account_id)
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY t.date DESC, t.transaction_id LIMIT ?`;
    res.json(db.prepare(sql).all(...params, limit));
  });

  app.get('/api/holdings', (req, res) => {
    res.json(db.prepare(`
      SELECT h.*, a.name AS account_name FROM holdings h JOIN accounts a USING (account_id)
      ORDER BY h.institution_value DESC`).all());
  });

  return app;
}
