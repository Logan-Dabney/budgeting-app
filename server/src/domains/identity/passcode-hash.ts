// How a member's passcode is kept (people.passcode_hash). scrypt makes each guess slow, and mixing
// in the encryption key first means a copy of the database alone can't be used to guess at all.
import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

// About 0.3 seconds and 128 MB for each check. Node refuses that much unless maxmem allows it.
const COST = { N: 2 ** 17, r: 8, p: 1, maxmem: 160 * 1024 * 1024 };
const KEY_LENGTH = 32;
// Says how the hash was made, so a later change to COST can still read these.
const VERSION = 'scrypt1';

function deriveKey(passcode: string, salt: Buffer, encryptionKey: Buffer): Promise<Buffer> {
  const mixed = createHmac('sha256', encryptionKey).update(`member-passcode:${passcode}`).digest();
  return new Promise((resolve, reject) => {
    scrypt(mixed, salt, KEY_LENGTH, COST, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export async function hashPasscode(passcode: string, encryptionKey: Buffer): Promise<string> {
  const salt = randomBytes(16);
  const key = await deriveKey(passcode, salt, encryptionKey);
  return [VERSION, salt.toString('base64url'), key.toString('base64url')].join('.');
}

/** Whether `hash` was made from `passcode` with this encryption key. False for a hash it can't read. */
export async function isPasscodeOfHash(passcode: string, hash: string, encryptionKey: Buffer): Promise<boolean> {
  const [version, salt, saved] = hash.split('.');
  if (version !== VERSION || !salt || !saved) return false;
  const savedKey = Buffer.from(saved, 'base64url');
  const key = await deriveKey(passcode, Buffer.from(salt, 'base64url'), encryptionKey);
  return savedKey.length === key.length && timingSafeEqual(savedKey, key);
}
