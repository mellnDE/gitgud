import { useState } from 'react';
import type { HeatmapDay } from '../../types/git';

interface Props {
  days: HeatmapDay[];
  selectedDate?: string | null;
  onSelectDate?: (date: string) => void;
  compact?: boolean;
}

function heatLevel(count: number): string {
  if (count <= 0) return 'var(--heat-0)';
  if (count <= 2) return 'var(--heat-1)';
  if (count <= 4) return 'var(--heat-2)';
  if (count <= 7) return 'var(--heat-3)';
  return 'var(--heat-4)';
}

const WEEKDAY_LABELS: Array<{ row: number; label: string }> = [
  { row: 0, label: 'Mon' },
  { row: 2, label: 'Wed' },
  { row: 4, label: 'Fri' },
  { row: 6, label: 'Sun' },
];

export function HeatmapGrid({ days, selectedDate, onSelectDate, compact }: Props) {
  const [hover, setHover] = useState<{ day: HeatmapDay; x: number; y: number } | null>(null);

  if (days.length === 0) return null;

  const cell = compact ? 10 : 12;
  const gap = compact ? 2 : 3;
  const step = cell + gap;
  const labelOffset = compact ? 0 : 28;
  const topOffset = compact ? 0 : 16;

  const firstDate = new Date(days[0].date + 'T00:00:00');
  const startPad = (firstDate.getDay() + 6) % 7; // Monday = 0
  const weeks = Math.ceil((startPad + days.length) / 7);
  const width = labelOffset + weeks * step;
  const height = topOffset + 7 * step;

  const monthLabels: Array<{ x: number; label: string }> = [];
  let prevMonth = -1;
  let lastLabelX = -100;
  if (!compact) {
    days.forEach((d, idx) => {
      const dt = new Date(d.date + 'T00:00:00');
      const m = dt.getMonth();
      if (m !== prevMonth && (dt.getDate() <= 7 || idx === 0)) {
        const col = Math.floor((startPad + idx) / 7);
        const x = labelOffset + col * step;
        if (x - lastLabelX >= 28) {
          monthLabels.push({
            x,
            label: dt.toLocaleString('en-US', { month: 'short' }),
          });
          lastLabelX = x;
        }
        prevMonth = m;
      }
    });
  }

  return (
    <div style={{ position: 'relative' }}>
      <div className="heatmap-wrap">
        <svg width={width} height={height} role="img" aria-label="Commit activity heatmap">
          {!compact &&
            WEEKDAY_LABELS.map((w) => (
              <text
                key={w.label}
                x={0}
                y={topOffset + w.row * step + cell - 2}
                fill="var(--text-muted)"
                fontSize={9.5}
              >
                {w.label}
              </text>
            ))}
          {!compact &&
            monthLabels.map((ml, i) => (
              <text
                key={`${ml.label}-${i}`}
                x={ml.x}
                y={10}
                fill="var(--text-muted)"
                fontSize={10}
              >
                {ml.label}
              </text>
            ))}
          {days.map((day, idx) => {
            const slot = startPad + idx;
            const col = Math.floor(slot / 7);
            const row = slot % 7;
            const x = labelOffset + col * step;
            const y = topOffset + row * step;
            const isSelected = selectedDate === day.date;
            return (
              <rect
                key={day.date}
                x={x}
                y={y}
                width={cell}
                height={cell}
                rx={2}
                fill={heatLevel(day.count)}
                stroke={isSelected ? 'var(--accent)' : 'transparent'}
                strokeWidth={isSelected ? 1.75 : 0}
                style={{ cursor: onSelectDate ? 'pointer' : 'default' }}
                onClick={() => onSelectDate?.(day.date)}
                onMouseEnter={() => setHover({ day, x, y })}
                onMouseLeave={() => setHover(null)}
              />
            );
          })}
        </svg>
      </div>
      {hover && (
        <div
          style={{
            position: 'absolute',
            left: Math.min(Math.max(0, hover.x), Math.max(0, width - 210)),
            top: Math.max(0, hover.y - 34),
            padding: '4px 8px',
            borderRadius: 6,
            background: 'var(--bg-active)',
            border: '1px solid var(--border-strong)',
            boxShadow: 'var(--shadow-sm)',
            fontSize: 11,
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
            zIndex: 20,
          }}
        >
          <strong>{hover.day.count}</strong> commit{hover.day.count === 1 ? '' : 's'} on{' '}
          <span className="mono">{hover.day.date}</span>
          {hover.day.repos.length > 0 && (
            <span className="muted"> · {hover.day.repos.join(', ')}</span>
          )}
        </div>
      )}
    </div>
  );
}
