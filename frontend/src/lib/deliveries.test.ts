import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('./api', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

import apiClient from './api';
import { deliveriesApi } from './deliveries';

const client = vi.mocked(apiClient);

describe('deliveriesApi', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    client.get.mockResolvedValue({ data: [] });
    client.post.mockResolvedValue({ data: { id: 'd1' } });
    client.patch.mockResolvedValue({ data: { id: 'd1' } });
    client.delete.mockResolvedValue({ data: undefined });
  });

  it('reads the list by state, a transaction\'s deliveries and the unmatched events', async () => {
    await deliveriesApi.list('past');
    expect(client.get).toHaveBeenCalledWith('/deliveries', { params: { state: 'past' } });
    await deliveriesApi.list();
    expect(client.get).toHaveBeenLastCalledWith('/deliveries', { params: { state: 'active' } });
    await deliveriesApi.forTransaction('t1');
    expect(client.get).toHaveBeenLastCalledWith('/deliveries/transaction/t1');
    await deliveriesApi.listUnmatched();
    expect(client.get).toHaveBeenLastCalledWith('/deliveries/unmatched');
  });

  it('writes through the matching routes', async () => {
    await deliveriesApi.startTracking({ transactionId: 't1', status: 'in_transit' });
    expect(client.post).toHaveBeenLastCalledWith('/deliveries', { transactionId: 't1', status: 'in_transit' });
    await deliveriesApi.update('d1', { carrier: 'UPS' });
    expect(client.patch).toHaveBeenCalledWith('/deliveries/d1', { carrier: 'UPS' });
    await deliveriesApi.addEvent('d1', { status: 'delivered' });
    expect(client.post).toHaveBeenLastCalledWith('/deliveries/d1/events', { status: 'delivered' });
    await deliveriesApi.linkEvent('e1', 't2');
    expect(client.post).toHaveBeenLastCalledWith('/deliveries/events/e1/link', { transactionId: 't2' });
    await deliveriesApi.dismissEvent('e1');
    expect(client.post).toHaveBeenLastCalledWith('/deliveries/events/e1/dismiss');
    await deliveriesApi.stopTracking('d1');
    expect(client.delete).toHaveBeenLastCalledWith('/deliveries/d1');
    await deliveriesApi.removeEvent('e1');
    expect(client.delete).toHaveBeenLastCalledWith('/deliveries/events/e1');
  });
});
