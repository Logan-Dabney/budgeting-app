import { test, expect, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import { LineChart } from '../../src/components/LineChart.tsx';

afterEach(cleanup);

const series = (n: number) => Array.from({ length: n }, (_, i) => ({ y: i * 10, label: `Day ${i}` }));
const readout = (c: HTMLElement) => c.querySelector('.chart-readout strong')?.textContent;

test('a tap keeps its value after the finger lifts', () => {
  const { container } = render(<LineChart points={series(11)} format={(v) => `$${v}`} defaultIndex={0} />);
  const svg = container.querySelector('svg')!;
  svg.getBoundingClientRect = () => ({ left: 0, width: 100, top: 0, height: 50 }) as DOMRect;
  fireEvent.pointerDown(svg, { clientX: 50, pointerType: 'touch' });
  expect(readout(container)).toBe('$50');
  fireEvent.pointerLeave(svg, { pointerType: 'touch' });
  expect(readout(container)).toBe('$50');
  fireEvent.pointerLeave(svg, { pointerType: 'mouse' });
  expect(readout(container)).toBe('$0');
});

test('a kept tap past the end of shorter data falls back instead of crashing', () => {
  const { container, rerender } = render(<LineChart points={series(180)} format={(v) => `$${v}`} />);
  const svg = container.querySelector('svg')!;
  svg.getBoundingClientRect = () => ({ left: 0, width: 100, top: 0, height: 50 }) as DOMRect;
  fireEvent.pointerDown(svg, { clientX: 99, pointerType: 'touch' });
  rerender(<LineChart points={series(30)} format={(v) => `$${v}`} />);
  expect(readout(container)).toBe('$290');
});

test('a kept tap is dropped when the data changes, even to the same length', () => {
  const dated = (n: number, month: string) =>
    Array.from({ length: n }, (_, i) => ({ y: i * 10, label: `${month} ${i}` }));
  const { container, rerender } = render(<LineChart points={dated(11, 'Jan')} format={(v) => `$${v}`} />);
  const svg = container.querySelector('svg')!;
  svg.getBoundingClientRect = () => ({ left: 0, width: 100, top: 0, height: 50 }) as DOMRect;
  fireEvent.pointerDown(svg, { clientX: 50, pointerType: 'touch' });
  expect(readout(container)).toBe('$50');
  rerender(<LineChart points={dated(11, 'Feb')} format={(v) => `$${v}`} />);
  expect(readout(container)).toBe('$100');
  // The same data again keeps the tap.
  fireEvent.pointerDown(svg, { clientX: 50, pointerType: 'touch' });
  rerender(<LineChart points={dated(11, 'Feb')} format={(v) => `$${v}`} />);
  expect(readout(container)).toBe('$50');
});
