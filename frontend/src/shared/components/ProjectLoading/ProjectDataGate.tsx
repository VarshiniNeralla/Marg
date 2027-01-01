import React, { useEffect, useState } from 'react';
import { matchPath, useLocation } from 'react-router-dom';
import { useAuthStore } from '@store/authStore';
import { useWorkflowStore } from '@store/workflowStore';
import { useWorkspaceLoadStore } from '@store/workspaceLoad';
import { captureService } from '@services/captureService';
import ProjectLoading from './ProjectLoading';
import { useProjectData, type ProjectNeed } from './useProjectData';

/** What a page needs before it can be shown. Pages with their own project picker load inside the page instead. */
export type RouteNeed =
  | { kind: 'none' } | { kind: 'all' }
  | { kind: 'project' | 'tour' | 'capture' | 'floor'; id: string };

const ALL_PROJECT_PAGES = new Set(['/admin/media', '/captures/upload', '/workflow']);

export function routeNeed(pathname: string): RouteNeed {
  if (ALL_PROJECT_PAGES.has(pathname)) return { kind: 'all' };
  const idOf = (pattern: string) => matchPath({ path: pattern, end: false }, pathname)?.params.id;
  let id = idOf('/projects/:id');
  if (id && id !== 'new') return { kind: 'project', id };
  id = idOf('/floor-plans/:id');
  if (id) return { kind: 'project', id };
  id = idOf('/tours/:id');
  if (id) return { kind: 'tour', id };
  id = idOf('/captures/:id');
  if (id) return { kind: 'capture', id };
  id = idOf('/construction-progress/:id');
  if (id && id !== 'project-analysis') return { kind: 'floor', id };
  return { kind: 'none' };
}

/** The project a capture belongs to: known already, or asked from the server (a link opened directly). */
function useCaptureProject(captureId: string | undefined): { projectId?: string; asking: boolean } {
  const known = useWorkflowStore(s => (captureId ? s.captures.find(c => c.id === captureId)?.projectId : undefined));
  const [asked, setAsked] = useState<{ id: string; projectId?: string } | null>(null);
  useEffect(() => {
    if (!captureId || known || asked?.id === captureId) return;
    let live = true;
    captureService.getCapture(captureId)
      .then(c => { if (live) setAsked({ id: captureId, projectId: (c as unknown as { projectId?: string }).projectId }); })
      .catch(() => { if (live) setAsked({ id: captureId }); });
    return () => { live = false; };
  }, [captureId, known, asked]);
  return { projectId: known ?? (asked?.id === captureId ? asked?.projectId : undefined), asking: !!captureId && !known && asked?.id !== captureId };
}

function Gate({ need, children }: { need: RouteNeed; children: React.ReactNode }) {
  const status = useWorkflowStore(s => s.apiSnapshotStatus);
  const projects = useWorkflowStore(s => s.projects);
  const stats = useWorkspaceLoadStore(s => s.stats);
  const tourProject = useWorkflowStore(s => (need.kind === 'tour' ? s.tours.find(t => t.id === need.id)?.projectId : undefined));
  const floorProject = useWorkflowStore(s => {
    if (need.kind !== 'floor') return undefined;
    const towerId = s.floors.find(f => f.id === need.id)?.towerId;
    return s.towers.find(t => t.id === towerId)?.projectId;
  });
  const capture = useCaptureProject(need.kind === 'capture' ? need.id : undefined);

  const wanted: ProjectNeed = need.kind === 'all' ? 'all'
    : need.kind === 'project' ? need.id
    : need.kind === 'tour' ? tourProject
    : need.kind === 'floor' ? floorProject
    : need.kind === 'capture' ? capture.projectId : null;
  const data = useProjectData(wanted);

  const project = wanted && wanted !== 'all' ? projects.find(p => p.id === wanted) : undefined;
  // Without a connection, show what this browser still has for the project rather than an error.
  const haveCopy = useWorkflowStore(s => !!wanted && wanted !== 'all' && s.floorPlans.some(fp => fp.projectId === wanted));

  const listsLoading = status === 'loading' || status === 'idle';
  if (!listsLoading) {
    if (data.error && haveCopy) return <>{children}</>;
    if (status === 'ready' && !capture.asking) {
      // The page itself explains a project, tour or capture that does not exist.
      const unknown = !wanted || (wanted !== 'all' && !project);
      if (unknown || data.ready) return <>{children}</>;
    }
  }

  const totals = project ? stats?.projects[project.id] : undefined;
  const num = (n: number) => n.toLocaleString('en-IN');
  const title = data.error || status === 'error' ? (project ? `Could not open ${project.name}` : 'Could not load this page')
    : project ? `Opening ${project.name}…` : need.kind === 'all' ? 'Loading all projects…' : 'Opening…';
  const detail = need.kind === 'all'
    ? (data.total ? `${data.done} of ${data.total} projects ready` : undefined)
    : totals?.captures ? `Getting ${num(totals.captures)} photos and ${num(totals.pins)} capture points` : 'Getting floors, photos and capture points';
  return (
    <ProjectLoading
      title={title} detail={detail} error={data.error || (status === 'error' ? 'Could not reach the server' : '')} onRetry={data.retry} gradient={project?.gradient}
      progress={need.kind === 'all' && data.total ? (data.done / data.total) * 100 : undefined}
    />
  );
}

/** Shows the loading animation until the page's project has arrived. Field engineers already have everything. */
export default function ProjectDataGate({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  const engineer = useAuthStore(s => s.user?.role === 'field_engineer');
  const mode = useWorkspaceLoadStore(s => s.mode);
  const need = routeNeed(pathname);
  if (engineer || mode === 'full' || need.kind === 'none') return <>{children}</>;
  return <Gate key={pathname} need={need}>{children}</Gate>;
}
