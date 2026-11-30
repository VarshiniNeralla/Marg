import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import DateViewControls from './DateViewControls';

const noop = () => undefined;
const two = [
  { id: 'a', dateLabel: '17 Nov 2026, 02:26 pm' },
  { id: 'b', dateLabel: '21 Nov 2026, 11:44 am', isLatest: true },
];
const props = { timeline: two, selectedId: 'b', onSelect: noop, beforeId: 'a', afterId: 'b', onBeforeChange: noop, onAfterChange: noop, onViewChange: noop };

describe('DateViewControls', () => {
  it('offers the three ways to look at the dates, with the chosen one pressed', () => {
    const html = renderToString(<DateViewControls {...props} view="beforeAfter" />);
    for (const label of ['One date', 'With latest', 'Before &amp; After']) expect(html).toContain(label);
    expect(html).toMatch(/data-testid="view-beforeAfter"[^>]*|aria-pressed="true"[^>]*data-testid="view-beforeAfter"/);
    expect(html).toContain('Any two dates side by side');
  });

  it('Before & After shows a Before and an After date picker', () => {
    const html = renderToString(<DateViewControls {...props} view="beforeAfter" />);
    expect(html).toContain('Before');
    expect(html).toContain('After');
    expect(html).toContain('data-testid="before-select"');
    expect(html).toContain('data-testid="after-select"');
  });

  it('One date shows a single picker', () => {
    const html = renderToString(<DateViewControls {...props} view="single" />);
    expect(html).toContain('data-testid="date-select"');
    expect(html).not.toContain('data-testid="before-select"');
  });

  it('with one capture there is nothing to compare, only a note', () => {
    const html = renderToString(<DateViewControls {...props} timeline={[two[0]]} view="single" />);
    expect(html).toContain('Recapture this floor to add another date');
    expect(html).not.toContain('One date');
  });
});
