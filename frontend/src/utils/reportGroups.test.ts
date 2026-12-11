import { describe, expect, it } from 'vitest';
import { groupReports } from './reportGroups';
import type { FloorSummary } from '@/services/constructionProgressService';

const f = (over: Partial<FloorSummary>): FloorSummary => ({
  floorId: 'f', projectId: 'p1', projectName: 'Apas', towerId: 't1', towerName: 'Tower 1', floorName: 'Floor 1',
  overallProgressPct: 50, overallStatus: 'in_progress', lastInspection: '2026-12-01', analyzed: true, ...over,
});

describe('groupReports', () => {
  it('groups by project, tower, floor in natural order and skips unanalysed floors', () => {
    const rows = [
      f({ floorId: 'a', floorName: 'Floor 10', towerId: 't1' }),
      f({ floorId: 'b', floorName: 'Floor 2', towerId: 't1', overallProgressPct: 30 }),
      f({ floorId: 'c', floorName: 'Floor 1', towerId: 't2', towerName: 'Tower 2' }),
      f({ floorId: 'd', floorName: 'Floor 3', analyzed: false }),
      f({ floorId: 'e', projectId: 'p0', projectName: 'Alpha', towerId: 't9', towerName: 'Tower 9' }),
    ];
    const g = groupReports(rows);
    expect(g.map(p => p.projectName)).toEqual(['Alpha', 'Apas']);
    const apas = g[1];
    expect(apas.towers.map(t => t.towerName)).toEqual(['Tower 1', 'Tower 2']);
    expect(apas.towers[0].floors.map(x => x.floorName)).toEqual(['Floor 2', 'Floor 10']);
    expect(apas.floorCount).toBe(3);
    expect(apas.towers[0].avgPct).toBe(40);
  });

  it('has a null average when no floor has a number', () => {
    const g = groupReports([f({ overallProgressPct: null })]);
    expect(g[0].avgPct).toBeNull();
  });
});
