import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/services/workflowApiService', () => ({
  workflowApiService: { listRecoveredPhotos: vi.fn(), dismissRecoveredPhoto: vi.fn(), assignRecoveredPhoto: vi.fn(), importRecoveredPhotos: vi.fn() },
}));

import RecoveredPhotosView, { photoCandidates } from './RecoveredPhotosPanel';

describe('photoCandidates', () => {
  it('tries the preview, then the panorama, then the original, without repeats', () => {
    expect(photoCandidates({ thumbnailUrl: 'https://x/t.jpg', panoramaUrl: 'https://x/p.jpg', originalUrl: 'https://x/p.jpg' }))
      .toEqual(['https://x/t.jpg', 'https://x/p.jpg']);
  });
  it('skips missing addresses', () => {
    expect(photoCandidates({ thumbnailUrl: null, panoramaUrl: 'https://x/p.jpg', originalUrl: null })).toEqual(['https://x/p.jpg']);
    expect(photoCandidates({ thumbnailUrl: null, panoramaUrl: null, originalUrl: null })).toEqual([]);
  });
});

const html = (isAdmin: boolean) => renderToStaticMarkup(
  <RecoveredPhotosView isAdmin={isAdmin} projectId="all" pageSize={12} isMobile={false} onChanged={() => undefined} />,
);

describe('RecoveredPhotosView', () => {
  it('shows the heading in the gallery', () => {
    expect(html(true)).toContain('Unassigned photos');
  });

  it('only admins get the scan control; managers just assign or hide', () => {
    expect(html(true)).toContain('Scan for unattached photos');
    expect(html(false)).not.toContain('Scan for unattached photos');
  });
});
