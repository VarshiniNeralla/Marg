import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import AnalysisSourcePicker from './AnalysisSourcePicker';

const html = (value: 'captures' | 'tours') =>
  renderToStaticMarkup(<AnalysisSourcePicker value={value} onChange={() => undefined} />);

describe('AnalysisSourcePicker', () => {
  it('offers both choices and says which photos each one uses', () => {
    const h = html('captures');
    expect(h).toContain('Capture Gallery images');
    expect(h).toContain('Virtual tours');
    expect(h).toContain('This is the default.');
  });

  it('marks the chosen one', () => {
    const tours = html('tours');
    expect(tours).toMatch(/aria-pressed="true"[^>]*value="tours"|value="tours"[^>]*aria-pressed="true"/);
    expect(tours).toContain('published virtual tour');
    expect(html('captures')).toMatch(/aria-pressed="true"[^>]*value="captures"|value="captures"[^>]*aria-pressed="true"/);
  });
});
