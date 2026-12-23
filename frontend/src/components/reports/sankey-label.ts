/**
 * Fitting a Cash Flow Sankey node's label into the gutter it is drawn in.
 *
 * A label beside the outermost columns sits in the chart's side margin, and
 * SVG text does not wrap or clip to anything but the chart's own edge, so a
 * long category name ran off the card. Each label is cut to the gutter's width
 * with an ellipsis instead; the node's tooltip still names it in full. The
 * amount beside the name is never cut: half a figure reads as another figure.
 */

const ELLIPSIS = '…';

/**
 * A generous average glyph width as a share of the font size, for where no
 * canvas can measure text (the server, the test DOM). Erring wide cuts a label
 * a character early rather than letting it run past the edge.
 */
const FALLBACK_GLYPH_WIDTH = 0.62;

export type TextMeasure = (text: string, fontSize: number, fontWeight?: number) => number;

/** Width of `text` at `fontSize`, estimated from its length. */
export const estimateTextWidth: TextMeasure = (text, fontSize) =>
  Array.from(text).length * fontSize * FALLBACK_GLYPH_WIDTH;

let canvasContext: OffscreenCanvasRenderingContext2D | null | undefined;

/**
 * Width of `text` at `fontSize` in the page's own font, measured on an
 * offscreen canvas where the browser has one, estimated otherwise. The app
 * draws tabular digits and a canvas measures proportional ones, so every digit
 * is measured as a zero: a run of ones otherwise reads narrower than it draws.
 */
export const measureTextWidth: TextMeasure = (text, fontSize, fontWeight = 400) => {
  if (canvasContext === undefined) {
    canvasContext =
      typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(1, 1).getContext('2d');
  }
  if (!canvasContext || typeof document === 'undefined') return estimateTextWidth(text, fontSize);
  const family = getComputedStyle(document.body).fontFamily || 'sans-serif';
  canvasContext.font = `${fontWeight} ${fontSize}px ${family}`;
  return canvasContext.measureText(text.replace(/\d/g, '0')).width;
};

/**
 * `text` as it fits in `maxWidth` pixels at `fontSize`: whole when it fits,
 * otherwise the longest prefix that fits with an ellipsis after it, and an
 * empty string where not even the ellipsis does.
 */
export function fitSankeyLabel(
  text: string,
  maxWidth: number,
  fontSize: number,
  measure: TextMeasure = measureTextWidth,
): string {
  if (measure(text, fontSize) <= maxWidth) return text;
  if (measure(ELLIPSIS, fontSize) > maxWidth) return '';
  const chars = Array.from(text);
  // The longest prefix that fits, by bisection over its length.
  let low = 0;
  let high = chars.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const candidate = `${chars.slice(0, mid).join('').trimEnd()}${ELLIPSIS}`;
    if (measure(candidate, fontSize) <= maxWidth) low = mid;
    else high = mid - 1;
  }
  return `${chars.slice(0, low).join('').trimEnd()}${ELLIPSIS}`;
}

/** Between a node's name and its amount; non-breaking so SVG keeps it. */
export const LABEL_SPACE = '\u00a0';

/** The weight an amount is drawn at. */
export const AMOUNT_WEIGHT = 600;

/** Space kept between a node and its label, and past the label's far end. */
export const LABEL_GAP = 6;

/** Width of a node's bar. */
export const NODE_WIDTH = 12;

/** The most of the chart's width one side's labels may take. */
const MAX_GUTTER_SHARE = 0.28;

/** The same where a middle column needs room for labels of its own. */
const MAX_GUTTER_SHARE_WITH_MIDDLE = 0.2;

/** The least a middle label's name is given beside its amount, in font sizes. */
const MIN_MIDDLE_NAME = 5;

/** The steps from the sources to the subcategories: hub, category, subcategory. */
const STEPS_WITH_MIDDLE = 3;

export interface SankeyNodeLabel {
  name: string;
  amount: string;
}

const amountWidth = (amount: string, fontSize: number, measure: TextMeasure): number =>
  measure(LABEL_SPACE, fontSize) + measure(amount, fontSize, AMOUNT_WEIGHT);

/**
 * A node's name and amount as they fit side by side in `maxWidth` pixels. The
 * amount is never cut and the name gives way to it; `null` where no part of the
 * name is left, since a figure with no name beside it says nothing.
 */
export function fitSankeyNodeLabel(
  name: string,
  amount: string,
  maxWidth: number,
  fontSize: number,
  measure: TextMeasure = measureTextWidth,
): SankeyNodeLabel | null {
  const fitted = fitSankeyLabel(name, maxWidth - amountWidth(amount, fontSize, measure), fontSize, measure);
  return fitted === '' || fitted === ELLIPSIS ? null : { name: fitted, amount };
}

/**
 * The side margin that holds these labels whole, up to its share of the chart:
 * a wide chart cuts no name, and a narrow one keeps room to draw its flows.
 * `chartWidth` is 0 until the chart has been measured. `hasMiddle` is true when
 * a column between the hub and the last one carries labels too.
 */
export function sankeyGutter(
  labels: ReadonlyArray<SankeyNodeLabel>,
  chartWidth: number,
  fontSize: number,
  hasMiddle = false,
  measure: TextMeasure = measureTextWidth,
): number {
  const widest = labels.reduce(
    (max, { name, amount }) =>
      Math.max(max, measure(name, fontSize) + amountWidth(amount, fontSize, measure)),
    0,
  );
  const needed = Math.ceil(widest) + 2 * LABEL_GAP;
  const share = hasMiddle ? MAX_GUTTER_SHARE_WITH_MIDDLE : MAX_GUTTER_SHARE;
  return chartWidth > 0 ? Math.min(needed, Math.floor(chartWidth * share)) : needed;
}

/**
 * The narrowest a chart with these middle-column labels may be drawn: every one
 * keeps its amount whole and a readable part of its name before the next column.
 * Zero without a middle column, whose diagram fits any width.
 */
export function sankeyMinWidth(
  middleLabels: ReadonlyArray<SankeyNodeLabel>,
  fontSize: number,
  measure: TextMeasure = measureTextWidth,
): number {
  if (middleLabels.length === 0) return 0;
  const room = middleLabels.reduce(
    (max, { name, amount }) =>
      Math.max(
        max,
        amountWidth(amount, fontSize, measure) +
          Math.min(measure(name, fontSize), MIN_MIDDLE_NAME * fontSize),
      ),
    0,
  );
  const step = Math.ceil(room) + NODE_WIDTH + 2 * LABEL_GAP;
  return Math.ceil(
    (STEPS_WITH_MIDDLE * step + NODE_WIDTH) / (1 - 2 * MAX_GUTTER_SHARE_WITH_MIDDLE),
  );
}
