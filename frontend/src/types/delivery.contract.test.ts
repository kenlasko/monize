import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DELIVERY_STATUSES } from './delivery';

/** The statuses are written once on the server; this copy must list the same, in the same order. */
const BACKEND = resolve(__dirname, '../../../backend/src/deliveries/delivery-status.ts');

describe('delivery statuses', () => {
  it('match the backend list, in order', () => {
    const source = readFileSync(BACKEND, 'utf8');
    const match = /export const DELIVERY_STATUSES = \[([^\]]*)\]/.exec(source);
    if (!match) throw new Error(`DELIVERY_STATUSES not found in ${BACKEND}`);
    const backend = [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect([...DELIVERY_STATUSES]).toEqual(backend);
  });
});
