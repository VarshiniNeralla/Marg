import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';

vi.mock('@mui/icons-material', () => ({ CloseRounded: () => null }));

import AnalysisAlertActions from './AnalysisAlertActions';

const visible = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<!-- -->/g, '');

describe('AnalysisAlertActions', () => {
  it('shows the Review button and a close button together', () => {
    const html = visible(renderToString(<AnalysisAlertActions actionLabel="Review" onAction={() => {}} onClose={() => {}} />));
    expect(html).toContain('Review');
    expect(html).toContain('aria-label="Close"');
    expect(html).toContain('data-testid="analysis-alert-close"');
  });

  it('keeps the close button for a failed run, with its own label', () => {
    const html = visible(renderToString(<AnalysisAlertActions actionLabel="Open floor" onAction={() => {}} onClose={() => {}} />));
    expect(html).toContain('Open floor');
    expect(html).toContain('aria-label="Close"');
  });

  it('still offers a close button when the alert has no link to open', () => {
    const html = visible(renderToString(<AnalysisAlertActions actionLabel={null} onAction={() => {}} onClose={() => {}} />));
    expect(html).not.toContain('Review');
    expect(html).toContain('aria-label="Close"');
  });
});
