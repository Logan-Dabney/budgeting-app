// More than one person (issue #120): the name on the sign-in form, adding and removing people, and
// what a member doesn't see.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { api, ApiError } from '../../src/api/client.ts';
import { PersonContext } from '../../src/hooks/usePerson.ts';
import { ErrorNote } from '../../src/components/ErrorNote.tsx';
import AccountSetup from '../../src/screens/AccountSetup.tsx';
import Ask from '../../src/screens/Ask.tsx';
import Login from '../../src/screens/Login.tsx';
import People from '../../src/screens/People.tsx';
import Services from '../../src/screens/Services.tsx';
import Settings from '../../src/screens/Settings.tsx';

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn(),
}));

type Options = { method?: string; body?: Record<string, unknown> };
const SAM = { id: 2, name: 'Sam', role: 'member' as const };
const ALEX = { id: 1, name: 'Alex', role: 'owner' as const };

// What the server answers, by 'METHOD /path'; everything else is an empty list.
let answers: Record<string, (body?: Record<string, unknown>) => unknown> = {};
const calls = () =>
  vi.mocked(api).mock.calls.map(([path, o]) => [`${(o as Options)?.method ?? 'GET'} ${path}`, (o as Options)?.body]);
const sent = (call: string) => calls().filter(([c]) => c === call);

beforeEach(() => {
  localStorage.clear();
  answers = {};
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(async (path, o = {}) => {
    const answer = answers[`${o.method ?? 'GET'} ${path}`];
    return answer ? answer(o.body as Record<string, unknown>) : [];
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

describe('signing in', () => {
  const signedIn = () => ({ token: 's_new' });

  test('with one person, only the passcode is asked for', async () => {
    answers = { 'GET /passkey/status': () => ({ enabled: false, askName: false }), 'POST /login': signedIn };
    const onDone = vi.fn();
    render(<Login onDone={onDone} />);
    type('Passcode', 'the-passcode');
    press('Unlock');
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(screen.queryByLabelText('Name')).toBeNull();
    expect(sent('POST /login')[0][1]).toEqual({ passcode: 'the-passcode', remember: true });
  });

  test("a removed person's phone keeps sending their name, so it isn't a try at the owner's passcode", async () => {
    answers = { 'GET /passkey/status': () => ({ enabled: false, askName: false }), 'POST /login': signedIn };
    localStorage.setItem('budget.name', 'Sam');
    render(<Login onDone={() => {}} />);
    type('Passcode', 'sams-passcode');
    press('Unlock');
    await waitFor(() => expect(sent('POST /login')).toHaveLength(1));
    expect(sent('POST /login')[0][1]).toEqual({ name: 'Sam', passcode: 'sams-passcode', remember: true });
  });

  test('an owner whose name the server no longer knows can clear it, and it is forgotten', async () => {
    // A backup from before anyone was added is restored: the owner has no name of their own there.
    answers = {
      'GET /passkey/status': () => ({ enabled: false, askName: false }),
      'POST /login': (body) => {
        if (body?.name) throw new ApiError(401, 'Unauthorized', { passcode: true });
        return signedIn();
      },
    };
    localStorage.setItem('budget.name', 'Alex');
    const onDone = vi.fn();
    render(<Login onDone={onDone} />);
    type('Passcode', 'the-passcode');
    press('Unlock');
    expect((await screen.findByRole('alert')).textContent).toMatch(/clear the name and try again/);
    type('Name', '');
    press('Unlock');
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(localStorage.getItem('budget.name') || '').toBe('');
  });

  test('someone added while the sign-in screen was open is asked for their name', async () => {
    let askName = false;
    answers = { 'GET /passkey/status': () => ({ enabled: false, askName }) };
    render(<Login onDone={() => {}} />);
    await waitFor(() => expect(sent('GET /passkey/status')).toHaveLength(1));
    askName = true;
    type('Passcode', 'sams-passcode');
    press('Unlock');
    expect((await screen.findByRole('alert')).textContent).toBe('Enter your name too.');
    expect(screen.getByLabelText('Name')).toBeTruthy();
    expect(sent('POST /login')).toEqual([]);
  });

  test("the cursor stays in the passcode when you're already typing it", async () => {
    let answer = (_: unknown) => {};
    answers = { 'GET /passkey/status': () => new Promise((resolve) => (answer = resolve)) };
    render(<Login onDone={() => {}} />);
    type('Passcode', 'half-');
    answer({ enabled: false, askName: true });
    await screen.findByLabelText('Name');
    expect(document.activeElement).toBe(screen.getByLabelText('Passcode'));
  });

  test('with two, the name is asked for too, and this phone remembers it', async () => {
    answers = { 'GET /passkey/status': () => ({ enabled: false, askName: true }), 'POST /login': signedIn };
    const onDone = vi.fn();
    render(<Login onDone={onDone} />);
    const name = await screen.findByLabelText('Name');
    await waitFor(() => expect(document.activeElement).toBe(name));
    type('Passcode', 'the-passcode');
    press('Unlock');
    expect((await screen.findByRole('alert')).textContent).toBe('Enter your name too.');
    expect(sent('POST /login')).toEqual([]);
    type('Name', ' Sam ');
    press('Unlock');
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(sent('POST /login')[0][1]).toEqual({ name: 'Sam', passcode: 'the-passcode', remember: true });
    cleanup();
    render(<Login onDone={onDone} />);
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Sam');
  });

  test("a passcode isn't tried without a name while it isn't known whether one is needed", async () => {
    let online = false;
    answers['GET /passkey/status'] = () => {
      if (!online) throw new Error('offline');
      return { enabled: false, askName: true };
    };
    render(<Login onDone={() => {}} />);
    type('Passcode', 'sams-passcode');
    press('Unlock');
    expect((await screen.findByRole('alert')).textContent).toBe('offline');
    online = true;
    press('Unlock');
    await screen.findByLabelText('Name');
    expect(screen.getByRole('alert').textContent).toBe('Enter your name too.');
    expect(sent('POST /login')).toEqual([]);
  });

  test('a wrong one says it could be either', async () => {
    answers = {
      'GET /passkey/status': () => ({ enabled: false, askName: true }),
      'POST /login': () => {
        throw new ApiError(401, 'Unauthorized', { passcode: true });
      },
    };
    render(<Login onDone={() => {}} />);
    await screen.findByLabelText('Name');
    type('Name', 'Sam');
    type('Passcode', 'wrong');
    press('Unlock');
    expect((await screen.findByRole('alert')).textContent).toMatch(/^That name and passcode didn't work\./);
  });
});

describe('Settings > People', () => {
  const row = (id: number, name: string, role: string) => ({ id, name, role, created_at: '2026-12-22 18:00:00' });

  test('adding the first person asks for your own name, then checks for a shared passcode', async () => {
    let people = [row(1, 'Owner', 'owner')];
    answers = {
      'GET /people': () => people,
      'POST /people': (body) => {
        people = [row(1, 'Alex', 'owner'), row(2, 'Sam', 'member')];
        return row(2, String(body?.name), 'member');
      },
      'GET /passkeys': () => [
        { id: 'here', name: 'iPhone', created_at: '2026-12-01 18:00:00', last_used_at: null },
        { id: 'other', name: 'Other iPhone', created_at: '2026-12-02 18:00:00', last_used_at: null },
      ],
      'GET /push/phones': () => [{ endpoint: 'https://push/other', created_at: '' }],
    };
    localStorage.setItem('budget.faceid.key', 'here');
    render(<People />);
    await screen.findByText('You');
    press('Add someone');
    const add = screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement;
    type('Your name', 'Alex');
    type('Their name', 'Sam');
    type('A starting passcode for them', 'too-short');
    type(/^Your own passcode/, 'my-passcode');
    fireEvent.click(add);
    expect((await screen.findByRole('alert')).textContent).toMatch(/at least 12 characters/);
    expect(sent('POST /people')).toEqual([]);
    type('A starting passcode for them', 'long-enough-passcode');
    fireEvent.click(add);

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const sheet = await screen.findByRole('dialog', { name: 'Sam is added' });
    expect(sent('POST /people')[0][1]).toEqual({
      name: 'Sam',
      starting_passcode: 'long-enough-passcode',
      owner_name: 'Alex',
      passcode: 'my-passcode',
    });
    expect(within(sheet).getByText('long-enough-passcode')).toBeTruthy();
    expect(within(sheet).getByText('Has anyone else used your passcode?')).toBeTruthy();
    // Every device but this one.
    await within(sheet).findByText('Other iPhone');
    expect(within(sheet).queryByText('iPhone')).toBeNull();
    fireEvent.click(within(sheet).getByRole('button', { name: /^Remove/ }));
    await waitFor(() => expect(sent('DELETE /passkeys/other')).toHaveLength(1));
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Turn them off there' }));
    await waitFor(() => expect(sent('POST /push/unsubscribe')[0][1]).toEqual({ endpoint: 'https://push/other' }));
  });

  test('a wrong passcode keeps what you typed, and the second person needs no name of yours', async () => {
    answers = {
      'GET /people': () => [row(1, 'Alex', 'owner'), row(2, 'Sam', 'member')],
      'POST /people': () => {
        throw new ApiError(401, 'Unauthorized', { passcode: true });
      },
    };
    render(<People />);
    await screen.findByText('Alex (you)');
    press('Add someone');
    expect(screen.queryByLabelText('Your name')).toBeNull();
    type('Their name', 'Kim');
    type('A starting passcode for them', 'long-enough-passcode');
    type(/^Your own passcode/, 'wrong');
    press('Add');
    expect((await screen.findByRole('alert')).textContent).toBe("Your passcode didn't work.");
    expect((screen.getByLabelText('Their name') as HTMLInputElement).value).toBe('Kim');
  });

  test('a new passcode for someone needs yours, and is shown once', async () => {
    let right = false;
    answers = {
      'GET /people': () => [row(1, 'Alex', 'owner'), row(2, 'Sam', 'member')],
      'POST /people/2/passcode': () => {
        if (!right) throw new ApiError(401, 'Unauthorized', { passcode: true });
        return { changed: true };
      },
    };
    render(<People />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set passcode for Sam' }));
    type('New passcode', 'too-short');
    type(/^Your own passcode/, 'my-passcode');
    press('Set passcode');
    expect((await screen.findByRole('alert')).textContent).toMatch(/at least 12 characters/);
    expect(sent('POST /people/2/passcode')).toEqual([]);
    type('New passcode', 'long-enough-passcode');
    press('Set passcode');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe("Your passcode didn't work."));
    right = true;
    press('Set passcode');
    const sheet = await screen.findByRole('dialog', { name: 'Sam has a new passcode' });
    expect(within(sheet).getByText('long-enough-passcode')).toBeTruthy();
    expect(document.activeElement).toBe(sheet);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('status').textContent).toBe('Sam has a new passcode.');
    expect(sent('POST /people/2/passcode')[1][1]).toEqual({
      new_passcode: 'long-enough-passcode',
      passcode: 'my-passcode',
    });
  });

  test('removing someone asks first', async () => {
    let people = [row(1, 'Alex', 'owner'), row(2, 'Sam', 'member')];
    answers = {
      'GET /people': () => people,
      'DELETE /people/2': () => {
        people = people.slice(0, 1);
        return { removed: 2 };
      },
    };
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const onChanged = vi.fn();
    render(<People onChanged={onChanged} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Sam' }));
    expect(sent('DELETE /people/2')).toEqual([]);
    press('Remove Sam');
    await screen.findByText('Sam is removed.');
    expect(confirm.mock.calls[0][0]).toMatch(/signed out everywhere/);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Sam')).toBeNull();
  });
});

describe('what a member sees', () => {
  test('People says whose it is, and an error only the owner can fix says so', () => {
    render(
      <PersonContext value={SAM}>
        <People />
        <ErrorNote error={new Error('Plaid keys are missing. Add them in Settings > Keys and services.')} />
      </PersonContext>,
    );
    expect(screen.getByText(/Only the person who runs this app can see or change this/)).toBeTruthy();
    expect(sent('GET /people')).toEqual([]);
    expect(screen.getByRole('alert').textContent).toMatch(/Only the person who runs this app can open that/);
  });

  test("Ask shows nobody else's questions", async () => {
    sessionStorage.setItem('budget.ask.Alex', JSON.stringify([{ role: 'user', content: 'A gift for Sam?' }]));
    answers['GET /ask'] = () => ({ enabled: true });
    Element.prototype.scrollIntoView = vi.fn();
    const ask = (person: typeof SAM | typeof ALEX | null) => (
      <PersonContext value={person}>
        <Ask />
      </PersonContext>
    );
    const { rerender } = render(ask(ALEX));
    await screen.findByText('A gift for Sam?');
    rerender(ask(null));
    expect(screen.queryByText('A gift for Sam?')).toBeNull();
    rerender(ask(SAM));
    await screen.findByLabelText('Your question');
    expect(screen.queryByText('A gift for Sam?')).toBeNull();
  });

  test('Settings has their passcode, and nothing only the owner can use', async () => {
    render(<Settings onSignOut={() => {}} info={{ person: SAM }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Your passcode' }));
    for (const name of [/People/, /Keys and services/, /Setup steps/])
      expect(screen.queryByRole('link', { name })).toBeNull();
    for (const name of [/Backups/, /Recent problems/]) expect(screen.queryByRole('button', { name })).toBeNull();
    for (const path of ['/backup', '/problems', '/people', '/config']) expect(sent(`GET ${path}`)).toEqual([]);

    const card = screen.getByRole('button', { name: 'Your passcode' }).closest('section')!;
    const change = (current: string, next: string, again: string) => {
      type('Current passcode', current);
      type(/^New passcode \(/, next);
      type('New passcode again', again);
      fireEvent.click(within(card).getByRole('button', { name: 'Save' }));
    };
    change('starting-passcode', 'a-brand-new-one', 'a-brand-new-two');
    expect((await within(card).findByRole('alert')).textContent).toMatch(/aren't the same/);
    expect(sent('PUT /passcode')).toEqual([]);
    change('starting-passcode', 'a-brand-new-one', 'a-brand-new-one');
    await within(card).findByText(/Your passcode is changed/);
    expect(sent('PUT /passcode')[0][1]).toEqual({ passcode: 'starting-passcode', new_passcode: 'a-brand-new-one' });
  });

  test('the owner has People, and no passcode card', async () => {
    render(<Settings onSignOut={() => {}} info={{ person: ALEX }} />);
    expect(await screen.findByRole('link', { name: /People/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Your passcode' })).toBeNull();
    cleanup();
    render(<Settings onSignOut={() => {}} info={{ person: ALEX, demo: true }} />);
    await screen.findByRole('button', { name: /Backups/ });
    expect(screen.queryByRole('link', { name: /People/ })).toBeNull();
  });

  test('Keys and services says whose it is, and asks the server for nothing', () => {
    render(
      <PersonContext value={SAM}>
        <Services />
      </PersonContext>,
    );
    expect(screen.getByText(/Only the person who runs this app/)).toBeTruthy();
    for (const path of ['/config', '/backup']) expect(sent(`GET ${path}`)).toEqual([]);
  });

  test('Manage accounts can link a bank, but not unlink one or link SimpleFIN', async () => {
    answers = {
      'GET /items': () => [
        { item_id: 'bank', institution_name: 'My Bank', kind: 'bank', accounts: [], last_synced_at: null },
      ],
      'GET /manual-accounts': () => ({ accounts: [], types: [] }),
      'GET /simplefin': () => ({ kinds: [], held_accounts: [] }),
    };
    render(
      <PersonContext value={SAM}>
        <AccountSetup navigate={() => {}} params={new URLSearchParams()} />
      </PersonContext>,
    );
    await screen.findByText('My Bank');
    expect(screen.getByRole('button', { name: 'Link a bank or card' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Unlink' })).toBeNull();
    expect(screen.queryByRole('button', { name: /SimpleFIN/ })).toBeNull();
  });
});
