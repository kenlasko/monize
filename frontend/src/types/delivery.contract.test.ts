import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DELIVERY_STATUSES, UNMATCHED_LIST_LIMIT } from './delivery';

/** The statuses are written once on the server; this copy must list the same, in the same order. */
const BACKEND = resolve(__dirname, '../../../backend/src/deliveries/delivery-status.ts');
const LIMITS = resolve(__dirname, '../../../backend/src/deliveries/delivery-limits.ts');

describe('delivery statuses', () => {
  it('match the backend list, in order', () => {
    const source = readFileSync(BACKEND, 'utf8');
    const match = /export const DELIVERY_STATUSES = \[([^\]]*)\]/.exec(source);
    if (!match) throw new Error(`DELIVERY_STATUSES not found in ${BACKEND}`);
    const backend = [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect([...DELIVERY_STATUSES]).toEqual(backend);
  });
});

describe('delivery limits', () => {
  it('cap the unmatched list where the backend does', () => {
    const match = /export const UNMATCHED_LIST_LIMIT = (\d+);/.exec(readFileSync(LIMITS, 'utf8'));
    if (!match) throw new Error(`UNMATCHED_LIST_LIMIT not found in ${LIMITS}`);
    expect(UNMATCHED_LIST_LIMIT).toBe(Number(match[1]));
  });
});
