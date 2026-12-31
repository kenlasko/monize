import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, act } from '@/test/render';
import {
  PRIORITY_MIN_WIDTH_PX,
  REGISTER_DESCRIPTION_MIN_CONTENT_PX,
  REGISTER_DESCRIPTION_RETRY_STEP_PX,
} from './register-columns';
import { nextDescriptionSqueeze, nextRegisterSqueeze, useRegisterFit } from './useRegisterFit';

/**
 * Issue #2992: Description used to appear only on a register at least 1536px
 * wide, so a 1500px register dropped it while every other column sat padded
 * with slack. It is now drawn whenever the rows on screen leave it room.
 * jsdom has no layout engine, so the geometry is stubbed per element.
 */

const MIN = REGISTER_DESCRIPTION_MIN_CONTENT_PX;
const STEP = REGISTER_DESCRIPTION_RETRY_STEP_PX;

describe('nextDescriptionSqueeze', () => {
  it('keeps a drawn Description that has room', () => {
    expect(nextDescriptionSqueeze(null, 1300, MIN, false)).toBeNull();
    expect(nextDescriptionSqueeze(null, 1300, MIN + 200, false)).toBeNull();
  });

  it('leaves out a drawn Description under the minimum, remembering the width', () => {
    expect(nextDescriptionSqueeze(null, 1300, MIN - 1, false)).toBe(1300);
  });

  it('leaves out a drawn Description that pushes the table past the register', () => {
    // The header label holds the column open even when the cells could
    // shrink, so a roomy cell is no proof the table fits.
    expect(nextDescriptionSqueeze(null, 1182, MIN + 50, true)).toBe(1182);
  });

  it('decides nothing when no description cell is drawn or nothing is laid out', () => {
    expect(nextDescriptionSqueeze(null, 800, null, true)).toBeNull();
    expect(nextDescriptionSqueeze(null, 0, 10, true)).toBeNull();
    expect(nextDescriptionSqueeze(1300, 0, null, false)).toBe(1300);
  });

  it('tries a left-out Description again once the register widens by the step', () => {
    expect(nextDescriptionSqueeze(1300, 1300 + STEP - 1, null, false)).toBe(1300);
    expect(nextDescriptionSqueeze(1300, 1300 + STEP, null, false)).toBeNull();
  });

  it('retries on narrowing only across a tier breakpoint, where a column hands room back', () => {
    const medium = PRIORITY_MIN_WIDTH_PX.medium;
    const low = PRIORITY_MIN_WIDTH_PX.low;
    // Within a tier, narrower is never roomier: no retry, however far.
    expect(nextDescriptionSqueeze(1500, 1300, null, false)).toBe(1500);
    expect(nextDescriptionSqueeze(1300, medium, null, false)).toBe(1300);
    // Across one, Tags (or Ref # and Attachments) drop out: retry.
    expect(nextDescriptionSqueeze(medium, medium - 1, null, false)).toBeNull();
    expect(nextDescriptionSqueeze(low + 10, low - 5, null, false)).toBeNull();
    // Description's own width is not one: below it the tier hides it anyway.
    expect(nextDescriptionSqueeze(PRIORITY_MIN_WIDTH_PX.fits, PRIORITY_MIN_WIDTH_PX.fits - 1, null, false))
      .toBe(PRIORITY_MIN_WIDTH_PX.fits);
  });
});

describe('nextRegisterSqueeze', () => {
  it('gives up Description first and the balance only if that was not enough', () => {
    const first = nextRegisterSqueeze(null, 1000, 40, true, true);
    expect(first).toEqual({ at: 1000, balance: false });
    expect(nextRegisterSqueeze(first, 1000, null, false, true)).toBe(first);
    expect(nextRegisterSqueeze(first, 1000, null, true, true)).toEqual({ at: 1000, balance: true });
  });

  it('gives up the balance at once where no Description is drawn', () => {
    expect(nextRegisterSqueeze(null, 620, null, true, true)).toEqual({ at: 620, balance: true });
  });

  it('keeps the balance where nothing asks it to yield, and on a phone', () => {
    expect(nextRegisterSqueeze(null, 620, null, true, false)).toBeNull();
    expect(nextRegisterSqueeze(null, 380, null, true, true)).toBeNull();
  });

  it('tries both again once the register is wide enough to be worth it', () => {
    const out = { at: 620, balance: true };
    expect(nextRegisterSqueeze(out, 630, null, false, true)).toBe(out);
    expect(nextRegisterSqueeze(out, 700, null, false, true)).toBeNull();
  });
});

// --- the hook against stubbed geometry ------------------------------------

type Geometry = { width: number; overflow: number; cell: number | null };
const geometry: Geometry = { width: 1300, overflow: 0, cell: 300 };

let resize: (() => void) | null = null;
class StubResizeObserver {
  constructor(callback: () => void) {
    resize = callback;
  }
  observe() {}
  disconnect() {}
  unobserve() {}
}

function Probe({
  layoutKey,
  drawn = true,
  wrapperKey = 'table',
}: {
  layoutKey: unknown;
  drawn?: boolean;
  wrapperKey?: string;
}) {
  const { wrapperRef, squeezed } = useRegisterFit(layoutKey);
  const stubWrapper = (element: HTMLDivElement | null) => {
    if (element) {
      Object.defineProperty(element, 'clientWidth', { configurable: true, get: () => geometry.width });
      Object.defineProperty(element, 'scrollWidth', { configurable: true, get: () => geometry.width + geometry.overflow });
    }
    wrapperRef(element);
  };
  const stubCell = (element: HTMLTableCellElement | null) => {
    if (!element) return;
    element.getClientRects = () =>
      (geometry.cell === null ? [] : [{}]) as unknown as DOMRectList;
    element.getBoundingClientRect = () => ({ width: geometry.cell ?? 0 }) as DOMRect;
  };
  return (
    <div key={wrapperKey} ref={stubWrapper}>
      <span>{squeezed ? 'squeezed' : 'drawn'}</span>
      <table>
        <tbody>
          <tr>
            {drawn && !squeezed && (
              <td ref={stubCell} data-register-description="" style={{ padding: 0 }}>
                note
              </td>
            )}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

describe('useRegisterFit', () => {
  const original = globalThis.ResizeObserver;

  afterEach(() => {
    globalThis.ResizeObserver = original;
    resize = null;
    Object.assign(geometry, { width: 1300, overflow: 0, cell: 300 });
  });

  const stubObserver = () => {
    globalThis.ResizeObserver = StubResizeObserver as unknown as typeof ResizeObserver;
  };

  it('draws Description while the register leaves it room', () => {
    stubObserver();
    render(<Probe layoutKey="page-1" />);
    expect(screen.getByText('drawn')).toBeInTheDocument();
  });

  it('leaves it out before paint when the rows leave it under the minimum', () => {
    stubObserver();
    geometry.cell = MIN - 10;
    render(<Probe layoutKey="page-1" />);
    expect(screen.getByText('squeezed')).toBeInTheDocument();
  });

  it('leaves it out when it pushes the table past the register', () => {
    stubObserver();
    geometry.overflow = 120;
    render(<Probe layoutKey="page-1" />);
    expect(screen.getByText('squeezed')).toBeInTheDocument();
  });

  it('never squeezes what it cannot measure: no cell drawn, or no layout', () => {
    stubObserver();
    geometry.cell = 0;
    geometry.width = 0;
    const { rerender } = render(<Probe layoutKey="page-1" />);
    expect(screen.getByText('drawn')).toBeInTheDocument();
    Object.assign(geometry, { width: 1300, overflow: 700 });
    rerender(<Probe layoutKey="page-1" drawn={false} />);
    expect(screen.getByText('drawn')).toBeInTheDocument();
  });

  it('measures a new page afresh: what did not fit beside one page may fit beside the next', () => {
    stubObserver();
    geometry.cell = MIN - 10;
    const { rerender } = render(<Probe layoutKey="page-1" />);
    expect(screen.getByText('squeezed')).toBeInTheDocument();
    geometry.cell = MIN + 100;
    rerender(<Probe layoutKey="page-2" />);
    expect(screen.getByText('drawn')).toBeInTheDocument();
  });

  it('follows the register as it is resized, retrying a squeeze once it moves by the step', () => {
    stubObserver();
    render(<Probe layoutKey="page-1" />);
    expect(screen.getByText('drawn')).toBeInTheDocument();

    // Narrowed until the cell is too small.
    Object.assign(geometry, { width: 1200, cell: MIN - 20 });
    act(() => resize?.());
    expect(screen.getByText('squeezed')).toBeInTheDocument();

    // A few pixels wider is not a reason to redraw every row.
    Object.assign(geometry, { width: 1200 + STEP - 1, cell: MIN + 50 });
    act(() => resize?.());
    expect(screen.getByText('squeezed')).toBeInTheDocument();

    // A step wider is, and the room is there now.
    geometry.width = 1200 + STEP;
    act(() => resize?.());
    expect(screen.getByText('drawn')).toBeInTheDocument();
  });

  it('ignores a resize that changes only the height', () => {
    stubObserver();
    render(<Probe layoutKey="page-1" />);
    act(() => resize?.());
    const before = screen.getByText('drawn');
    geometry.cell = MIN - 20; // would squeeze if measured
    act(() => resize?.()); // same width as the first callback
    expect(before).toHaveTextContent('drawn');
  });

  it('measures a wrapper mounted afresh, not under the last one\'s squeeze', () => {
    stubObserver();
    geometry.cell = MIN - 10;
    const { rerender } = render(<Probe layoutKey="page-1" />);
    expect(screen.getByText('squeezed')).toBeInTheDocument();
    // The table branch comes back (after the phone card, say) at the same
    // width and on the same rows, but with room now.
    geometry.cell = MIN + 100;
    rerender(<Probe layoutKey="page-1" wrapperKey="table-again" />);
    expect(screen.getByText('drawn')).toBeInTheDocument();
  });

  it('measures again once the web fonts have loaded', async () => {
    stubObserver();
    let loaded: () => void = () => {};
    const ready = new Promise<void>((resolve) => {
      loaded = resolve;
    });
    Object.defineProperty(document, 'fonts', { configurable: true, value: { ready } });
    try {
      geometry.cell = MIN - 10; // the fallback font's widths
      render(<Probe layoutKey="page-1" />);
      expect(screen.getByText('squeezed')).toBeInTheDocument();
      geometry.cell = MIN + 100; // the web font's
      await act(async () => {
        loaded();
        await ready;
      });
      expect(screen.getByText('drawn')).toBeInTheDocument();

      // And a drawn Description that the loaded font no longer fits goes.
      geometry.cell = MIN - 10;
      Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: Promise.resolve() } });
      const { unmount } = render(<Probe layoutKey="other" wrapperKey="second" />);
      // Measured before paint against the narrow cell already.
      expect(screen.getAllByText('squeezed').length).toBeGreaterThan(0);
      unmount();
    } finally {
      // @ts-expect-error -- jsdom has no FontFaceSet; restore its absence
      delete document.fonts;
    }
  });

  it('keeps Description drawn where there is no ResizeObserver', () => {
    // @ts-expect-error -- removing the global to simulate an old engine
    delete globalThis.ResizeObserver;
    const spy = vi.fn();
    render(<Probe layoutKey={spy} />);
    expect(screen.getByText('drawn')).toBeInTheDocument();
  });
});
