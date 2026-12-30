import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@/test/render';
import { institutionsApi } from '@/lib/institutions';
import { useAuthStore } from '@/store/authStore';
import { useInstitutionChoices } from './useInstitutionChoices';

vi.mock('@/lib/institutions', () => ({ institutionsApi: { getAll: vi.fn() } }));

const read = async () => {
  const { result } = renderHook(() => useInstitutionChoices());
  const first = result.current;
  await act(async () => {});
  return [first, result.current];
};

describe('useInstitutionChoices', () => {
  beforeEach(() => {
    vi.mocked(institutionsApi.getAll).mockReset();
    useAuthStore.setState({ actingAsUserId: null });
  });

  it('tells not read yet, read and failed apart', async () => {
    vi.mocked(institutionsApi.getAll).mockResolvedValueOnce([]);
    expect(await read()).toEqual([undefined, []]);
    vi.mocked(institutionsApi.getAll).mockRejectedValueOnce(new Error('down'));
    expect(await read()).toEqual([undefined, null]);
  });

  it('asks nothing for somebody acting for another person, who would be refused', async () => {
    useAuthStore.setState({ actingAsUserId: 'owner' });
    expect(await read()).toEqual([undefined, undefined]);
    expect(institutionsApi.getAll).not.toHaveBeenCalled();
  });
});
