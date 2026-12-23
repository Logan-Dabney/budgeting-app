import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPasscode, isPasscodeOfHash } from '../../src/domains/identity/passcode-hash.ts';

const KEY = Buffer.alloc(32, 7);

test('a passcode hash needs the passcode and the encryption key it was made with', async () => {
  const hash = await hashPasscode('a-known-passcode', KEY);
  assert.equal(await isPasscodeOfHash('a-known-passcode', hash, KEY), true);
  assert.equal(await isPasscodeOfHash('a-known-passcodf', hash, KEY), false);
  assert.equal(await isPasscodeOfHash('a-known-passcode', hash, Buffer.alloc(32, 8)), false);
  assert.notEqual(await hashPasscode('a-known-passcode', KEY), hash, 'a new salt each time');
  assert.equal(await isPasscodeOfHash('a-known-passcode', 'not a hash', KEY), false);
});

// A hash made with today's cost. If this fails, everyone's saved passcode has stopped working:
// a new way of hashing needs its own version name, with the old one still read.
test('hashes saved earlier can still be checked', async () => {
  const saved = 'scrypt1.d4QYYIWZY82CvJm8ZIjKCw.G6fJ2vPVxT0yMyFuGwDrZxI5QUszsAOOHS8WTba-Nmc';
  assert.equal(await isPasscodeOfHash('a-known-passcode', saved, KEY), true);
});
