'use client';

import { useId, useMemo } from 'react';
import { chartColors } from '@/lib/chart-colors';
import { BACKDROP_VIEWBOX, backdropSegments } from '@/lib/value-backdrop-path';
import { ChartAreaGradient } from './ChartAreaGradient';

interface ValueBackdropProps {
  /** The series in time order; `null` is a point that could not be valued. */
  values: ReadonlyArray<number | null>;
  /** The surface's own test id. */
  testId: string;
}

/**
 * A value history drawn faintly behind a headline figure: the Total Portfolio
 * Value on the Investments page and the Net Worth on the Accounts page, in the
 * Folio and Pebble styles. One drawing for both, so the two pages carry the
 * same line and the same fill. It has no axis and no figure of its own: the
 * chart that plots the same series is where values are read, so this is
 * decoration that hides from assistive technology.
 *
 * The host sets itself `relative isolate` with the backdrop as its first child
 * and its words in a `relative` wrapper after it; in Pebble the host carries
 * `ui-backdrop-host` and the words `ui-backdrop-legible`, which keeps a halo of
 * the block's surface round them where the line runs through
 * (`ui-styles-kit.css`).
 *
 * Fewer than two known values draws nothing: one point is not a history.
 */
export function ValueBackdrop({ values, testId }: ValueBackdropProps) {
  const gradientId = `value-backdrop-${useId().replace(/:/g, '')}`;
  const segments = useMemo(() => backdropSegments(values), [values]);

  if (segments.length === 0) return null;

  return (
    <div
      aria-hidden="true"
      data-testid={testId}
      className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
    >
      <svg
        className="h-full w-full"
        viewBox={`0 0 ${BACKDROP_VIEWBOX} ${BACKDROP_VIEWBOX}`}
        preserveAspectRatio="none"
        focusable="false"
      >
        <defs>
          <ChartAreaGradient id={gradientId} color={chartColors.primary} opacity={0.16} />
        </defs>
        {segments.map((segment) => (
          <g key={segment.line}>
            <path d={segment.area} fill={`url(#${gradientId})`} stroke="none" />
            <path
              d={segment.line}
              fill="none"
              stroke={chartColors.primary}
              strokeOpacity={0.4}
              strokeWidth={1.5}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        ))}
      </svg>
    </div>
  );
}
