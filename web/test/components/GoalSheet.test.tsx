import { test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { GoalSheet } from '../../src/components/GoalSheet.tsx';

afterEach(cleanup);

test('deleting a goal asks first and says what is lost', () => {
  const onDelete = vi.fn();
  render(
    <GoalSheet
      goal={{ id: 1, name: 'Japan trip', target_amount: 3000, saved_amount: 800, target_date: null }}
      onClose={() => {}}
      onSave={() => {}}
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

test('Keep it is a full-size secondary button, not a small link', () => {
  render(
    <GoalSheet
      goal={{ id: 1, name: 'Japan trip', target_amount: 3000, saved_amount: 800, target_date: null }}
      onClose={() => {}}
      onSave={() => {}}
      onDelete={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Delete goal' }));
  expect(screen.getByRole('button', { name: 'Keep it' }).className).toBe('secondary');
});
