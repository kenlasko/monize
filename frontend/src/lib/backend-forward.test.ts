import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchBackend, responseFromBackend } from './backend-forward';

describe('responseFromBackend', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('streams a well-behaved body through unchanged', async () => {
    const backendResponse = new Response('{"ok":true}', {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });

    const response = responseFromBackend(backendResponse);

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe('{"ok":true}');
  });

  it('ends the stream cleanly instead of rejecting when the backend connection drops mid-body', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('partial'));
      },
      pull() {
        throw new TypeError('terminated', { cause: new Error('other side closed') });
      },
    });
    const backendResponse = new Response(body, { status: 200 });

    const response = responseFromBackend(backendResponse);
    const reader = response.body!.getReader();

    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toBe('partial');

    // The underlying read rejects here; the wrapper must swallow it and end
    // the stream rather than let the rejection propagate to the caller
    // (which is what Next's own pipe would otherwise log as an unhandled
    // "failed to pipe response").
    await expect(reader.read()).resolves.toEqual({ done: true, value: undefined });
  });

  it('forwards cancellation to the backend reader', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('chunk'));
      },
      cancel,
    });
    const backendResponse = new Response(body, { status: 200 });

    const response = responseFromBackend(backendResponse);
    await response.body!.cancel('client disconnected');

    expect(cancel).toHaveBeenCalledWith('client disconnected');
  });
});

function socketClosed(): TypeError {
  return new TypeError('fetch failed', {
    cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }),
  });
}

describe('fetchBackend', () => {
  const fetchMock = vi.fn();

  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it('retries a GET once when its pooled connection was already closed', async () => {
    fetchMock
      .mockRejectedValueOnce(socketClosed())
      .mockResolvedValueOnce(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await fetchBackend('http://backend/api/v1/accounts', { method: 'GET' });

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('treats a request with no method as a GET', async () => {
    fetchMock
      .mockRejectedValueOnce(socketClosed())
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchBackend('http://backend/x', {})).resolves.toHaveProperty('status', 204);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('never replays a POST, which the backend may already have received', async () => {
    fetchMock.mockRejectedValueOnce(socketClosed());
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      fetchBackend('http://backend/api/v1/transactions', { method: 'POST', body: '{}' }),
    ).rejects.toThrow('fetch failed');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('resends a POST whose connection was refused, since it was never delivered', async () => {
    fetchMock
      .mockRejectedValueOnce(
        new TypeError('fetch failed', {
          cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
        }),
      )
      .mockResolvedValueOnce(new Response('{}', { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await fetchBackend('http://backend/api/v1/transactions', {
      method: 'POST',
      body: '{}',
    });

    expect(response.status).toBe(201);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry a failure that is not a dead connection', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed', { cause: new Error('bad url') }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchBackend('http://backend/x', { method: 'GET' })).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries only once, so a backend that is really down still fails', async () => {
    fetchMock.mockRejectedValue(
      new TypeError('fetch failed', {
        cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchBackend('http://backend/x', { method: 'GET' })).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
