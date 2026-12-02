// Prints a random 32-byte key for ENCRYPTION_KEY.
import { randomBytes } from 'node:crypto';
console.log(randomBytes(32).toString('base64'));
