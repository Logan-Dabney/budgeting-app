import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Sheet } from '../../src/components/Sheet.tsx';

afterEach(cleanup);

// A sheet with one form, like the budget and goal sheets.
function FormSheet({
  onClose,
  onSave,
  disabled = false,
  fails = false,
}: {
  onClose: () => void;
  onSave: (v: string) => void;
  disabled?: boolean;
  fails?: boolean;
}) {
  const [amount, setAmount] = useState('100');
  const [failed, setFailed] = useState(false);
  return (
    <Sheet title="Groceries" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave(amount);
          setFailed(fails);
        }}
      >
        <label htmlFor="amount">Monthly budget</label>
        <input id="amount" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <button type="button" onClick={() => setAmount('455')}>
          Use my average
        </button>
        {failed && <p role="alert">Request failed (500)</p>}
        <button disabled={disabled}>Save</button>
      </form>
    </Sheet>
  );
}

// A sheet whose save takes a while and fails, with Save disabled while it runs, like the fund and
// budget sheets.
function SlowSheet({ onClose, onSave }: { onClose: () => void; onSave: () => Promise<void> }) {
  const [amount, setAmount] = useState('100');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  return (
    <Sheet title="Groceries" onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setSaving(true);
          setError(null);
          try {
            await onSave();
          } catch (err) {
            setError(err as Error);
          } finally {
            setSaving(false);
          }
        }}
      >
        <label htmlFor="amount">Monthly budget</label>
        <input id="amount" value={amount} onChange={(e) => setAmount(e.target.value)} />
        {error && <p role="alert">{error.message}</p>}
        <button disabled={saving || amount === ''}>Save</button>
      </form>
    </Sheet>
  );
}

// A form that saves and stays open, then shows more: like the tax sheet's "Use the app's number"
// and a box that is ticked once the server says how many it would move.
function SavesAndStays({ onSave, label }: { onSave: (v: string) => void; label: string }) {
  const [text, setText] = useState('');
  const [saved, setSaved] = useState(false);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave(text);
        setSaved(true);
      }}
    >
      <label htmlFor={label}>{label}</label>
      <input id={label} value={text} onChange={(e) => setText(e.target.value)} />
      <button>Save {label}</button>
      {saved && (
        <button type="button" onClick={() => setText('')}>
          Use the app's number
        </button>
      )}
    </form>
  );
}

// A form that fails to save, with its error inside it.
function FailsToSave({ onSave }: { onSave: (v: string) => void }) {
  const [text, setText] = useState('');
  const [failed, setFailed] = useState(false);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave(text);
        setFailed(true);
      }}
    >
      <label htmlFor="note">Note</label>
      <input id="note" value={text} onChange={(e) => setText(e.target.value)} />
      {failed && <p role="alert">Request failed (500)</p>}
      <button>Save note</button>
    </form>
  );
}

// A sheet whose form gets a box later, already ticked, the way the transaction sheet's "Move the 3
// past ones too" appears once the rule preview comes back.
function LateBoxSheet({
  onClose,
  onSave,
  others,
  extra,
}: {
  onClose: () => void;
  onSave: (v: { remember: boolean; past: boolean }) => void;
  others: number | null;
  extra?: ReactNode;
}) {
  const [remember, setRemember] = useState(true);
  const [past, setPast] = useState(true);
  return (
    <Sheet title="Kroger" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ remember, past });
        }}
      >
        <label className="check">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          Always put Kroger here
        </label>
        {remember && others != null && others > 0 && (
          <label className="check">
            <input type="checkbox" checked={past} onChange={(e) => setPast(e.target.checked)} />
            Move the {others} past ones too
          </label>
        )}
        {extra}
        <button>Save</button>
      </form>
    </Sheet>
  );
}

// A part of a form that adds a field on its own, without the sheet drawing again.
function AddsAField() {
  const [shown, setShown] = useState(false);
  const [note, setNote] = useState('');
  return shown ? (
    <input aria-label="Extra note" value={note} onChange={(e) => setNote(e.target.value)} />
  ) : (
    <button type="button" onClick={() => setShown(true)}>
      Add a note
    </button>
  );
}

// A part of a form that can add a field and take it away again.
function TogglesAField() {
  const [shown, setShown] = useState(false);
  return (
    <>
      {shown && <input aria-label="Extra note" defaultValue="" />}
      <button type="button" onClick={() => setShown((s) => !s)}>
        {shown ? 'Remove the note' : 'Add a note'}
      </button>
    </>
  );
}

// A form with split parts, each with its own field and a button to remove it.
function SplitParts({ onSave }: { onSave: (parts: string[]) => void }) {
  const [parts, setParts] = useState(['30', '70']);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave(parts);
      }}
    >
      {parts.map((p, i) => (
        <div key={i}>
          <input aria-label={`Part ${i + 1}`} value={p} onChange={() => {}} />
          <button type="button" onClick={() => setParts(parts.filter((_, j) => j !== i))}>
            Remove part {i + 1}
          </button>
        </div>
      ))}
      <button>Save</button>
    </form>
  );
}

const done = () => fireEvent.click(screen.getByRole('button', { name: 'Done' }));
const backdrop = () => fireEvent.click(screen.getByRole('dialog').parentElement!);

describe('Sheet', () => {
  it('closes on Done when nothing changed', () => {
    const onClose = vi.fn();
    const onSave = vi.fn();
    render(<FormSheet onClose={onClose} onSave={onSave} />);
    done();
    expect(onClose).toHaveBeenCalledOnce();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('saves what you typed when you tap Done', () => {
    const onClose = vi.fn();
    const onSave = vi.fn();
    render(<FormSheet onClose={onClose} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText('Monthly budget'), { target: { value: '450' } });
    done();
    expect(onSave).toHaveBeenCalledWith('450');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('asks before a tap outside throws changes away', () => {
    const onClose = vi.fn();
    render(<FormSheet onClose={onClose} onSave={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Monthly budget'), { target: { value: '450' } });
    backdrop();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe('Discard changes?');
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect((screen.getByLabelText('Monthly budget') as HTMLInputElement).value).toBe('450');
    backdrop();
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('asks on Escape too, and closes at once when nothing changed', () => {
    const onClose = vi.fn();
    render(<FormSheet onClose={onClose} onSave={vi.fn()} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
    fireEvent.change(screen.getByLabelText('Monthly budget'), { target: { value: '450' } });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.getByRole('alert').textContent).toBe('Discard changes?');
  });

  it('closes on an Escape pressed the moment it shows', async () => {
    const onClose = vi.fn();
    // Opens after an answer, as the passcode question does, so nothing waits for its effects.
    function OpensLater() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setTimeout(() => setOpen(true))}>Open</button>
          {open && <FormSheet onClose={onClose} onSave={vi.fn()} />}
        </>
      );
    }
    render(<OpensLater />);
    const shows = new Promise<void>((resolve) => {
      const watch = new MutationObserver(() => {
        if (!screen.queryByRole('dialog')) return;
        watch.disconnect();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        resolve();
      });
      watch.observe(document.body, { childList: true, subtree: true });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await shows;
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('asks instead of saving when the form can’t be saved', () => {
    const onClose = vi.fn();
    const onSave = vi.fn();
    render(<FormSheet onClose={onClose} onSave={onSave} disabled />);
    fireEvent.change(screen.getByLabelText('Monthly budget'), { target: { value: '45O' } });
    done();
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe('Discard changes?');
  });

  it('closes after a save that kept the sheet open', () => {
    const onClose = vi.fn();
    render(<FormSheet onClose={onClose} onSave={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Monthly budget'), { target: { value: '450' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    done();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('keeps asking after a save that failed', () => {
    const onClose = vi.fn();
    const onSave = vi.fn();
    render(<FormSheet onClose={onClose} onSave={onSave} fails />);
    fireEvent.change(screen.getByLabelText('Monthly budget'), { target: { value: '450' } });
    done();
    expect(onSave).toHaveBeenCalledOnce();
    expect(screen.getByRole('alert').textContent).toBe('Request failed (500)');
    done();
    expect(onSave).toHaveBeenCalledTimes(2);
    backdrop();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText('Discard changes?')).toBeTruthy();
  });

  it('counts a change made with a button, and not one changed back', () => {
    const onClose = vi.fn();
    const onSave = vi.fn();
    render(<FormSheet onClose={onClose} onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: 'Use my average' }));
    done();
    expect(onSave).toHaveBeenCalledWith('455');
    cleanup();
    render(<FormSheet onClose={onClose} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText('Monthly budget'), { target: { value: '450' } });
    fireEvent.change(screen.getByLabelText('Monthly budget'), { target: { value: '100' } });
    backdrop();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('ignores fields outside a form, which save on their own', () => {
    const onClose = vi.fn();
    render(
      <Sheet title="Tax tag" onClose={onClose}>
        <select aria-label="Tag" defaultValue="none" onChange={() => {}}>
          <option value="none">None</option>
          <option value="charity">Charity</option>
        </select>
      </Sheet>,
    );
    fireEvent.change(screen.getByLabelText('Tag'), { target: { value: 'charity' } });
    backdrop();
    expect(onClose).toHaveBeenCalledOnce();
  });
  it('doesn’t count a field that appears later, even ticked', () => {
    const onClose = vi.fn();
    const onSave = vi.fn();
    const { rerender } = render(<LateBoxSheet onClose={onClose} onSave={onSave} others={null} />);
    rerender(<LateBoxSheet onClose={onClose} onSave={onSave} others={3} />);
    expect(screen.getByLabelText('Move the 3 past ones too')).toBeTruthy();
    done();
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('counts a change to a field that appeared later', async () => {
    const onClose = vi.fn();
    const onSave = vi.fn();
    render(<LateBoxSheet onClose={onClose} onSave={onSave} others={3} extra={<AddsAField />} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a note' }));
    await act(async () => {});
    fireEvent.change(screen.getByLabelText('Extra note'), { target: { value: 'for the party' } });
    done();
    expect(onSave).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes after a save that kept the sheet open and added a button', () => {
    const onClose = vi.fn();
    const onSave = vi.fn();
    render(
      <Sheet title="Property tax" onClose={onClose}>
        <SavesAndStays label="Amount" onSave={onSave} />
      </Sheet>,
    );
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '3200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Amount' }));
    expect(screen.getByRole('button', { name: "Use the app's number" })).toBeTruthy();
    done();
    expect(onSave).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('waits for a save that is still running, then keeps its error', async () => {
    const onClose = vi.fn();
    let fail: (err: Error) => void = () => {};
    const onSave = vi.fn(
      () =>
        new Promise<void>((_, reject) => {
          fail = reject;
        }),
    );
    render(<SlowSheet onClose={onClose} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText('Monthly budget'), { target: { value: '450' } });
    done();
    done();
    backdrop();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onSave).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByText('Discard changes?')).toBeNull();
    await act(async () => fail(new Error('Request failed (500)')));
    expect(screen.getByRole('alert').textContent).toBe('Request failed (500)');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('asks, rather than waiting, when a failed form was changed so it can’t be saved', async () => {
    const onClose = vi.fn();
    const onSave = vi.fn(() => Promise.reject(new Error('Request failed (500)')));
    render(<SlowSheet onClose={onClose} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText('Monthly budget'), { target: { value: '450' } });
    done();
    await act(async () => {});
    fireEvent.change(screen.getByLabelText('Monthly budget'), { target: { value: '' } });
    done();
    expect(onSave).toHaveBeenCalledOnce();
    expect(screen.getByText('Discard changes?')).toBeTruthy();
  });

  it('counts a failed save only in the form that shows the error', () => {
    const onClose = vi.fn();
    const saveNote = vi.fn();
    const saveTax = vi.fn();
    render(
      <Sheet title="Kroger" onClose={onClose}>
        <FailsToSave onSave={saveNote} />
        <SavesAndStays label="Tax" onSave={saveTax} />
      </Sheet>,
    );
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'party' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    fireEvent.change(screen.getByLabelText('Tax'), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Tax' }));
    done();
    expect(saveNote).toHaveBeenCalledTimes(2);
    expect(saveTax).toHaveBeenCalledOnce();
    expect(screen.queryByText('Discard changes?')).toBeNull();
  });

  it('goes back to editing on Escape at the prompt', () => {
    const onClose = vi.fn();
    render(<FormSheet onClose={onClose} onSave={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Monthly budget'), { target: { value: '450' } });
    backdrop();
    expect(screen.getByText('Discard changes?')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText('Discard changes?')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Monthly budget') as HTMLInputElement).value).toBe('450');
  });

  it('counts a field that was removed: remove a field, then Done asks', () => {
    const onClose = vi.fn();
    const onSave = vi.fn();
    render(
      <Sheet title="Kroger" onClose={onClose}>
        <SplitParts onSave={onSave} />
      </Sheet>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove part 2' }));
    expect(screen.queryByLabelText('Part 2')).toBeNull();
    done();
    expect(onSave).toHaveBeenCalledWith(['30']);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('asks before a tap outside throws away a removed field', () => {
    const onClose = vi.fn();
    render(
      <Sheet title="Kroger" onClose={onClose}>
        <SplitParts onSave={vi.fn()} />
      </Sheet>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove part 2' }));
    backdrop();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText('Discard changes?')).toBeTruthy();
  });

  it('doesn’t count a field that appeared later and then went away', async () => {
    const onClose = vi.fn();
    const onSave = vi.fn();
    render(<LateBoxSheet onClose={onClose} onSave={onSave} others={3} extra={<TogglesAField />} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a note' }));
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Remove the note' }));
    expect(screen.queryByLabelText('Extra note')).toBeNull();
    done();
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();
  });
});
