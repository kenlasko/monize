import { vi } from 'vitest';

// Vitest cannot convert jsdom Files to Node Blobs. Staged previews only need
// opaque URLs, so keep the real files and stub the URL lifecycle for each test.
export function mockObjectUrls() {
  let id = 0;
  const create = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:preview-${++id}`);
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

  return () => {
    create.mockRestore();
    revoke.mockRestore();
  };
}
