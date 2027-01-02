import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert, Button, CircularProgress, Dialog, DialogActions, DialogContent, MenuItem, TextField, Typography,
} from '@mui/material';
import { PinDropRounded } from '@mui/icons-material';
import { colors } from '@theme/tokens';
import { useWorkflowStore } from '@store/workflowStore';
import { isTowerImportActive, useTowerImportStore } from '@store/towerImports';
import { TowerImportStatus } from './ImportTowerDialog';
import {
  ConfirmReplaceDialog, DialogHeader, FloorPickerGrid, ModeSwitch, PickerToolbar, QuickButton, primaryButtonSx, type PickerRow,
} from './bulkToolsUi';

type Mode = 'import' | 'replace';

/**
 * Copy the capture points of one floor onto several floors.
 *  - Import Points: only floors with no points yet are filled; floors that have points cannot be picked.
 *  - Replace Existing Points: floors that already have points can be picked too, after an explicit confirmation.
 *    Points that already hold photos are never removed, and the old layout is saved on the server first.
 * The copy is a job on the server; this window starts it and shows its real progress.
 */
export default function BulkCopyPointsDialog({ open, onClose, towerId }: {
  open: boolean; onClose: () => void; towerId: string;
}) {
  const floors = useWorkflowStore(s => s.floors);
  const floorPlans = useWorkflowStore(s => s.floorPlans);
  const capturePins = useWorkflowStore(s => s.capturePins);
  const { jobs, offline, startPoints, markSeen } = useTowerImportStore();

  const [mode, setMode] = useState<Mode>('import');
  const [sourceId, setSourceId] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [startedId, setStartedId] = useState('');

  // The copy started here, or one that is already running in this tower; followed until its result has been shown.
  const runningHere = jobs.find(j => j.kind === 'points' && j.targetTowerId === towerId && isTowerImportActive(j));
  const job = jobs.find(j => j.jobId === startedId) ?? runningHere;
  const followId = open && !startedId ? runningHere?.jobId : undefined;
  useEffect(() => { if (followId) setStartedId(followId); }, [followId]);

  const all = useMemo(() => floors
    .filter(f => f.towerId === towerId)
    .sort((a, b) => a.number - b.number)
    .map(f => {
      const plan = floorPlans.filter(fp => fp.floorId === f.id).slice(-1)[0];
      const own = capturePins.filter(p => p.floorId === f.id);
      // A copy that gave up in the middle of this floor: the next copy clears that attempt and fills the floor.
      const unfinished = !!(plan as { pointsCopyJobId?: string } | undefined)?.pointsCopyJobId;
      return { floor: f, plan, pointCount: unfinished ? 0 : own.length, labelled: own.filter(p => p.flatName && p.roomName).length };
    }), [floors, floorPlans, capturePins, towerId]);

  const sources = all.filter(r => r.labelled > 0);
  const source = all.find(r => r.floor.id === sourceId);

  const rows: PickerRow[] = all
    .filter(r => r.floor.id !== sourceId)
    .map(r => ({
      id: r.floor.id, label: r.floor.label, number: r.floor.number,
      state: !r.plan ? 'blocked' : r.pointCount > 0 ? 'existing' : 'new',
      note: !r.plan ? 'No plan' : r.pointCount > 0 ? `${r.pointCount} point${r.pointCount === 1 ? '' : 's'}` : 'Empty',
    }));
  const allowExisting = mode === 'replace';
  const isSelectable = (r: PickerRow) => r.state === 'new' || (r.state === 'existing' && allowExisting);
  const chosen = rows.filter(r => picked.has(r.id) && isSelectable(r));
  const chosenExisting = chosen.filter(r => r.state === 'existing');
  const existingRows = rows.filter(r => r.state === 'existing');
  const newRows = rows.filter(r => r.state === 'new');

  function toggle(id: string) {
    setPicked(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  function close() {
    if (busy) return;
    if (job && !isTowerImportActive(job)) markSeen(job.jobId);
    onClose();
  }

  /** After the window has faded out, so that it does not flash the empty form on its way. */
  function reset() {
    setMode('import'); setSourceId(''); setPicked(new Set()); setError(''); setStartedId(''); setConfirmOpen(false);
  }

  function changeMode(next: Mode) {
    setMode(next);
    // Leaving replace mode must never leave a floor with data ticked.
    if (next === 'import') setPicked(prev => new Set([...prev].filter(id => rows.find(r => r.id === id)?.state === 'new')));
  }

  function start() {
    if (chosen.length === 0) return;
    if (mode === 'replace' && chosenExisting.length > 0) setConfirmOpen(true);
    else void run();
  }

  async function run() {
    if (!source || chosen.length === 0) return;
    setConfirmOpen(false);
    setBusy(true); setError('');
    try {
      setStartedId((await startPoints({
        towerId,
        sourceFloorId: source.floor.id,
        sourceFloorPlanId: source.plan?.id,
        targetFloorIds: chosen.map(r => r.id),
        replaceExisting: mode === 'replace',
      })).jobId);
    } catch (err) {
      const e = err as { response?: { data?: { message?: string } }; message?: string };
      setError(e.response?.data?.message || e.message || 'The copy could not be started. Nothing was changed.');
    } finally {
      setBusy(false);
    }
  }

  const running = !!job && isTowerImportActive(job);
  const actionLabel = busy ? 'Starting…'
    : chosen.length === 0 ? 'Choose floors'
      : mode === 'replace' && chosenExisting.length > 0 ? `Replace on ${chosen.length} floor${chosen.length === 1 ? '' : 's'}`
        : `Import to ${chosen.length} floor${chosen.length === 1 ? '' : 's'}`;

  return (
    <Dialog open={open} onClose={close} fullWidth maxWidth="sm" slotProps={{ transition: { onExited: reset }, paper: { sx: { borderRadius: '18px', m: { xs: 2, sm: 4 } } } }}>
      <DialogHeader icon={<PinDropRounded />} title="Copy Capture Points" subtitle="Reuse one floor's points on other floors of this tower." />
      <DialogContent sx={{ pt: '4px !important' }}>
        {job ? (
          <TowerImportStatus job={job} offline={offline} />
        ) : sources.length === 0 ? (
          <Typography sx={{ fontSize: '0.875rem', color: colors.textMuted }}>
            No floor in this tower has capture points yet. Annotate one floor first, then copy its points to the others.
          </Typography>
        ) : (
          <>
            <ModeSwitch
              value={mode} onChange={changeMode} testId="bulk-points-mode"
              options={[
                { value: 'import', label: 'Import Points', hint: 'Fills floors that have no points yet. Floors that already have points are left alone.' },
                { value: 'replace', label: 'Replace Existing Points', hint: 'Also lets you replace the points on floors that already have some. You will be asked to confirm.' },
              ]}
            />
            <TextField
              select fullWidth size="small" label="Copy points from" value={sourceId} data-testid="bulk-points-source"
              onChange={e => { setSourceId(e.target.value); setPicked(new Set()); }}
              sx={{ mb: 2, '& .MuiOutlinedInput-root': { borderRadius: '10px' } }}
            >
              {sources.map(r => (
                <MenuItem key={r.floor.id} value={r.floor.id}>{r.floor.label} · {r.labelled} point{r.labelled === 1 ? '' : 's'}</MenuItem>
              ))}
            </TextField>

            {source && (
              <>
                <PickerToolbar selected={chosen.length}>
                  {mode === 'replace' ? (
                    <QuickButton tone="warning" testId="bulk-points-replace-all" onClick={() => setPicked(new Set(existingRows.map(r => r.id)))}>
                      Replace All ({existingRows.length})
                    </QuickButton>
                  ) : null}
                  <QuickButton testId="bulk-points-select-all" onClick={() => setPicked(new Set(rows.filter(isSelectable).map(r => r.id)))}>
                    {mode === 'replace' ? 'Select all' : `Select all empty (${newRows.length})`}
                  </QuickButton>
                  <QuickButton tone="muted" onClick={() => setPicked(new Set())}>Clear</QuickButton>
                </PickerToolbar>
                <FloorPickerGrid
                  rows={rows} picked={picked} onToggle={toggle} allowExisting={allowExisting}
                  testPrefix="bulk-points-floor" emptyText="This tower has no other floors."
                />
              </>
            )}

            {error && <Alert severity="error" sx={{ mt: 1.5, borderRadius: '10px' }}>{error}</Alert>}
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>
        {running ? (
          <Button onClick={close} variant="contained" data-testid="bulk-points-background" sx={primaryButtonSx}>Run in background</Button>
        ) : (
          <Button onClick={close} disabled={busy} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 600, color: colors.textMuted }}>
            {job ? 'Close' : 'Cancel'}
          </Button>
        )}
        {!job && sources.length > 0 && (
          <Button onClick={start} variant="contained" disabled={!source || chosen.length === 0 || busy} data-testid="bulk-points-run" startIcon={busy ? <CircularProgress size={14} color="inherit" /> : undefined} sx={primaryButtonSx}>
            {actionLabel}
          </Button>
        )}
      </DialogActions>

      <ConfirmReplaceDialog
        open={confirmOpen} title="Replace existing points?" busy={busy}
        floors={chosenExisting.map(r => r.label)} confirmLabel={`Replace on ${chosenExisting.length} floor${chosenExisting.length === 1 ? '' : 's'}`}
        onCancel={() => setConfirmOpen(false)} onConfirm={() => void run()}
      >
        {chosenExisting.length} floor{chosenExisting.length === 1 ? ' already has' : 's already have'} capture points. Their empty points
        will be replaced by the points from {source?.floor.label}. Points that already hold photos are kept, and the old
        layout is saved first so it can be restored.
      </ConfirmReplaceDialog>
    </Dialog>
  );
}
