// SimpleFIN (https://www.simplefin.org/protocol.html): the only code that calls it. The access
// address holds a user name and password, so it goes out as a header and is never in an error.
// Counting requests against SimpleFIN's daily allowance is not done here:
// domains/accounts/simplefin-sync-service.ts does it before each call.
import { SIMPLEFIN_HOSTS, SIMPLEFIN_MAX_ANSWER_BYTES, SIMPLEFIN_MAX_CLAIM_BYTES } from '../../config/constants.ts';
import { utcDayStart } from '../../utils/dates.ts';
import { HttpError, badRequest } from '../../utils/http-errors.ts';
import { finiteOrNull, isObject, isPlainNumber, plainText, toNumberOrNull, trimmedOrNull } from '../../utils/values.ts';
import type { ISimplefinClient } from './interfaces/simplefin-client.ts';
import type {
  SimplefinAccount,
  SimplefinAnswer,
  SimplefinProblem,
  SimplefinTransaction,
} from './types/simplefin-client.ts';

/** A failed call: a 502 for the app. It carries nothing of the request, so it is safe to log. */
export class SimplefinError extends HttpError {
  /** SimpleFIN warned about too many requests. */
  tooManyRequests: boolean;

  constructor(message: string, { tooManyRequests = false }: { tooManyRequests?: boolean } = {}) {
    super(502, message);
    this.tooManyRequests = tooManyRequests;
  }
}

const NOT_A_TOKEN = "That isn't a SimpleFIN setup token. Copy the whole token from SimpleFIN and paste it here.";
const USED_TOKEN =
  "SimpleFIN didn't accept that token: it was already used, or it isn't one of theirs. If you didn't use it yourself, someone else may have: disable it at SimpleFIN. Then create a new token and paste that.";
const UNREADABLE = "SimpleFIN sent an answer the app can't read. Try again later.";
// More than any account holds: a number past it is a mistake, and adding up such numbers breaks totals.
const MAX_AMOUNT = 1e12;
const TOO_MANY = /\b(quota|rate.?limit|too many requests|request limit)/i;

// Only SimpleFIN's own sites over HTTPS, so a pasted token can't send the server anywhere else.
function simplefinUrl(text: string): URL | null {
  if (!URL.canParse(text)) return null;
  const url = new URL(text);
  return url.protocol === 'https:' && !url.port && SIMPLEFIN_HOSTS.includes(url.hostname) ? url : null;
}

// The user name and password in an access address, as a login header wants them; null when it has none.
function readLogin(url: URL): string | null {
  if (!url.username || !url.password) return null;
  try {
    return `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`;
  } catch {
    return null; // a stray %
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new SimplefinError(UNREADABLE);
  }
}

function claimUrl(setupToken: string): URL {
  const token = setupToken.replace(/\s+/g, '');
  const url = /^[A-Za-z0-9+/_-]+={0,2}$/.test(token)
    ? simplefinUrl(Buffer.from(token, 'base64').toString('utf8').trim())
    : null;
  if (!url || url.username || url.password) throw badRequest(NOT_A_TOKEN);
  return url;
}

export function createSimplefinClient({
  fetchImpl = fetch,
}: {
  /** Tests pass a stand-in for fetch. */
  fetchImpl?: typeof fetch;
} = {}): ISimplefinClient {
  // Redirects are refused: they could carry the user name and password to another site.
  async function send(url: URL, init: RequestInit, seconds: number): Promise<Response> {
    try {
      return await fetchImpl(url.href, { ...init, redirect: 'error', signal: AbortSignal.timeout(seconds * 1000) });
    } catch {
      throw new SimplefinError("Couldn't reach SimpleFIN. Try again later.");
    }
  }
  // The body as text, given up on once it is over the limit.
  async function readBody(res: Response, maxBytes: number): Promise<string> {
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for await (const chunk of res.body ?? []) {
        size += chunk.length;
        if (size > maxBytes) break;
        chunks.push(chunk);
      }
    } catch {
      throw new SimplefinError(UNREADABLE);
    }
    if (size > maxBytes) throw new SimplefinError(UNREADABLE);
    return Buffer.concat(chunks).toString('utf8');
  }

  return {
    async claimAccessUrl(setupToken) {
      const res = await send(claimUrl(setupToken), { method: 'POST', headers: { 'Content-Length': '0' } }, 20);
      if (res.status === 403) throw badRequest(USED_TOKEN);
      if (!res.ok) throw new SimplefinError(`SimpleFIN answered with an error (${res.status}). Try again later.`);
      const access = simplefinUrl((await readBody(res, SIMPLEFIN_MAX_CLAIM_BYTES)).trim());
      if (!access || !readLogin(access)) {
        throw new SimplefinError(
          "SimpleFIN's answer to that token can't be used, and a token works once. Create a new one and try again.",
        );
      }
      return access.href;
    },

    async getAccounts(accessUrl, { from, before, accountIds = [] }) {
      const access = simplefinUrl(accessUrl);
      const login = access && readLogin(access);
      if (!access || !login)
        throw new SimplefinError("The saved SimpleFIN access can't be used. Paste a new setup token.");
      const url = new URL(`${access.origin}${access.pathname.replace(/\/$/, '')}/accounts`);
      url.searchParams.set('version', '2');
      url.searchParams.set('pending', '1');
      url.searchParams.set('start-date', String(utcDayStart(from)));
      if (before) url.searchParams.set('end-date', String(utcDayStart(before)));
      for (const id of accountIds) url.searchParams.append('account', id);
      const res = await send(
        url,
        { headers: { Authorization: `Basic ${Buffer.from(login).toString('base64')}`, Accept: 'application/json' } },
        90,
      );
      if (res.status === 401 || res.status === 403) {
        throw new SimplefinError('SimpleFIN no longer accepts this connection. Create a new setup token and paste it.');
      }
      if (res.status === 402) {
        throw new SimplefinError('SimpleFIN says your subscription needs a payment. Your accounts stay as they are.');
      }
      if (res.status === 429) {
        throw new SimplefinError('SimpleFIN says it was asked too often today. It will be asked again tomorrow.', {
          tooManyRequests: true,
        });
      }
      if (!res.ok) throw new SimplefinError(`SimpleFIN answered with an error (${res.status}). Try again later.`);
      return readAnswer(parseJson(await readBody(res, SIMPLEFIN_MAX_ANSWER_BYTES)));
    },
  };
}

/** The client demo mode runs with: every call fails, so a real connection is never used. */
export function offlineSimplefinClient(message: string): ISimplefinClient {
  const fail = async (): Promise<never> => {
    throw new SimplefinError(message);
  };
  return { claimAccessUrl: fail, getAccounts: fail };
}

function readAnswer(body: unknown): SimplefinAnswer {
  if (!isObject(body) || !Array.isArray(body.accounts) || !Array.isArray(body.connections)) {
    throw new SimplefinError(UNREADABLE);
  }
  const bankNames = new Map<string, string>();
  for (const c of body.connections) {
    if (isObject(c) && typeof c.conn_id === 'string') bankNames.set(c.conn_id, plainText(c.name, 80) ?? 'Bank');
  }
  const problems: SimplefinProblem[] = [];
  // errlist is the list to read; errors is its older form, plain text for everything at once.
  if (Array.isArray(body.errlist)) {
    for (const e of body.errlist) if (isObject(e)) problems.push(readProblem(e));
  }
  if (!problems.length && Array.isArray(body.errors)) {
    for (const e of body.errors) if (typeof e === 'string') problems.push(readProblem({ msg: e }));
  }
  const accounts: SimplefinAccount[] = [];
  for (const a of body.accounts) {
    if (!isObject(a)) throw new SimplefinError(UNREADABLE);
    const id = trimmedOrNull(a.id);
    const connId = trimmedOrNull(a.conn_id);
    if (!id || !connId) throw new SimplefinError(UNREADABLE);
    const balance = numberOrNull(a.balance);
    const name = plainText(a.name, 80) ?? 'Account';
    const unreadable = (what: string) =>
      problems.push({
        message: `SimpleFIN sent ${what} for ${name} that the app can't read.`,
        connId,
        accountId: id,
        tooManyRequests: false,
      });
    if (balance === null) {
      unreadable('a balance');
      continue;
    }
    const transactions = Array.isArray(a.transactions) ? a.transactions.map(readTransaction) : null;
    const readable = transactions?.every((t) => t !== null) ?? true;
    if (!readable) unreadable('transactions');
    accounts.push({
      id,
      connId,
      bankName: bankNames.get(connId) ?? 'Bank',
      name,
      currency: plainText(a.currency, 200) ?? '',
      balance,
      available: numberOrNull(a['available-balance']),
      transactions: readable ? (transactions as SimplefinTransaction[] | null) : null,
    });
  }
  return { accounts, problems };
}

function readProblem(e: Record<string, unknown>): SimplefinProblem {
  const message = plainText(e.msg, 300) ?? 'SimpleFIN reported a problem.';
  const connId = trimmedOrNull(e.conn_id);
  const accountId = trimmedOrNull(e.account_id);
  return {
    message,
    connId,
    accountId,
    // About one bank, it is that bank's own limit and no reason to stop asking about the others.
    tooManyRequests: !connId && !accountId && TOO_MANY.test(`${trimmedOrNull(e.code) ?? ''} ${message}`),
  };
}

// Amounts come as text ("-12.50").
function numberOrNull(v: unknown): number | null {
  const n = isPlainNumber(v) ? finiteOrNull(toNumberOrNull(v)) : null;
  return n !== null && Math.abs(n) < MAX_AMOUNT ? n : null;
}

const timeOrNull = (v: unknown): number | null => {
  const seconds = finiteOrNull(v);
  // Up to the year 9999, the last a YYYY-MM-DD date can hold.
  return seconds !== null && seconds > 0 && seconds < 253402300800 ? seconds : null;
};

function readTransaction(t: unknown): SimplefinTransaction | null {
  if (!isObject(t)) return null;
  const id = trimmedOrNull(t.id);
  const amount = numberOrNull(t.amount);
  const postedAt = timeOrNull(t.posted);
  const madeAt = timeOrNull(t.transacted_at);
  const pending = t.pending === true;
  if (!id || amount === null || (!pending && postedAt === null && madeAt === null)) return null;
  const payee = plainText(t.payee, 80);
  const description = plainText(t.description, 300) ?? payee ?? 'No description';
  return { id, postedAt, madeAt, amount, description, payee, pending };
}
