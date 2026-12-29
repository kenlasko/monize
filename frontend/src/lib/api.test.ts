import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Capture the interceptor handlers registered when api.ts is imported. The
// axios mock makes `axios.create` return a callable stub (the client itself is
// invoked as a function during retries) whose `interceptors.*.use` records the
// success/error handlers so the tests can drive them directly.
//
// api.ts keeps module-level singletons (isLoggingOut, isRefreshingToken, the
// failed-request queue, refresh promises). To keep each test independent we
// reset the module registry and re-import api.ts in beforeEach, which also
// re-registers the interceptor handlers below.
const requestHandlers: {
  onFulfilled?: (config: unknown) => unknown;
  onRejected?: (error: unknown) => unknown;
} = {};
const responseHandlers: {
  onFulfilled?: (response: unknown) => unknown;
  onRejected?: (error: unknown) => unknown;
} = {};

// The callable client stub. `apiClient(config)` is used to replay retried
// requests, so it must be a function. We track its calls and resolve with a
// sentinel so the interceptor's retry branch returns something inspectable.
const clientCalls: unknown[] = [];
const clientStub = vi.fn((config: unknown) => {
  clientCalls.push(config);
  return Promise.resolve({ data: 'retried', config });
});

// Stable raw-axios mocks. They must survive vi.resetModules() so that the
// fresh api.ts import (which calls the bare axios.get/post for refresh/logout)
// shares the same spies the tests assert against. vi.hoisted keeps them alive
// across module-registry resets.
const rawAxios = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock('axios', () => {
  const create = vi.fn(() => {
    const client = clientStub as unknown as {
      interceptors: {
        request: { use: (f: unknown, r: unknown) => void };
        response: { use: (f: unknown, r: unknown) => void };
      };
    };
    client.interceptors = {
      request: {
        use: (onFulfilled: unknown, onRejected: unknown) => {
          requestHandlers.onFulfilled = onFulfilled as never;
          requestHandlers.onRejected = onRejected as never;
        },
      },
      response: {
        use: (onFulfilled: unknown, onRejected: unknown) => {
          responseHandlers.onFulfilled = onFulfilled as never;
          responseHandlers.onRejected = onRejected as never;
        },
      },
    };
    return client;
  });

  return {
    AxiosError: class AxiosError extends Error {},
    default: {
      create,
      get: rawAxios.get,
      post: rawAxios.post,
    },
  };
});

const rawCookies = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('js-cookie', () => ({
  default: rawCookies,
}));

const logoutSpy = vi.fn();
const setUserSpy = vi.fn();
let signedInUser: { id: string; mustChangePassword: boolean } | null = null;
let isAuthenticated = true;
vi.mock('@/store/authStore', () => ({
  useAuthStore: {
    getState: () => ({
      logout: logoutSpy,
      setUser: setUserSpy,
      isAuthenticated,
      user: signedInUser,
    }),
  },
}));

const setBackendDownSpy = vi.fn();
vi.mock('@/store/connectionStore', () => ({
  useConnectionStore: {
    getState: () => ({ setBackendDown: setBackendDownSpy }),
  },
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

const mockCookieGet = rawCookies.get;
const mockAxiosGet = rawAxios.get;
const mockAxiosPost = rawAxios.post;

async function loadApi() {
  vi.resetModules();
  await import('./api');
}

function makeError(overrides: Record<string, unknown>) {
  return {
    config: { url: '/some', headers: {} },
    response: undefined,
    code: undefined,
    ...overrides,
  } as never;
}

describe('apiClient interceptors', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    clientCalls.length = 0;
    clientStub.mockImplementation((config: unknown) => {
      clientCalls.push(config);
      return Promise.resolve({ data: 'retried', config });
    });
    Object.defineProperty(window, 'location', {
      value: { pathname: '/dashboard', replace: vi.fn() },
      writable: true,
      configurable: true,
    });
    await loadApi();
  });

  describe('request interceptor', () => {
    it('injects X-CSRF-Token header from cookie', () => {
      mockCookieGet.mockReturnValue('csrf-abc');
      const config = { headers: {}, method: 'get', url: '/x' };
      const result = requestHandlers.onFulfilled!(config) as {
        headers: Record<string, string>;
      };
      expect(result.headers['X-CSRF-Token']).toBe('csrf-abc');
      expect(result.headers['X-Client-Timezone']).toBeDefined();
    });

    it('does not overwrite an existing X-Client-Timezone header', () => {
      mockCookieGet.mockReturnValue(undefined);
      const config = {
        headers: { 'X-Client-Timezone': 'Europe/Paris' },
        method: 'post',
        url: '/y',
      };
      const result = requestHandlers.onFulfilled!(config) as {
        headers: Record<string, string>;
      };
      expect(result.headers['X-Client-Timezone']).toBe('Europe/Paris');
      expect(result.headers['X-CSRF-Token']).toBeUndefined();
    });

    it('rejects on request error', async () => {
      const err = new Error('boom');
      await expect(requestHandlers.onRejected!(err)).rejects.toBe(err);
    });
  });

  describe('response interceptor', () => {
    it('passes through successful responses', () => {
      const response = { data: 1 };
      expect(responseHandlers.onFulfilled!(response)).toBe(response);
    });

    it('clears a refused Undo after a successful write but not after a read', async () => {
      const signal = await import('./undoRedoSignal');
      signal.markUndoRefused('refused');
      responseHandlers.onFulfilled!({ data: 1, config: { method: 'get' } });
      expect(signal.getUndoRefusal()).toBe('refused');
      responseHandlers.onFulfilled!({ data: 1, config: { method: 'post' } });
      expect(signal.getUndoRefusal()).toBeNull();
    });

    it('marks backend down on 502', async () => {
      const error = makeError({ response: { status: 502 } });
      await expect(responseHandlers.onRejected!(error)).rejects.toBe(error);
      expect(setBackendDownSpy).toHaveBeenCalled();
    });

    it('marks backend down on network error (no response)', async () => {
      const error = makeError({ response: undefined });
      await expect(responseHandlers.onRejected!(error)).rejects.toBe(error);
      expect(setBackendDownSpy).toHaveBeenCalled();
    });

    it('does not mark backend down on client timeout', async () => {
      const error = makeError({
        response: undefined,
        code: 'ECONNABORTED',
      });
      await expect(responseHandlers.onRejected!(error)).rejects.toBe(error);
      expect(setBackendDownSpy).not.toHaveBeenCalled();
    });

    it('refreshes CSRF and retries on 403 CSRF error', async () => {
      mockAxiosGet.mockResolvedValue({});
      mockCookieGet.mockReturnValue('new-csrf');
      const error = makeError({
        config: { url: '/data', headers: {} },
        response: {
          status: 403,
          // The message is translated; only the code is the same for everybody.
          data: { message: 'Jeton CSRF invalide', errorCode: 'CSRF_TOKEN_REJECTED' },
        },
      });
      const result = (await responseHandlers.onRejected!(error)) as {
        data: string;
      };
      expect(mockAxiosGet).toHaveBeenCalledWith('/api/v1/auth/csrf-refresh', {
        withCredentials: true,
      });
      expect(result.data).toBe('retried');
      const retried = clientCalls[0] as { headers: Record<string, string> };
      expect(retried.headers['X-CSRF-Token']).toBe('new-csrf');
    });

    it('rejects when CSRF refresh fails', async () => {
      mockAxiosGet.mockRejectedValue(new Error('refresh failed'));
      const error = makeError({
        config: { url: '/data', headers: {} },
        response: {
          status: 403,
          data: { message: 'Invalid CSRF token', errorCode: 'CSRF_TOKEN_REJECTED' },
        },
      });
      await expect(responseHandlers.onRejected!(error)).rejects.toBe(error);
      expect(clientCalls.length).toBe(0);
    });

    describe('a CSRF token that expired after the access token', () => {
      const refused = (url: string) =>
        makeError({
          config: { url, headers: {} },
          response: { status: 403, data: { errorCode: 'CSRF_TOKEN_REJECTED' } },
        });
      const refreshCalls = () =>
        mockAxiosPost.mock.calls.filter(([url]) => url === '/api/v1/auth/refresh');

      beforeEach(() => {
        mockAxiosGet.mockRejectedValue(makeError({ response: { status: 401, data: {} } }));
      });
      afterEach(() => {
        isAuthenticated = true;
      });

      it('renews the session and retries', async () => {
        mockAxiosPost.mockResolvedValue({});
        mockCookieGet.mockReturnValue('renewed-csrf');

        await expect(responseHandlers.onRejected!(refused('/data'))).resolves.toMatchObject({
          data: 'retried',
        });

        expect(refreshCalls()).toHaveLength(1);
        const retried = clientCalls[0] as { headers: Record<string, string> };
        expect(retried.headers['X-CSRF-Token']).toBe('renewed-csrf');
      });

      it('renews it once for a save and a read refused together', async () => {
        mockAxiosPost.mockResolvedValue({});
        const read = makeError({
          config: { url: '/accounts', headers: {} },
          response: { status: 401 },
        });
        await Promise.all([
          responseHandlers.onRejected!(refused('/data')),
          responseHandlers.onRejected!(read),
        ]);
        expect(refreshCalls()).toHaveLength(1);
        expect(clientCalls).toHaveLength(2);
      });

      const refusedRefresh = () => makeError({ response: { status: 401, data: {} } });

      it('ends a session the server refuses to renew', async () => {
        mockAxiosPost.mockRejectedValueOnce(refusedRefresh()).mockResolvedValue({});
        const error = refused('/data');
        await expect(responseHandlers.onRejected!(error)).rejects.toBe(error);
        expect(logoutSpy).toHaveBeenCalledTimes(1);
      });

      it.each([
        ['the server cannot be reached', undefined],
        ['the server is restarting', { status: 502, data: {} }],
        ['the refresh is rate-limited', { status: 429, data: {} }],
      ])('keeps the session and the page when %s', async (_label, response) => {
        mockAxiosPost.mockRejectedValue(makeError({ response }));
        const error = refused('/data');
        await expect(responseHandlers.onRejected!(error)).rejects.toBe(error);
        expect(logoutSpy).not.toHaveBeenCalled();
      });

      it('ends it once for a save and a read refused together', async () => {
        mockAxiosPost.mockRejectedValueOnce(refusedRefresh()).mockResolvedValue({});
        const read = makeError({
          config: { url: '/accounts', headers: {} },
          response: { status: 401 },
        });
        await Promise.allSettled([
          responseHandlers.onRejected!(refused('/data')),
          responseHandlers.onRejected!(read),
        ]);
        expect(logoutSpy).toHaveBeenCalledTimes(1);
      });

      it('leaves a sign-out that started meanwhile to finish by itself', async () => {
        mockAxiosPost.mockImplementationOnce(async () => {
          isAuthenticated = false;
          throw refusedRefresh();
        });
        const error = refused('/data');
        await expect(responseHandlers.onRejected!(error)).rejects.toBe(error);
        expect(logoutSpy).not.toHaveBeenCalled();
      });

      it('leaves a request that outlived its sign-out alone', async () => {
        isAuthenticated = false;
        const error = refused('/push/subscriptions');
        await expect(responseHandlers.onRejected!(error)).rejects.toBe(error);
        expect(refreshCalls()).toHaveLength(0);
        expect(logoutSpy).not.toHaveBeenCalled();
      });
    });

    it('ignores 403 that is not a CSRF error', async () => {
      const error = makeError({
        config: { url: '/data', headers: {} },
        response: { status: 403, data: { message: 'Forbidden' } },
      });
      await expect(responseHandlers.onRejected!(error)).rejects.toBe(error);
      expect(mockAxiosGet).not.toHaveBeenCalled();
    });

    describe('when the API starts asking for a password change', () => {
      const refusal = {
        status: 403,
        data: { message: 'refused', errorCode: 'PASSWORD_CHANGE_REQUIRED' },
      };
      const refused = () => makeError({ config: { url: '/accounts', headers: {} }, response: refusal });
      let replaceSpy: ReturnType<typeof vi.fn>;

      beforeEach(() => {
        signedInUser = { id: 'u1', mustChangePassword: false };
        replaceSpy = vi.fn();
        Object.defineProperty(window, 'location', {
          value: { pathname: '/dashboard', replace: replaceSpy },
          writable: true,
          configurable: true,
        });
      });

      afterEach(() => {
        signedInUser = null;
      });

      it('reads the profile again, once, so the reader is sent to the change', async () => {
        const profile = { id: 'u1', mustChangePassword: true };
        mockAxiosGet.mockResolvedValue({ data: profile });
        const errors = [refused(), refused()];

        await Promise.all(
          errors.map((error) => expect(responseHandlers.onRejected!(error)).rejects.toBe(error)),
        );

        expect(mockAxiosGet).toHaveBeenCalledTimes(1);
        expect(mockAxiosGet).toHaveBeenCalledWith('/api/v1/auth/profile', { withCredentials: true });
        expect(setUserSpy).toHaveBeenCalledWith(profile);
        expect(logoutSpy).not.toHaveBeenCalled();
      });

      it('signs out when the profile is refused too, as it is while acting for an owner', async () => {
        mockAxiosGet.mockRejectedValue({ response: refusal });
        mockAxiosPost.mockResolvedValue({});
        const error = refused();

        await expect(responseHandlers.onRejected!(error)).rejects.toBe(error);

        expect(setUserSpy).not.toHaveBeenCalled();
        expect(logoutSpy).toHaveBeenCalledTimes(1);
        expect(mockAxiosPost).toHaveBeenCalledWith('/api/v1/auth/logout', {}, { withCredentials: true });
        expect(replaceSpy).toHaveBeenCalledWith('/login');
      });

      it('still learns of it on a request whose CSRF token was just replaced', async () => {
        mockAxiosGet.mockResolvedValue({ data: { id: 'u1', mustChangePassword: true } });
        const error = makeError({
          config: { url: '/accounts', headers: {}, _csrfRetried: true },
          response: refusal,
        });
        await expect(responseHandlers.onRejected!(error)).rejects.toBe(error);
        expect(setUserSpy).toHaveBeenCalledTimes(1);
      });

      it('keeps the session when the profile could not be read', async () => {
        mockAxiosGet.mockRejectedValue(new Error('offline'));
        const error = refused();
        await expect(responseHandlers.onRejected!(error)).rejects.toBe(error);
        expect(logoutSpy).not.toHaveBeenCalled();
      });

      it('does nothing more once the change is known to be due', async () => {
        signedInUser = { id: 'u1', mustChangePassword: true };
        const error = refused();
        await expect(responseHandlers.onRejected!(error)).rejects.toBe(error);
        expect(mockAxiosGet).not.toHaveBeenCalled();
      });
    });

    /**
     * Why the restore upload's ticket refusal is a 403 and not a 401. The upload
     * body is the whole backup artifact, so a retry is a silent re-upload of it,
     * and a failed refresh logs the user out mid-restore. This pins the property
     * that choice depends on: a 403 that is not a CSRF error is handed back
     * untouched, whatever route it came from.
     */
    it('does not re-upload a restore refused for a missing upload ticket', async () => {
      const error = makeError({
        config: { url: '/backup/restore', headers: {} },
        response: {
          status: 403,
          data: {
            message:
              'A restore upload needs a current upload ticket. Request one from POST /api/v1/backup/restore/ticket and retry.',
          },
        },
      });
      await expect(responseHandlers.onRejected!(error)).rejects.toBe(error);
      expect(clientCalls.length).toBe(0);
      expect(mockAxiosPost).not.toHaveBeenCalled();
    });

    it('refreshes token and retries on 401', async () => {
      mockAxiosPost.mockResolvedValue({});
      mockCookieGet.mockReturnValue('csrf-after-refresh');
      const error = makeError({
        config: { url: '/protected', headers: {} },
        response: { status: 401 },
      });
      const result = (await responseHandlers.onRejected!(error)) as {
        data: string;
      };
      expect(mockAxiosPost).toHaveBeenCalledWith(
        '/api/v1/auth/refresh',
        {},
        { withCredentials: true },
      );
      expect(result.data).toBe('retried');
      const retried = clientCalls[0] as { headers: Record<string, string> };
      expect(retried.headers['X-CSRF-Token']).toBe('csrf-after-refresh');
    });

    describe('cross-tab refresh lock', () => {
      const originalLocks = Object.getOwnPropertyDescriptor(
        navigator,
        'locks',
      );

      function installLocks(request: ReturnType<typeof vi.fn>) {
        Object.defineProperty(navigator, 'locks', {
          value: { request },
          configurable: true,
        });
      }

      afterEach(() => {
        if (originalLocks) {
          Object.defineProperty(navigator, 'locks', originalLocks);
        } else {
          delete (navigator as { locks?: unknown }).locks;
        }
      });

      it('runs the refresh inside one browser-wide lock', async () => {
        // Two tabs refreshing with the same cookie read as token theft on the
        // server; the lock makes the second tab wait and send the rotated one.
        const order: string[] = [];
        const request = vi.fn(
          async (name: string, callback: () => Promise<boolean>) => {
            order.push(`acquire:${name}`);
            const result = await callback();
            order.push('release');
            return result;
          },
        );
        installLocks(request);
        mockAxiosPost.mockImplementation(async () => {
          order.push('refresh');
          return {};
        });
        mockCookieGet.mockReturnValue('csrf');

        const { attemptTokenRefresh } = await import('./api');
        await expect(attemptTokenRefresh()).resolves.toBe(true);

        expect(order).toEqual([
          'acquire:monize-token-refresh',
          'refresh',
          'release',
        ]);
      });

      it('reports a failed refresh through the lock', async () => {
        installLocks(
          vi.fn((_name: string, callback: () => Promise<boolean>) =>
            callback(),
          ),
        );
        mockAxiosPost.mockRejectedValue(new Error('401'));

        const { attemptTokenRefresh } = await import('./api');
        await expect(attemptTokenRefresh()).resolves.toBe(false);
        expect(mockAxiosPost).toHaveBeenCalledTimes(1);
      });

      it('refreshes unlocked when the lock is refused', async () => {
        installLocks(vi.fn().mockRejectedValue(new Error('SecurityError')));
        mockAxiosPost.mockResolvedValue({});

        const { attemptTokenRefresh } = await import('./api');
        await expect(attemptTokenRefresh()).resolves.toBe(true);
        expect(mockAxiosPost).toHaveBeenCalledTimes(1);
      });
    });

    it('queues concurrent 401 requests during a refresh', async () => {
      let resolveRefresh: (value: unknown) => void = () => {};
      mockAxiosPost.mockReturnValue(
        new Promise((resolve) => {
          resolveRefresh = resolve;
        }),
      );
      mockCookieGet.mockReturnValue('queued-csrf');

      const first = responseHandlers.onRejected!(
        makeError({
          config: { url: '/first', headers: {} },
          response: { status: 401 },
        }),
      );
      const second = responseHandlers.onRejected!(
        makeError({
          config: { url: '/second', headers: {} },
          response: { status: 401 },
        }),
      );

      // Token refresh resolves; the in-flight request retries directly and the
      // queued request is released via processQueue and then replayed.
      resolveRefresh({});

      const [firstResult, secondResult] = (await Promise.all([
        first,
        second,
      ])) as Array<{ data: string }>;
      // Both the original (in-flight) and the queued request were retried.
      expect(firstResult.data).toBe('retried');
      expect(secondResult.data).toBe('retried');
      expect(clientStub).toHaveBeenCalledTimes(2);
      // Only one token refresh happened despite two concurrent 401s.
      expect(mockAxiosPost).toHaveBeenCalledTimes(1);
      // The queued request also picked up the refreshed CSRF token.
      const queuedReplay = clientCalls[clientCalls.length - 1] as {
        headers: Record<string, string>;
      };
      expect(queuedReplay.headers['X-CSRF-Token']).toBe('queued-csrf');
    });

    it('logs out and redirects to /login when refresh fails', async () => {
      mockAxiosPost
        .mockRejectedValueOnce(new Error('refresh failed'))
        .mockResolvedValueOnce({});
      const replaceSpy = vi.fn();
      Object.defineProperty(window, 'location', {
        value: { pathname: '/dashboard', replace: replaceSpy },
        writable: true,
        configurable: true,
      });
      const error = makeError({
        config: { url: '/protected', headers: {} },
        response: { status: 401 },
      });
      await expect(responseHandlers.onRejected!(error)).rejects.toBe(error);
      expect(logoutSpy).toHaveBeenCalled();
      expect(mockAxiosPost).toHaveBeenCalledWith(
        '/api/v1/auth/logout',
        {},
        { withCredentials: true },
      );
      expect(replaceSpy).toHaveBeenCalledWith('/login');
    });

    it('swallows logout request errors during forced logout', async () => {
      mockAxiosPost.mockRejectedValue(new Error('everything failed'));
      const replaceSpy = vi.fn();
      Object.defineProperty(window, 'location', {
        value: { pathname: '/dashboard', replace: replaceSpy },
        writable: true,
        configurable: true,
      });
      const error = makeError({
        config: { url: '/protected', headers: {} },
        response: { status: 401 },
      });
      await expect(responseHandlers.onRejected!(error)).rejects.toBe(error);
      expect(logoutSpy).toHaveBeenCalled();
      expect(replaceSpy).toHaveBeenCalledWith('/login');
    });

    it('leaves a 401 alone while a sign-out is under way', async () => {
      const { beginSignOut, endSignOut } = await import('./logout-state');
      beginSignOut();
      try {
        const error = makeError({
          config: { url: '/protected', headers: {} },
          response: { status: 401 },
        });
        await expect(responseHandlers.onRejected!(error)).rejects.toBe(error);
        expect(mockAxiosPost).not.toHaveBeenCalled();
        expect(logoutSpy).not.toHaveBeenCalled();
        expect(window.location.replace).not.toHaveBeenCalled();
      } finally {
        endSignOut();
      }
    });

    it('does not refresh on 401 for an unauth (business) endpoint', async () => {
      const error = makeError({
        config: { url: '/auth/login', headers: {} },
        response: { status: 401 },
      });
      await expect(responseHandlers.onRejected!(error)).rejects.toBe(error);
      expect(mockAxiosPost).not.toHaveBeenCalled();
      expect(logoutSpy).not.toHaveBeenCalled();
    });

    it('does not retry a 401 that was already retried', async () => {
      const error = makeError({
        config: { url: '/protected', headers: {}, _authRetried: true },
        response: { status: 401 },
      });
      await expect(responseHandlers.onRejected!(error)).rejects.toBe(error);
      expect(mockAxiosPost).not.toHaveBeenCalled();
    });
  });
});
