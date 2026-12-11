import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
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
});
