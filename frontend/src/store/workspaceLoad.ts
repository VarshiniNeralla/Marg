/**
 * Loading the workspace on demand.
 *
 * Admins and managers used to download every record of every project at each login and refresh (about 330 MB and
 * 40 seconds). Now the login loads the "core" (projects, towers, floors, walkthrough titles and ready-made totals) and
 * a project's rooms, captures, points, plans and walkthrough steps arrive when that project is first opened.
 *
 * Field engineers keep the complete snapshot (they work offline), and so does an older server that does not know
 * about scopes: both are `mode: 'full'`, in which everything here reports "ready".
 *
 * Merging a project goes through the store's existing hydrateFromApi, so every rule that protects unsynced points,
 * waiting uploads and deletions stays in one place.
 */
import { create } from 'zustand';
import { workflowApiService, type WorkspaceStats } from '@/services/workflowApiService';
import { highestIdSuffix, useWorkflowStore, type WorkflowDataState } from './workflowStore';
import { isCreatePending, pendingWriteCount, type WriteOpName } from './writeQueue';
import { pendingUploadPins } from './pendingUploadRegistry';
import { flushFileUploadQueue, reconcileStitchedCaptureMedia } from './fileUploadQueue';
import { isUnsyncedPin } from './localOnlyRecords';
import { isLiveUploadedTour } from './tourFilters';

export type ProjectLoadState = 'loading' | 'ready' | 'error';

interface WorkspaceLoadState {
  /** 'unknown' until the first answer of this session. */
  mode: 'unknown' | 'onDemand' | 'full';
  stats: WorkspaceStats | null;
  loads: Record<string, ProjectLoadState>;
  errors: Record<string, string>;
}

const EMPTY: WorkspaceLoadState = { mode: 'unknown', stats: null, loads: {}, errors: {} };
export const useWorkspaceLoadStore = create<WorkspaceLoadState>()(() => EMPTY);

const inFlight = new Map<string, Promise<void>>();
// Raised on logout, login and retry: an answer that belongs to an earlier session is thrown away.
let generation = 0;
let coreLoadedAt = 0;
let coreRefreshing = false;

export function resetWorkspaceLoads(): void {
  generation += 1;
  coreLoadedAt = 0;
  inFlight.clear();
  useWorkspaceLoadStore.setState(EMPTY, true);
}

export function setFullMode(): void {
  useWorkspaceLoadStore.setState({ ...EMPTY, mode: 'full' }, true);
}

// ── Core ─────────────────────────────────────────────────────────────────────

type CoreData = Partial<WorkflowDataState> & { stats: WorkspaceStats };

/** Put the core into the store. Rooms, captures, points and plans already there are left exactly as they are. */
export function hydrateCore(data: CoreData): void {
  const ready = useWorkspaceLoadStore.getState().loads;
  useWorkflowStore.setState(s => {
    // The server's list, plus anything created here whose "create" has not been sent yet.
    const withUnsent = <T extends { id: string }>(api: T[] | undefined, local: T[], op: WriteOpName, keep?: Set<string>): T[] => {
      if (!api) return local;
      const ids = new Set(api.map(x => x.id));
      const extra = local.filter(x => !ids.has(x.id) && (isCreatePending(op, x.id) || keep?.has(x.id)));
      return extra.length ? [...api, ...extra] : api;
    };
    // Flats behind points that exist only on this device must stay, or those points lose their room.
    const unsentRooms = new Set(s.capturePins.filter(isUnsyncedPin).map(p => p.roomId));
    const unsentFlats = new Set(s.rooms.filter(r => unsentRooms.has(r.id)).map(r => r.flatId));

    const localTours = new Map(s.tours.map(t => [t.id, t]));
    const tours = (data.tours ?? []).filter(isLiveUploadedTour).map(t => {
      const local = localTours.get(t.id);
      // A tour of an opened project keeps its steps; its title, status and review mark come from the server.
      if (!local || ready[t.projectId] !== 'ready') return t;
      const { stepsOmitted: _o, ...fields } = t as typeof t & { stepsOmitted?: boolean };
      return { ...local, ...fields };
    });

    return {
      projects: withUnsent(data.projects, s.projects, 'createProject'),
      towers: withUnsent(data.towers, s.towers, 'createTower'),
      floors: withUnsent(data.floors, s.floors, 'createFloor'),
      flats: withUnsent(data.flats, s.flats, 'createFlat', unsentFlats),
      tours: withUnsent(tours, s.tours, 'createTour'),
      defects: data.defects ?? s.defects,
      notifications: data.notifications ?? s.notifications,
      auditLogs: data.auditLogs ?? s.auditLogs,
      // New ids must be numbered above every id in the organization, including records not downloaded here.
      uidCounter: Math.max(s.uidCounter, data.stats.maxIdSuffix, highestIdSuffix(data)),
    };
  });
  coreLoadedAt = Date.now();
  useWorkspaceLoadStore.setState({ mode: 'onDemand', stats: data.stats });
}

/** True when the answer was a core; false when an older server sent the complete snapshot instead. */
export function isCoreSnapshot(data: Partial<WorkflowDataState> & { stats?: WorkspaceStats }): data is CoreData {
  return Boolean(data.stats);
}

const CORE_FRESH_MS = 30_000;

/** Update lists and totals quietly when the user comes back to an overview page. */
export async function refreshCoreIfStale(): Promise<void> {
  const fits = () => useWorkspaceLoadStore.getState().mode === 'onDemand'
    && useWorkflowStore.getState().apiSnapshotStatus === 'ready' && pendingWriteCount() === 0;
  if (coreRefreshing || Date.now() - coreLoadedAt < CORE_FRESH_MS || !fits()) return;
  const gen = generation;
  const before = useWorkflowStore.getState();
  coreRefreshing = true;
  try {
    const data = await workflowApiService.snapshotCore();
    const now = useWorkflowStore.getState();
    // Anything changed here while the answer was on its way is newer than the answer.
    const untouched = (['projects', 'towers', 'floors', 'flats', 'tours'] as const).every(k => now[k] === before[k]);
    if (gen === generation && fits() && untouched && isCoreSnapshot(data)) hydrateCore(data);
  } catch {
    /* offline: what is on screen stays */
  } finally {
    coreRefreshing = false;
  }
}

// ── One project ──────────────────────────────────────────────────────────────

const RECORD_KEYS = ['rooms', 'captures', 'tours', 'floorPlans', 'capturePins'] as const;
const CREATE_OP: Record<(typeof RECORD_KEYS)[number], WriteOpName> = {
  rooms: 'createRoom', captures: 'createCapture', tours: 'createTour', floorPlans: 'createFloorPlan', capturePins: 'createCapturePin',
};

/** Replace one project's records with the server's, leaving every other project's records untouched. */
export function hydrateProject(projectId: string, data: Partial<WorkflowDataState>): void {
  const store = useWorkflowStore;
  const s = store.getState();
  const ownRooms = new Set(s.rooms.filter(r => r.projectId === projectId).map(r => r.id));
  const isOwn = (r: { id: string; projectId?: string; roomId?: string }) =>
    r.projectId === projectId || (!r.projectId && !!r.roomId && ownRooms.has(r.roomId));

  const before = {} as Record<string, unknown[]>;
  const own = {} as Record<string, unknown[]>;
  const others = {} as Record<string, unknown[]>;
  for (const key of RECORD_KEYS) {
    before[key] = s[key] as unknown[];
    own[key] = []; others[key] = [];
    for (const r of s[key] as { id: string }[]) (isOwn(r) ? own : others)[key].push(r);
  }

  // All of this runs in one go, so no screen ever sees the store with the other projects set aside.
  store.setState(own as Partial<WorkflowDataState>);
  try {
    store.getState().hydrateFromApi({
      projects: s.projects, towers: s.towers, floors: s.floors, flats: s.flats, defects: s.defects,
      notifications: s.notifications, auditLogs: s.auditLogs, users: s.users,
      rooms: data.rooms ?? [], captures: data.captures ?? [], tours: data.tours ?? [],
      floorPlans: data.floorPlans ?? [], capturePins: data.capturePins ?? [],
    }, { replace: true });
  } catch (err) {
    store.setState(before as Partial<WorkflowDataState>);
    throw err;
  }
  store.setState(now => {
    const next: Record<string, unknown[]> = {};
    for (const key of RECORD_KEYS) {
      const merged = now[key] as { id: string }[];
      const ids = new Set(merged.map(r => r.id));
      const unsent = (own[key] as { id: string }[]).filter(r => !ids.has(r.id) && isCreatePending(CREATE_OP[key], r.id));
      next[key] = [...others[key], ...merged, ...unsent];
    }
    return next as Partial<WorkflowDataState>;
  });
}

function setLoad(id: string, state: ProjectLoadState, error = ''): void {
  useWorkspaceLoadStore.setState(s => ({ loads: { ...s.loads, [id]: state }, errors: { ...s.errors, [id]: error } }));
}

/** Load a project's records once. `force` reads them again without hiding what is already on screen. */
export function ensureProjectLoaded(projectId: string, opts: { force?: boolean } = {}): Promise<void> {
  const { mode, loads } = useWorkspaceLoadStore.getState();
  if (!projectId || mode !== 'onDemand') return Promise.resolve();
  if (loads[projectId] === 'ready' && !opts.force) return Promise.resolve();
  const running = inFlight.get(projectId);
  if (running && !opts.force) return running;
  // Created on this device and not sent yet: the server has nothing for it.
  if (isCreatePending('createProject', projectId)) { setLoad(projectId, 'ready'); return Promise.resolve(); }

  const gen = generation;
  if (loads[projectId] !== 'ready') setLoad(projectId, 'loading');
  const job: Promise<void> = (running ?? Promise.resolve())
    .then(() => workflowApiService.snapshotProject(projectId))
    .then(data => {
      if (gen !== generation) return;
      hydrateProject(projectId, data);
      setLoad(projectId, 'ready');
      flushFileUploadQueue();
      void reconcileStitchedCaptureMedia();
    })
    .catch(err => {
      if (gen !== generation) return;
      console.error('[workspace] loading project failed', projectId, err);
      if (useWorkspaceLoadStore.getState().loads[projectId] !== 'ready') {
        setLoad(projectId, 'error', err instanceof Error && err.message ? err.message : 'Could not load this project');
      }
    })
    .finally(() => { if (inFlight.get(projectId) === job) inFlight.delete(projectId); });
  inFlight.set(projectId, job);
  return job;
}

export function liveProjectIds(): string[] {
  return useWorkflowStore.getState().projects.filter(p => !(p as { archived?: boolean }).archived).map(p => p.id);
}

/** Load every live project, two at a time. Only for pages that list the records of all projects together. */
export async function ensureAllLoaded(): Promise<void> {
  if (useWorkspaceLoadStore.getState().mode !== 'onDemand') return;
  const queue = liveProjectIds();
  const worker = async () => { for (let id = queue.shift(); id; id = queue.shift()) await ensureProjectLoaded(id); };
  await Promise.all([worker(), worker()]);
}

/** Re-read what the server holds after a long bulk operation: the named projects, or every opened one. */
export async function resyncLoaded(projectIds?: string[]): Promise<void> {
  const gen = generation;
  const core = await workflowApiService.snapshotCore();   // floors and their plan links may have changed too
  if (gen === generation && isCoreSnapshot(core)) hydrateCore(core);
  const { loads } = useWorkspaceLoadStore.getState();
  const ids = projectIds ?? Object.keys(loads).filter(id => loads[id] === 'ready');
  for (const id of ids) await ensureProjectLoaded(id, { force: true });
}

/** Projects with photos still waiting on this device are loaded in the background, so those photos can be attached. */
export async function loadProjectsWithWaitingWork(): Promise<void> {
  const waiting = pendingUploadPins();
  if (!waiting.size) return;
  const pins = useWorkflowStore.getState().capturePins.filter(p => waiting.has(p.id));
  if (pins.length < waiting.size) { await ensureAllLoaded(); return; }   // a point this browser no longer knows
  for (const id of new Set(pins.map(p => p.projectId))) await ensureProjectLoaded(id);
}
