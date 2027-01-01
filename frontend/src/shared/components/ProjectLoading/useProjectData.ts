import { useCallback, useEffect, useMemo } from 'react';
import { useWorkflowStore } from '@store/workflowStore';
import { ensureAllLoaded, ensureProjectLoaded, useWorkspaceLoadStore } from '@store/workspaceLoad';

export type ProjectNeed = string | 'all' | null | undefined;

export interface ProjectDataStatus {
  ready: boolean;
  error: string;
  /** Opened and total projects, when every project is needed. */
  done: number;
  total: number;
  retry: () => void;
}

/** Makes sure one project's records (or everyone's, with 'all') are in the store. Nothing needed counts as ready. */
export function useProjectData(need: ProjectNeed): ProjectDataStatus {
  const mode = useWorkspaceLoadStore(s => s.mode);
  const loads = useWorkspaceLoadStore(s => s.loads);
  const errors = useWorkspaceLoadStore(s => s.errors);
  const projects = useWorkflowStore(s => s.projects);
  const status = useWorkflowStore(s => s.apiSnapshotStatus);
  const snapshotError = useWorkflowStore(s => s.apiSnapshotError);
  const retryApiSnapshot = useWorkflowStore(s => s.retryApiSnapshot);

  const ids = useMemo(() => {
    if (!need) return [];
    if (need !== 'all') return [need];
    return projects.filter(p => !(p as { archived?: boolean }).archived).map(p => p.id);
  }, [need, projects]);

  const load = useCallback(() => {
    if (!need || mode !== 'onDemand' || status !== 'ready') return;
    void (need === 'all' ? ensureAllLoaded() : ensureProjectLoaded(need));
  }, [need, mode, status]);
  useEffect(load, [load]);

  const retry = useCallback(() => {
    if (status === 'error') retryApiSnapshot();
    else load();
  }, [status, retryApiSnapshot, load]);

  const done = ids.filter(id => loads[id] === 'ready').length;
  if (!need || mode === 'full') return { ready: true, error: '', done: ids.length, total: ids.length, retry };
  const failed = ids.find(id => loads[id] === 'error');
  const busy = ids.some(id => loads[id] === 'loading');
  const error = status === 'error' ? (snapshotError || 'Could not reach the server')
    : failed && !busy ? (errors[failed] || 'Could not load this project') : '';
  return { ready: mode === 'onDemand' && done === ids.length, error, done, total: ids.length, retry };
}
