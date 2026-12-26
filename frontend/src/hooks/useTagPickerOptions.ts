'use client';

import { useEffect, useMemo, useState } from 'react';
import type { MultiSelectOption } from '@/components/ui/MultiSelect';
import { tagsApi } from '@/lib/tags';
import { buildTagOptions } from '@/lib/tag-options';
import { createLogger } from '@/lib/logger';
import type { Tag, TagUsageMap } from '@/types/tag';

const logger = createLogger('TagPickerOptions');

const NO_USAGE: TagUsageMap = {};

export interface TagPickerOptions {
  /** `tags` recent-first then A-Z (`buildTagOptions`); plain A-Z until usage answers. */
  tagOptions: MultiSelectOption[];
  /** The usage behind the order, for a `SplitEditor` in the same form, so it does not fetch again. */
  tagUsage: TagUsageMap;
  /** Whether the usage lookup has answered or failed: `tagUsage` is final. */
  usageSettled: boolean;
}

/**
 * Options for a picker that applies tags to a transaction. Usage is fetched
 * by itself whenever `enabled` turns true, so it never holds up the form's
 * other lookups, and a stale answer from an unmounted form is dropped. A
 * failed lookup is logged and leaves the picker A-Z rather than failing the
 * form.
 *
 * The transaction form also reads `tagUsage` to choose which `key:value` keys
 * get a field of their own (`buildTagEntryFields`), and holds its Tags field
 * until `usageSettled`. A failed lookup settles too, with no usage, which
 * leaves that form its single Tags field.
 */
export function useTagPickerOptions(tags: Tag[], enabled = true): TagPickerOptions {
  const [tagUsage, setTagUsage] = useState<TagUsageMap>(NO_USAGE);
  const [usageSettled, setUsageSettled] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    tagsApi
      .getUsage()
      .then((usage) => {
        if (!live) return;
        setTagUsage(usage);
        setUsageSettled(true);
      })
      .catch((error) => {
        logger.error('Tag usage lookup failed; the tag picker stays A-Z:', error);
        if (live) setUsageSettled(true);
      });
    return () => {
      live = false;
    };
  }, [enabled]);

  const tagOptions = useMemo(() => buildTagOptions(tags, tagUsage), [tags, tagUsage]);
  return { tagOptions, tagUsage, usageSettled };
}
