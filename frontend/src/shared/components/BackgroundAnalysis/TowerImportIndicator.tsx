import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Box, Button, CircularProgress, IconButton, LinearProgress, Typography } from '@mui/material';
import { CheckCircleRounded, CloseRounded, ErrorOutlineRounded } from '@mui/icons-material';
import { colors } from '@theme/tokens';
import { useAuthStore, isManagerOrAdmin } from '@store/authStore';
import { useBackgroundAnalysisStore } from '@store/backgroundAnalysis';
import { copySummary, copyTitle, isTowerImportActive, towerImportPct, towerImportProgress, useTowerImportStore } from '@store/towerImports';
import { splitBackgroundJobs } from '@/utils/analysisProgress';
import type { TowerImportJob } from '@/services/workflowApiService';

const ACTIVE_POLL_MS = 1_000;
const IDLE_POLL_MS = 60_000;

/** Keeps the list of tower copies fresh, and shows a small card on every page while one runs and when it ends. */
export default function TowerImportIndicator() {
  const user = useAuthStore(s => s.user);
  const allowed = isManagerOrAdmin(user);
  const jobs = useTowerImportStore(s => s.jobs);
  const hasActive = jobs.some(isTowerImportActive);

  useEffect(() => {
    if (!user) useTowerImportStore.getState().clear();
  }, [user]);

  useEffect(() => {
    if (!allowed) return undefined;
    let timer: number | undefined;
    let stopped = false;
    const tick = async () => {
      if (document.visibilityState === 'visible') await useTowerImportStore.getState().refresh();
      if (!stopped) timer = window.setTimeout(() => void tick(), hasActive ? ACTIVE_POLL_MS : IDLE_POLL_MS);
    };
    void tick();
    const onVisible = () => { if (document.visibilityState === 'visible') void useTowerImportStore.getState().refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [allowed, hasActive]);

  return allowed ? <TowerImportCards /> : null;
}

export function TowerImportCards() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const userId = useAuthStore(s => s.user?.id);
  const { jobs, seen, offline, markSeen } = useTowerImportStore();
  const analyses = useBackgroundAnalysisStore(s => s.jobs);
  const dismissed = useBackgroundAnalysisStore(s => s.dismissed);

  const shown = jobs.filter(j => isTowerImportActive(j) || (j.startedById === userId && !seen.includes(j.jobId)));
  if (shown.length === 0) return null;
  // The analysis card, when there is one, sits in the same corner: go under it.
  const split = splitBackgroundJobs(analyses, new Set(dismissed));
  const below = split.active.length + split.finished.length > 0 ? 68 : 0;

  const pathOf = (j: TowerImportJob) => `/projects/${j.projectId}/towers/${j.targetTowerId}`;
  return (
    <Box sx={{
      position: 'fixed', top: 64 + below, right: { xs: 12, md: 24 }, left: { xs: 12, sm: 'auto' }, zIndex: 1189,
      display: 'flex', flexDirection: 'column', gap: 1, width: { xs: 'auto', sm: 380 },
    }}>
      {shown.slice(0, 3).map(job => {
        const active = isTowerImportActive(job);
        const ok = job.state === 'completed';
        return (
          <Box
            key={job.jobId} role="status" data-testid="tower-import-card"
            sx={{
              px: 1.5, py: 1, borderRadius: '12px', backgroundColor: '#fff', boxShadow: '0 6px 24px rgba(15, 23, 42, 0.12)',
              border: `1px solid ${active || ok ? colors.border : colors.danger}`,
            }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
              {active ? <CircularProgress size={18} thickness={5} sx={{ flexShrink: 0 }} />
                : ok ? <CheckCircleRounded sx={{ fontSize: 20, color: colors.success, flexShrink: 0 }} />
                  : <ErrorOutlineRounded sx={{ fontSize: 20, color: colors.danger, flexShrink: 0 }} />}
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography noWrap sx={{ fontSize: '0.8125rem', fontWeight: 700, color: colors.ink }}>
                  {copyTitle(job)}
                </Typography>
                <Typography noWrap sx={{ fontSize: '0.6875rem', color: colors.textMuted }}>
                  {active
                    ? (offline ? 'No connection. The copy continues on the server.' : towerImportProgress(job))
                    : `${copySummary(job)}${job.failed.length ? ` · ${job.failed.length} floors failed` : ''}${job.changed.length ? ` · ${job.changed.length} to check` : ''}`}
                </Typography>
              </Box>
              {pathname !== pathOf(job) && (
                <Button
                  size="small" onClick={() => { if (!active) markSeen(job.jobId); navigate(pathOf(job)); }}
                  sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.75rem', borderRadius: '8px', flexShrink: 0 }}
                >
                  Open
                </Button>
              )}
              {!active && (
                <IconButton size="small" aria-label="Dismiss" onClick={() => markSeen(job.jobId)} sx={{ p: 0.5, color: colors.textMuted }}>
                  <CloseRounded sx={{ fontSize: 16 }} />
                </IconButton>
              )}
            </Box>
            {active && <LinearProgress variant="determinate" value={towerImportPct(job)} sx={{ mt: 1, height: 5, borderRadius: '99px' }} />}
          </Box>
        );
      })}
    </Box>
  );
}
