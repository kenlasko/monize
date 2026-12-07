import { AxiosError } from 'axios';
import { describe, expect, it } from 'vitest';
import { renderHook } from '@/test/render';
import { useRuleRunErrorMessage } from './use-rule-run-error';

function refused(status: number, data: unknown): AxiosError {
  const error = new AxiosError('failed');
  error.response = { status, data } as AxiosError['response'];
  return error;
}

describe('useRuleRunErrorMessage', () => {
  it('says the rows or the rule changed for a plain PREVIEW_CHANGED', () => {
    const { result } = renderHook(() => useRuleRunErrorMessage());
    expect(result.current(refused(409, { errorCode: 'PREVIEW_CHANGED' }), 'runFailed')).toMatch(
      /The transactions or the rule changed since the preview/,
    );
  });

  it('says an account was closed when the refusal names a closed target account', () => {
    const { result } = renderHook(() => useRuleRunErrorMessage());
    const message = result.current(
      refused(409, { errorCode: 'PREVIEW_CHANGED', reason: 'target_account_unavailable' }),
      'runFailed',
    );
    expect(message).toMatch(/An account this rule moves money into was closed or removed since the preview/);
  });
});
