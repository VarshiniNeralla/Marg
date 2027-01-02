import React, { useMemo, useState } from 'react';
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, LinearProgress, MenuItem, TextField, Typography,
} from '@mui/material';
import { colors } from '@theme/tokens';
import { useWorkflowStore } from '@store/workflowStore';
import { ContentCopyRounded } from '@mui/icons-material';
import { DialogHeader, primaryButtonSx } from './bulkToolsUi';

type Result = Awaited<ReturnType<ReturnType<typeof useWorkflowStore.getState>['importTowerLayout']>>;

/**
 * "Import Plans and Points from Other Towers of the Project": copies every floor plan and labelled capture point of a
 * sibling tower into this one, floor by floor. Floors here that already have a plan or points are never changed.
 */
export default function ImportTowerDialog({ open, onClose, projectId, towerId }: {
  open: boolean; onClose: () => void; projectId: string; towerId: string;
}) {
  const towers = useWorkflowStore(s => s.towers);
  const floors = useWorkflowStore(s => s.floors);
  const floorPlans = useWorkflowStore(s => s.floorPlans);
  const capturePins = useWorkflowStore(s => s.capturePins);
  const importTowerLayout = useWorkflowStore(s => s.importTowerLayout);

  const [sourceId, setSourceId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  /** Other towers of this project, with what each one could give. */
  const sources = useMemo(() => towers
    .filter(t => t.projectId === projectId && t.id !== towerId)
    .map(t => {
      const tFloors = floors.filter(f => f.towerId === t.id);
      const withPlan = tFloors.filter(f => floorPlans.some(fp => fp.floorId === f.id));
      const planIds = new Set(floorPlans.filter(fp => tFloors.some(f => f.id === fp.floorId)).map(fp => fp.id));
      const points = capturePins.filter(p => planIds.has(p.floorPlanId) && p.flatName && p.roomName).length;
      return { tower: t, plans: withPlan.length, points };
    })
    .filter(s => s.plans > 0), [towers, floors, floorPlans, capturePins, projectId, towerId]);

  const chosen = sources.find(s => s.tower.id === sourceId);
  const preview = useMemo(() => {
    if (!chosen) return null;
    const mine = floors.filter(f => f.towerId === towerId);
    let willCopy = 0;
    let willSkip = 0;
    for (const f of floors.filter(x => x.towerId === chosen.tower.id)) {
      if (!floorPlans.some(fp => fp.floorId === f.id)) continue;
      const own = mine.find(m => m.number === f.number);
      const occupied = own && (floorPlans.some(fp => fp.floorId === own.id) || capturePins.some(p => p.floorId === own.id));
      if (occupied) willSkip += 1; else willCopy += 1;
    }
    return { willCopy, willSkip };
  }, [chosen, floors, floorPlans, capturePins, towerId]);

  function close() {
    if (busy) return;
    setSourceId(''); setError(''); setResult(null);
    onClose();
  }

  async function run() {
    if (!sourceId) return;
    setBusy(true); setError('');
    try {
      setResult(await importTowerLayout({ targetTowerId: towerId, sourceTowerId: sourceId }));
    } catch (err) {
      const msg = (err as { response?: { data?: { message?: string; detail?: string } }; message?: string });
      setError(msg.response?.data?.message || msg.response?.data?.detail || msg.message || 'Import failed. Nothing in this tower was changed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onClose={close} fullWidth maxWidth="xs" slotProps={{ paper: { sx: { borderRadius: '18px', m: { xs: 2, sm: 4 } } } }}>
      <DialogHeader icon={<ContentCopyRounded />} title="Import from Tower" subtitle="Copy plans and capture points from another tower of this project." />
      <DialogContent sx={{ pt: '8px !important' }}>
        {result ? (
          <Box data-testid="import-tower-result">
            <Alert severity={result.imported.length ? 'success' : 'info'} sx={{ mb: 1.5 }}>
              {result.imported.length
                ? `Imported ${result.imported.length} floor plan${result.imported.length === 1 ? '' : 's'} and ${result.pinsCopied} capture point${result.pinsCopied === 1 ? '' : 's'}${result.floorsCreated ? `, and added ${result.floorsCreated} missing floor${result.floorsCreated === 1 ? '' : 's'}` : ''}.`
                : 'Nothing new to import: every floor here already has its plan or points.'}
            </Alert>
            {result.skipped.length > 0 && (
              <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted }}>
                Left as they were: {result.skipped.map(s => `${s.floor} (${s.reason})`).join(', ')}.
              </Typography>
            )}
            {result.imported.some(i => i.note) && (
              <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted, mt: 1 }}>
                Plan copied without points: {result.imported.filter(i => i.note).map(i => i.floor).join(', ')}.
              </Typography>
            )}
          </Box>
        ) : sources.length === 0 ? (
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
              select fullWidth label="Import from" value={sourceId} onChange={e => setSourceId(e.target.value)}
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
            {busy && (
              <Box sx={{ mt: 1.5 }}>
                <LinearProgress variant={progress ? 'determinate' : 'indeterminate'} value={progress ? (progress.done / Math.max(progress.total, 1)) * 100 : 0} sx={{ borderRadius: '99px', height: 6 }} />
                <Typography data-testid="import-tower-progress" sx={{ fontSize: '0.75rem', color: colors.textMuted, mt: 0.5 }}>
                  {progress ? `Imported ${progress.done} of ${progress.total} floors. Keep this window open.` : 'Starting…'}
                </Typography>
              </Box>
            )}
            {error && <Alert severity="error" sx={{ mt: 1.5 }}>{error}</Alert>}
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 3, gap: 1 }}>
        <Button onClick={close} disabled={busy} sx={{ borderRadius: '8px', textTransform: 'none', color: colors.textMuted }}>
          {result ? 'Close' : 'Cancel'}
        </Button>
        {!result && sources.length > 0 && (
          <Button
            onClick={run} variant="contained" disabled={!sourceId || busy || preview?.willCopy === 0} data-testid="import-tower-run"
            startIcon={busy ? <CircularProgress size={14} color="inherit" /> : undefined}
            sx={primaryButtonSx}
          >
            {busy ? 'Importing…' : 'Import All'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
