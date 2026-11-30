import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@/test/render';
import { useLastUsedPayeeCategory } from './useLastUsedPayeeCategory';

const mockGetLastUsedCategory = vi.fn();
const mockLogError = vi.fn();

vi.mock('@/lib/payees', () => ({
  payeesApi: {
    getLastUsedCategory: (...args: unknown[]) => mockGetLastUsedCategory(...args),
  },
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: (...args: unknown[]) => mockLogError(...args) }),
}));

describe('useLastUsedPayeeCategory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('hands a found category to the latest adopt callback', async () => {
    let answer: (value: { categoryId: string | null }) => void = () => {};
    mockGetLastUsedCategory.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const first = vi.fn();
    const latest = vi.fn();
    const { result, rerender } = renderHook(({ adopt }) => useLastUsedPayeeCategory(adopt), {
      initialProps: { adopt: first },
    });

    result.current('payee-1');
    rerender({ adopt: latest });
    await act(async () => {
      answer({ categoryId: 'cat-1' });
    });

    expect(mockGetLastUsedCategory).toHaveBeenCalledWith('payee-1');
    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledWith('payee-1', 'cat-1');
  });

  it('adopts nothing when the payee has no categorized row', async () => {
    mockGetLastUsedCategory.mockResolvedValue({ categoryId: null });
    const adopt = vi.fn();
    const { result } = renderHook(() => useLastUsedPayeeCategory(adopt));

    await act(async () => {
      result.current('payee-1');
    });

    expect(adopt).not.toHaveBeenCalled();
  });

  it('adopts nothing after the form has gone', async () => {
    let answer: (value: { categoryId: string | null }) => void = () => {};
    mockGetLastUsedCategory.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const adopt = vi.fn();
    const { result, unmount } = renderHook(() => useLastUsedPayeeCategory(adopt));

    result.current('payee-1');
    unmount();
    await act(async () => {
      answer({ categoryId: 'cat-1' });
    });

    expect(adopt).not.toHaveBeenCalled();
  });

  it('logs a failed lookup and leaves the field alone', async () => {
    mockGetLastUsedCategory.mockRejectedValue(new Error('offline'));
    const adopt = vi.fn();
    const { result } = renderHook(() => useLastUsedPayeeCategory(adopt));

    await act(async () => {
      result.current('payee-1');
    });

    expect(adopt).not.toHaveBeenCalled();
    expect(mockLogError).toHaveBeenCalled();
  });
});
