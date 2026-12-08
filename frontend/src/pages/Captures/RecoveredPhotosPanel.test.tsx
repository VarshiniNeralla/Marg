import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/services/workflowApiService', () => ({
  workflowApiService: { listRecoveredPhotos: vi.fn(), dismissRecoveredPhoto: vi.fn(), assignRecoveredPhoto: vi.fn(), importRecoveredPhotos: vi.fn() },
}));

import RecoveredPhotosView from './RecoveredPhotosPanel';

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
