'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import {
  captureScrollPosition,
  restoreScrollPosition,
  type AnchorPoint,
} from '@/lib/attachment-preview/scroll-anchor';
import type { PreviewZoom } from '@/lib/attachment-preview/zoom';

const FIT_CLASS: Record<'fit' | 'width' | 'zoom', string> = {
  // An image smaller than the window is not enlarged by fitting it.
  fit: 'mx-auto max-h-full max-w-full object-contain',
  width: 'w-full max-w-none',
  zoom: 'mx-auto max-w-none',
};

/**
 * An image attachment, sized the way `PdfPages` sizes a page: the same zooms,
 * and the same point held still when one changes. 100% is the image's own
 * pixels.
 */
export function PreviewImage({
  src,
  alt,
  zoom,
  scrollRootRef,
  anchorRef,
  onScaleChange,
}: {
  src: string;
  alt: string;
  zoom: PreviewZoom;
  scrollRootRef: RefObject<HTMLElement | null>;
  anchorRef: RefObject<AnchorPoint | null>;
  onScaleChange: (scale: number) => void;
}) {
  const imageRef = useRef<HTMLImageElement>(null);

  // The size is set here rather than in the markup because the reader's place
  // has to be read off the old size first.
  const applyZoom = useCallback(() => {
    const image = imageRef.current;
    if (!image) return;
    image.className = FIT_CLASS[typeof zoom === 'number' ? 'zoom' : zoom];
    image.style.width =
      typeof zoom === 'number' && image.naturalWidth > 0
        ? `${image.naturalWidth * zoom}px`
        : '';
  }, [zoom]);

  const reportScale = useCallback(() => {
    const image = imageRef.current;
    if (!image || image.naturalWidth === 0 || image.clientWidth === 0) return;
    onScaleChange(image.clientWidth / image.naturalWidth);
  }, [onScaleChange]);

  useLayoutEffect(() => {
    const root = scrollRootRef.current;
    const anchor = anchorRef.current;
    anchorRef.current = null;
    const position = root && captureScrollPosition(root, [imageRef.current], anchor);
    applyZoom();
    if (root && position) restoreScrollPosition(root, [imageRef.current], position);
    reportScale();
  }, [applyZoom, reportScale, scrollRootRef, anchorRef]);

  // A fitted image changes scale with the window.
  useEffect(() => {
    const image = imageRef.current;
    if (!image) return;
    const observer = new ResizeObserver(reportScale);
    observer.observe(image);
    return () => observer.disconnect();
  }, [reportScale]);

  return (
    // Served from our own bytes; next/image adds nothing here.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={imageRef}
      src={src}
      alt={alt}
      onLoad={() => {
        applyZoom();
        reportScale();
      }}
    />
  );
}
