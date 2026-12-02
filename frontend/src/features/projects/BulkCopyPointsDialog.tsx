import React, { useMemo, useState } from 'react';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, LinearProgress, MenuItem, TextField, Typography,
} from '@mui/material';
import { PinDropRounded } from '@mui/icons-material';
import { colors } from '@theme/tokens';
import { useWorkflowStore } from '@store/workflowStore';
import {
  ConfirmReplaceDialog, DialogHeader, FloorPickerGrid, ModeSwitch, PickerToolbar, QuickButton, primaryButtonSx, type PickerRow,
} from './bulkToolsUi';

type Result = Awaited<ReturnType<ReturnType<typeof useWorkflowStore.getState>['bulkCopyPinsToFloors']>>;
type Mode = 'import' | 'replace';

/**
 * Copy the capture points of one floor onto several floors.
 *  - Import Points: only floors with no points yet are filled; floors that have points cannot be picked.
 *  - Replace Existing Points: floors that already have points can be picked too, after an explicit confirmation.
 *    Points that already hold photos are never removed, and the old layout is saved on the server first.
 */
export default function BulkCopyPointsDialog({ open, onClose, towerId }: {
  open: boolean; onClose: () => void; towerId: string;
}) {
  const floors = useWorkflowStore(s => s.floors);
  const floorPlans = useWorkflowStore(s => s.floorPlans);
  const capturePins = useWorkflowStore(s => s.capturePins);
  const bulkCopy = useWorkflowStore(s => s.bulkCopyPinsToFloors);

  const [mode, setMode] = useState<Mode>('import');
  const [sourceId, setSourceId] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Result | null>(null);

  const all = useMemo(() => floors
    .filter(f => f.towerId === towerId)
    .sort((a, b) => a.number - b.number)
    .map(f => {
      const plan = floorPlans.filter(fp => fp.floorId === f.id).slice(-1)[0];
      const own = capturePins.filter(p => p.floorId === f.id);
      return { floor: f, plan, pointCount: own.length, labelled: own.filter(p => p.flatName && p.roomName).length };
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
    setMode('import'); setSourceId(''); setPicked(new Set()); setError(''); setResult(null); setProgress(null); setConfirmOpen(false);
    onClose();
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
    setBusy(true); setError(''); setProgress(null);
    try {
      setResult(await bulkCopy({
        sourceFloorId: source.floor.id,
        sourceFloorPlanId: source.plan?.id,
        targetFloorIds: chosen.map(r => r.id),
        replaceExisting: mode === 'replace',
        onProgress: (done, total) => setProgress({ done, total }),
      }));
    } catch (err) {
      setError((err as { message?: string }).message || 'Copying failed. Nothing was changed.');
      setPicked(new Set());
    } finally {
      setBusy(false);
    }
  }

  const replacedFloors = result ? result.copied.filter(c => c.replaced > 0).length : 0;
  const keptPhotos = result ? result.copied.reduce((n, c) => n + c.keptWithPhotos, 0) : 0;
  const actionLabel = busy ? 'Copying…'
    : chosen.length === 0 ? 'Choose floors'
      : mode === 'replace' && chosenExisting.length > 0 ? `Replace on ${chosen.length} floor${chosen.length === 1 ? '' : 's'}`
        : `Import to ${chosen.length} floor${chosen.length === 1 ? '' : 's'}`;

  return (
    <Dialog open={open} onClose={close} fullWidth maxWidth="sm" slotProps={{ paper: { sx: { borderRadius: '18px', m: { xs: 2, sm: 4 } } } }}>
      <DialogHeader icon={<PinDropRounded />} title="Copy Capture Points" subtitle="Reuse one floor's points on other floors of this tower." />
      <DialogContent sx={{ pt: '4px !important' }}>
        {result ? (
          <Box data-testid="bulk-points-result">
            <Alert severity={result.copied.length ? 'success' : 'info'} sx={{ mb: 1.5, borderRadius: '10px' }}>
              {result.copied.length
                ? `Done: points added to ${result.copied.length} floor${result.copied.length === 1 ? '' : 's'}${replacedFloors ? `, ${replacedFloors} of them replaced` : ''}.`
                : 'Nothing was copied.'}
            </Alert>
            {keptPhotos > 0 && (
              <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted, mb: 1 }}>
                {keptPhotos} point{keptPhotos === 1 ? '' : 's'} that already had photos were kept as they were.
              </Typography>
            )}
            {replacedFloors > 0 && (
              <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted, mb: 1 }}>
                The previous points of replaced floors were saved first, so they can be restored.
              </Typography>
            )}
            {result.skipped.length > 0 && (
              <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted }}>
                Left as they were: {result.skipped.map(s => `${s.floor} (${s.reason})`).join(', ')}.
              </Typography>
            )}
          </Box>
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

            {busy && (
              <Box sx={{ mt: 1.5 }}>
                <LinearProgress variant={progress ? 'determinate' : 'indeterminate'} value={progress ? (progress.done / Math.max(progress.total, 1)) * 100 : 0} sx={{ borderRadius: '99px', height: 6 }} />
                <Typography sx={{ fontSize: '0.75rem', color: colors.textMuted, mt: 0.5 }}>
                  {progress ? `Done ${progress.done} of ${progress.total} floors. Keep this window open.` : 'Starting…'}
                </Typography>
              </Box>
            )}
            {error && <Alert severity="error" sx={{ mt: 1.5, borderRadius: '10px' }}>{error}</Alert>}
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>
        <Button onClick={close} disabled={busy} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 600, color: colors.textMuted }}>
          {result ? 'Close' : 'Cancel'}
        </Button>
        {!result && sources.length > 0 && (
          <Button onClick={start} variant="contained" disabled={!source || chosen.length === 0 || busy} data-testid="bulk-points-run" sx={primaryButtonSx}>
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
