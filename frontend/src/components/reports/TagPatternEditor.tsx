'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { PlusIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { Badge } from '@/components/ui/Badge';
import {
  MAX_TAG_MATCH_RULES,
  MAX_TAG_MATCH_TERM_LENGTH,
  TAG_MATCH_OPS,
  TAG_MATCH_PARTS,
  activeTagMatchRules,
  tagMatchesRules,
  type TagMatchOp,
  type TagMatchPart,
  type TagMatchRule,
} from '@/lib/tag-name-match';
import type { Tag } from '@/types/tag';

/** The rule a new tag pattern condition, or an added rule, starts from. */
export const NEW_TAG_MATCH_RULE: TagMatchRule = { part: 'name', op: 'startsWith', term: '' };

/** How many matching tags the preview names before it counts the rest. */
const PREVIEW_LIMIT = 8;

const CONTROL_CLASS =
  'rounded-md border border-gray-300 shadow-sm px-2 py-1.5 text-sm dark:bg-gray-800 dark:border-gray-600 dark:text-gray-100 focus-visible:border-blue-500 focus-visible:ring-1 focus-visible:ring-blue-500 focus-visible:outline-none';

const PART_LABEL_KEYS: Record<TagMatchPart, string> = {
  name: 'partName',
  key: 'partKey',
  value: 'partValue',
};

const OP_LABEL_KEYS: Record<TagMatchOp, string> = {
  equals: 'opEquals',
  startsWith: 'opStartsWith',
  endsWith: 'opEndsWith',
  contains: 'opContains',
  wildcard: 'opWildcard',
};

interface TagPatternEditorProps {
  rules: TagMatchRule[];
  onChange: (rules: TagMatchRule[]) => void;
  /** The user's tags, for the preview of what the rules match today. */
  tags: Tag[];
}

/**
 * A custom report condition that picks tags by their names (issue #3059):
 * every rule must hold, and the server reads the rules again on each run, so
 * a tag created later that fits is included. The preview lists the tags that
 * fit now, through the same matcher the server uses.
 */
export function TagPatternEditor({ rules, onChange, tags }: TagPatternEditorProps) {
  const t = useTranslations('reports.filterBuilder.tagPattern');
  const finished = activeTagMatchRules(rules).length > 0;
  const matches = useMemo(
    () =>
      finished
        ? tags.filter((tag) => tagMatchesRules(tag.name, rules)).sort((a, b) => a.name.localeCompare(b.name))
        : [],
    [finished, rules, tags],
  );

  const updateRule = (index: number, update: Partial<TagMatchRule>) =>
    onChange(rules.map((rule, i) => (i === index ? { ...rule, ...update } : rule)));
  const removeRule = (index: number) => onChange(rules.filter((_, i) => i !== index));
  const addRule = () => onChange([...rules, { ...NEW_TAG_MATCH_RULE }]);

  return (
    <div className="min-w-0 space-y-2">
      {rules.map((rule, index) => (
        <div key={index} className="flex flex-wrap items-center gap-2">
          <select
            value={rule.part}
            onChange={(e) => updateRule(index, { part: e.target.value as TagMatchPart })}
            aria-label={t('partLabel')}
            className={CONTROL_CLASS}
          >
            {TAG_MATCH_PARTS.map((part) => (
              <option key={part} value={part}>
                {t(PART_LABEL_KEYS[part])}
              </option>
            ))}
          </select>
          <select
            value={rule.op}
            onChange={(e) => updateRule(index, { op: e.target.value as TagMatchOp })}
            aria-label={t('opLabel')}
            className={CONTROL_CLASS}
          >
            {TAG_MATCH_OPS.map((op) => (
              <option key={op} value={op}>
                {t(OP_LABEL_KEYS[op])}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={rule.term}
            maxLength={MAX_TAG_MATCH_TERM_LENGTH}
            onChange={(e) => updateRule(index, { term: e.target.value })}
            placeholder={rule.op === 'wildcard' ? t('wildcardPlaceholder') : t('termPlaceholder')}
            aria-label={t('termLabel')}
            className={`min-w-0 flex-1 basis-32 dark:placeholder-gray-400 ${CONTROL_CLASS}`}
          />
          {rules.length > 1 && (
            <button
              type="button"
              onClick={() => removeRule(index)}
              className="flex-shrink-0 p-1 text-gray-400 hover:text-red-500 dark:hover:text-red-400 transition-colors motion-reduce:transition-none"
              title={t('removeRule')}
              aria-label={t('removeRule')}
            >
              <XMarkIcon className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      ))}

      {rules.length < MAX_TAG_MATCH_RULES && (
        <button
          type="button"
          onClick={addRule}
          className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 transition-colors motion-reduce:transition-none"
        >
          <PlusIcon className="h-3.5 w-3.5" aria-hidden="true" />
          {t('addRule')}
        </button>
      )}

      {rules.some((rule) => rule.op === 'wildcard') && (
        <p className="text-xs text-gray-500 dark:text-gray-400">{t('wildcardHint')}</p>
      )}

      {finished && (
        <div className="space-y-1" aria-live="polite">
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {t('matchSummary', { count: matches.length })}
          </p>
          {matches.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {matches.slice(0, PREVIEW_LIMIT).map((tag) => (
                <Badge key={tag.id}>{tag.name}</Badge>
              ))}
              {matches.length > PREVIEW_LIMIT && (
                <Badge>{t('moreTags', { count: matches.length - PREVIEW_LIMIT })}</Badge>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
