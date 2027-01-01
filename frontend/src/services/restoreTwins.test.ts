import { describe, expect, it, vi } from 'vitest';

vi.mock('./apiClient', () => ({ default: {} }));
import { restoreTwins } from './workflowApiService';

describe('restoreTwins', () => {
  it('puts back the second spelling, on the record and on its media, and leaves a different value alone', () => {
    const r = { id: 'c', thumbnailUrl: 't', mediaAssets: [{ originalUrl: 'a', original_url: 'b', previewUrl: 'p' }] } as Record<string, unknown>;
    restoreTwins(r);
    expect(r).toEqual({
      id: 'c', thumbnailUrl: 't', thumbnail_url: 't',
      mediaAssets: [{ originalUrl: 'a', original_url: 'b', previewUrl: 'p', preview_url: 'p' }],
      media_assets: [{ originalUrl: 'a', original_url: 'b', previewUrl: 'p', preview_url: 'p' }],
    });
  });
});
