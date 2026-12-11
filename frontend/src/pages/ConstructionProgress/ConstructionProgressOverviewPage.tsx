import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Typography, CircularProgress, Select, MenuItem, IconButton, Modal, Button, Collapse, LinearProgress } from '@mui/material';
import { InsightsRounded, ChevronRightRounded, HourglassEmptyRounded, FolderOpenRounded, DeleteOutlineRounded, ExpandMoreRounded, PlayArrowRounded } from '@mui/icons-material';
import { Link, useNavigate } from 'react-router-dom';
import FloorPicker from './FloorPicker';
import AnalysisSourcePicker from '@/features/analysisSource/AnalysisSourcePicker';
import { DEFAULT_ANALYSIS_SOURCE, type AnalysisSource } from '@/utils/analysisSource';
import { colors, motion } from '@theme/tokens';
import { formatDate } from '@/utils/dateFormat';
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

function progressColor(pct: number | null): string {
  if (pct == null) return P.subtle;
  if (pct >= 75) return colors.success;
  if (pct >= 40) return colors.warning;
  return colors.danger;
}

function formatLastInspection(value: string | null): string {
  if (!value) return 'Not yet inspected';
  const formatted = formatDate(value);
  return formatted === '—' ? 'Not yet inspected' : formatted;
}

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

function FloorCard({ floor, onDelete }: { floor: FloorSummary; onDelete?: (floor: FloorSummary) => void }) {
  const pct = floor.overallProgressPct;
  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        p: 2,
        borderRadius: '14px',
        backgroundColor: P.white,
        border: `1.5px solid ${P.border}`,
        transition: `all ${motion.durationFast}`,
        '&:hover': {
          borderColor: colors.primary,
          boxShadow: '0 8px 24px rgba(37,99,235,0.08)',
        },
      }}
    >
      <Box
        component={Link}
        to={`/construction-progress/${floor.floorId}`}
        sx={{ display: 'flex', alignItems: 'center', gap: 2, flex: 1, minWidth: 0, textDecoration: 'none' }}
      >
        <Box
          sx={{
            width: 56,
            height: 56,
            borderRadius: '50%',
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            border: `3px solid ${progressColor(pct)}`,
            backgroundColor: `${progressColor(pct)}0f`,
          }}
        >
          <Typography sx={{ fontSize: '0.9375rem', fontWeight: 800, color: progressColor(pct) }}>
            {pct != null ? `${Math.round(pct)}%` : '—'}
          </Typography>
        </Box>

        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
            <Typography sx={{ fontSize: '0.9375rem', fontWeight: 700, color: P.strong }} noWrap>
              {floorHeading(floor) || 'Floor'}
            </Typography>
            {floor.analyzed && (
              <Box
                sx={{
                  px: 0.875, py: 0.0625, borderRadius: '5px', flexShrink: 0,
                  backgroundColor: floor.overallStatus === 'completed' ? colors.successBg : colors.warningBg,
                }}
              >
                <Typography sx={{
                  fontSize: '0.625rem', fontWeight: 700,
                  color: floor.overallStatus === 'completed' ? colors.success : colors.warning,
                }}>
                  {floor.overallStatus === 'completed' ? 'Completed' : 'In Progress'}
                </Typography>
              </Box>
            )}
          </Box>
          <Typography sx={{ fontSize: '0.75rem', color: P.subtle, mt: 0.25 }} noWrap>
            {floor.analyzed ? formatLastInspection(floor.lastInspection) : 'Not analyzed yet'}
          </Typography>
        </Box>

        <Button
          variant="outlined"
          size="small"
          endIcon={<ChevronRightRounded sx={{ fontSize: 18 }} />}
          data-testid="open-report"
          sx={{ textTransform: 'none', fontWeight: 700, borderRadius: '8px', flexShrink: 0 }}
        >
          Open
        </Button>
      </Box>

      {floor.analyzed && onDelete && (
        <IconButton
          size="small"
          onClick={e => { e.preventDefault(); e.stopPropagation(); onDelete(floor); }}
          sx={{ color: P.subtle, flexShrink: 0, '&:hover': { color: colors.danger, backgroundColor: `${colors.danger}0f` } }}
          aria-label="Delete progress reports"
        >
          <DeleteOutlineRounded sx={{ fontSize: 19 }} />
        </IconButton>
      )}
    </Box>
  );
}

function RunStatusPanel({ projectId, onFinished }: { projectId: string; onFinished: () => void }) {
  const statusQ = useProjectAnalyzeStatus(projectId);
  const run = statusQ.data ?? null;
  const active = isRunActive(run?.state);
  const wasActive = React.useRef(false);

  // When a run that was in flight finishes, reload the report list once.
  useEffect(() => {
    if (active) wasActive.current = true;
    else if (wasActive.current && run) { wasActive.current = false; onFinished(); }
  }, [active, run, onFinished]);

  if (!run) return null;
  const done = run.state === 'completed' || run.state === 'partial' || run.state === 'failed';
  const failed = run.state === 'failed' || (run.floorsFailed ?? 0) > 0;
  const accent = active ? colors.primary : failed ? colors.warning : colors.success;
  const when = formatLastInspection(run.finishedAt ?? run.startedAt ?? null);

  return (
    <Box
      data-testid="run-status"
      sx={{ p: 2.5, mb: 3, borderRadius: '14px', border: `1.5px solid ${accent}55`, backgroundColor: `${accent}0d` }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 1, flexWrap: 'wrap' }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          {active && <CircularProgress size={16} sx={{ color: accent }} />}
          <Typography sx={{ fontSize: '0.9375rem', fontWeight: 700, color: P.strong }}>
            {active ? 'Analysis running' : done ? 'Last analysis' : 'Analysis'}
          </Typography>
        </Box>
        <Typography sx={{ fontSize: '0.8125rem', fontWeight: 700, color: P.strong }}>{runPct(run)}%</Typography>
      </Box>
      <Typography sx={{ fontSize: '0.8125rem', color: P.muted, mb: 1 }}>
        {runLabel(run)}
        {done && when !== 'Not yet inspected' ? ` · ${when}` : ''}
      </Typography>
      <LinearProgress variant="determinate" value={runPct(run)} sx={{ height: 8, borderRadius: 4 }} />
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

function GroupHeader({
  open, onToggle, title, subtitle, pct, level,
}: {
  open: boolean; onToggle: () => void; title: string; subtitle: string; pct: number | null; level: 'project' | 'tower';
}) {
  return (
    <Box
      onClick={onToggle}
      role="button"
      tabIndex={0}
      aria-expanded={open}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); } }}
      sx={{
        display: 'flex', alignItems: 'center', gap: 1.25, cursor: 'pointer', userSelect: 'none',
        px: level === 'project' ? 2 : 1.5, py: level === 'project' ? 1.5 : 1,
        backgroundColor: level === 'project' ? P.bg : 'transparent',
        '&:hover': { backgroundColor: '#f1f3f6' },
      }}
    >
      <ExpandMoreRounded sx={{ fontSize: 20, color: P.muted, transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 150ms' }} />
      <Typography sx={{ fontSize: level === 'project' ? '0.9375rem' : '0.875rem', fontWeight: 800, color: P.strong }} noWrap>{title}</Typography>
      <Typography sx={{ fontSize: '0.75rem', color: P.subtle, flex: 1 }} noWrap>{subtitle}</Typography>
      {pct != null && (
        <Typography sx={{ fontSize: '0.8125rem', fontWeight: 800, color: progressColor(pct) }}>avg {Math.round(pct)}%</Typography>
      )}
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
  // Which report groups are folded: projects start open, towers start closed.
  const [closedProjects, setClosedProjects] = useState<Set<string>>(new Set());
  const [openTowers, setOpenTowers] = useState<Set<string>>(new Set());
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
  const toggleSet = (set: Set<string>, key: string) => { const n = new Set(set); if (n.has(key)) n.delete(key); else n.add(key); return n; };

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
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                {reportGroups.map(pg => {
                  const projectOpen = !closedProjects.has(pg.projectId);
                  return (
                    <Box key={pg.projectId} sx={{ border: `1.5px solid ${P.border}`, borderRadius: '14px', overflow: 'hidden', backgroundColor: '#fff' }}>
                      <GroupHeader
                        level="project"
                        open={projectOpen}
                        onToggle={() => setClosedProjects(s => toggleSet(s, pg.projectId))}
                        title={pg.projectName}
                        subtitle={`${pg.towers.length} tower${pg.towers.length === 1 ? '' : 's'} · ${pg.floorCount} report${pg.floorCount === 1 ? '' : 's'}`}
                        pct={pg.avgPct}
                      />
                      <Collapse in={projectOpen} unmountOnExit>
                        {pg.towers.map(tg => {
                          const towerKey = `${pg.projectId}:${tg.towerId}`;
                          const towerOpen = openTowers.has(towerKey) || pg.towers.length === 1;
                          return (
                            <Box key={tg.towerId} sx={{ borderTop: `1px solid ${P.border}` }}>
                              <GroupHeader
                                level="tower"
                                open={towerOpen}
                                onToggle={() => setOpenTowers(s => toggleSet(s, towerKey))}
                                title={tg.towerName}
                                subtitle={`${tg.floors.length} floor${tg.floors.length === 1 ? '' : 's'}`}
                                pct={tg.avgPct}
                              />
                              <Collapse in={towerOpen} unmountOnExit>
                                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, px: 1.5, pb: 1.5 }}>
                                  {tg.floors.map(f => (
                                    <FloorCard key={f.floorId} floor={f} onDelete={canDeleteReports ? setPendingDelete : undefined} />
                                  ))}
                                </Box>
                              </Collapse>
                            </Box>
                          );
                        })}
                      </Collapse>
                    </Box>
                  );
                })}
              </Box>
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
