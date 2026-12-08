import { beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.fn();
vi.mock('./apiClient', () => ({ default: { post: (...a: unknown[]) => post(...a), get: vi.fn() } }));

import { constructionProgressService } from './constructionProgressService';

describe('analyzeProject', () => {
  beforeEach(() => {
    post.mockReset();
    post.mockResolvedValue({ data: { success: true, data: { floorsQueued: 1 } } });
  });

  it('sends only the ticked floors in the body', async () => {
    await constructionProgressService.analyzeProject('p1', { floorIds: ['f1', 'f3'], source: 'tours' });
    const [url, body, cfg] = post.mock.calls[0];
    expect(url).toBe('/construction-progress/projects/p1/analyze');
    expect(body).toEqual({ floorIds: ['f1', 'f3'] });
    expect(cfg.params).toEqual({ source: 'tours' });
  });

  it('sends no body for a whole-tower run', async () => {
    await constructionProgressService.analyzeProject('p1', { towerId: 't1' });
    const [, body, cfg] = post.mock.calls[0];
    expect(body).toBeUndefined();
    expect(cfg.params).toEqual({ towerId: 't1' });
  });
});
