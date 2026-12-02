import React, { useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, LinearProgress, Switch, Typography,
} from '@mui/material';
import { UploadFileRounded } from '@mui/icons-material';
import { colors } from '@theme/tokens';
import { useWorkflowStore } from '@store/workflowStore';
import { uploadFloorPlanFiles } from '@/services/uploadService';

const ACCEPTED = ['application/pdf', 'image/png', 'image/jpeg', 'image/jpg'];

/** Bulk Upload: one floor plan file, uploaded once and attached to every floor ticked. */
export default function BulkUploadPlansDialog({ open, onClose, projectId, towerId }: {
  open: boolean; onClose: () => void; projectId: string; towerId: string;
}) {
  const floors = useWorkflowStore(s => s.floors);
  const floorPlans = useWorkflowStore(s => s.floorPlans);
  const uploadFloorPlan = useWorkflowStore(s => s.uploadFloorPlan);
  const inputRef = useRef<HTMLInputElement>(null);

  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [file, setFile] = useState<File | null>(null);
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [doneCount, setDoneCount] = useState<number | null>(null);

  const rows = useMemo(() => floors
    .filter(f => f.towerId === towerId)
    .sort((a, b) => a.number - b.number)
    .map(f => ({ floor: f, hasPlan: floorPlans.some(fp => fp.floorId === f.id) })), [floors, floorPlans, towerId]);

  const selectable = rows.filter(r => replace || !r.hasPlan);
  const chosen = rows.filter(r => picked.has(r.floor.id) && (replace || !r.hasPlan));
  const replacing = chosen.filter(r => r.hasPlan).length;

  function toggle(id: string) {
    setPicked(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  function chooseFile(f: File | undefined) {
    if (!f) return;
    if (!ACCEPTED.includes(f.type)) { setError('Only PDF, PNG, JPG files are accepted.'); return; }
    if (f.size > 50 * 1024 * 1024) { setError('File must be under 50 MB.'); return; }
    setError(''); setFile(f);
  }

  function close() {
    if (busy) return;
    setPicked(new Set()); setFile(null); setReplace(false); setError(''); setDoneCount(null); setProgress(0);
    onClose();
  }

  async function run() {
    if (!file || chosen.length === 0) return;
    setBusy(true); setError(''); setProgress(0);
    try {
      // One upload; every floor's plan record points at that same stored file.
      // The file goes up once; retry it on a dropped connection so a brief network blip never fails the bulk upload.
      let result: Awaited<ReturnType<typeof uploadFloorPlanFiles>> | null = null;
      let lastErr: unknown;
      for (let attempt = 1; attempt <= 3 && !result; attempt += 1) {
        try {
          result = await uploadFloorPlanFiles([file], setProgress, `fp-bulk-${towerId}-${Date.now()}`);
        } catch (err) {
          lastErr = err;
          if (attempt < 3) await new Promise(r => setTimeout(r, 1500 * attempt));
        }
      }
      if (!result) throw lastErr;
      const ext = file.type === 'application/pdf' ? 'pdf' : file.type === 'image/png' ? 'png' : 'jpg';
      for (const { floor } of chosen) {
        uploadFloorPlan({
          projectId, towerId, floorId: floor.id, floorLabel: floor.label, fileType: ext,
          fileName: file.name, fileSizeMb: +(file.size / 1024 / 1024).toFixed(1), rooms: [], mediaAssets: result.files,
        });
      }
      setDoneCount(chosen.length);
    } catch (err) {
      console.error('[bulk-floor-plan-upload]', err);
      setError('Upload failed. Please check your connection and try again. No floor was changed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onClose={close} fullWidth maxWidth="xs" slotProps={{ paper: { sx: { borderRadius: '16px', m: { xs: 2, sm: 4 } } } }}>
      <DialogTitle sx={{ fontSize: '1rem', fontWeight: 700, color: colors.textStrong }}>Bulk Upload Floor Plan</DialogTitle>
      <DialogContent sx={{ pt: '8px !important' }}>
        {doneCount !== null ? (
          <Alert severity="success" data-testid="bulk-upload-done">
            Uploaded the plan to {doneCount} floor{doneCount === 1 ? '' : 's'}.
          </Alert>
        ) : (
          <>
            <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted, mb: 1.5 }}>
              Pick the floors that share one layout, choose the plan once, and it is uploaded to all of them.
            </Typography>

            <Box
              onClick={() => inputRef.current?.click()} data-testid="bulk-upload-file"
              sx={{
                display: 'flex', alignItems: 'center', gap: 1.25, p: 1.5, mb: 1.5, borderRadius: '12px', cursor: 'pointer',
                border: `1.5px dashed ${file ? '#16a34a' : colors.border}`, backgroundColor: file ? 'rgba(22,163,74,0.05)' : colors.card,
              }}
            >
              <UploadFileRounded sx={{ color: file ? '#16a34a' : colors.textSubdued }} />
              <Box sx={{ minWidth: 0 }}>
                <Typography noWrap sx={{ fontSize: '0.875rem', fontWeight: 600, color: colors.textStrong }}>
                  {file ? file.name : 'Choose floor plan (PDF, PNG, JPG)'}
                </Typography>
                <Typography sx={{ fontSize: '0.75rem', color: colors.textMuted }}>
                  {file ? `${(file.size / 1024 / 1024).toFixed(1)} MB · click to change` : 'Max 50 MB'}
                </Typography>
              </Box>
              <input ref={inputRef} type="file" accept=".pdf,.png,.jpg,.jpeg" hidden onChange={e => { chooseFile(e.target.files?.[0]); e.target.value = ''; }} />
            </Box>

            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 0.5 }}>
              <Typography sx={{ fontSize: '0.8125rem', fontWeight: 700, color: colors.textStrong }}>
                Floors ({chosen.length} selected)
              </Typography>
              <Box sx={{ display: 'flex', gap: 1 }}>
                <Button size="small" onClick={() => setPicked(new Set(selectable.map(r => r.floor.id)))} sx={{ textTransform: 'none', minWidth: 0 }} data-testid="bulk-select-all">
                  Select all
                </Button>
                <Button size="small" onClick={() => setPicked(new Set())} sx={{ textTransform: 'none', minWidth: 0, color: colors.textMuted }}>
                  Clear
                </Button>
              </Box>
            </Box>
            <Box sx={{ maxHeight: 240, overflowY: 'auto', border: `1px solid ${colors.borderLight}`, borderRadius: '10px', px: 1 }}>
              {rows.length === 0 && (
                <Typography sx={{ p: 1.5, fontSize: '0.8125rem', color: colors.textMuted }}>This tower has no floors yet.</Typography>
              )}
              {rows.map(({ floor, hasPlan }) => (
                <FormControlLabel
                  key={floor.id} sx={{ display: 'flex', mr: 0, '& .MuiFormControlLabel-label': { flex: 1, minWidth: 0 } }}
                  disabled={hasPlan && !replace}
                  control={<Checkbox size="small" checked={picked.has(floor.id) && (replace || !hasPlan)} onChange={() => toggle(floor.id)} />}
                  data-testid={`bulk-floor-${floor.number}`}
                  label={
                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                      <Typography noWrap sx={{ fontSize: '0.875rem' }}>{floor.label}</Typography>
                      {hasPlan && <Chip size="small" label="Has plan" sx={{ height: 20, fontSize: '0.6875rem' }} />}
                    </Box>
                  }
                />
              ))}
            </Box>

            {rows.some(r => r.hasPlan) && (
              <FormControlLabel
                sx={{ mt: 1 }}
                control={<Switch size="small" checked={replace} onChange={e => setReplace(e.target.checked)} data-testid="bulk-replace" />}
                label={<Typography sx={{ fontSize: '0.8125rem' }}>Also replace floors that already have a plan</Typography>}
              />
            )}
            {replacing > 0 && (
              <Alert severity="warning" sx={{ mt: 1 }}>
                {replacing} floor{replacing === 1 ? '' : 's'} already {replacing === 1 ? 'has' : 'have'} a plan. Replacing a drawing means its capture points must be annotated again.
              </Alert>
            )}
            {busy && (
              <Box sx={{ mt: 1.5 }}>
                <LinearProgress variant="determinate" value={progress} sx={{ borderRadius: '99px', height: 6 }} />
                <Typography sx={{ fontSize: '0.75rem', color: colors.textMuted, mt: 0.5 }}>Uploading… {progress}%</Typography>
              </Box>
            )}
            {error && <Alert severity="error" sx={{ mt: 1.5 }}>{error}</Alert>}
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 3, gap: 1 }}>
        <Button onClick={close} disabled={busy} sx={{ borderRadius: '8px', textTransform: 'none', color: colors.textMuted }}>
          {doneCount !== null ? 'Close' : 'Cancel'}
        </Button>
        {doneCount === null && (
          <Button
            onClick={run} variant="contained" disabled={!file || chosen.length === 0 || busy} data-testid="bulk-upload-run"
            sx={{ borderRadius: '8px', textTransform: 'none', background: colors.primaryGradient, boxShadow: 'none' }}
          >
            {busy ? 'Uploading…' : `Upload to ${chosen.length || ''} floor${chosen.length === 1 ? '' : 's'}`.replace('  ', ' ')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
