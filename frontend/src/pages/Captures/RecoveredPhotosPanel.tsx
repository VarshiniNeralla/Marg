import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, TextField, Typography } from '@mui/material';
import { colors } from '@theme/tokens';
import { useWorkflowStore } from '@store/workflowStore';
import { workflowApiService, type RecoveredPhoto } from '@/services/workflowApiService';
import { resolveMediaUrl } from '@/config/env';
import { formatTowerLabel } from '@/utils/pinLabels';

/**
 * Photos that were stored but are not attached to any capture point.
 * Nothing here touches existing captures: a photo only becomes a capture when a person picks its point.
 */
export default function RecoveredPhotosPanel({ isAdmin }: { isAdmin: boolean }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<RecoveredPhoto[]>([]);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [scan, setScan] = useState<number | null>(null);
  const [target, setTarget] = useState<RecoveredPhoto | null>(null);
  const [towerId, setTowerId] = useState('');
  const [floorId, setFloorId] = useState('');
  const [pinId, setPinId] = useState('');

  const towers = useWorkflowStore(s => s.towers);
  const floors = useWorkflowStore(s => s.floors);
  const pins = useWorkflowStore(s => s.capturePins);

  const load = useCallback(async () => {
    try {
      const res = await workflowApiService.listRecoveredPhotos(0, 60);
      setItems(res.items ?? []);
      setTotal(res.total ?? 0);
    } catch {
      setItems([]);
      setTotal(0);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const floorOptions = useMemo(() => floors.filter(f => f.towerId === towerId), [floors, towerId]);
  const pinOptions = useMemo(
    () => pins.filter(p => p.floorId === floorId && p.roomId).sort((a, b) => a.sequenceNumber - b.sequenceNumber),
    [pins, floorId],
  );

  if (!isAdmin && total === 0) return null;

  const runScan = async (apply: boolean) => {
    setBusy(true);
    setMessage(null);
    try {
      const r = await workflowApiService.importRecoveredPhotos(apply);
      if (apply) {
        setMessage(`Added ${r.imported ?? 0} photos.`);
        setScan(null);
        await load();
      } else {
        setScan(r.found ?? 0);
      }
    } catch {
      setMessage('Could not scan right now. Nothing was changed.');
    } finally {
      setBusy(false);
    }
  };

  const assign = async () => {
    if (!target || !pinId) return;
    setBusy(true);
    try {
      await workflowApiService.assignRecoveredPhoto(target.id, pinId);
      setTarget(null);
      setMessage('Photo added to the capture point. Refresh to see it in the gallery.');
      await load();
    } catch {
      setMessage('Could not add this photo. Nothing was changed.');
    } finally {
      setBusy(false);
    }
  };

  const dismiss = async (p: RecoveredPhoto) => {
    setBusy(true);
    try {
      await workflowApiService.dismissRecoveredPhoto(p.id);
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box sx={{ mb: 2 }}>
      <Button size="small" variant="outlined" onClick={() => setOpen(o => !o)} data-testid="recovered-toggle">
        Unassigned photos ({total})
      </Button>

      {open && (
        <Box sx={{ mt: 1.5, p: 2, border: `1px solid ${colors.border ?? '#e5e7eb'}`, borderRadius: '12px' }}>
          <Typography sx={{ fontSize: '0.8125rem', mb: 1.5 }}>
            These photos were saved but are not on any capture point. Choose where each one belongs, or hide it. Nothing existing is changed.
          </Typography>

          {isAdmin && (
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 1.5, flexWrap: 'wrap' }}>
              <Button size="small" disabled={busy} onClick={() => runScan(false)}>Scan for unattached photos</Button>
              {scan !== null && (
                <Button size="small" variant="contained" disabled={busy || scan === 0} onClick={() => runScan(true)}>
                  Add {scan} photos here
                </Button>
              )}
            </Box>
          )}
          {message && <Typography sx={{ fontSize: '0.8125rem', mb: 1 }}>{message}</Typography>}

          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(180px,1fr))', gap: 1.5 }}>
            {items.map(p => {
              const src = resolveMediaUrl(p.thumbnailUrl || p.panoramaUrl || p.originalUrl);
              return (
                <Box key={p.id} sx={{ minWidth: 0 }}>
                  <Box sx={{ aspectRatio: '4 / 3', borderRadius: '10px', overflow: 'hidden', background: '#e5e7eb' }}>
                    {src && <img src={src} alt={p.filename ?? 'Unassigned photo'} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
                  </Box>
                  <Typography noWrap sx={{ fontSize: '0.6875rem', mt: 0.5 }}>{p.cameraTimeLocal || p.uploadedAt || p.filename}</Typography>
                  <Box sx={{ display: 'flex', gap: 0.5 }}>
                    <Button size="small" onClick={() => { setTarget(p); setTowerId(''); setFloorId(''); setPinId(''); }}>Assign</Button>
                    <Button size="small" color="inherit" disabled={busy} onClick={() => dismiss(p)}>Hide</Button>
                  </Box>
                </Box>
              );
            })}
          </Box>
        </Box>
      )}

      <Dialog open={!!target} onClose={() => setTarget(null)} fullWidth maxWidth="xs">
        <DialogTitle>Add photo to a capture point</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, pt: 1 }}>
          <TextField select size="small" label="Tower" value={towerId} onChange={e => { setTowerId(e.target.value); setFloorId(''); setPinId(''); }}>
            {towers.map(t => <MenuItem key={t.id} value={t.id}>{formatTowerLabel(t.name)}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Floor" value={floorId} disabled={!towerId} onChange={e => { setFloorId(e.target.value); setPinId(''); }}>
            {floorOptions.map(f => <MenuItem key={f.id} value={f.id}>{f.label}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Capture point" value={pinId} disabled={!floorId} onChange={e => setPinId(e.target.value)}>
            {pinOptions.map(p => (
              <MenuItem key={p.id} value={p.id}>
                {`${p.sequenceNumber}. ${[p.flatName, p.roomName || p.label].filter(Boolean).join(' - ') || 'Point'}`}
              </MenuItem>
            ))}
          </TextField>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setTarget(null)}>Cancel</Button>
          <Button variant="contained" disabled={!pinId || busy} onClick={assign}>Add photo</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
