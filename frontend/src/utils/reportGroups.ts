import type { FloorSummary } from '@/services/constructionProgressService';

export interface ReportTowerGroup {
  towerId: string;
  towerName: string;
  floors: FloorSummary[];
  /** Mean progress of the floors in this tower that have a number, or null when none do. */
  avgPct: number | null;
}

export interface ReportProjectGroup {
  projectId: string;
  projectName: string;
  towers: ReportTowerGroup[];
  floorCount: number;
  avgPct: number | null;
}

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

function mean(values: number[]): number | null {
  return values.length ? values.reduce((s, v) => s + v, 0) / values.length : null;
}

/**
 * Analysed floors arranged Project > Tower > Floor, each level in natural order ("Floor 2" before "Floor 10").
 * Floors that were never analysed are left out: they have no report to show.
 */
export function groupReports(floors: FloorSummary[]): ReportProjectGroup[] {
  const projects = new Map<string, { name: string; towers: Map<string, { name: string; floors: FloorSummary[] }> }>();
  for (const f of floors) {
    if (!f.analyzed) continue;
    let p = projects.get(f.projectId);
    if (!p) { p = { name: f.projectName || 'Project', towers: new Map() }; projects.set(f.projectId, p); }
    let t = p.towers.get(f.towerId);
    if (!t) { t = { name: f.towerName || 'Tower', floors: [] }; p.towers.set(f.towerId, t); }
    t.floors.push(f);
  }
  return [...projects.entries()]
    .map(([projectId, p]) => {
      const towers = [...p.towers.entries()]
        .map(([towerId, t]) => {
          const sorted = t.floors.slice().sort((a, b) => natural(a.floorName, b.floorName));
          return {
            towerId, towerName: t.name, floors: sorted,
            avgPct: mean(sorted.map(x => x.overallProgressPct).filter((v): v is number => typeof v === 'number')),
          };
        })
        .sort((a, b) => natural(a.towerName, b.towerName));
      const all = towers.flatMap(t => t.floors);
      return {
        projectId, projectName: p.name, towers, floorCount: all.length,
        avgPct: mean(all.map(x => x.overallProgressPct).filter((v): v is number => typeof v === 'number')),
      };
    })
    .sort((a, b) => natural(a.projectName, b.projectName));
}
