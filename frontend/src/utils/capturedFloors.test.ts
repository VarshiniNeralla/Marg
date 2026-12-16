import { describe, expect, it } from 'vitest';
import { capturedTowerNames, captureTimeMs, formatVisit, groupCapturedFloors } from './capturedFloors';

const cap = (id: string, tower: string, floor: string, at: string | undefined, over: Record<string, string> = {}) => ({
  id, projectId: 'p1', projectName: 'My Home Apas', towerName: tower, floorLabel: floor, capturedAt: at, uploadedAt: at, ...over,
});

describe('groupCapturedFloors', () => {
  it('counts captures per tower and floor', () => {
    const rows = groupCapturedFloors([
      cap('1', 'Tower 1', 'Floor 34', '2026-12-12T08:00:00Z'),
      cap('2', 'Tower 1', 'Floor 34', '2026-12-12T08:05:00Z'),
      cap('3', 'Tower 1', 'Floor 37', '2026-12-12T09:00:00Z'),
      cap('4', 'Tower 2', 'Floor 15', '2026-12-11T09:00:00Z'),
    ]);
    expect(rows.map(r => [r.towerName, r.floorLabel, r.captureCount])).toEqual([
      ['Tower 1', 'Floor 37', 1], ['Tower 1', 'Floor 34', 2], ['Tower 2', 'Floor 15', 1],
    ]);
  });

  it('reports the newest capture as the last visit and counts visits by calendar day', () => {
    const [row] = groupCapturedFloors([
      cap('1', 'Tower 3', 'Floor 42', '2026-12-09T05:00:00Z'),
      cap('2', 'Tower 3', 'Floor 42', '2026-12-09T05:30:00Z'),
      cap('3', 'Tower 3', 'Floor 42', '2026-12-12T05:00:00Z'),
    ]);
    expect(row.captureCount).toBe(3);
    expect(row.lastVisitMs).toBe(Date.parse('2026-12-12T05:00:00Z'));
    expect(row.firstVisitMs).toBe(Date.parse('2026-12-09T05:00:00Z'));
    expect(row.visitCount).toBe(2);
  });

  it('orders towers naturally (Tower 2 before Tower 10) and floors from the top down', () => {
    const rows = groupCapturedFloors([
      cap('1', 'Tower 10', 'Floor 3', '2026-12-10T00:00:00Z'),
      cap('2', 'Tower 2', 'Floor 3', '2026-12-10T00:00:00Z'),
      cap('3', 'Tower 2', 'Floor 11', '2026-12-10T00:00:00Z'),
      cap('4', 'Tower 2', 'Ground', '2026-12-10T00:00:00Z'),
    ]);
    expect(rows.map(r => `${r.towerName}/${r.floorLabel}`)).toEqual([
      'Tower 2/Floor 11', 'Tower 2/Floor 3', 'Tower 2/Ground', 'Tower 10/Floor 3',
    ]);
  });

  it('keeps the same tower and floor in different projects apart', () => {
    const rows = groupCapturedFloors([
      cap('1', 'Tower 1', 'Floor 2', '2026-12-10T00:00:00Z'),
      cap('2', 'Tower 1', 'Floor 2', '2026-12-10T00:00:00Z', { projectId: 'p2', projectName: 'Other' }),
    ]);
    expect(rows).toHaveLength(2);
  });

  it('falls back to the upload time, and tolerates a capture with no date', () => {
    expect(captureTimeMs({ capturedAt: undefined, uploadedAt: '2026-12-10T00:00:00Z' })).toBe(Date.parse('2026-12-10T00:00:00Z'));
    const [row] = groupCapturedFloors([cap('1', 'Tower 1', 'Floor 2', undefined)]);
    expect(row.captureCount).toBe(1);
    expect(row.lastVisitMs).toBe(0);
    expect(row.visitCount).toBe(0);
    expect(formatVisit(0)).toBe('-');
  });

  it('treats a timestamp without a zone as UTC, like the server sends them', () => {
    expect(captureTimeMs({ capturedAt: '2026-12-10T08:00:00', uploadedAt: undefined })).toBe(Date.parse('2026-12-10T08:00:00Z'));
  });

  it('lists the towers that have captures, in order', () => {
    const rows = groupCapturedFloors([cap('1', 'Tower 10', 'F1', '2026-12-10T00:00:00Z'), cap('2', 'Tower 2', 'F1', '2026-12-10T00:00:00Z')]);
    expect(capturedTowerNames(rows)).toEqual(['Tower 2', 'Tower 10']);
  });
});
