import { describe, it, expect, vi, beforeEach } from 'vitest';
import apiClient from './api';
import { superannuationApi, superannuationYearOf } from './superannuation';

vi.mock('./api', () => ({
  default: { get: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

describe('superannuationYearOf', () => {
  it.each([
    ['2026-06-30', 2026],
    ['2026-07-01', 2027],
    ['2027-06-30', 2027],
  ])('puts %s in the year ending %i', (ymd, year) => {
    expect(superannuationYearOf(ymd)).toBe(year);
  });
});

describe('superannuationApi', () => {
  beforeEach(() => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: {} });
    vi.mocked(apiClient.put).mockResolvedValue({ data: {} });
    vi.mocked(apiClient.delete).mockResolvedValue({ data: undefined });
  });

  it('calls each route', async () => {
    await superannuationApi.getSettings();
    await superannuationApi.updateSettings({} as never);
    await superannuationApi.listFunds();
    await superannuationApi.upsertFund('acc-1', '2045-07-01');
    await superannuationApi.removeFund('acc-1');
    await superannuationApi.getSummary(2027);
    expect(apiClient.get).toHaveBeenCalledWith('/superannuation/settings');
    expect(apiClient.put).toHaveBeenCalledWith('/superannuation/settings', {});
    expect(apiClient.get).toHaveBeenCalledWith('/superannuation/funds');
    expect(apiClient.put).toHaveBeenCalledWith('/superannuation/funds/acc-1', { preservationDate: '2045-07-01' });
    expect(apiClient.delete).toHaveBeenCalledWith('/superannuation/funds/acc-1');
    expect(apiClient.get).toHaveBeenCalledWith('/superannuation/summary', { params: { financialYear: 2027 } });
  });
});
