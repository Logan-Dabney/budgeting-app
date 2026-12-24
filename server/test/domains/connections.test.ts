// GET /api/items says which banks are Plaid's made-up test ones, from their stored access token.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../src/db/index.ts';
import { encrypt } from '../../src/utils/crypto.ts';
import { fakePlaid } from '../fakes.ts';
import { buildTestWiring, OWNER_ID } from '../wiring.ts';

test('Sandbox banks are marked, whatever environment the app is on now; the token is never in the answer', () => {
  const db = openDatabase(':memory:');
  const key = Buffer.alloc(32, 7);
  const { services, stores } = buildTestWiring(db, { config: { encryptionKey: key } });
  const add = (item_id: string, access_token_enc: string) =>
    stores.links.upsertLink({
      item_id,
      access_token_enc,
      institution_id: null,
      institution_name: item_id,
      kind: 'bank',
      linked_by: null,
    });
  add('test', encrypt('access-sandbox-1', key));
  add('real', encrypt('access-production-1', key));
  add('unreadable', encrypt('access-sandbox-2', Buffer.alloc(32, 1)));
  add('demo', '');
  stores.links.insertManualLinkIfMissing('manual');
  const links = services.linkService.getConnections(OWNER_ID);
  assert.deepEqual(Object.fromEntries(links.map((l) => [l.item_id, l.sandbox])), {
    test: true,
    real: false,
    unreadable: false,
    demo: false,
  });
  assert.ok(!JSON.stringify(links).includes('access'));
});

test('a bank linked by someone who is removed meanwhile is still saved, as linked by the owner', async () => {
  const db = openDatabase(':memory:');
  const plaid = fakePlaid({
    link: {
      exchangePublicToken: async () => {
        services.identityService.removeMember(sam.id);
        return { item_id: 'bank', access_token: 'access-sandbox-1' };
      },
    },
  });
  const { services, stores } = buildTestWiring(db, { config: { encryptionKey: Buffer.alloc(32, 7) }, plaid });
  const sam = stores.people.insertMember({ name: 'Sam', passcode_hash: 'x' });
  await services.linkService.linkConnection({ publicToken: 'p', kind: 'bank', linkedBy: sam.id });
  assert.equal(stores.links.getLinkById('bank')?.linked_by, stores.people.getOwner().id);
});
