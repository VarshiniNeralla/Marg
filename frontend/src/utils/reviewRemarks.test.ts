import { describe, expect, it } from 'vitest';
import { STATUS_OPTIONS, markColors, markText, rangeText, remarkPath, remarkPlace } from './reviewRemarks';

describe('review remarks helpers', () => {
  it('opens the tour on the exact photo and remark', () => {
    expect(remarkPath({ id: 'n1', captureId: 'cap 1', tour: { id: 't1' } })).toBe('/tours/t1?capture=cap+1&note=n1');
  });

  it('names the place, skipping what is missing', () => {
    expect(remarkPlace({ id: 't', roomName: 'Kitchen', towerName: 'Tower 1', projectName: 'Apas', floorLabel: 'Floor 3' })).toBe('Apas · Tower 1 · Floor 3');
    expect(remarkPlace({ id: 't', roomName: 'Kitchen', towerName: '', projectName: 'Apas', floorLabel: '' })).toBe('Apas');
  });

  it('says how many marks a drawn remark has, and nothing for a plain comment', () => {
    expect(markText(0)).toBe('');
    expect(markText(1)).toBe('1 mark on the photo');
    expect(markText(3)).toBe('3 marks on the photo');
  });

  it('lists each colour of a drawing once', () => {
    const shape = (color: string) => ({ kind: 'rect' as const, color, points: [[0, 0], [1, 1]] as [number, number][] });
    expect(markColors({ annotation: { space: 'sphere', shapes: [shape('#ef4444'), shape('#3b82f6'), shape('#ef4444')] } })).toEqual(['#ef4444', '#3b82f6']);
    expect(markColors({ annotation: null })).toEqual([]);
  });

  it('shows which remarks are on screen', () => {
    expect(rangeText(2, 10, 14)).toBe('Showing 11-14 of 14');
    expect(rangeText(1, 10, 0)).toBe('');
  });

  it('filters match what the server accepts', () => {
    expect(STATUS_OPTIONS.map(o => o.value)).toEqual(['open', 'resolved', 'all']);
  });
});
