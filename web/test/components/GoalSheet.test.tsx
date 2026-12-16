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

  it('deleting a goal asks first and says what is lost', () => {
    const onDelete = vi.fn();
    render(
      <GoalSheet
        goal={{ id: 1, name: 'Japan trip', target_amount: 3000, saved_amount: 800, target_date: null }}
        onClose={() => {}}
        onSave={async () => {}}
        onDelete={onDelete}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete goal' }));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByText(/Delete Japan trip and its \$800 saved\?/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.queryByText(/Delete Japan trip/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delete goal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete it' }));
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it('Keep it is a full-size secondary button, not a small link', () => {
    render(
      <GoalSheet
        goal={{ id: 1, name: 'Japan trip', target_amount: 3000, saved_amount: 800, target_date: null }}
        onClose={() => {}}
        onSave={async () => {}}
        onDelete={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete goal' }));
    expect(screen.getByRole('button', { name: 'Keep it' }).className).toBe('secondary');
  });
});
