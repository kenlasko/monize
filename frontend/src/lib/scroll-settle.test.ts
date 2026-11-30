import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { holdScrollWhileSettling } from './scroll-settle';

describe('holdScrollWhileSettling', () => {
  let resize: (() => void) | null = null;
  let observed = false;

  beforeEach(() => {
    vi.useFakeTimers();
    resize = null;
    observed = false;
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: () => void) { resize = cb; }
      observe() { observed = true; }
      disconnect() { resize = null; }
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('applies once and stops without watching when the place is reached at once', () => {
    const apply = vi.fn(() => true);
    const hold = holdScrollWhileSettling(apply, 1000);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(hold.stopped()).toBe(true);
    expect(observed).toBe(false);
  });

  it('applies again as the page grows until the place is reached', () => {
    let reached = false;
    const apply = vi.fn(() => reached);
    const hold = holdScrollWhileSettling(apply, 1000);
    resize?.();
    expect(apply).toHaveBeenCalledTimes(2);
    reached = true;
    resize?.();
    expect(hold.stopped()).toBe(true);
    expect(resize).toBeNull();
  });

  it.each(['wheel', 'touchstart', 'keydown', 'pointerdown'])('gives way to the reader on %s', (type) => {
    const apply = vi.fn(() => false);
    const hold = holdScrollWhileSettling(apply, 1000);
    window.dispatchEvent(new Event(type));
    expect(hold.stopped()).toBe(true);
  });

  it('stops after the window', () => {
    const hold = holdScrollWhileSettling(() => false, 1000);
    vi.advanceTimersByTime(1000);
    expect(hold.stopped()).toBe(true);
  });
});
