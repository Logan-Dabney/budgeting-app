// The line icons in the round alert bubbles (the alerts list and the report's notes), drawn like
// the tab bar's: a 24px grid, a 2px round stroke, no fill. The bubble around them sets the colour.
const SHAPES = {
  pie: 'M20 15.5A8.5 8.5 0 1 1 8.5 4M12 3a9 9 0 0 1 9 9h-9z',
  dollar:
    'M12 3v18M16.5 7.5c-.8-1.3-2.4-2-4.5-2-2.8 0-4.5 1.3-4.5 3.2 0 4.6 9.5 2.3 9.5 6.8 0 1.9-1.9 3.3-4.9 3.3-2.3 0-4-.8-4.8-2.3',
  up: 'M12 20V4m-6 6l6-6 6 6',
  down: 'M12 4v16m-6-6l6 6 6-6',
  warning: 'M12 4v10m0 5v.5',
  repeat: 'M20 12a8 8 0 1 1-2.3-5.7M20 4v4h-4',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3',
  sparkle: 'M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z',
  star: 'M12 3l2.7 5.6 6.1.8-4.5 4.3 1.1 6.1L12 17l-5.4 2.8 1.1-6.1-4.5-4.3 6.1-.8z',
  lock: 'M6 11h12v9H6zM8.5 11V7.5a3.5 3.5 0 0 1 7 0V11',
  dot: 'M14 12a2 2 0 11-4 0 2 2 0 114 0z',
} as const;

export type AlertIconShape = keyof typeof SHAPES;

export function AlertIcon({ shape }: { shape: AlertIconShape }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={SHAPES[shape]} />
    </svg>
  );
}
