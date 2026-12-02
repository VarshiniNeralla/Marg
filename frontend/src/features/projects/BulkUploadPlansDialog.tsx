import React, { useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, LinearProgress, Typography } from '@mui/material';
import { UploadFileRounded } from '@mui/icons-material';
import { colors } from '@theme/tokens';
import { useWorkflowStore } from '@store/workflowStore';
import { uploadFloorPlanFiles } from '@/services/uploadService';
import {
  ConfirmReplaceDialog, DialogHeader, FloorPickerGrid, ModeSwitch, PickerToolbar, QuickButton, primaryButtonSx, type PickerRow,
} from './bulkToolsUi';

const ACCEPTED = ['application/pdf', 'image/png', 'image/jpeg', 'image/jpg'];
type Mode = 'add' | 'replace';

/**
 * Bulk Upload: one floor plan file, uploaded once and attached to every floor ticked.
 *  - Add to Empty Floors: only floors with no plan can be picked.
 *  - Replace Existing Plans: floors that already have a plan can be picked too, after an explicit confirmation.
 *    A replaced plan keeps its capture points attached; the floor is marked as needing its points re-checked.
 */
export default function BulkUploadPlansDialog({ open, onClose, projectId, towerId }: {
  open: boolean; onClose: () => void; projectId: string; towerId: string;
}) {
  const floors = useWorkflowStore(s => s.floors);
  const floorPlans = useWorkflowStore(s => s.floorPlans);
  const uploadFloorPlan = useWorkflowStore(s => s.uploadFloorPlan);
  const inputRef = useRef<HTMLInputElement>(null);

  const [mode, setMode] = useState<Mode>('add');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [file, setFile] = useState<File | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ total: number; replaced: number } | null>(null);

  const rows: PickerRow[] = useMemo(() => floors
    .filter(f => f.towerId === towerId)
    .sort((a, b) => a.number - b.number)
    .map(f => {
      const hasPlan = floorPlans.some(fp => fp.floorId === f.id);
      return { id: f.id, label: f.label, number: f.number, state: hasPlan ? 'existing' : 'new', note: hasPlan ? 'Has plan' : 'No plan yet' } as PickerRow;
    }), [floors, floorPlans, towerId]);

  const replaceMode = mode === 'replace';
  const isSelectable = (r: PickerRow) => r.state === 'new' || (r.state === 'existing' && replaceMode);
  const chosen = rows.filter(r => picked.has(r.id) && isSelectable(r));
  const chosenExisting = chosen.filter(r => r.state === 'existing');
  const existingRows = rows.filter(r => r.state === 'existing');
  const newRows = rows.filter(r => r.state === 'new');

  function toggle(id: string) {
    setPicked(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  function changeMode(next: Mode) {
    setMode(next);
    if (next === 'add') setPicked(prev => new Set([...prev].filter(id => rows.find(r => r.id === id)?.state === 'new')));
  }

  function chooseFile(f: File | undefined) {
    if (!f) return;
    if (!ACCEPTED.includes(f.type)) { setError('Only PDF, PNG, JPG files are accepted.'); return; }
    if (f.size > 50 * 1024 * 1024) { setError('File must be under 50 MB.'); return; }
    setError(''); setFile(f);
  }

  function close() {
    if (busy) return;
    setMode('add'); setPicked(new Set()); setFile(null); setError(''); setDone(null); setProgress(0); setConfirmOpen(false);
    onClose();
  }

  function start() {
    if (!file || chosen.length === 0) return;
    if (replaceMode && chosenExisting.length > 0) setConfirmOpen(true);
    else void run();
  }

  async function run() {
    if (!file || chosen.length === 0) return;
    setConfirmOpen(false);
    setBusy(true); setError(''); setProgress(0);
    try {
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
      // Every floor's plan record points at that same stored file.
      for (const r of chosen) {
        uploadFloorPlan({
          projectId, towerId, floorId: r.id, floorLabel: r.label, fileType: ext,
          fileName: file.name, fileSizeMb: +(file.size / 1024 / 1024).toFixed(1), rooms: [], mediaAssets: result.files,
        });
      }
      setDone({ total: chosen.length, replaced: chosenExisting.length });
    } catch (err) {
      console.error('[bulk-floor-plan-upload]', err);
      setError('Upload failed. Please check your connection and try again. No floor was changed.');
    } finally {
      setBusy(false);
    }
  }

  const actionLabel = busy ? 'Uploading…'
    : chosen.length === 0 ? 'Choose floors'
      : replaceMode && chosenExisting.length > 0 ? `Replace on ${chosen.length} floor${chosen.length === 1 ? '' : 's'}`
        : `Upload to ${chosen.length} floor${chosen.length === 1 ? '' : 's'}`;

  return (
    <Dialog open={open} onClose={close} fullWidth maxWidth="sm" slotProps={{ paper: { sx: { borderRadius: '18px', m: { xs: 2, sm: 4 } } } }}>
      <DialogHeader icon={<UploadFileRounded />} title="Bulk Upload Floor Plan" subtitle="Upload one plan once and attach it to many floors." />
      <DialogContent sx={{ pt: '4px !important' }}>
        {done ? (
          <Box data-testid="bulk-upload-done">
            <Alert severity="success" sx={{ borderRadius: '10px', mb: done.replaced ? 1.5 : 0 }}>
              Done: the plan was added to {done.total} floor{done.total === 1 ? '' : 's'}{done.replaced ? `, ${done.replaced} of them replaced` : ''}.
            </Alert>
            {done.replaced > 0 && (
              <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted }}>
                Capture points on replaced floors stay attached. Open those floors and check that the points still sit in the right place on the new drawing.
              </Typography>
            )}
          </Box>
        ) : (
          <>
            <ModeSwitch
              value={mode} onChange={changeMode} testId="bulk-upload-mode"
              options={[
                { value: 'add', label: 'Add to Empty Floors', hint: 'Fills floors that have no plan yet. Floors that already have a plan are left alone.' },
                { value: 'replace', label: 'Replace Existing Plans', hint: 'Also lets you replace the plan on floors that already have one. You will be asked to confirm.' },
              ]}
            />

            <Box
              onClick={() => inputRef.current?.click()} data-testid="bulk-upload-file"
              sx={{
                display: 'flex', alignItems: 'center', gap: 1.5, p: 1.5, mb: 2, borderRadius: '12px', cursor: 'pointer',
                border: `1.5px dashed ${file ? '#16a34a' : colors.border}`, backgroundColor: file ? 'rgba(22,163,74,0.05)' : colors.card,
                '&:hover': { borderColor: file ? '#16a34a' : colors.primary },
              }}
            >
              <Box sx={{ width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center', backgroundColor: file ? 'rgba(22,163,74,0.12)' : colors.primarySoft }}>
                <UploadFileRounded sx={{ fontSize: 20, color: file ? '#16a34a' : colors.primary }} />
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography noWrap sx={{ fontSize: '0.875rem', fontWeight: 700, color: colors.textStrong }}>
                  {file ? file.name : 'Choose floor plan'}
                </Typography>
                <Typography sx={{ fontSize: '0.75rem', color: colors.textMuted }}>
                  {file ? `${(file.size / 1024 / 1024).toFixed(1)} MB · click to change` : 'PDF, PNG or JPG · up to 50 MB'}
                </Typography>
              </Box>
              <input ref={inputRef} type="file" accept=".pdf,.png,.jpg,.jpeg" hidden onChange={e => { chooseFile(e.target.files?.[0]); e.target.value = ''; }} />
            </Box>

            <PickerToolbar selected={chosen.length}>
              {replaceMode && (
                <QuickButton tone="warning" testId="bulk-replace-all" onClick={() => setPicked(new Set(existingRows.map(r => r.id)))}>
                  Replace All ({existingRows.length})
                </QuickButton>
              )}
              <QuickButton testId="bulk-select-all" onClick={() => setPicked(new Set(rows.filter(isSelectable).map(r => r.id)))}>
                {replaceMode ? 'Select all' : `Select all empty (${newRows.length})`}
              </QuickButton>
              <QuickButton tone="muted" onClick={() => setPicked(new Set())}>Clear</QuickButton>
            </PickerToolbar>
            <FloorPickerGrid
              rows={rows} picked={picked} onToggle={toggle} allowExisting={replaceMode}
              testPrefix="bulk-floor" emptyText="This tower has no floors yet."
            />

            {busy && (
              <Box sx={{ mt: 1.5 }}>
                <LinearProgress variant="determinate" value={progress} sx={{ borderRadius: '99px', height: 6 }} />
                <Typography sx={{ fontSize: '0.75rem', color: colors.textMuted, mt: 0.5 }}>Uploading… {progress}%</Typography>
              </Box>
            )}
            {error && <Alert severity="error" sx={{ mt: 1.5, borderRadius: '10px' }}>{error}</Alert>}
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>
        <Button onClick={close} disabled={busy} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 600, color: colors.textMuted }}>
          {done ? 'Close' : 'Cancel'}
        </Button>
        {!done && (
          <Button onClick={start} variant="contained" disabled={!file || chosen.length === 0 || busy} data-testid="bulk-upload-run" sx={primaryButtonSx}>
            {actionLabel}
          </Button>
        )}
      </DialogActions>

      <ConfirmReplaceDialog
        open={confirmOpen} title="Replace existing floor plans?" busy={busy}
        floors={chosenExisting.map(r => r.label)} confirmLabel={`Replace on ${chosenExisting.length} floor${chosenExisting.length === 1 ? '' : 's'}`}
        onCancel={() => setConfirmOpen(false)} onConfirm={() => void run()}
      >
        {chosenExisting.length} floor{chosenExisting.length === 1 ? ' already has' : 's already have'} a floor plan. The new drawing
        will take its place. Capture points on those floors stay attached, but the floor is marked as needing its points checked
        against the new drawing.
      </ConfirmReplaceDialog>
    </Dialog>
  );
}
