import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockVisualViewport } from '@/test/visual-viewport';
import { followVisibleViewport, MIN_LIST_HEIGHT, placeVisibleList } from './visible-list-placement';

const options = { minWidth: 0, maxListHeight: 240, flipThreshold: 240 };
const field = (top: number) => ({ left: 16, width: 300, top, bottom: top + 40 });

describe('placeVisibleList', () => {
  let viewport: ReturnType<typeof mockVisualViewport> | undefined;
  afterEach(() => {
    viewport?.restore();
    viewport = undefined;
  });

  it('measures the window where the browser has no visual viewport', () => {
    expect(placeVisibleList(field(100), options)).toEqual({ left: 16, width: 300, top: 144, maxHeight: 240 });
  });

  it('opens above a field whose room below is behind the keyboard', () => {
    // innerHeight is 768, so the window alone says there is room below.
    viewport = mockVisualViewport(0, 420);
    expect(placeVisibleList(field(300), options)).toEqual({
      left: 16, width: 300, top: 296, maxHeight: 240, transform: 'translateY(-100%)',
    });
  });

  it('counts only the visible part of the page once iOS has scrolled it down', () => {
    viewport = mockVisualViewport(200, 420);
    // 120px of the page is visible above the field, 260px below it.
    expect(placeVisibleList(field(320), options)).toMatchObject({ top: 364, maxHeight: 240 });
    // 220px above and 160px below: above, and no taller than what is visible.
    expect(placeVisibleList(field(420), options)).toMatchObject({
      top: 416, maxHeight: 208, transform: 'translateY(-100%)',
    });
  });

  it('stays on the screen when the field itself is behind the keyboard or scrolled away', () => {
    viewport = mockVisualViewport(100, 349);
    // Below the visible part: held just inside its lower edge, as tall as fits.
    expect(placeVisibleList(field(600), { ...options, maxListHeight: Infinity })).toMatchObject({
      top: 445, maxHeight: 337, transform: 'translateY(-100%)',
    });
    // Above it: hung from its upper edge.
    expect(placeVisibleList(field(-200), options)).toMatchObject({ top: 104, maxHeight: 240 });
  });

  it('never shrinks the list to nothing on a short screen', () => {
    viewport = mockVisualViewport(0, 90);
    expect(placeVisibleList(field(25), options).maxHeight).toBe(MIN_LIST_HEIGHT);
  });
});

describe('followVisibleViewport', () => {
  it('reports the page and the keyboard moving, but not the list scrolling, until it stops', () => {
    const viewport = mockVisualViewport(0, 768);
    const list = document.createElement('div');
    document.body.append(list);
    const onMove = vi.fn();
    const stop = followVisibleViewport({ current: list }, onMove);
    const moveAll = () => {
      document.body.dispatchEvent(new Event('scroll'));
      window.dispatchEvent(new Event('resize'));
      viewport.moveTo(0, 400, 'resize');
      viewport.moveTo(80, 400, 'scroll');
    };

    list.dispatchEvent(new Event('scroll'));
    expect(onMove).not.toHaveBeenCalled();
    moveAll();
    expect(onMove).toHaveBeenCalledTimes(4);
    stop();
    moveAll();
    expect(onMove).toHaveBeenCalledTimes(4);

    list.remove();
    viewport.restore();
  });
});
