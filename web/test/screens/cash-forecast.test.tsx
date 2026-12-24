// Insights > Overview's cash card: its chart goes through the low it warns about.
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import Insights from '../../src/screens/Insights.tsx';

vi.mock('../../src/api/client.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/api/client.ts')>()),
  api: vi.fn((path: string) =>
    path === '/forecast'
      ? Promise.resolve({
          accounts: ['Checking'],
          start_balance: 3100,
          payday: { date: '2027-01-01', name: 'Acme', amount: 2600 },
          end_date: '2027-01-01',
          daily_spend: 25,
          bills_total: 1650,
          events: [],
          points: [
            { date: '2026-12-31', low: 3075, balance: 3075 },
            { date: '2027-01-01', low: 1400, balance: 4000 },
          ],
          low: { date: '2027-01-01', balance: 1400 },
          end_balance: 4000,
        })
      : new Promise(() => {}),
  ),
}));
afterEach(cleanup);

test('payday is drawn before its pay and after it', async () => {
  render(<Insights params={new URLSearchParams()} navigate={() => {}} />);
  const svg = await screen.findByRole('img', { name: 'Projected checking balance' });
  svg.getBoundingClientRect = () => ({ left: 0, width: 100, top: 0, height: 50 }) as DOMRect;
  const readout = () => svg.closest('figure')!.querySelector('figcaption')!.textContent;
  expect(readout()).toContain('$3,075');
  fireEvent.pointerDown(svg, { clientX: 50, pointerType: 'touch' });
  expect(readout()).toContain('$1,400');
  expect(readout()).toContain('before pay');
  fireEvent.pointerDown(svg, { clientX: 100, pointerType: 'touch' });
  expect(readout()).toContain('$4,000');
  expect(readout()).toContain('after pay');
});
