import { useEffect, useMemo } from 'react';
import { useWorkflowStore } from '@store/workflowStore';
import { refreshCoreIfStale, useWorkspaceLoadStore } from '@store/workspaceLoad';
import { groupCapturedFloors, sortCapturedFloors, type CapturedFloorRow } from '@/utils/capturedFloors';
import { toMs } from '@/utils/analyticsStats';
import type { MockCapture } from '@/data/mockData';

export interface ProjectTotals { captures: number; capturesLast7Days: number; inReview: number; processed: number; rooms: number }
const NONE: ProjectTotals = { captures: 0, capturesLast7Days: 0, inReview: 0, processed: 0, rooms: 0 };

/**
 * Totals per project and the captured-floors rows. An opened project is counted from its records (so a change made
 * here shows at once); any other comes ready-made from the server.
 */
export function useWorkspaceTotals(): { byProject: Map<string, ProjectTotals>; capturedFloors: CapturedFloorRow[] } {
  const mode = useWorkspaceLoadStore(s => s.mode);
  const stats = useWorkspaceLoadStore(s => s.stats);
  const loads = useWorkspaceLoadStore(s => s.loads);
  const projects = useWorkflowStore(s => s.projects);
  const captures = useWorkflowStore(s => s.captures);
  const rooms = useWorkflowStore(s => s.rooms);
  useEffect(() => { void refreshCoreIfStale(); }, []);

  return useMemo(() => {
    const live = projects.filter(p => !(p as { archived?: boolean }).archived).map(p => p.id);
    const counted = new Set(live.filter(id => mode !== 'onDemand' || loads[id] === 'ready' || !stats));
    const own = captures.filter(c => counted.has(c.projectId));
    const byProject = new Map<string, ProjectTotals>();
    for (const id of live) byProject.set(id, counted.has(id) ? { ...NONE } : { ...NONE, ...stats?.projects[id] });
    const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
    for (const c of own as MockCapture[]) {
      const t = byProject.get(c.projectId)!;
      t.captures += 1;
      if (c.status === 'review') t.inReview += 1;
      else if (c.status === 'processed') t.processed += 1;
      const at = toMs(c.capturedAt || c.uploadedAt);
      if (at !== null && at >= weekAgo) t.capturesLast7Days += 1;
    }
    for (const r of rooms) if (counted.has(r.projectId)) byProject.get(r.projectId)!.rooms += 1;

    const liveIds = new Set(live);
    const rows = [
      ...groupCapturedFloors(own),
      ...(stats?.capturedFloors ?? []).filter(r => liveIds.has(r.projectId) && !counted.has(r.projectId)),
    ];
    return { byProject, capturedFloors: sortCapturedFloors(rows) };
  }, [mode, stats, loads, projects, captures, rooms]);
}

export function sumTotals(byProject: Map<string, ProjectTotals>): ProjectTotals {
  const sum = { ...NONE };
  for (const t of byProject.values()) for (const k of Object.keys(sum) as (keyof ProjectTotals)[]) sum[k] += t[k];
  return sum;
}
