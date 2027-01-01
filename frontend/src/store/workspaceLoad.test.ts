import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const data = new Map<string, string>();
  const ls = {
    getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); },
    removeItem: (k: string) => { data.delete(k); }, clear: () => data.clear(), key: () => null, length: 0,
  };
  Object.assign(globalThis, { localStorage: ls, sessionStorage: ls });
});
const api = vi.hoisted(() => ({ snapshotCore: vi.fn(), snapshotProject: vi.fn() }));
vi.mock('@/services/workflowApiService', () => ({
  workflowApiService: new Proxy(api as Record<string, unknown>, { get: (t, k) => t[k as string] ?? vi.fn(async () => ({})) }),
}));
vi.mock('./fileUploadQueue', () => ({ flushFileUploadQueue: vi.fn(), reconcileStitchedCaptureMedia: vi.fn(async () => undefined) }));

import { useWorkflowStore, type WorkflowDataState } from './workflowStore';
import {
  ensureAllLoaded, ensureProjectLoaded, hydrateCore, resetWorkspaceLoads, resyncLoaded, setFullMode, useWorkspaceLoadStore,
} from './workspaceLoad';
import { keepForNextVisit } from './localOnlyRecords';
import { routeNeed } from '@/shared/components/ProjectLoading/ProjectDataGate';

const any = (x: unknown) => x as never;
const pin = (id: string, p: string, more = {}) => ({
  id, projectId: p, towerId: `t${p}`, floorId: `f${p}`, floorPlanId: `fp${p}`, roomId: `r${id}`, captureIds: [], x: 1, y: 1,
  sequenceNumber: 1, flatName: 'Flat 1', roomName: 'Hall', ...more,
});
const project = (p: string) => ({
  rooms: [{ id: `rpin${p}`, projectId: p, towerId: `t${p}`, floorId: `f${p}`, flatId: `fl${p}`, name: 'Hall', type: 'custom' }],
  captures: [{ id: `c${p}`, projectId: p, towerId: `t${p}`, roomId: `rpin${p}` }],
  capturePins: [pin(`pin${p}`, p, { captureIds: [`c${p}`] })],
  floorPlans: [{ id: `fp${p}`, projectId: p, towerId: `t${p}`, floorId: `f${p}` }],
  tours: [{ id: `w${p}`, projectId: p, status: 'published', floorPlanId: `fp${p}`, steps: [{ pinId: `pin${p}` }] }],
});
const core = (ids = ['A', 'B']) => any({
  projects: ids.map(id => ({ id, name: id })), towers: ids.map(id => ({ id: `t${id}`, projectId: id })),
  floors: ids.map(id => ({ id: `f${id}`, towerId: `t${id}`, label: 'Floor 1' })),
  flats: ids.map(id => ({ id: `fl${id}`, floorId: `f${id}`, towerId: `t${id}`, projectId: id })),
  tours: ids.map(id => ({ id: `w${id}`, projectId: id, status: 'published', floorPlanId: `fp${id}`, stepsOmitted: true, title: 'new' })),
  defects: [], notifications: [], auditLogs: [],
  stats: { projects: {}, capturedFloors: [], maxIdSuffix: 900 },
});
const ids = (k: keyof WorkflowDataState) => (useWorkflowStore.getState()[k] as { id: string }[]).map(x => x.id).sort();

beforeEach(() => {
  resetWorkspaceLoads();
  useWorkflowStore.getState().resetToSeed();
  api.snapshotProject.mockReset().mockImplementation(async (id: string) => project(id));
  api.snapshotCore.mockReset().mockImplementation(async () => core());
});
afterAll(() => vi.restoreAllMocks());

describe('loading the workspace on demand', () => {
  it('starts with lists and totals only, and numbers new ids above every existing one', () => {
    hydrateCore(core());
    expect(ids('projects')).toEqual(['A', 'B']);
    expect(ids('captures')).toEqual([]);
    expect(useWorkflowStore.getState().uidCounter).toBe(900);
  });

  it('opening projects one by one ends with exactly the records of all of them', async () => {
    hydrateCore(core());
    await ensureProjectLoaded('A');
    expect(ids('captures')).toEqual(['cA']);
    await ensureProjectLoaded('B');
    for (const [k, want] of [['captures', ['cA', 'cB']], ['capturePins', ['pinA', 'pinB']], ['rooms', ['rpinA', 'rpinB']],
      ['floorPlans', ['fpA', 'fpB']], ['tours', ['wA', 'wB']]] as const) expect(ids(k)).toEqual([...want]);
    expect(useWorkflowStore.getState().tours.every(t => t.steps?.length === 1)).toBe(true);
    expect(ids('projects')).toEqual(['A', 'B']);
  });

  it('asks the server once however many pages want the project', async () => {
    hydrateCore(core());
    await Promise.all([ensureProjectLoaded('A'), ensureProjectLoaded('A'), ensureAllLoaded()]);
    await ensureProjectLoaded('A');
    expect(api.snapshotProject.mock.calls.map(c => c[0]).sort()).toEqual(['A', 'B']);
  });

  it('keeps a point that never reached the server, with its photo and room', async () => {
    useWorkflowStore.setState({
      capturePins: [any(pin('pin77', 'A', { serverSeen: false, captureIds: ['c77'] }))],
      captures: [any({ id: 'c77', projectId: 'A', towerId: 'tA', roomId: 'rpin77' })],
      rooms: [any({ id: 'rpin77', projectId: 'A', towerId: 'tA', floorId: 'fA', flatId: 'flA', name: 'Hall', type: 'custom' })],
    });
    hydrateCore(core());
    await ensureProjectLoaded('B');
    await ensureProjectLoaded('A');
    expect(ids('capturePins')).toEqual(['pin77', 'pinA', 'pinB']);
    expect(ids('captures')).toContain('c77');
    expect(ids('rooms')).toContain('rpin77');
  });

  it('a point deleted elsewhere disappears when its project is read again, and no other project is touched', async () => {
    hydrateCore(core());
    await ensureAllLoaded();
    const b = useWorkflowStore.getState().capturePins.find(p => p.id === 'pinB');
    api.snapshotProject.mockResolvedValueOnce({ ...project('A'), capturePins: [], captures: [], rooms: [] });
    await resyncLoaded(['A']);
    expect(ids('capturePins')).toEqual(['pinB']);
    expect(useWorkflowStore.getState().capturePins[0]).toBe(b);
  });

  it('a refreshed list keeps the steps of an opened walkthrough but takes its new title', async () => {
    hydrateCore(core());
    await ensureProjectLoaded('A');
    hydrateCore(core());
    const a = useWorkflowStore.getState().tours.find(t => t.id === 'wA') as unknown as { steps: unknown[]; title: string };
    expect(a.steps).toHaveLength(1);
    expect(a.title).toBe('new');
  });

  it('a failed load is reported and can be tried again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    hydrateCore(core());
    api.snapshotProject.mockRejectedValueOnce(new Error('offline'));
    await ensureProjectLoaded('A');
    expect(useWorkspaceLoadStore.getState()).toMatchObject({ loads: { A: 'error' }, errors: { A: 'offline' } });
    await ensureProjectLoaded('A');
    expect(useWorkspaceLoadStore.getState().loads.A).toBe('ready');
  });

  it('an answer that arrives after logout is thrown away', async () => {
    hydrateCore(core());
    let answer: (v: unknown) => void = () => undefined;
    api.snapshotProject.mockReturnValueOnce(new Promise(r => { answer = r; }));
    const job = ensureProjectLoaded('A');
    await Promise.resolve();
    resetWorkspaceLoads();
    useWorkflowStore.getState().resetToSeed();
    answer(project('A'));
    await job;
    expect(ids('captures')).toEqual([]);
    expect(useWorkspaceLoadStore.getState().loads).toEqual({});
  });

  it('asks for nothing extra when the complete workspace was sent', async () => {
    setFullMode();
    await ensureProjectLoaded('A');
    await ensureAllLoaded();
    expect(api.snapshotProject).not.toHaveBeenCalled();
  });
});

describe('what the browser keeps between visits', () => {
  const big = (): WorkflowDataState => ({
    ...useWorkflowStore.getState(),
    capturePins: any([...Array.from({ length: 7000 }, (_, i) => pin(`old${i}`, "A", { serverSeen: true })),
      pin('pinNew', 'A', { serverSeen: false, captureIds: ['cNew'] })]),
    captures: any([{ id: 'cOld', roomId: 'x' }, { id: 'cNew', roomId: 'rpinNew' }]),
    rooms: any([{ id: 'x' }, { id: 'rpinNew' }]),
    floorPlans: any([{ id: 'fpA' }, { id: 'fpZ' }]),
    tours: any([{ id: 'w', steps: [{}] }]),
  });
  it('a large workspace keeps only what has not reached the server', () => {
    const kept = keepForNextVisit(big());
    expect(kept.capturePins.map(p => p.id)).toEqual(['pinNew']);
    expect(kept.captures.map(c => c.id)).toEqual(['cNew']);
    expect(kept.rooms.map(r => r.id)).toEqual(['rpinNew']);
    expect(kept.floorPlans.map(f => f.id)).toEqual(['fpA']);
    expect(kept.tours[0].steps).toBeUndefined();
  });
  it('a small workspace is kept whole', () => {
    const small = { ...big(), capturePins: big().capturePins.slice(0, 10) };
    expect(keepForNextVisit(small)).toBe(small);
  });
});

describe('which page needs which project', () => {
  it.each([
    ['/projects', { kind: 'none' }], ['/projects/new', { kind: 'none' }], ['/dashboard/admin', { kind: 'none' }], ['/captures', { kind: 'none' }],
    ['/projects/p1', { kind: 'project', id: 'p1' }], ['/projects/p1/towers/t1/floors/f1', { kind: 'project', id: 'p1' }],
    ['/floor-plans', { kind: 'none' }], ['/floor-plans/p1/t1/f1/upload', { kind: 'project', id: 'p1' }],
    ['/tours/w1', { kind: 'tour', id: 'w1' }], ['/captures/c1', { kind: 'capture', id: 'c1' }], ['/captures/upload', { kind: 'all' }],
    ['/construction-progress/f1/evidence', { kind: 'floor', id: 'f1' }], ['/construction-progress/project-analysis', { kind: 'none' }],
  ])('%s', (path, need) => expect(routeNeed(path)).toEqual(need));
});
