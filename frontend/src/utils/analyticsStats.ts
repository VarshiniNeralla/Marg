/**
 * Pure aggregation behind the Dashboard Analytics page and the role dashboards.
 *
 * Rules that keep the numbers honest:
 *  - Everything is counted for LIVE projects only (not archived / recycle-binned). Captures, tours, plans and capture
 *    points of an archived project used to be counted while its floors were not, so ratios could pass 100%.
 *  - Days and weeks are Indian Standard Time (UTC+5:30), whatever time zone the device is set to.
 *  - A tour has no publish date of its own; it is dated by its capture. Tours whose capture date is unknown are left
 *    out of the trend (they used to be dropped into the current week).
 */
import { parseServerTime } from '@/utils/notificationTime';
import { computeProjectCoverage } from '@/utils/projectCoverage';

export const IST_OFFSET_MS = 5.5 * 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;
const WEEK_MS = 7 * DAY_MS;

// ── Minimal structural types (the store types satisfy these) ─────────────────
export interface AProject { id: string; name: string; archived?: boolean; status?: string }
export interface ATower { id: string; projectId: string; name?: string }
export interface AFloor { id: string; towerId: string; label?: string; number?: number }
export interface APlan { floorId: string; projectId?: string }
export interface APin { floorId: string; projectId?: string; captureIds?: string[] }
export interface ACapture {
  id: string; projectId: string; status?: string; capturedAt?: string; uploadedAt?: string;
  roomName?: string; towerName?: string; floorLabel?: string; projectName?: string;
}
export interface ATour { id: string; captureId?: string; projectId: string; status?: string; managerReviewed?: boolean }
export interface AProgressFloor {
  floorId: string; projectId: string; towerId: string; analyzed: boolean; overallProgressPct: number | null;
  projectName?: string; towerName?: string; floorName?: string;
}

// ── Time (IST) ───────────────────────────────────────────────────────────────
/** Epoch ms of a server timestamp (bare timestamps are UTC), or null. */
export function toMs(raw?: string | null): number | null {
  const ms = parseServerTime(raw ?? null);
  if (ms !== null) return ms;
  if (!raw) return null;
  const fallback = Date.parse(raw);
  return Number.isNaN(fallback) ? null : fallback;
}

/** Epoch ms (real UTC instant) of the 00:00 IST that starts the IST day containing `ms`. */
export function startOfIstDay(ms: number): number {
  return Math.floor((ms + IST_OFFSET_MS) / DAY_MS) * DAY_MS - IST_OFFSET_MS;
}

/** Monday 00:00 IST of the week containing `ms`. */
export function startOfIstWeek(ms: number): number {
  const dayStart = startOfIstDay(ms);
  const dow = new Date(dayStart + IST_OFFSET_MS).getUTCDay(); // 0 = Sunday in IST
  return dayStart - ((dow + 6) % 7) * DAY_MS;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function formatIstDayMonth(ms: number): string {
  const d = new Date(ms + IST_OFFSET_MS);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

export interface WeekBucket { label: string; start: number; end: number }

/** The last `count` IST weeks (Mon-Sun), oldest first; the last bucket is the current week. */
export function buildIstWeekBuckets(now: number, count = 8): WeekBucket[] {
  const thisWeek = startOfIstWeek(now);
  const out: WeekBucket[] = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const start = thisWeek - i * WEEK_MS;
    out.push({ label: formatIstDayMonth(start), start, end: start + WEEK_MS });
  }
  return out;
}

export function countPerBucket(times: Array<number | null>, buckets: WeekBucket[]): number[] {
  const counts = buckets.map(() => 0);
  for (const t of times) {
    if (t === null) continue;
    const idx = buckets.findIndex(b => t >= b.start && t < b.end);
    if (idx >= 0) counts[idx] += 1;
  }
  return counts;
}

const captureTime = (c: ACapture) => toMs(c.capturedAt || c.uploadedAt);

/** Captures made today / this week (IST) / in the last 7 days. */
export function captureActivity(captures: ACapture[], now: number) {
  const dayStart = startOfIstDay(now);
  const weekStart = startOfIstWeek(now);
  let today = 0; let thisWeek = 0; let last7 = 0;
  for (const c of captures) {
    const t = captureTime(c);
    if (t === null || t > now) continue;
    if (t >= dayStart) today += 1;
    if (t >= weekStart) thisWeek += 1;
    if (now - t <= WEEK_MS) last7 += 1;
  }
  return { today, thisWeek, last7Days: last7 };
}

// ── Scoping ──────────────────────────────────────────────────────────────────
export interface AnalyticsInput {
  projectId: string;
  projects: AProject[];
  towers: ATower[];
  floors: AFloor[];
  floorPlans: APlan[];
  captures: ACapture[];
  tours: ATour[];
  pins: APin[];
  progress: AProgressFloor[];
}

/** Ids of projects that are not archived (the recycle bin holds archived ones). */
export function liveProjectIds(projects: AProject[]): Set<string> {
  return new Set(projects.filter(p => !p.archived).map(p => p.id));
}

export function scopeAnalytics(input: AnalyticsInput) {
  const live = liveProjectIds(input.projects);
  const inScope = (id?: string | null) =>
    !!id && live.has(id) && (input.projectId === 'all' || id === input.projectId);

  const projects = input.projects.filter(p => inScope(p.id));
  const towers = input.towers.filter(t => inScope(t.projectId));
  const towerIds = new Set(towers.map(t => t.id));
  const floors = input.floors.filter(f => towerIds.has(f.towerId));
  const floorIds = new Set(floors.map(f => f.id));
  return {
    projects,
    towers,
    floors,
    // Plans and points belong to a floor of a live project; matching on the floor is exact, project id is the fallback.
    floorPlans: input.floorPlans.filter(fp => floorIds.has(fp.floorId) || (!fp.floorId && inScope(fp.projectId))),
    pins: input.pins.filter(p => floorIds.has(p.floorId) || (!p.floorId && inScope(p.projectId))),
    captures: input.captures.filter(c => inScope(c.projectId)),
    tours: input.tours.filter(t => inScope(t.projectId)),
    progress: input.progress.filter(f => inScope(f.projectId)),
  };
}
export type ScopedAnalytics = ReturnType<typeof scopeAnalytics>;

// ── Headline numbers ─────────────────────────────────────────────────────────
export function computeInsights(s: ScopedAnalytics) {
  const pendingCaptures = s.captures.filter(c => c.status === 'review').length;
  const published = s.tours.filter(t => t.status === 'published');
  const tourSignOffBacklog = published.filter(t => !t.managerReviewed).length;
  const pinsWithCapture = s.pins.filter(p => (p.captureIds?.length ?? 0) > 0).length;
  const floorsMapped = new Set(s.floorPlans.map(fp => fp.floorId)).size;
  const analyzed = s.progress.filter(f => f.analyzed && f.overallProgressPct != null);
  return {
    pendingCaptures,
    publishedTours: published.length,
    draftTours: s.tours.length - published.length,
    tourSignOffBacklog,
    pinsTotal: s.pins.length,
    pinsWithCapture,
    pinCoverage: s.pins.length ? Math.round((pinsWithCapture / s.pins.length) * 100) : 0,
    floorsMapped,
    floorsTotal: s.floors.length,
    floorPlanCoverage: s.floors.length ? Math.round((floorsMapped / s.floors.length) * 100) : 0,
    analyzedFloors: analyzed.length,
    capturedFloors: s.progress.length,
    avgProgress: analyzed.length
      ? Math.round(analyzed.reduce((sum, f) => sum + (f.overallProgressPct ?? 0), 0) / analyzed.length)
      : null as number | null,
    captureTotal: s.captures.length,
  };
}

export function captureTrend(s: ScopedAnalytics, buckets: WeekBucket[]) {
  return countPerBucket(s.captures.map(captureTime), buckets);
}

/** Published tours per week, dated by their capture (see file header). */
export function tourTrend(s: ScopedAnalytics, buckets: WeekBucket[]) {
  const byId = new Map(s.captures.map(c => [c.id, c]));
  const times = s.tours.filter(t => t.status === 'published').map(t => {
    const c = t.captureId ? byId.get(t.captureId) : undefined;
    return c ? captureTime(c) : null;
  });
  return countPerBucket(times, buckets);
}

// ── Project -> tower breakdown and gaps ──────────────────────────────────────
export interface TowerRow {
  towerId: string; name: string; floors: number; floorsMapped: number; floorsCaptured: number;
  pins: number; pinsCaptured: number; coverage: number; avgProgress: number | null; analyzedFloors: number;
}
export interface ProjectRow {
  id: string; name: string; captures: number; tours: number; floors: number; floorsMapped: number;
  floorsCaptured: number; pins: number; pinsCaptured: number; coverage: number; startedFloors: number;
  avgProgress: number | null; analyzedFloors: number; towers: TowerRow[];
}

const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

export function projectBreakdown(s: ScopedAnalytics): ProjectRow[] {
  const mappedFloors = new Set(s.floorPlans.map(fp => fp.floorId));
  const pinsByFloor = new Map<string, APin[]>();
  for (const p of s.pins) pinsByFloor.set(p.floorId, [...(pinsByFloor.get(p.floorId) ?? []), p]);
  const progressByFloor = new Map(s.progress.filter(f => f.analyzed && f.overallProgressPct != null).map(f => [f.floorId, f]));

  const rows = s.projects.map(p => {
    const towers = s.towers.filter(t => t.projectId === p.id).map(t => {
      const floors = s.floors.filter(f => f.towerId === t.id);
      const pins = floors.flatMap(f => pinsByFloor.get(f.id) ?? []);
      const { score } = computeProjectCoverage(floors.map(f => f.id), pins.map(x => ({ floorId: x.floorId, captureIds: x.captureIds })));
      const prog = floors.map(f => progressByFloor.get(f.id)).filter((x): x is AProgressFloor => !!x);
      return {
        towerId: t.id, name: t.name || 'Tower', floors: floors.length,
        floorsMapped: floors.filter(f => mappedFloors.has(f.id)).length,
        floorsCaptured: floors.filter(f => (pinsByFloor.get(f.id) ?? []).some(x => (x.captureIds?.length ?? 0) > 0)).length,
        pins: pins.length, pinsCaptured: pins.filter(x => (x.captureIds?.length ?? 0) > 0).length,
        coverage: score, avgProgress: avg(prog.map(f => f.overallProgressPct ?? 0)), analyzedFloors: prog.length,
      } satisfies TowerRow;
    });
    const towerIds = new Set(towers.map(t => t.towerId));
    const floors = s.floors.filter(f => towerIds.has(f.towerId));
    const pins = floors.flatMap(f => pinsByFloor.get(f.id) ?? []);
    const cov = computeProjectCoverage(floors.map(f => f.id), pins.map(x => ({ floorId: x.floorId, captureIds: x.captureIds })));
    const prog = floors.map(f => progressByFloor.get(f.id)).filter((x): x is AProgressFloor => !!x);
    return {
      id: p.id, name: p.name,
      captures: s.captures.filter(c => c.projectId === p.id).length,
      tours: s.tours.filter(t => t.projectId === p.id && t.status === 'published').length,
      floors: floors.length,
      floorsMapped: floors.filter(f => mappedFloors.has(f.id)).length,
      floorsCaptured: towers.reduce((n, t) => n + t.floorsCaptured, 0),
      pins: pins.length, pinsCaptured: pins.filter(x => (x.captureIds?.length ?? 0) > 0).length,
      coverage: cov.score, startedFloors: cov.startedFloors,
      avgProgress: avg(prog.map(f => f.overallProgressPct ?? 0)), analyzedFloors: prog.length, towers,
    } satisfies ProjectRow;
  });
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

export interface CoverageGaps {
  floorsWithoutPlan: number;
  floorsWithPlanNoCapture: number;
  floorsCapturedNotAnalysed: number;
}

/** Where work is missing: floors with no plan, floors with a plan but nothing captured, captured but not analysed. */
export function coverageGaps(s: ScopedAnalytics): CoverageGaps {
  const mapped = new Set(s.floorPlans.map(fp => fp.floorId));
  const captured = new Set(s.pins.filter(p => (p.captureIds?.length ?? 0) > 0).map(p => p.floorId));
  const analysed = new Set(s.progress.filter(f => f.analyzed).map(f => f.floorId));
  return {
    floorsWithoutPlan: s.floors.filter(f => !mapped.has(f.id)).length,
    floorsWithPlanNoCapture: s.floors.filter(f => mapped.has(f.id) && !captured.has(f.id)).length,
    floorsCapturedNotAnalysed: s.floors.filter(f => captured.has(f.id) && !analysed.has(f.id)).length,
  };
}

/** Newest captures first. */
export function recentCaptures(captures: ACapture[], limit = 6): ACapture[] {
  return captures
    .map(c => ({ c, t: captureTime(c) }))
    .filter((x): x is { c: ACapture; t: number } => x.t !== null)
    .sort((a, b) => b.t - a.t)
    .slice(0, limit)
    .map(x => x.c);
}

export const fmtNum = (n: number) => new Intl.NumberFormat('en-IN').format(n);
export const fmtPct = (n: number | null | undefined) => (n == null ? '—' : `${Math.round(n)}%`);
