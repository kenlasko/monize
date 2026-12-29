'use client';

import { MinusIcon, PlusIcon } from '@heroicons/react/24/outline';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { SEGMENTED_GROUP_CLASS, segmentClass } from '@/components/ui/segmented-control';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { PreviewZoomControls } from '@/hooks/usePreviewZoom';
import { matchingLevel, ZOOM_LEVELS, type PreviewZoom } from '@/lib/attachment-preview/zoom';

/** The list's value while the scale on screen is none of the listed levels. */
const BETWEEN_LEVELS = 'current';

/**
 * How big the previewed file is drawn: a step out, the percentage on screen as
 * a list, a step in, and the three sizes with a name. Fit to screen is how
 * every file opens, so it is also the reset.
 */
export function PreviewZoomToolbar({
  zoom,
  controls,
}: {
  zoom: PreviewZoom;
  controls: Pick<PreviewZoomControls, 'scale' | 'change' | 'zoomedIn' | 'zoomedOut'>;
}) {
  const t = useTranslations('attachments');
  const { formatPercent } = useNumberFormat();
  const { scale, change, zoomedIn, zoomedOut } = controls;

  const level = scale === null ? null : matchingLevel(scale);
  const options = ZOOM_LEVELS.map((value) => ({
    value: String(value),
    label: formatPercent(value * 100, 0),
  }));
  if (level === null) {
    options.unshift({
      value: BETWEEN_LEVELS,
      label: scale === null ? '…' : formatPercent(scale * 100, 0),
    });
  }

  const named: { value: PreviewZoom; label: string }[] = [
    { value: 'fit', label: t('preview.fit') },
    { value: 'width', label: t('preview.fitWidth') },
    { value: 1, label: t('preview.actualSize') },
  ];

  return (
    <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-10 w-10 shrink-0 px-0 sm:h-9 sm:w-9"
          aria-label={t('preview.zoomOut')}
          title={t('preview.zoomOut')}
          disabled={zoomedOut === null}
          onClick={() => zoomedOut !== null && change(zoomedOut)}
        >
          <MinusIcon className="h-4 w-4" aria-hidden="true" />
        </Button>
        {/* The global `select` rule is unlayered, so it outranks plain utilities:
            without `!` its padding and text-base clip the percentage. */}
        <div className="w-24">
          <Select
            id="attachment-preview-zoom"
            aria-label={t('preview.zoomLevel')}
            className="h-10 py-0! pl-2! pr-7! text-sm! sm:h-9"
            options={options}
            value={level === null ? BETWEEN_LEVELS : String(level)}
            disabled={scale === null}
            onChange={(event) => {
              if (event.target.value !== BETWEEN_LEVELS) change(Number(event.target.value));
            }}
          />
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-10 w-10 shrink-0 px-0 sm:h-9 sm:w-9"
          aria-label={t('preview.zoomIn')}
          title={t('preview.zoomIn')}
          disabled={zoomedIn === null}
          onClick={() => zoomedIn !== null && change(zoomedIn)}
        >
          <PlusIcon className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      <div role="group" aria-label={t('preview.zoomLabel')} className={SEGMENTED_GROUP_CLASS}>
        {named.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            onClick={() => change(value)}
            aria-pressed={zoom === value}
            className={segmentClass(zoom === value)}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
