/**
 * A stand-in for `window.visualViewport`, which jsdom does not have: the part
 * of the page a phone's keyboard leaves visible. `moveTo` is the keyboard
 * opening, closing or scrolling the page, which reports on the visual viewport
 * alone and leaves `window.innerHeight` as it was. Call `restore` afterwards.
 */
export function mockVisualViewport(offsetTop: number, height: number) {
  const viewport = Object.assign(new EventTarget(), { offsetTop, height });
  const original = Object.getOwnPropertyDescriptor(window, 'visualViewport');
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
  return {
    moveTo(nextOffsetTop: number, nextHeight: number, event: 'resize' | 'scroll' = 'resize') {
      Object.assign(viewport, { offsetTop: nextOffsetTop, height: nextHeight });
      viewport.dispatchEvent(new Event(event));
    },
    restore() {
      if (original) Object.defineProperty(window, 'visualViewport', original);
      else Reflect.deleteProperty(window, 'visualViewport');
    },
  };
}
