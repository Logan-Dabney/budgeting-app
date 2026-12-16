import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GoalSheet } from '../../src/components/GoalSheet.tsx';

afterEach(cleanup);

describe('GoalSheet', () => {
  it('saves once and stays open when Done is tapped twice during a save that fails', async () => {
    const onClose = vi.fn();
    let finish: () => void = () => {};
    const onSave = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          // The screen's run() catches the failure and shows it, so the save itself resolves.
          finish = resolve;
        }),
    );
    const { rerender } = render(<GoalSheet goal={{ name: 'Trip' }} onClose={onClose} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText('Target'), { target: { value: '2000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onSave).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
    rerender(
      <GoalSheet goal={{ name: 'Trip' }} onClose={onClose} onSave={onSave} error={new Error('Request failed (500)')} />,
    );
    await act(async () => finish());
    expect(screen.getByRole('alert').textContent).toBe('Request failed (500)');
    expect(onClose).not.toHaveBeenCalled();
  });
});
