import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, LinearProgress, MenuItem, TextField, Typography,
} from '@mui/material';
import { ContentCopyRounded } from '@mui/icons-material';
import { colors } from '@theme/tokens';
import { useWorkflowStore } from '@store/workflowStore';
import { copyTitle, isTowerImportActive, towerImportPct, towerImportProgress, useTowerImportStore } from '@store/towerImports';
import type { TowerImportJob } from '@/services/workflowApiService';
import { DialogHeader, primaryButtonSx } from './bulkToolsUi';

const count = (n: number, one: string) => `${n.toLocaleString('en-IN')} ${one}${n === 1 ? '' : 's'}`;

/** What a running or finished copy did, as the server reports it. */
export function TowerImportStatus({ job, offline }: { job: TowerImportJob; offline: boolean }) {
  const points = job.kind === 'points';
  if (isTowerImportActive(job)) {
    return (
      <Box data-testid="import-tower-progress">
        <Typography sx={{ fontSize: '0.875rem', fontWeight: 600, color: colors.textStrong, mb: 1 }}>
          {copyTitle(job)}
        </Typography>
        <LinearProgress variant="determinate" value={towerImportPct(job)} sx={{ borderRadius: '99px', height: 8 }} />
        <Typography sx={{ fontSize: '0.8125rem', color: colors.textStrong, mt: 0.75 }}>
          {towerImportProgress(job)}{job.currentFloor ? ` · now ${job.currentFloor}` : ''}
        </Typography>
        <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted, mt: 1.5, lineHeight: 1.5 }}>
          {offline
            ? 'There is no connection right now, so this number may be out of date. The copy continues on the server.'
            : 'This runs on the server. You can close this window, work on something else or sign out; it will carry on.'}
        </Typography>
      </Box>
    );
  }
  return (
    <Box data-testid="import-tower-result">
      <Alert severity={job.state === 'failed' ? 'error' : job.state === 'partial' ? 'warning' : job.floorsCopied ? 'success' : 'info'}>
        {job.floorsCopied
          ? points ? `Copied ${count(job.pinsCopied, 'point')} from ${job.sourceFloor} to ${count(job.floorsCopied, 'floor')}${job.floorsReplaced ? `, ${job.floorsReplaced} of them replaced` : ''}.`
            : `Copied ${count(job.floorsCopied, 'floor plan')} and ${count(job.pinsCopied, 'capture point')} from ${job.sourceTowerName}.`
          : job.error || 'Nothing was copied.'}
        {job.floorsCopied > 0 && job.error ? ` ${job.error}` : ''}
      </Alert>
      {job.failed.length > 0 && (
        <Typography sx={{ fontSize: '0.8125rem', color: colors.danger, mt: 1 }}>
          Not finished: {job.failed.map(f => f.floor).join(', ')}. {points ? 'Copy to them' : `Import from ${job.sourceTowerName}`} again to complete them.
        </Typography>
      )}
      {job.pinsKept > 0 && (
        <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted, mt: 1 }}>
          {count(job.pinsKept, 'point')} with photos {job.pinsKept === 1 ? 'was' : 'were'} kept.
        </Typography>
      )}
      {job.floorsReplaced > 0 && (
        <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted, mt: 1 }}>
          The old points of replaced floors were saved first, so they can be restored.
        </Typography>
      )}
      {job.changed.length > 0 && (
        <Typography sx={{ fontSize: '0.8125rem', color: colors.danger, mt: 1 }}>
          Please check: {job.changed.map(f => `${f.floor} (${f.reason})`).join(', ')}.
        </Typography>
      )}
      {job.pinsLeftOut > 0 && (
        <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted, mt: 1 }}>
          {count(job.pinsLeftOut, 'point')} without a flat or room name {job.pinsLeftOut === 1 ? 'was' : 'were'} not copied.
        </Typography>
      )}
      {job.skipped.length > 0 && (
        <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted, mt: 1 }}>
          Left as they were: {job.skipped.map(s => `${s.floor} (${s.reason})`).join(', ')}.
        </Typography>
      )}
    </Box>
  );
}

/**
 * "Import from Tower": copies every floor plan and labelled capture point of a sibling tower into this one, matched by
 * floor number. The copy is a job on the server; this window starts it and shows its real progress.
 */
export default function ImportTowerDialog({ open, onClose, projectId, towerId }: {
  open: boolean; onClose: () => void; projectId: string; towerId: string;
}) {
  const towers = useWorkflowStore(s => s.towers);
  const floors = useWorkflowStore(s => s.floors);
  const floorPlans = useWorkflowStore(s => s.floorPlans);
  const capturePins = useWorkflowStore(s => s.capturePins);
  const { jobs, offline, start, markSeen } = useTowerImportStore();

  const [sourceId, setSourceId] = useState('');
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const [startedId, setStartedId] = useState('');

  // The copy started from this window, or one that is already running into this tower (also from another computer).
  const runningHere = jobs.find(j => j.kind !== 'points' && j.targetTowerId === towerId && isTowerImportActive(j));
  const job = jobs.find(j => j.jobId === startedId) ?? runningHere;
  // Keep following it, so that this window shows the result when it ends and not an empty form.
  const followId = open && !startedId ? runningHere?.jobId : undefined;
  useEffect(() => { if (followId) setStartedId(followId); }, [followId]);

  /** Other towers of this project, with what each one could give. */
  const sources = useMemo(() => {
    if (!open) return [];
    const towerOfFloor = new Map(floors.map(f => [f.id, f.towerId]));
    const towerOfPlan = new Map<string, string>();
    const planFloors = new Map<string, Set<string>>();
    for (const fp of floorPlans) {
      const t = towerOfFloor.get(fp.floorId);
      if (!t) continue;
      towerOfPlan.set(fp.id, t);
      planFloors.set(t, (planFloors.get(t) ?? new Set()).add(fp.floorId));
    }
    const points = new Map<string, number>();
    for (const p of capturePins) {
      const t = towerOfPlan.get(p.floorPlanId);
      if (t && p.flatName && p.roomName) points.set(t, (points.get(t) ?? 0) + 1);
    }
    return towers
      .filter(t => t.projectId === projectId && t.id !== towerId && planFloors.has(t.id))
      .map(t => ({ tower: t, plans: planFloors.get(t.id)?.size ?? 0, points: points.get(t.id) ?? 0 }));
  }, [open, towers, floors, floorPlans, capturePins, projectId, towerId]);

  const chosen = sources.find(s => s.tower.id === sourceId);
  const preview = useMemo(() => {
    if (!chosen) return null;
    const plansOn = new Map<string, typeof floorPlans>();
    for (const fp of floorPlans) plansOn.set(fp.floorId, [...(plansOn.get(fp.floorId) ?? []), fp]);
    const withPoints = new Set(capturePins.map(p => p.floorId));
    const mine = new Map(floors.filter(f => f.towerId === towerId).map(f => [f.number, f.id]));
    let willCopy = 0;
    let willSkip = 0;
    for (const f of floors) {
      if (f.towerId !== chosen.tower.id || !plansOn.has(f.id)) continue;
      const own = mine.get(f.number);
      const plans = own ? plansOn.get(own) ?? [] : [];
      // A floor whose copy was interrupted is completed, not skipped.
      const unfinished = plans.length === 1 && (plans[0] as { importState?: string }).importState === 'copying';
      if (own && !unfinished && (plans.length > 0 || withPoints.has(own))) willSkip += 1; else willCopy += 1;
    }
    return { willCopy, willSkip };
  }, [chosen, floors, floorPlans, capturePins, towerId]);

  function close() {
    if (starting) return;
    if (job && !isTowerImportActive(job)) markSeen(job.jobId);
    onClose();
  }

  /** After the window has faded out, so that it does not flash the empty form on its way. */
  function reset() {
    setSourceId(''); setError(''); setStartedId('');
  }

  async function run() {
    if (!sourceId) return;
    setStarting(true); setError('');
    try {
      setStartedId((await start({ sourceTowerId: sourceId, targetTowerId: towerId })).jobId);
    } catch (err) {
      const e = err as { response?: { data?: { message?: string } }; message?: string };
      setError(e.response?.data?.message || e.message || 'The copy could not be started. Nothing was changed.');
    } finally {
      setStarting(false);
    }
  }

  const running = !!job && isTowerImportActive(job);
  return (
    <Dialog open={open} onClose={close} fullWidth maxWidth="xs" slotProps={{ transition: { onExited: reset }, paper: { sx: { borderRadius: '18px', m: { xs: 2, sm: 4 } } } }}>
      <DialogHeader icon={<ContentCopyRounded />} title="Import from Tower" subtitle="Copy plans and capture points from another tower of this project." />
      <DialogContent sx={{ pt: '8px !important' }}>
        {job ? <TowerImportStatus job={job} offline={offline} /> : sources.length === 0 ? (
          <Typography sx={{ fontSize: '0.875rem', color: colors.textMuted }}>
            No other tower in this project has a floor plan yet. Set up one tower first, then import it here.
          </Typography>
        ) : (
          <>
            <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted, mb: 1.5 }}>
              Copies each floor plan and its capture points into the matching floor of this tower (matched by floor number),
              in the same walkthrough order. Floors here that already have a plan or capture points are not changed.
            </Typography>
            <TextField
              select fullWidth label="Import from" value={sourceId} onChange={e => setSourceId(e.target.value)} disabled={starting}
              data-testid="import-tower-source" sx={{ '& .MuiOutlinedInput-root': { borderRadius: '10px' } }}
            >
              {sources.map(s => (
                <MenuItem key={s.tower.id} value={s.tower.id}>
                  {s.tower.name} · {s.plans} plan{s.plans === 1 ? '' : 's'} · {s.points} point{s.points === 1 ? '' : 's'}
                </MenuItem>
              ))}
            </TextField>
            {preview && (
              <Typography data-testid="import-tower-preview" sx={{ fontSize: '0.8125rem', color: colors.textStrong, mt: 1.5 }}>
                {preview.willCopy} floor plan{preview.willCopy === 1 ? '' : 's'} will be copied
                {preview.willSkip > 0 && `; ${preview.willSkip} floor${preview.willSkip === 1 ? '' : 's'} already filled here will be left as they are`}.
              </Typography>
            )}
            {preview?.willCopy === 0 && preview.willSkip > 0 && (
              <Alert severity="info" data-testid="import-tower-blocked" sx={{ mt: 1.5 }}>
                Every matching floor here already has its own plan or points, so there is nothing to copy. To replace them,
                close this, use &quot;Remove All Plans&quot; on this page, then import again.
              </Alert>
            )}
            {error && <Alert severity="error" sx={{ mt: 1.5 }}>{error}</Alert>}
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 3, gap: 1 }}>
        {running ? (
          <Button onClick={close} variant="contained" data-testid="import-tower-background" sx={primaryButtonSx}>Run in background</Button>
        ) : (
          <Button onClick={close} disabled={starting} sx={{ borderRadius: '8px', textTransform: 'none', color: colors.textMuted }}>
            {job ? 'Close' : 'Cancel'}
          </Button>
        )}
        {!job && sources.length > 0 && (
          <Button
            onClick={run} variant="contained" disabled={!sourceId || starting || preview?.willCopy === 0} data-testid="import-tower-run"
            startIcon={starting ? <CircularProgress size={14} color="inherit" /> : undefined}
            sx={primaryButtonSx}
          >
            Import All
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
