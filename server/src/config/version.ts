import { readFileSync } from 'node:fs';

// The version in server/package.json. Releases bump it (see CHANGELOG.md).
export const VERSION = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
