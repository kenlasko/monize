import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefCallback,
  type RefObject,
} from 'react';
import type { AnchorPoint } from '@/lib/attachment-preview/scroll-anchor';
import { stepZoom, wheelZoom, type PreviewZoom, type ScaleRange } from '@/lib/attachment-preview/zoom';

export interface PreviewZoomControls {
  /** The scale on screen (1 is actual size); `null` until a fit is measured. */
  scale: number | null;
  /** Choose a zoom; the reader keeps their place. */
  change: (zoom: PreviewZoom) => void;
  /** The next listed level each way, `null` when there is none. */
  zoomedIn: number | null;
  zoomedOut: number | null;
  /** For the viewer that draws the file. */
  scrollRef: RefObject<HTMLDivElement | null>;
  anchorRef: RefObject<AnchorPoint | null>;
  onScaleChange: (scale: number) => void;
  /** For the element the file scrolls inside. */
  setScroller: RefCallback<HTMLDivElement>;
  onKeyDown: (event: KeyboardEvent) => void;
}

/**
 * The preview's zoom gestures, over a zoom its caller stores.
 *
 * Ctrl (or Cmd) and the wheel zoom at the pointer, which is also how a trackpad
 * pinch arrives; the wheel alone still scrolls. With the viewer focused, `+`,
 * `-` and `0` do what the buttons do. They are plain keys, so the browser's own
 * Ctrl and `+` page zoom, which a reader may depend on, is left alone.
 */
export function usePreviewZoom({
  zoom,
  onZoomChange,
  subject,
}: {
  zoom: PreviewZoom;
  /** Has to be stable. */
  onZoomChange: (zoom: PreviewZoom) => void;
  /** What is being shown, so one file's measured scale is never read as another's. */
  subject: string | null;
}): PreviewZoomControls {
  const scrollRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<AnchorPoint | null>(null);
  const [measured, setMeasured] = useState<{ subject: string | null; scale: number } | null>(
    null,
  );
  // How far out and in this file has been shown, which is what bounds the wheel.
  const seenRef = useRef<{ subject: string | null; range: ScaleRange } | null>(null);
  const onScaleChange = useCallback(
    (scale: number) => {
      const seen = seenRef.current?.subject === subject ? seenRef.current.range : null;
      seenRef.current = {
        subject,
        range: {
          min: Math.min(scale, seen?.min ?? scale),
          max: Math.max(scale, seen?.max ?? scale),
        },
      };
      setMeasured((prev) =>
        prev?.subject === subject && prev.scale === scale ? prev : { subject, scale },
      );
    },
    [subject],
  );
  const scale =
    typeof zoom === 'number' ? zoom : measured?.subject === subject ? measured.scale : null;

  // Read by the wheel listener, which outlives a render and may run several
  // times before the next one.
  const scaleRef = useRef(scale);
  useEffect(() => {
    scaleRef.current = scale;
  }, [scale]);

  const change = useCallback(
    (next: PreviewZoom) => {
      anchorRef.current = null;
      onZoomChange(next);
    },
    [onZoomChange],
  );

  // Bound by hand: React's wheel listener is passive, and only a listener that
  // can refuse the event keeps the browser from zooming the whole page.
  const setScroller = useCallback<RefCallback<HTMLDivElement>>(
    (element) => {
      scrollRef.current = element;
      if (!element) return;
      const onWheel = (event: WheelEvent) => {
        if (!event.ctrlKey && !event.metaKey) return;
        event.preventDefault();
        const current = scaleRef.current;
        if (current === null) return;
        const next = wheelZoom(
          current,
          event,
          seenRef.current?.range ?? { min: current, max: current },
        );
        if (next === current) return;
        scaleRef.current = next;
        anchorRef.current = { clientX: event.clientX, clientY: event.clientY };
        onZoomChange(next);
      };
      element.addEventListener('wheel', onWheel, { passive: false });
      return () => {
        element.removeEventListener('wheel', onWheel);
        scrollRef.current = null;
      };
    },
    [onZoomChange],
  );

  const zoomedIn = scale === null ? null : stepZoom(scale, 1);
  const zoomedOut = scale === null ? null : stepZoom(scale, -1);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    let next: PreviewZoom | null;
    if (event.key === '+' || event.key === '=') next = zoomedIn;
    else if (event.key === '-') next = zoomedOut;
    else if (event.key === '0') next = 'fit';
    else return;
    event.preventDefault();
    if (next !== null) change(next);
  };

  return {
    scale,
    change,
    zoomedIn,
    zoomedOut,
    scrollRef,
    anchorRef,
    onScaleChange,
    setScroller,
    onKeyDown,
  };
}
