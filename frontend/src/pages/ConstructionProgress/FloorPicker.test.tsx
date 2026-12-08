import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import FloorPicker from './FloorPicker';

const groups = [
  { id: 't2', name: 'Tower 2', floors: [{ id: 'f10', label: 'Floor 10' }, { id: 'f9', label: 'Floor 9' }] },
  { id: 't1', name: 'Tower 1', floors: [{ id: 'f1', label: 'Floor 1' }] },
];
const noop = () => undefined;

describe('FloorPicker', () => {
  it('lists towers in order with selected counts and a search box', () => {
    const h = renderToStaticMarkup(
      <FloorPicker groups={groups} picked={new Set(['f9'])} onToggleFloor={noop} onToggleTower={noop} onSetPicked={noop} />,
    );
    expect(h.indexOf('Tower 1')).toBeLessThan(h.indexOf('Tower 2'));
    expect(h).toContain('1/2 floors');
    expect(h).toContain('0/1 floors');
    expect(h).toContain('1 of 3 selected');
    expect(h).toContain('Search towers or floors');
    expect(h).toContain('Select all');
  });
});
