import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';

vi.mock('@mui/icons-material', () => ({ StopCircleRounded: () => null }));
vi.mock('@/services/constructionProgressService', () => ({ constructionProgressService: {} }));

import { StopAnalysisView } from './StopAnalysisControl';

const noop = () => {};
const view = (over: Partial<Parameters<typeof StopAnalysisView>[0]> = {}) =>
  renderToString(<StopAnalysisView phase="idle" isProject onAsk={noop} onConfirm={noop} onKeep={noop} {...over} />);

describe('StopAnalysisView', () => {
  it('starts as a single quiet Stop analysis button', () => {
    const html = view();
    expect(html).toContain('Stop analysis');
    expect(html).not.toContain('Yes, stop');
  });

  it('asks once before stopping, and says finished floors are kept for a project run', () => {
    const html = view({ phase: 'confirm' });
    expect(html).toContain('Stop this analysis now?');
    expect(html).toContain('Yes, stop');
    expect(html).toContain('Keep running');
    expect(html).toContain('Floors already finished keep their results');
  });

  it('words the floor-run confirmation differently', () => {
    expect(view({ phase: 'confirm', isProject: false })).toContain('no new result is saved');
  });

  it('shows Stopping… and disables both buttons while the request is in flight', () => {
    const html = view({ phase: 'stopping' });
    expect(html).toContain('Stopping…');
    expect((html.match(/disabled=""/g) ?? []).length).toBe(2);
  });

  it('shows an error under the button when stopping failed', () => {
    const html = view({ error: 'Could not stop the analysis. Please try again.' });
    expect(html).toContain('role="alert"');
    expect(html).toContain('Could not stop the analysis');
  });
});
