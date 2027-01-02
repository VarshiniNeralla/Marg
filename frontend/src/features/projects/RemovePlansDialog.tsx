import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, LinearProgress, Typography } from '@mui/material';
import { DeleteSweepRounded } from '@mui/icons-material';
import { colors } from '@theme/tokens';
import { useWorkflowStore } from '@store/workflowStore';
import { DialogHeader } from './bulkToolsUi';

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** How long "Removed 50 floor plans" stays before the window closes by itself. */
export const REMOVED_CLOSES_AFTER_MS = 2_000;

/** "Remove All Plans": clears every floor plan of one tower, with its points, after a confirmation. Floors stay. */
export default function RemovePlansDialog({ open, onClose, towerId }: { open: boolean; onClose: () => void; towerId: string }) {
  const tower = useWorkflowStore(s => s.towers.find(t => t.id === towerId));
  const floors = useWorkflowStore(s => s.floors);
  const floorPlans = useWorkflowStore(s => s.floorPlans);
  const capturePins = useWorkflowStore(s => s.capturePins);
  const captures = useWorkflowStore(s => s.captures);
  const removeTowerFloorPlans = useWorkflowStore(s => s.removeTowerFloorPlans);

  const [withPhotos, setWithPhotos] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ removed: number; kept: string[] } | null>(null);
  const busy = progress !== null;

  const counted = useMemo(() => {
    if (!open) return null;
    const mine = new Set(floors.filter(f => f.towerId === towerId).map(f => f.id));
    const photosInRoom = new Map<string, number>();
    for (const c of captures) if (c.roomId) photosInRoom.set(c.roomId, (photosInRoom.get(c.roomId) ?? 0) + 1);
    const byPlan = new Map<string, { points: number; photos: number }>();
    for (const p of capturePins) {
      const sum = byPlan.get(p.floorPlanId) ?? { points: 0, photos: 0 };
      sum.points += 1;
      sum.photos += Math.max(p.captureIds?.length ?? 0, photosInRoom.get(p.roomId) ?? 0);
      byPlan.set(p.floorPlanId, sum);
    }
    return floorPlans.filter(fp => mine.has(fp.floorId)).map(fp => ({ id: fp.id, ...(byPlan.get(fp.id) ?? { points: 0, photos: 0 }) }));
  }, [open, floors, floorPlans, capturePins, captures, towerId]);

  // While the window fades out it keeps showing what it showed; counting again would flash "no floor plans".
  const last = useRef<NonNullable<typeof counted>>([]);
  if (counted) last.current = counted;
  const plans = last.current;

  const photoPlans = plans.filter(p => p.photos > 0);
  const going = withPhotos ? plans : plans.filter(p => p.photos === 0);
  const points = going.reduce((n, p) => n + p.points, 0);
  const photos = photoPlans.reduce((n, p) => n + p.photos, 0);
  const name = tower?.name ?? 'this tower';

  function close() {
    if (!busy) onClose();
  }

  function reset() {
    setWithPhotos(false); setError(''); setResult(null);
  }

  // Done: say so, then close without a click. An error stays until it is read.
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!result || !open) return undefined;
    const timer = window.setTimeout(() => closeRef.current(), REMOVED_CLOSES_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [result, open]);

  async function run() {
    setError(''); setProgress({ done: 0, total: going.length });
    try {
      setResult(await removeTowerFloorPlans({
        towerId, floorPlanIds: going.map(p => p.id), includeCaptured: withPhotos,
        onProgress: (done, total) => setProgress({ done, total }),
      }));
    } catch (err) {
      setError((err as Error).message || 'The floor plans could not be removed.');
    } finally {
      setProgress(null);
    }
  }

  return (
    <Dialog open={open} onClose={close} fullWidth maxWidth="xs" slotProps={{ transition: { onExited: reset }, paper: { sx: { borderRadius: '18px', m: { xs: 2, sm: 4 } } } }}>
      <DialogHeader icon={<DeleteSweepRounded />} title={`Remove all floor plans of ${name}?`} subtitle="The floors themselves stay." />
      <DialogContent sx={{ pt: '8px !important' }}>
        {result ? (
          <Alert severity={result.removed ? 'success' : 'info'} data-testid="remove-plans-result">
            Removed {count(result.removed, 'floor plan')} from {name}.
            {result.kept.length > 0 && ` Kept because they have photos: ${result.kept.join(', ')}.`}
          </Alert>
        ) : plans.length === 0 && !busy ? (
          <Typography sx={{ fontSize: '0.875rem', color: colors.textMuted }}>{name} has no floor plans to remove.</Typography>
        ) : (
          <>
            {!busy && <Typography data-testid="remove-plans-summary" sx={{ fontSize: '0.875rem', color: colors.textStrong, lineHeight: 1.6 }}>
              {going.length > 0
                ? `${count(going.length, 'floor plan')} and ${count(points, 'capture point')} will be removed from ${name}. You can restore a removed plan from the Recycle Bin for 30 days.`
                : 'Every floor plan here has photos, so nothing is removed unless you tick the box below.'}
              {going.length > 0 && photoPlans.length > 0 && !withPhotos && ` ${count(photoPlans.length, 'plan')} with photos will be kept.`}
            </Typography>}
            {!busy && photoPlans.length > 0 && (
              <Box component="label" sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, mt: 1.5, cursor: 'pointer' }}>
                <input type="checkbox" checked={withPhotos} onChange={e => setWithPhotos(e.target.checked)} style={{ marginTop: 4 }} />
                <Typography sx={{ fontSize: '0.875rem', color: colors.textStrong, lineHeight: 1.5 }}>
                  Also remove the {count(photoPlans.length, 'plan')} with photos, and {count(photos, 'photo')}.
                </Typography>
              </Box>
            )}
            {progress && (
              <Box sx={{ mt: 1.5 }}>
                <LinearProgress variant="determinate" value={(progress.done / Math.max(progress.total, 1)) * 100} sx={{ borderRadius: '99px', height: 6 }} />
                <Typography sx={{ fontSize: '0.75rem', color: colors.textMuted, mt: 0.5 }}>
                  Removed {progress.done} of {progress.total}. Keep this window open.
                </Typography>
              </Box>
            )}
            {error && <Alert severity="error" sx={{ mt: 1.5 }}>{error}</Alert>}
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 3, gap: 1 }}>
        <Button onClick={close} disabled={busy} sx={{ borderRadius: '8px', textTransform: 'none', color: colors.textMuted }}>
          {!busy && (result || plans.length === 0) ? 'Close' : 'Cancel'}
        </Button>
        {!result && (busy || plans.length > 0) && (
          <Button
            onClick={run} variant="contained" disabled={busy || going.length === 0} data-testid="remove-plans-run"
            startIcon={busy ? <CircularProgress size={14} color="inherit" /> : undefined}
            sx={{ borderRadius: '8px', textTransform: 'none', background: colors.danger, color: '#fff', boxShadow: 'none', '&:hover': { background: colors.danger, opacity: 0.9 } }}
          >
            {busy ? 'Removing…' : `Remove ${count(going.length, 'plan')}`}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
