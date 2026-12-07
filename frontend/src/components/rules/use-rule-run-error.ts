'use client';

import { useTranslations } from 'next-intl';
import { getErrorCode, getErrorMessage } from '@/lib/errors';
import { readRuleApiError } from '@/lib/rule-errors';

/**
 * The catalog key for a run refused with PREVIEW_CHANGED: an account the rule
 * moves money into closed since the preview (the server's `reason`), or the
 * rows or the rule changed.
 */
export function previewChangedKey(error: unknown): 'PREVIEW_CHANGED' | 'PREVIEW_CHANGED_TARGET_ACCOUNT' {
  const data = (error as { response?: { data?: { reason?: unknown } } } | null)?.response?.data;
  return data?.reason === 'target_account_unavailable' ? 'PREVIEW_CHANGED_TARGET_ACCOUNT' : 'PREVIEW_CHANGED';
}

/**
 * The sentence for a failed test, preview or run. The codes the run endpoints
 * answer get the catalog's wording; a draft the server refuses to read says
 * so; anything else shows what the server said, then a generic line.
 */
export function useRuleRunErrorMessage(): (error: unknown, fallbackKey: 'testFailed' | 'previewFailed' | 'runFailed') => string {
  const t = useTranslations('rules.run.errors');

  return (error, fallbackKey) => {
    switch (getErrorCode(error)) {
      case 'PREVIEW_CHANGED':
        return t(previewChangedKey(error));
      case 'RUN_TOO_LARGE':
        return t('RUN_TOO_LARGE');
      case 'INVALID_RULE':
        return t('INVALID_RULE');
      case 'DATE_RANGE_INVALID':
        return t('DATE_RANGE_INVALID');
      default:
        break;
    }
    // A DTO or validation refusal lists what is wrong with the draft itself.
    if (readRuleApiError(error).entries.length > 0) return t('draftInvalid');
    return getErrorMessage(error, t(fallbackKey));
  };
}
