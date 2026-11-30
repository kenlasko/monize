/**
 * The shape of a value backdrop (`ValueBackdrop`: the Investments page's Total
 * Portfolio Value, the Accounts page's Net Worth), drawn into a 100 x 100
 * `viewBox` that the SVG stretches over the whole headline block
 * (`preserveAspectRatio="none"`).
 *
 * A `null` value is a point the server could not price or convert. It breaks
 * the line, as it does on the charts that read the same series, so a missing
 * price or rate never draws as a dip; each unbroken run is its own segment. A
 * run of a single point has no line to draw and is left out.
 */

/** The viewBox's side. */
export const BACKDROP_VIEWBOX = 100;

/**
 * Head room above the highest point, in viewBox units, so the line stays
 * clear of the block's top edge and the label set along it.
 */
const TOP_INSET = 12;

export interface BackdropSegment {
  /** The line along the run's values. */
  line: string;
  /** The line closed down to the block's bottom edge, for the fill under it. */
  area: string;
}

function coord(n: number): string {
  // Two decimals in a 100-unit box are well under a pixel on any screen.
  return String(Math.round(n * 100) / 100);
}

/**
 * The segments of the backdrop for a series of values in time order, scaled to
 * the range of the known values. Fewer than two known values draws nothing:
 * one point is not a history.
 */
export function backdropSegments(values: ReadonlyArray<number | null>): BackdropSegment[] {
  const known = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (known.length < 2 || values.length < 2) return [];

  const min = Math.min(...known);
  const max = Math.max(...known);
  const span = max - min;
  const plotHeight = BACKDROP_VIEWBOX - TOP_INSET;
  const x = (index: number) => (index / (values.length - 1)) * BACKDROP_VIEWBOX;
  // A flat history sits at mid-height rather than on the floor or the ceiling.
  const y = (value: number) =>
    span === 0
      ? TOP_INSET + plotHeight / 2
      : TOP_INSET + (1 - (value - min) / span) * plotHeight;

  const runs: Array<Array<{ x: number; y: number }>> = [];
  let current: Array<{ x: number; y: number }> = [];
  values.forEach((value, index) => {
    if (value === null || !Number.isFinite(value)) {
      if (current.length > 0) runs.push(current);
      current = [];
      return;
    }
    current = [...current, { x: x(index), y: y(value) }];
  });
  if (current.length > 0) runs.push(current);

  return runs
    .filter((run) => run.length >= 2)
    .map((run) => {
      const line = run
        .map((p, i) => `${i === 0 ? 'M' : 'L'}${coord(p.x)},${coord(p.y)}`)
        .join(' ');
      const first = run[0];
      const last = run[run.length - 1];
      const bottom = coord(BACKDROP_VIEWBOX);
      return {
        line,
        area: `${line} L${coord(last.x)},${bottom} L${coord(first.x)},${bottom} Z`,
      };
    });
}
