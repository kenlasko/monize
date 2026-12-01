import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@/test/render';
import { SCROLL_SETTLE_MS, useHighlightParam, useScrollIntoViewWhen } from './useHighlightTarget';

let mockSearchParams = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useSearchParams: () => mockSearchParams,
}));

describe('useHighlightParam', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockSearchParams = new URLSearchParams();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns null when no highlight param is present', () => {
    const { result } = renderHook(() => useHighlightParam());
    expect(result.current).toBeNull();
  });

  it('reads the id from ?highlight and clears it after the delay', () => {
    mockSearchParams = new URLSearchParams('highlight=abc-123');
    const { result } = renderHook(() => useHighlightParam());
    expect(result.current).toBe('abc-123');

    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(result.current).toBeNull();
  });

  it('flashes a different row when a link arrives while the page is open', () => {
    mockSearchParams = new URLSearchParams('highlight=first');
    const { result, rerender } = renderHook(() => useHighlightParam());
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(result.current).toBeNull();

    mockSearchParams = new URLSearchParams('highlight=second');
    rerender();
    expect(result.current).toBe('second');
  });

  it('does not flash again when only the rest of the query string changes', () => {
    mockSearchParams = new URLSearchParams('highlight=first');
    const { result, rerender } = renderHook(() => useHighlightParam());
    act(() => {
      vi.advanceTimersByTime(6000);
    });

    mockSearchParams = new URLSearchParams('highlight=first&page=2');
    rerender();
    expect(result.current).toBeNull();
  });

  it('supports a custom param name', () => {
    mockSearchParams = new URLSearchParams('focus=xyz');
    const { result } = renderHook(() => useHighlightParam('focus'));
    expect(result.current).toBe('xyz');
  });
});

describe('useScrollIntoViewWhen', () => {
  // The callback of the most recent ResizeObserver, so a test can report that
  // the page grew around the row.
  let resize: (() => void) | null = null;
  let disconnected = false;
  let element: HTMLDivElement;
  let scroll: ReturnType<typeof vi.fn<(arg?: boolean | ScrollIntoViewOptions) => void>>;

  beforeEach(() => {
    vi.useFakeTimers();
    resize = null;
    disconnected = false;
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: () => void) { resize = cb; }
      observe() {}
      disconnect() { disconnected = true; }
    });
    element = document.createElement('div');
    document.body.appendChild(element);
    scroll = vi.fn<(arg?: boolean | ScrollIntoViewOptions) => void>();
    element.scrollIntoView = scroll;
  });
  afterEach(() => {
    element.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function renderAttached(initial: boolean) {
    const hook = renderHook(
      ({ active }: { active: boolean }) => {
        const ref = useScrollIntoViewWhen<HTMLDivElement>(active);
        ref.current = element;
        return ref;
      },
      { initialProps: { active: initial } },
    );
    return hook;
  }

  it('scrolls the element into view only when active', () => {
    const { rerender } = renderAttached(false);
    expect(scroll).not.toHaveBeenCalled();
    rerender({ active: true });
    expect(scroll).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
  });

  it('re-centers the row when content above it draws in after the first scroll (issue #2611)', () => {
    renderAttached(true);
    expect(scroll).toHaveBeenCalledTimes(1);
    act(() => resize?.());
    expect(scroll).toHaveBeenCalledTimes(2);
  });

  it('stops following the layout once the reader scrolls on their own', () => {
    renderAttached(true);
    act(() => {
      window.dispatchEvent(new Event('wheel'));
    });
    expect(disconnected).toBe(true);
    act(() => resize?.());
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it('stops following the layout after the settle window', () => {
    renderAttached(true);
    act(() => {
      vi.advanceTimersByTime(SCROLL_SETTLE_MS);
    });
    expect(disconnected).toBe(true);
  });

  it('stops following the layout when the row is no longer the target', () => {
    const { rerender } = renderAttached(true);
    rerender({ active: false });
    expect(disconnected).toBe(true);
  });

  it('jumps instead of gliding when the reader prefers reduced motion', () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ ...original(query), matches: query.includes('prefers-reduced-motion') })) as typeof window.matchMedia;
    try {
      renderAttached(true);
      expect(scroll).toHaveBeenCalledWith({ behavior: 'auto', block: 'center' });
    } finally {
      window.matchMedia = original;
    }
  });
});
