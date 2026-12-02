import React, { useMemo, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, LinearProgress,
  MenuItem, TextField, Typography,
} from '@mui/material';
import { colors } from '@theme/tokens';
import { useWorkflowStore } from '@store/workflowStore';

type Result = Awaited<ReturnType<ReturnType<typeof useWorkflowStore.getState>['bulkCopyPinsToFloors']>>;

/**
 * Copy the capture points of one floor onto several floors at once. Only floors that have a plan and no capture
 * points yet can be chosen; a floor that already has points is never changed.
 */
export default function BulkCopyPointsDialog({ open, onClose, towerId }: {
  open: boolean; onClose: () => void; towerId: string;
}) {
  const floors = useWorkflowStore(s => s.floors);
  const floorPlans = useWorkflowStore(s => s.floorPlans);
  const capturePins = useWorkflowStore(s => s.capturePins);
  const bulkCopy = useWorkflowStore(s => s.bulkCopyPinsToFloors);

  const [sourceId, setSourceId] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Result | null>(null);

  const rows = useMemo(() => floors
    .filter(f => f.towerId === towerId)
    .sort((a, b) => a.number - b.number)
    .map(f => {
      const plan = floorPlans.filter(fp => fp.floorId === f.id).slice(-1)[0];
      const own = capturePins.filter(p => p.floorId === f.id);
      const labelled = own.filter(p => p.flatName && p.roomName).length;
      return { floor: f, plan, pointCount: own.length, labelled };
    }), [floors, floorPlans, capturePins, towerId]);

  const sources = rows.filter(r => r.labelled > 0);
  const source = rows.find(r => r.floor.id === sourceId);
  const free = (r: (typeof rows)[number]) => !!r.plan && r.pointCount === 0 && r.floor.id !== sourceId;
  const selectable = rows.filter(free);
  const chosen = rows.filter(r => picked.has(r.floor.id) && free(r));

  function toggle(id: string) {
    setPicked(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  function close() {
    if (busy) return;
    setSourceId(''); setPicked(new Set()); setError(''); setResult(null); setProgress(null);
    onClose();
  }

  async function run() {
    if (!source || chosen.length === 0) return;
    setBusy(true); setError(''); setProgress(null);
    try {
      setResult(await bulkCopy({
        sourceFloorId: source.floor.id,
        sourceFloorPlanId: source.plan?.id,
        targetFloorIds: chosen.map(r => r.floor.id),
        onProgress: (done, total) => setProgress({ done, total }),
      }));
    } catch (err) {
      setError((err as { message?: string }).message || 'Copying failed. Nothing was changed.');
      setPicked(new Set());
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onClose={close} fullWidth maxWidth="xs" slotProps={{ paper: { sx: { borderRadius: '16px', m: { xs: 2, sm: 4 } } } }}>
      <DialogTitle sx={{ fontSize: '1rem', fontWeight: 700, color: colors.textStrong }}>Copy Capture Points to Floors</DialogTitle>
      <DialogContent sx={{ pt: '8px !important' }}>
        {result ? (
          <Box data-testid="bulk-points-result">
            <Alert severity={result.copied.length ? 'success' : 'info'} sx={{ mb: 1.5 }}>
              {result.copied.length
                ? `Copied the points to ${result.copied.length} floor${result.copied.length === 1 ? '' : 's'}.`
                : 'Nothing was copied.'}
            </Alert>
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
            <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted, mb: 1.5 }}>
              Pick the floor whose points you want, then every floor that should get the same points. Floors that already
              have capture points are not changed.
            </Typography>
            <TextField
              select fullWidth label="Copy points from" value={sourceId} data-testid="bulk-points-source"
              onChange={e => { setSourceId(e.target.value); setPicked(new Set()); }}
              sx={{ mb: 1.5, '& .MuiOutlinedInput-root': { borderRadius: '10px' } }}
            >
              {sources.map(r => (
                <MenuItem key={r.floor.id} value={r.floor.id}>{r.floor.label} · {r.labelled} point{r.labelled === 1 ? '' : 's'}</MenuItem>
              ))}
            </TextField>

            {source && (
              <>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 0.5 }}>
                  <Typography sx={{ fontSize: '0.8125rem', fontWeight: 700, color: colors.textStrong }}>
                    Copy to ({chosen.length} selected)
                  </Typography>
                  <Box sx={{ display: 'flex', gap: 1 }}>
                    <Button size="small" onClick={() => setPicked(new Set(selectable.map(r => r.floor.id)))} sx={{ textTransform: 'none', minWidth: 0 }} data-testid="bulk-points-select-all">
                      Select all
                    </Button>
                    <Button size="small" onClick={() => setPicked(new Set())} sx={{ textTransform: 'none', minWidth: 0, color: colors.textMuted }}>
                      Clear
                    </Button>
                  </Box>
                </Box>
                <Box sx={{ maxHeight: 240, overflowY: 'auto', border: `1px solid ${colors.borderLight}`, borderRadius: '10px', px: 1 }}>
                  {rows.filter(r => r.floor.id !== sourceId).map(r => {
                    const ok = free(r);
                    const why = !r.plan ? 'No plan' : r.pointCount > 0 ? 'Has points' : '';
                    return (
                      <FormControlLabel
                        key={r.floor.id} sx={{ display: 'flex', mr: 0, '& .MuiFormControlLabel-label': { flex: 1, minWidth: 0 } }}
                        disabled={!ok}
                        control={<Checkbox size="small" checked={picked.has(r.floor.id) && ok} onChange={() => toggle(r.floor.id)} />}
                        data-testid={`bulk-points-floor-${r.floor.number}`}
                        label={
                          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                            <Typography noWrap sx={{ fontSize: '0.875rem' }}>{r.floor.label}</Typography>
                            {why && <Chip size="small" label={why} sx={{ height: 20, fontSize: '0.6875rem' }} />}
                          </Box>
                        }
                      />
                    );
                  })}
                </Box>
              </>
            )}

            {busy && (
              <Box sx={{ mt: 1.5 }}>
                <LinearProgress variant={progress ? 'determinate' : 'indeterminate'} value={progress ? (progress.done / Math.max(progress.total, 1)) * 100 : 0} sx={{ borderRadius: '99px', height: 6 }} />
                <Typography sx={{ fontSize: '0.75rem', color: colors.textMuted, mt: 0.5 }}>
                  {progress ? `Copied to ${progress.done} of ${progress.total} floors. Keep this window open.` : 'Starting…'}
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
            onClick={run} variant="contained" disabled={!source || chosen.length === 0 || busy} data-testid="bulk-points-run"
            sx={{ borderRadius: '8px', textTransform: 'none', background: colors.primaryGradient, boxShadow: 'none' }}
          >
            {busy ? 'Copying…' : `Copy to ${chosen.length || ''} floor${chosen.length === 1 ? '' : 's'}`.replace('  ', ' ')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
