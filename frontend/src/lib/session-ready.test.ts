import { describe, it, expect } from 'vitest';
import { selectSessionReady } from './session-ready';

describe('selectSessionReady', () => {
  it.each([
    ['signed out', { isAuthenticated: false, user: null }, false],
    ['signed in', { isAuthenticated: true, user: { mustChangePassword: false } }, true],
    // The profile is fetched after a reload; the flag alone says signed in.
    ['signed in, profile not loaded yet', { isAuthenticated: true, user: null }, true],
    ['held at a password change', { isAuthenticated: true, user: { mustChangePassword: true } }, false],
  ])('%s', (_label, state, ready) => {
    expect(selectSessionReady(state)).toBe(ready);
  });
});
