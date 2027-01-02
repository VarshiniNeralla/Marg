import { create } from 'zustand';
import { workflowApiService, type TowerImportJob } from '@/services/workflowApiService';
import { useAuthStore } from './authStore';
import { useWorkflowStore } from './workflowStore';
import { flushWriteQueue, unsentWritesForTowers } from './writeQueue';

/**
 * Copies of a whole tower ("Import from Tower") and of one floor's points ("Copy Capture Points"). The copy itself runs on the SERVER: this store only starts one and shows how far
 * it is, so leaving the page, closing the browser or losing the connection does not stop or damage it.
 */
const SEEN_KEY = 'sitesurelabs-tower-imports-seen-v1';

function readSeen(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]');
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export const isTowerImportActive = (job: TowerImportJob): boolean => job.state === 'queued' || job.state === 'running';

/** "8 of 50 floors · 1,290 points", from what the server has really saved. */
export function towerImportProgress(job: TowerImportJob): string {
  return `${job.floorsDone} of ${job.floorsTotal} floors · ${job.pinsCopied.toLocaleString('en-IN')} points`;
}

export function towerImportPct(job: TowerImportJob): number {
  return job.floorsTotal ? Math.round((job.floorsDone / job.floorsTotal) * 100) : 0;
}

const nf = (n: number) => n.toLocaleString('en-IN');

/** Card and window texts, for both kinds of copy. */
export function copyTitle(job: TowerImportJob): string {
  if (job.kind === 'points') {
    if (isTowerImportActive(job)) return `Copying points from ${job.sourceFloor}`;
    return job.state === 'completed' ? `Points copied in ${job.targetTowerName}` : `Point copy in ${job.targetTowerName} needs attention`;
  }
  if (isTowerImportActive(job)) return `Copying ${job.sourceTowerName} to ${job.targetTowerName}`;
  return job.state === 'completed' ? `${job.targetTowerName} is ready` : `Copy to ${job.targetTowerName} needs attention`;
}

export function copySummary(job: TowerImportJob): string {
  return job.kind === 'points'
    ? `${nf(job.pinsCopied)} points on ${job.floorsCopied} floors`
    : `${job.floorsCopied} plans and ${nf(job.pinsCopied)} points copied`;
}

interface TowerImportState {
  jobs: TowerImportJob[];
  /** Finished copies this person already closed. */
  seen: string[];
  /** The last request failed: what is shown may be out of date (the copy itself goes on). */
  offline: boolean;
  refresh: () => Promise<void>;
  start: (args: { sourceTowerId: string; targetTowerId: string }) => Promise<TowerImportJob>;
  startPoints: (args: {
    towerId: string; sourceFloorId: string; sourceFloorPlanId?: string; targetFloorIds: string[]; replaceExisting: boolean;
  }) => Promise<TowerImportJob>;
  markSeen: (jobId: string) => void;
  clear: () => void;
}

let request = 0;

/** Reading the copied plans and points back normally takes seconds; a stuck request must not hide the result for good. */
const SHOW_RESULT_AFTER_MS = 30_000;
const pause = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms); });

/** The server copies what the SERVER has. Anything still waiting in this browser would be left out of the copy. */
function assertAllSent(towerIds: string[]): void {
  const local = useWorkflowStore.getState();
  const unsent = unsentWritesForTowers(towerIds, id =>
    (local.capturePins.find(p => p.id === id) ?? local.floorPlans.find(p => p.id === id))?.towerId);
  if (!unsent) return;
  flushWriteQueue();
  const these = towerIds.length > 1 ? 'these towers' : 'this tower';
  throw new Error(unsent === 'waiting'
    ? `Your latest changes to ${these} are still being saved. Wait a few seconds, then try again.`
    : `Some of your changes to ${these} could not be saved, so they would be missing from the copy. Refresh the page, check the floors you edited last, then try again.`);
}

/** The old points that were replaced leave this screen, then the new ones are read. */
async function showResult(ended: TowerImportJob[]): Promise<void> {
  const workflow = useWorkflowStore.getState();
  for (const job of ended.filter(j => j.floorsReplaced > 0)) {
    try { workflow.dropReplacedPins(await workflowApiService.listReplacedPins(job.jobId)); } catch { /* they go at a later refresh */ }
  }
  await Promise.allSettled([...new Set(ended.map(j => j.projectId))].map(id => workflow.resyncFromServer(id)));
}

export const useTowerImportStore = create<TowerImportState>((set, get) => ({
  jobs: [],
  seen: readSeen(),
  offline: false,

  async refresh() {
    if (!useAuthStore.getState().user) return;
    const mine = ++request;
    try {
      const jobs = await workflowApiService.listTowerImports();
      if (mine !== request || !Array.isArray(jobs)) return;   // a newer answer is on its way
      const wasActive = new Set(get().jobs.filter(isTowerImportActive).map(j => j.jobId));
      const ended = new Map(jobs.filter(j => wasActive.has(j.jobId) && !isTowerImportActive(j)).map(j => [j.jobId, j]));
      // "Ready" is only announced once the copied plans and points are on this screen too, so until then a copy that
      // has just ended still shows as running (with its final numbers).
      set({ jobs: jobs.map(j => (ended.has(j.jobId) ? { ...j, state: 'running' as const } : j)), offline: false });
      if (ended.size === 0) return;
      await Promise.race([showResult([...ended.values()]), pause(SHOW_RESULT_AFTER_MS)]);
      set(s => ({ jobs: s.jobs.map(j => ended.get(j.jobId) ?? j) }));
    } catch {
      if (mine === request) set({ offline: true });
    }
  },

  async start({ sourceTowerId, targetTowerId }) {
    assertAllSent([sourceTowerId, targetTowerId]);
    const job = await workflowApiService.startTowerImport(sourceTowerId, targetTowerId);
    request += 1;   // an older list, still on its way, does not know this job
    set(s => ({ jobs: [job, ...s.jobs.filter(j => j.jobId !== job.jobId)], offline: false }));
    return job;
  },

  async startPoints({ towerId, ...body }) {
    assertAllSent([towerId]);
    const job = await workflowApiService.startPointsCopy(body);
    request += 1;
    set(s => ({ jobs: [job, ...s.jobs.filter(j => j.jobId !== job.jobId)], offline: false }));
    return job;
  },

  markSeen(jobId) {
    const seen = [...get().seen.filter(id => id !== jobId), jobId].slice(-50);
    set({ seen });
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch { /* then it is only remembered until a reload */ }
  },

  clear: () => { request += 1; set({ jobs: [], offline: false }); },
}));
