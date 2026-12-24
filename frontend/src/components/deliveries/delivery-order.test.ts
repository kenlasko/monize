import { describe, it, expect } from 'vitest';
import type { DeliveryStatus } from '@/types/delivery';
import { readyForPickupFirst } from './delivery-order';

const d = (id: string, status: DeliveryStatus) => ({ id, status });

describe('readyForPickupFirst', () => {
  it('puts the orders ready for pickup first and keeps the order of each group', () => {
    const input = [d('a', 'in_transit'), d('b', 'ready_for_pickup'), d('c', 'order_received'), d('e', 'ready_for_pickup')];
    expect(readyForPickupFirst(input).map((x) => x.id)).toEqual(['b', 'e', 'a', 'c']);
  });

  it('does not mutate its input', () => {
    const input = [d('a', 'in_transit'), d('b', 'ready_for_pickup')];
    const copy = [...input];
    const result = readyForPickupFirst(input);
    expect(input).toEqual(copy);
    expect(result).not.toBe(input);
  });

  it('returns the same order when nothing is waiting, and an empty list for none', () => {
    const input = [d('a', 'in_transit'), d('b', 'delivered')];
    expect(readyForPickupFirst(input)).toEqual(input);
    expect(readyForPickupFirst([])).toEqual([]);
  });
});
