import { useState } from 'react';
import type { PointerEvent, ReactNode } from 'react';

// A small line chart in SVG. Tap or drag to read a value.
export function LineChart({
  points,
  height = 140,
  format = (v) => v,
  label,
  markers = [],
  zeroLine = false,
  target = null,
  targetLabel,
  defaultIndex = null,
}: {
  points: { y: number; label: string }[];
  height?: number;
  format?: (value: number) => ReactNode;
  label?: string;
  markers?: { index: number }[];
  zeroLine?: boolean;
  target?: number | null;
  targetLabel?: string;
  defaultIndex?: number | null;
}) {
  // A kept tap belongs to the data it was made on; new data (another range) drops it.
  const [tap, setTap] = useState<{ index: number; dataKey: string } | null>(null);
  if (!points?.length) return null;
  const dataKey = `${points.length}|${points[0].label}|${points[points.length - 1].label}`;
  const active = tap?.dataKey === dataKey ? tap.index : null;
  const width = 340;
  const pad = { top: 8, bottom: 8 };
  const ys = points.map((p) => p.y);
  let min = Math.min(...ys),
    max = Math.max(...ys);
  if (zeroLine) {
    min = Math.min(min, 0);
    max = Math.max(max, 0);
  }
  if (target != null) {
    min = Math.min(min, target);
    max = Math.max(max, target);
  }
  if (max === min) {
    max += 1;
    min -= 1;
  }
  const x = (i: number) => (points.length === 1 ? width / 2 : (i / (points.length - 1)) * width);
  const y = (v: number) => pad.top + (1 - (v - min) / (max - min)) * (height - pad.top - pad.bottom);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join('');
  const area = `${line}L${width},${height}L0,${height}Z`;
  const shown = active ?? (defaultIndex != null && points[defaultIndex] ? defaultIndex : points.length - 1);

  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = (e.clientX - rect.left) / rect.width;
    setTap({ index: Math.max(0, Math.min(points.length - 1, Math.round(rel * (points.length - 1)))), dataKey });
  };

  return (
    <figure className="chart">
      <figcaption className="chart-readout">
        <strong>{format(points[shown].y)}</strong>
        <span className="muted small">{points[shown].label}</span>
      </figcaption>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={label}
        onPointerDown={pick}
        onPointerMove={(e) => e.buttons && pick(e)}
        // A finger lifting off counts as leaving; keep what it picked until the next tap.
        onPointerLeave={(e) => e.pointerType === 'mouse' && setTap(null)}
      >
        <path d={area} className="chart-area" />
        {zeroLine && min < 0 && <line x1="0" x2={width} y1={y(0)} y2={y(0)} className="chart-zero" />}
        {markers.map((m) => (
          <line key={m.index} x1={x(m.index)} x2={x(m.index)} y1="0" y2={height} className="chart-marker" />
        ))}
        {target != null && (
          <line
            x1="0"
            x2={width}
            y1={y(target)}
            y2={y(target)}
            className="chart-target"
            vectorEffect="non-scaling-stroke"
          >
            {targetLabel && <title>{targetLabel}</title>}
          </line>
        )}
        <path d={line} className="chart-line" vectorEffect="non-scaling-stroke" />
        <line
          x1={x(shown)}
          x2={x(shown)}
          y1="0"
          y2={height}
          className="chart-cursor"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div className="chart-axis muted small">
        <span>{points[0].label}</span>
        <span>{points[points.length - 1].label}</span>
      </div>
    </figure>
  );
}
