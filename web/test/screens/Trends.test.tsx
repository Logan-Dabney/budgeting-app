// Trends (issue #151 finding 25): a phone can't show a `title` tooltip, so each month's total
// spending is read by picking its bar (a radio button), as in LineChart.
import { test, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import Trends from '../../src/screens/Trends.tsx';

// 6M answers three months; 12M two more before them.
vi.mock('../../src/api/client.ts', () => ({
  api: vi.fn(async (path: string) => {
    const twelve = path.includes('months=12');
    return {
      months: [...(twelve ? ['2026-08', '2026-09'] : []), '2026-10', '2026-11', '2026-12'],
      totals: [...(twelve ? [700, 800] : []), 1200, 950, 300],
      last_month: '2026-11',
      last_month_from_funds: 90,
      so_far: { total: 300, last_total: 400, from_funds: 130 },
      categories: twelve
        ? []
        : [{ id: 7, name: 'Groceries', series: [410, 380, 120], last_month: 380, usual: 400, change_pct: -7 }],
      callouts: [],
    };
  }),
}));

afterEach(cleanup);

const readout = () => document.querySelector('.chart-readout')?.textContent;
const bar = (name: string) => screen.getByRole('radio', { name });
const checked = () => screen.getAllByRole('radio').filter((r) => r.getAttribute('aria-checked') === 'true');

test('the readout starts on last month, and a tapped bar shows its month and amount', async () => {
  render(<Trends navigate={() => {}} />);
  const october = await screen.findByRole('radio', { name: 'October 2026: $1,200' });
  expect(screen.getByRole('radiogroup', { name: 'Spending by month' })).toBeTruthy();
  expect(readout()).toBe('$950November 2026');
  expect(checked()).toEqual([bar('November 2026: $950')]);

  fireEvent.click(october);
  expect(readout()).toBe('$1,200October 2026');
  expect(checked()).toEqual([october]);

  // This month isn't over, and says so.
  fireEvent.click(bar('December 2026 so far: $300'));
  expect(readout()).toBe('$300December 2026 so far');
});

test('only the picked bar is a tab stop, and arrows, Home and End move the pick and the focus', async () => {
  render(<Trends navigate={() => {}} />);
  const november = await screen.findByRole('radio', { name: 'November 2026: $950' });
  const october = bar('October 2026: $1,200');
  const december = bar('December 2026 so far: $300');
  expect([october, november, december].map((b) => b.tabIndex)).toEqual([-1, 0, -1]);

  // Focus alone doesn't pick.
  fireEvent.focus(october);
  expect(readout()).toBe('$950November 2026');

  november.focus();
  fireEvent.keyDown(november, { key: 'ArrowLeft' });
  expect(readout()).toBe('$1,200October 2026');
  expect(document.activeElement).toBe(october);
  expect([october, november, december].map((b) => b.tabIndex)).toEqual([0, -1, -1]);

  // Wraps round from the first bar to the last.
  fireEvent.keyDown(october, { key: 'ArrowLeft' });
  expect(document.activeElement).toBe(december);
  fireEvent.keyDown(december, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(october);

  fireEvent.keyDown(october, { key: 'End' });
  expect(readout()).toBe('$300December 2026 so far');
  expect(document.activeElement).toBe(december);
  fireEvent.keyDown(december, { key: 'Home' });
  expect(readout()).toBe('$1,200October 2026');
  expect(document.activeElement).toBe(october);
  expect(checked()).toEqual([october]);
});

test('switching 6M and 12M keeps a picked month that is still shown, else goes back to last month', async () => {
  render(<Trends navigate={() => {}} />);
  fireEvent.click(await screen.findByRole('radio', { name: 'October 2026: $1,200' }));

  fireEvent.click(screen.getByRole('button', { name: '12M' }));
  const august = await screen.findByRole('radio', { name: 'August 2026: $700' });
  expect(readout()).toBe('$1,200October 2026');

  fireEvent.click(august);
  expect(readout()).toBe('$700August 2026');

  // August isn't in 6M.
  fireEvent.click(screen.getByRole('button', { name: '6M' }));
  await screen.findByText('$950');
  expect(screen.queryByRole('radio', { name: 'August 2026: $700' })).toBeNull();
  expect(readout()).toBe('$950November 2026');
  expect(checked()).toEqual([bar('November 2026: $950')]);
});

test('what sinking funds paid is named beside each month', async () => {
  render(<Trends navigate={() => {}} />);
  await screen.findByText(
    /November 2026: \$950 \(\$90 of it from sinking funds\)\. This month so far: \$300 \(\$130 of it from sinking funds\), vs \$400/,
  );
});

test("tapping a category's bar opens that month's transactions, and its row the category's", async () => {
  const navigate = vi.fn();
  render(<Trends navigate={navigate} />);
  const bars = within(await screen.findByRole('group', { name: 'Groceries by month' }));
  fireEvent.click(bars.getByRole('button', { name: 'Groceries, October 2026: $410' }));
  expect(navigate).toHaveBeenLastCalledWith('activity', { category_id: 7, month: '2026-10' });
  bars.getByRole('button', { name: 'Groceries, December 2026 so far: $120' });
  fireEvent.click(screen.getByRole('button', { name: /Usually about \$400/ }));
  expect(navigate).toHaveBeenLastCalledWith('activity', { category_id: 7 });
});

test('coming back to Trends shows the months you had picked', async () => {
  const { unmount } = render(<Trends navigate={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '12M' }));
  unmount();
  render(<Trends navigate={() => {}} />);
  await screen.findByRole('radio', { name: 'August 2026: $700' });
  fireEvent.click(screen.getByRole('button', { name: '6M' }));
});
