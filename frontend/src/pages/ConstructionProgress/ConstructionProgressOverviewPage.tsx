import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Typography, CircularProgress, Select, MenuItem, Modal, Button, LinearProgress } from '@mui/material';
import { InsightsRounded, ChevronRightRounded, HourglassEmptyRounded, FolderOpenRounded, PlayArrowRounded } from '@mui/icons-material';
import { Link, useNavigate } from 'react-router-dom';
import FloorPicker from './FloorPicker';
import ReportsByProject from './ReportsByProject';
import AnalysisSourcePicker from '@/features/analysisSource/AnalysisSourcePicker';
import { DEFAULT_ANALYSIS_SOURCE, type AnalysisSource } from '@/utils/analysisSource';
import { colors, motion } from '@theme/tokens';
import { groupReports } from '@/utils/reportGroups';
import { isRunActive, runLabel, runPct } from '@/utils/projectAnalysis';
import { useProjectAnalyzeStatus } from '@/hooks/useProjectAnalysis';
import { toast } from 'react-toastify';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthStore, isAdmin } from '@store/authStore';
import { useWorkflowStore } from '@store/workflowStore';
import {
  constructionProgressService,
  type FloorSummary,
} from '@/services/constructionProgressService';

const P = {
  border: '#e4e7ec',
  muted: '#6b7280',
  subtle: '#9ca3af',
  strong: '#111827',
  white: '#ffffff',
  bg: '#f7f8fa',
};

function SelectorStep({
  icon,
  label,
  value,
  onChange,
  options,
  disabled,
  placeholder,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { id: string; name: string }[];
  disabled?: boolean;
  placeholder: string;
}) {
  return (
    <Box sx={{ flex: 1, minWidth: 180 }}>
      <Typography sx={{ fontSize: '0.75rem', fontWeight: 700, color: P.muted, mb: 0.5, display: 'flex', alignItems: 'center', gap: 0.5 }}>
        {icon} {label}
      </Typography>
      <Select
        size="small"
        fullWidth
        displayEmpty
        value={value}
        onChange={e => onChange(e.target.value)}
        disabled={disabled}
        sx={{ fontSize: '0.875rem', backgroundColor: P.white }}
      >
        <MenuItem value="" disabled sx={{ fontSize: '0.875rem' }}>
          {placeholder}
        </MenuItem>
        {options.map(o => (
          <MenuItem key={o.id} value={o.id} sx={{ fontSize: '0.875rem' }}>
            {o.name}
          </MenuItem>
        ))}
      </Select>
    </Box>
  );
}

function floorHeading(floor: FloorSummary): string {
  return [floor.projectName, floor.towerName, floor.floorName].filter(Boolean).join(', ');
}

function DeleteConfirmModal({
  floor,
  deleting,
  onCancel,
  onConfirm,
}: {
  floor: FloorSummary;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal open onClose={onCancel} sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', p: 2 }}>
      <Box sx={{ width: '100%', maxWidth: 420, backgroundColor: '#fff', borderRadius: '16px', p: 3, outline: 'none' }}>
        <Typography sx={{ fontSize: '1.0625rem', fontWeight: 700, color: P.strong, mb: 1 }}>
          Delete progress reports?
        </Typography>
        <Typography sx={{ fontSize: '0.875rem', color: P.muted, mb: 3 }}>
          This permanently deletes every analysis report and history for{' '}
          <strong>{floorHeading(floor)}</strong>. This can't be undone.
        </Typography>
        <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1.5 }}>
          <Button
            onClick={onCancel}
            disabled={deleting}
            sx={{ textTransform: 'none', fontWeight: 600, color: P.muted }}
          >
            Cancel
          </Button>
          <Button
            onClick={onConfirm}
            disabled={deleting}
            startIcon={deleting ? <CircularProgress size={14} sx={{ color: '#fff' }} /> : undefined}
            sx={{
              backgroundColor: colors.danger, color: '#fff', px: 2.5, borderRadius: '10px',
              fontWeight: 700, textTransform: 'none',
              '&:hover': { opacity: 0.9, backgroundColor: colors.danger },
            }}
          >
            {deleting ? 'Deleting…' : 'Delete'}
          </Button>
        </Box>
      </Box>
    </Modal>
  );
}

/** Live status while an analysis is running; disappears when it ends (a toast tells how it went). */
function RunStatusPanel({ projectId, onFinished }: { projectId: string; onFinished: () => void }) {
  const statusQ = useProjectAnalyzeStatus(projectId);
  const run = statusQ.data ?? null;
  const active = isRunActive(run?.state);
  const wasActive = React.useRef(false);
  // Re-render each second while a run is active so the in-floor estimate moves.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active]);

  // When a run that was in flight finishes: say how it went once, and reload the report list.
  useEffect(() => {
    if (active) { wasActive.current = true; return; }
    if (wasActive.current && run) {
      wasActive.current = false;
      const failed = run.floorsFailed ?? 0;
      if (run.state === 'failed') toast.error('The analysis failed.');
      else if (failed > 0) toast.warning(`Analysis finished: ${run.floorsDone} floor(s) analysed, ${failed} failed.`);
      else toast.success(`Analysis finished: ${run.floorsDone} floor${run.floorsDone === 1 ? '' : 's'} analysed.`);
      onFinished();
    }
  }, [active, run, onFinished]);

  if (!run || !active) return null;

  return (
    <Box
      data-testid="run-status"
      sx={{ p: 2.5, mb: 3, borderRadius: '14px', border: `1.5px solid ${colors.primary}55`, backgroundColor: `${colors.primary}0d` }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 1, flexWrap: 'wrap' }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <CircularProgress size={16} sx={{ color: colors.primary }} />
          <Typography sx={{ fontSize: '0.9375rem', fontWeight: 700, color: P.strong }}>Analysis running</Typography>
        </Box>
        <Typography sx={{ fontSize: '0.8125rem', fontWeight: 700, color: P.strong }}>{runPct(run, now)}%</Typography>
      </Box>
      <Typography sx={{ fontSize: '0.8125rem', color: P.muted, mb: 1 }}>{runLabel(run)}</Typography>
      <LinearProgress variant="determinate" value={runPct(run, now)} sx={{ height: 8, borderRadius: 4 }} />
      {(run.floorsSkippedNoPhotos ?? 0) > 0 && (
        <Typography sx={{ fontSize: '0.75rem', color: P.muted, mt: 1 }}>
          {run.floorsSkippedNoPhotos} floor{run.floorsSkippedNoPhotos === 1 ? '' : 's'} skipped: no photos to analyse.
        </Typography>
      )}
      {!!run.errors?.length && (
        <Alert severity="warning" sx={{ mt: 1.5 }}>
          {run.errors.length} floor{run.errors.length === 1 ? '' : 's'} failed. {run.errors[0].message}
        </Alert>
      )}
      <Box sx={{ mt: 1.5 }}>
        <Button
          component={Link}
          to={`/construction-progress/project-analysis?project=${encodeURIComponent(projectId)}`}
          size="small"
          endIcon={<ChevronRightRounded sx={{ fontSize: 18 }} />}
          sx={{ textTransform: 'none', fontWeight: 700 }}
        >
          View project analysis
        </Button>
      </Box>
    </Box>
  );
}

export default function ConstructionProgressOverviewPage() {
  const user = useAuthStore(s => s.user);
  const canDeleteReports = isAdmin(user);
  const [loading, setLoading] = useState(true);
  const [floors, setFloors] = useState<FloorSummary[]>([]);
  const [selectedProject, setSelectedProject] = useState('');
  const [pendingDelete, setPendingDelete] = useState<FloorSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  // Which photos to analyse. Nothing chosen = the Capture Gallery images.
  const [analysisSource, setAnalysisSource] = useState<AnalysisSource>(DEFAULT_ANALYSIS_SOURCE);
  const [startingTower, setStartingTower] = useState(false);
  // Floors ticked for analysis (a tower's checkbox ticks all its floors).
  const [pickedFloorIds, setPickedFloorIds] = useState<Set<string>>(new Set());
  const qc = useQueryClient();

  const allProjects = useWorkflowStore(s => s.projects);
  const allTowers = useWorkflowStore(s => s.towers);

  const loadFloors = React.useCallback(() => {
    constructionProgressService.listFloors()
      .then(setFloors)
      .catch(() => toast.error('Failed to load floors'));
  }, []);

  useEffect(() => {
    setLoading(true);
    constructionProgressService.listFloors()
      .then(setFloors)
      .catch(() => toast.error('Failed to load floors'))
      .finally(() => setLoading(false));
  }, []);

  // Only projects that actually have at least one capture (per the backend's filtered listFloors()) are selectable.
  const projectIdsWithCaptures = useMemo(() => new Set(floors.map(f => f.projectId)), [floors]);
  const projectOptions = useMemo(
    () => allProjects.filter(p => projectIdsWithCaptures.has(p.id)).map(p => ({ id: p.id, name: p.name })),
    [allProjects, projectIdsWithCaptures],
  );

  // Floors of the chosen project that have photos, grouped by tower, for the tick boxes.
  const pickGroups = useMemo(() => {
    if (!selectedProject) return [];
    const byTower = new Map<string, { id: string; name: string; floors: { id: string; label: string }[] }>();
    for (const f of floors) {
      if (f.projectId !== selectedProject) continue;
      let g = byTower.get(f.towerId);
      if (!g) {
        g = { id: f.towerId, name: f.towerName || allTowers.find(t => t.id === f.towerId)?.name || 'Tower', floors: [] };
        byTower.set(f.towerId, g);
      }
      g.floors.push({ id: f.floorId, label: f.floorName || 'Floor' });
    }
    return [...byTower.values()];
  }, [floors, selectedProject, allTowers]);

  const toggleFloor = (id: string) => setPickedFloorIds(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleTower = (ids: string[]) => setPickedFloorIds(prev => {
    const next = new Set(prev);
    const allOn = ids.every(i => next.has(i));
    ids.forEach(i => (allOn ? next.delete(i) : next.add(i)));
    return next;
  });

  // Previous reports, Project > Tower > Floor. With a project chosen, only that project's reports.
  const reportGroups = useMemo(
    () => groupReports(selectedProject ? floors.filter(f => f.projectId === selectedProject) : floors),
    [floors, selectedProject],
  );

  /** One background job over the ticked floors (floors without photos, or without a tour, are skipped). */
  const handleAnalyse = async () => {
    const floorIds = [...pickedFloorIds];
    if (!selectedProject || startingTower) return;
    if (floorIds.length === 0) { toast.info('Tick at least one floor or tower to analyse.'); return; }
    setStartingTower(true);
    try {
      const res = await constructionProgressService.analyzeProject(selectedProject, { floorIds, source: analysisSource });
      toast.success(
        `Analysis started for ${res.floorsQueued} floor${res.floorsQueued === 1 ? '' : 's'}`
        + (res.floorsSkippedNoPhotos ? ` (${res.floorsSkippedNoPhotos} skipped: no ${analysisSource === 'tours' ? 'published tour' : 'photos'}).` : '.'),
      );
      setPickedFloorIds(new Set());
    } catch (err: unknown) {
      const e = err as { status?: number; response?: { status?: number; data?: { message?: string } }; message?: string };
      const status = e?.status ?? e?.response?.status;
      if (status === 409) toast.info('An analysis is already running for this project. Its progress is shown below.');
      else toast.error(e?.response?.data?.message || e?.message || 'Could not start the analysis.');
    } finally {
      // Show the live status right here, whether it started or one was already running.
      void qc.invalidateQueries({ queryKey: ['cp-project-status', selectedProject] });
      setStartingTower(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await constructionProgressService.deleteFloorReports(pendingDelete.floorId);
      setFloors(prev => prev.map(f => (
        f.floorId === pendingDelete.floorId
          ? { ...f, analyzed: false, overallProgressPct: null, lastInspection: null }
          : f
      )));
      toast.success('Progress reports deleted');
      setPendingDelete(null);
    } catch {
      toast.error('Failed to delete progress reports');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Box sx={{ maxWidth: 960, mx: 'auto', px: { xs: 2, sm: 3 }, py: 4 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 0.5 }}>
        <Box
          sx={{
            width: 40, height: 40, borderRadius: '10px',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: colors.primaryGradient,
          }}
        >
          <InsightsRounded sx={{ fontSize: 22, color: '#fff' }} />
        </Box>
        <Typography sx={{ fontSize: '1.375rem', fontWeight: 800, color: P.strong }}>
          Construction Progress
        </Typography>
      </Box>
      <Typography sx={{ fontSize: '0.9375rem', color: P.muted, mb: 3, ml: '52px' }}>
        Choose a project, tick the towers or floors to analyse, and open any previous report below.
      </Typography>

      {loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
          <CircularProgress size={28} sx={{ color: colors.primary }} />
        </Box>
      ) : floors.length === 0 ? (
        <Box sx={{ textAlign: 'center', py: 8 }}>
          <HourglassEmptyRounded sx={{ fontSize: 36, color: P.subtle, mb: 1 }} />
          <Typography sx={{ fontSize: '0.9375rem', color: P.muted }}>
            No floors have any captures yet. Progress can only be estimated once field engineers upload photos.
          </Typography>
        </Box>
      ) : (
        <>
          <Box
            sx={{
              display: 'flex', gap: 2, flexWrap: 'wrap', p: 2.5, mb: 3,
              borderRadius: '14px', border: `1.5px solid ${P.border}`, backgroundColor: P.bg,
            }}
          >
            <SelectorStep
              icon={<FolderOpenRounded sx={{ fontSize: 14 }} />}
              label="Project"
              value={selectedProject}
              onChange={v => { setSelectedProject(v); setPickedFloorIds(new Set()); }}
              options={projectOptions}
              placeholder="Choose a project"
            />
          </Box>

          {selectedProject && <RunStatusPanel projectId={selectedProject} onFinished={loadFloors} />}

          {selectedProject && pickGroups.length > 0 && (
            <Box
              data-testid="floor-picker"
              sx={{ p: 2.5, mb: 3, borderRadius: '14px', border: `1.5px solid ${P.border}`, backgroundColor: '#fff' }}
            >
              <Typography sx={{ fontSize: '0.875rem', fontWeight: 700, color: P.strong, mb: 0.5 }}>
                Choose what to analyse
              </Typography>
              <Typography sx={{ fontSize: '0.75rem', color: P.muted, mb: 1.5 }}>
                Tick towers or individual floors. Only the ticked floors are analysed.
              </Typography>
              <FloorPicker
                groups={pickGroups}
                picked={pickedFloorIds}
                onToggleFloor={toggleFloor}
                onToggleTower={toggleTower}
                onSetPicked={ids => setPickedFloorIds(new Set(ids))}
              />
              <Box
                sx={{
                  display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between',
                  mt: 2, pt: 2, borderTop: `1px solid ${P.border}`,
                }}
              >
                <AnalysisSourcePicker value={analysisSource} onChange={setAnalysisSource} disabled={startingTower} />
                <Button
                  variant="contained"
                  disabled={startingTower || pickedFloorIds.size === 0}
                  onClick={() => void handleAnalyse()}
                  startIcon={startingTower ? <CircularProgress size={14} sx={{ color: '#fff' }} /> : <PlayArrowRounded />}
                  data-testid="analyse-selected"
                  sx={{ textTransform: 'none', fontWeight: 700, borderRadius: '10px', px: 3, minHeight: 44, alignSelf: { xs: 'stretch', sm: 'center' } }}
                >
                  {startingTower ? 'Starting…' : `Analyse selected (${pickedFloorIds.size} floor${pickedFloorIds.size === 1 ? '' : 's'})`}
                </Button>
              </Box>
            </Box>
          )}

          {!selectedProject && (
            <Box sx={{ textAlign: 'center', py: 2 }}>
              <Typography sx={{ fontSize: '0.875rem', color: P.subtle }}>
                Select a project above to analyse its floors.
              </Typography>
            </Box>
          )}

          <Box sx={{ mt: 2 }} data-testid="previous-reports">
            <Typography sx={{ fontSize: '0.8125rem', fontWeight: 700, color: P.muted, mb: 1.5 }}>
              Previous Reports{selectedProject ? '' : ' (all projects)'}
            </Typography>
            {reportGroups.length === 0 ? (
              <Typography sx={{ fontSize: '0.875rem', color: P.subtle, py: 2 }}>
                No floor has been analysed yet{selectedProject ? ' in this project' : ''}.
              </Typography>
            ) : (
              <ReportsByProject groups={reportGroups} onDelete={canDeleteReports ? setPendingDelete : undefined} />
            )}
          </Box>
        </>
      )}

      {pendingDelete && (
        <DeleteConfirmModal
          floor={pendingDelete}
          deleting={deleting}
          onCancel={() => setPendingDelete(null)}
          onConfirm={handleConfirmDelete}
        />
      )}
    </Box>
  );
}
