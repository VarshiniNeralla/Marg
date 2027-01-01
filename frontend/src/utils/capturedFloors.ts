import type { MockCapture } from '@/data/mockData';
import { floorRank } from './floorNaming';
import { parseServerTime } from './notificationTime';

/** One floor that has captures: how many photos, on how many days, and when it was last visited. */
export interface CapturedFloorRow {
  key: string;
  projectId: string;
  projectName: string;
  towerName: string;
  floorLabel: string;
  captureCount: number;
  /** Distinct calendar days with captures: a floor revisited on two days has two visits. */
  visitCount: number;
  /** Newest capture time, ms since epoch (0 when no capture has a usable date). */
  lastVisitMs: number;
  firstVisitMs: number;
}

type CaptureLike = Pick<MockCapture, 'id' | 'projectId' | 'projectName' | 'towerName' | 'floorLabel'>
  & Partial<Pick<MockCapture, 'capturedAt' | 'uploadedAt'>>;

/** The time a photo was taken: its real capture time when recorded, otherwise when it was uploaded. */
export function captureTimeMs(c: Pick<CaptureLike, 'capturedAt' | 'uploadedAt'>): number {
  return parseServerTime(c.capturedAt) ?? parseServerTime(c.uploadedAt) ?? 0;
}

function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** Natural order of tower names: "Tower 2" before "Tower 10". */
function compareTowers(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

/** Groups captures by project, tower and floor. Towers read in order; floors run from the top down within a tower. */
export function groupCapturedFloors(captures: readonly CaptureLike[]): CapturedFloorRow[] {
  const groups = new Map<string, { row: CapturedFloorRow; days: Set<string> }>();
  for (const c of captures) {
    const tower = (c.towerName || '').trim() || 'Unassigned';
    const floor = (c.floorLabel || '').trim() || 'Unassigned';
    const key = `${c.projectId}\u0001${tower}\u0001${floor}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        days: new Set<string>(),
        row: {
          key, projectId: c.projectId, projectName: c.projectName || '', towerName: tower, floorLabel: floor,
          captureCount: 0, visitCount: 0, lastVisitMs: 0, firstVisitMs: 0,
        },
      };
      groups.set(key, g);
    }
    const ms = captureTimeMs(c);
    g.row.captureCount += 1;
    if (ms > 0) {
      g.days.add(dayKey(ms));
      if (ms > g.row.lastVisitMs) g.row.lastVisitMs = ms;
      if (g.row.firstVisitMs === 0 || ms < g.row.firstVisitMs) g.row.firstVisitMs = ms;
    }
  }
  const rows = [...groups.values()].map(({ row, days }) => ({ ...row, visitCount: days.size }));
  return sortCapturedFloors(rows);
}

/** Reading order: project, tower, then floors from the top down. */
export function sortCapturedFloors(rows: readonly CapturedFloorRow[]): CapturedFloorRow[] {
  return [...rows].sort((a, b) =>
    a.projectName.localeCompare(b.projectName)
    || compareTowers(a.towerName, b.towerName)
    || floorRank(b.floorLabel) - floorRank(a.floorLabel)
    || a.floorLabel.localeCompare(b.floorLabel, undefined, { numeric: true }));
}

/** Distinct towers present in the rows, in reading order. */
export function capturedTowerNames(rows: readonly CapturedFloorRow[]): string[] {
  return [...new Set(rows.map(r => r.towerName))].sort(compareTowers);
}

/** "12 Dec 2026, 4:05 pm", or "-" when the capture has no date. */
export function formatVisit(ms: number): string {
  if (!ms) return '-';
  const d = new Date(ms);
  const date = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
  return `${date}, ${time}`;
}
