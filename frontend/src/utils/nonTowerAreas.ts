/**
 * Non-tower areas: basements, podium, terraces, the clubhouse and other common areas.
 *
 * They are stored as floors, so every existing screen (captures, analysis, reports) works on them unchanged.
 * A floor's `number` is unique inside its container, so each kind gets its own range:
 *   -N..-1  basements          0  ground floor          1..N  floors above
 *   100+    podium levels      1000  terrace            2000+  other named areas
 * Towers hold their own basements and terrace. The clubhouse, the podium and "other areas" live in their own
 * containers (marked with `areaKind` on the tower record) so they never count as towers.
 */
import { floorLabel } from './floorNaming';

export const PODIUM_BASE = 100;
export const TERRACE_NUMBER = 1000;
export const OTHER_BASE = 2000;
export const MAX_PODIUM = 10;
export const MAX_CLUBHOUSE_FLOORS = 20;
export const MAX_OTHER_AREAS = 30;

export const CLUBHOUSE_NAME = 'Clubhouse';
export const OTHER_AREAS_NAME = 'Other Areas';

export const PODIUM_NAME = 'Podium';

export type AreaKind = 'clubhouse' | 'podium' | 'common';

/** Ideas offered as one-tap chips for the "other areas" list. */
export const OTHER_AREA_SUGGESTIONS = ['Parking', 'Gym', 'Swimming pool', 'Landscape', 'STP', 'Pump room', 'Security cabin', 'Entrance lobby'];

export interface FloorSpec { number: number; label: string }

const whole = (v: number, max: number): number => (Number.isFinite(v) ? Math.max(0, Math.min(max, Math.floor(v))) : 0);

/** Label for a floor number, including the ranges used by non-tower areas. */
export function areaFloorLabel(n: number): string {
  if (n === TERRACE_NUMBER) return 'Terrace';
  if (n >= PODIUM_BASE && n < TERRACE_NUMBER) return `Podium ${n - PODIUM_BASE}`;
  return floorLabel(n);
}

export interface TowerAreasConfig {
  /** Levels below ground to have in the tower (existing ones are kept). */
  basements: number;
  /** The tower's own terrace. */
  terrace: boolean;
}

/** Floors a tower should have for this configuration, minus any number it already has. */
export function planTowerAreas(cfg: TowerAreasConfig, existing: Iterable<number>): FloorSpec[] {
  const have = new Set(existing);
  const want: FloorSpec[] = [];
  for (let n = -whole(cfg.basements, 10); n < 0; n++) want.push({ number: n, label: floorLabel(n) });
  if (cfg.terrace) want.push({ number: TERRACE_NUMBER, label: 'Terrace' });
  return want.filter(f => !have.has(f.number));
}

export interface PodiumConfig {
  /** Podium levels (1..N). */
  levels: number;
  /** A terrace on top of the podium. */
  terrace: boolean;
}

export function planPodium(cfg: PodiumConfig, existing: Iterable<number>): FloorSpec[] {
  const have = new Set(existing);
  const want: FloorSpec[] = [];
  for (let i = 1; i <= whole(cfg.levels, MAX_PODIUM); i++) want.push({ number: PODIUM_BASE + i, label: `Podium ${i}` });
  if (cfg.terrace) want.push({ number: TERRACE_NUMBER, label: 'Podium Terrace' });
  return want.filter(f => !have.has(f.number));
}

export interface ClubhouseConfig {
  basements: number;
  ground: boolean;
  /** Floors above the ground floor. */
  above: number;
  /** The clubhouse's own terrace, separate from every tower terrace. */
  terrace: boolean;
}

export function planClubhouse(cfg: ClubhouseConfig, existing: Iterable<number>): FloorSpec[] {
  const have = new Set(existing);
  const want: FloorSpec[] = [];
  for (let n = -whole(cfg.basements, 10); n < 0; n++) want.push({ number: n, label: `Clubhouse ${floorLabel(n)}` });
  if (cfg.ground) want.push({ number: 0, label: 'Clubhouse Ground Floor' });
  for (let n = 1; n <= whole(cfg.above, MAX_CLUBHOUSE_FLOORS); n++) want.push({ number: n, label: `Clubhouse Floor ${n}` });
  if (cfg.terrace) want.push({ number: TERRACE_NUMBER, label: 'Clubhouse Terrace' });
  return want.filter(f => !have.has(f.number));
}

/** Other named areas, numbered from OTHER_BASE. Blank and repeated names are dropped; existing labels are kept. */
export function planOtherAreas(names: string[], existing: { number: number; label: string }[]): FloorSpec[] {
  const haveLabels = new Set(existing.map(f => f.label.trim().toLowerCase()));
  let next = Math.max(OTHER_BASE - 1, ...existing.map(f => f.number)) + 1;
  const out: FloorSpec[] = [];
  for (const raw of names.slice(0, MAX_OTHER_AREAS)) {
    const label = raw.trim().replace(/\s+/g, ' ').slice(0, 60);
    const key = label.toLowerCase();
    if (!label || haveLabels.has(key)) continue;
    haveLabels.add(key);
    out.push({ number: next++, label });
  }
  return out;
}

/** True for the clubhouse / podium / other-areas containers, which are not towers. */
export const isAreaContainer = (t: { areaKind?: string | null }): boolean => t.areaKind === 'clubhouse' || t.areaKind === 'podium' || t.areaKind === 'common';
