import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decrypt, encrypt } from '../../src/utils/crypto.ts';

const KEY = Buffer.alloc(32, 1);
// Made by encrypt() before it took a context: bank tokens already in people's databases.
const OLD_TOKEN = 'AgICAgICAgICAgIC.7DsfZ4G5O2griawcK5KBLw==.aLqtZD44qpi9';

test('a value encrypted for one use only decrypts for that use', () => {
  const sealed = encrypt('s3cret', KEY, 'app_config:PLAID_SECRET');
  assert.equal(decrypt(sealed, KEY, 'app_config:PLAID_SECRET'), 's3cret');
  assert.throws(() => decrypt(sealed, KEY, 'app_config:PLAID_CLIENT_ID'));
  assert.throws(() => decrypt(sealed, KEY));
  assert.throws(() => decrypt(encrypt('token', KEY), KEY, 'app_config:PLAID_SECRET'));
  assert.throws(() => decrypt(sealed, Buffer.alloc(32, 2), 'app_config:PLAID_SECRET'));
});

test('a bank token saved before contexts existed still decrypts', () => {
  assert.equal(decrypt(OLD_TOKEN, KEY), 'old-token');
});
