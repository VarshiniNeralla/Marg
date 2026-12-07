import { describe, expect, it } from 'vitest';
import { floorsWithCaptures } from './locationFilters';

const options = [
  { id: 'all', label: 'All floors' },
  { id: 'cf1', label: 'Clubhouse Floor 1' },
  { id: 'f1', label: 'Floor 1' },
  { id: 'f3', label: 'Floor 3' },
  { id: 'f4', label: 'Floor 4' },
];
const counts: Record<string, number> = { all: 2945, cf1: 0, f1: 16, f3: 0, f4: 110 };

describe('floorsWithCaptures', () => {
  it('hides floors with no captures and keeps All floors', () => {
    const ids = floorsWithCaptures(options, id => counts[id] ?? 0).map(o => o.id);
    expect(ids).toEqual(['all', 'f1', 'f4']);
  });

  it('keeps the currently selected floor even when it has no captures', () => {
    const ids = floorsWithCaptures(options, id => counts[id] ?? 0, 'f3').map(o => o.id);
    expect(ids).toEqual(['all', 'f1', 'f3', 'f4']);
  });
});
