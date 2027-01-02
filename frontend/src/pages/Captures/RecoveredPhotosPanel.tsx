import { useStickyPage, useStickyState } from '@/hooks/useStickyPage';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Pagination, TextField, Typography } from '@mui/material';
import { colors } from '@theme/tokens';
import { useWorkflowStore } from '@store/workflowStore';
import { workflowApiService, type RecoveredPhoto } from '@/services/workflowApiService';
import { resolveMediaUrl } from '@/config/env';
import { formatTowerLabel } from '@/utils/pinLabels';
import { DEFAULT_PANO_ORIENTATION, type PanoramaSource } from '@/utils/panoramaSource';
import { PanoramaView, useNearViewport } from '@/components/ConstructionProgress/EvidencePanoramaCard';

/**
 * The small preview file of many saved photos is missing on the server (404) while the full image is there.
 * Try the preview, then the stitched panorama, then the original, and only then say the file is not available.
 */
export function photoCandidates(p: Pick<RecoveredPhoto, 'thumbnailUrl' | 'panoramaUrl' | 'originalUrl'>): string[] {
  const out: string[] = [];
  for (const raw of [p.thumbnailUrl, p.panoramaUrl, p.originalUrl]) {
    const u = resolveMediaUrl(raw);
    if (u && !out.includes(u)) out.push(u);
  }
  return out;
}

function PhotoImage({ photo }: { photo: RecoveredPhoto }) {
  const urls = useMemo(() => photoCandidates(photo), [photo]);
  const [i, setI] = useState(0);
  if (i >= urls.length) {
    return (
      <Box sx={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', p: 1, textAlign: 'center' }}>
        <Typography sx={{ fontSize: '0.6875rem', color: colors.textMuted }}>Image file not available</Typography>
      </Box>
    );
  }
  return (
    <img
      key={urls[i]}
      src={urls[i]}
      alt={photo.filename ?? 'Unassigned photo'}
      loading="lazy"
      onError={() => setI(n => n + 1)}
      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
    />
  );
}

/** The 360 source of a saved photo: the stitched panorama when there is one, else the original file. */
export function photoPanoSource(p: Pick<RecoveredPhoto, 'panoramaUrl' | 'originalUrl'>): PanoramaSource {
  const url = resolveMediaUrl(p.panoramaUrl || p.originalUrl);
  return { url, stitched: !!p.panoramaUrl, orientation: DEFAULT_PANO_ORIENTATION };
}

/** A draggable 360 tile (same viewer as the gallery cards) over a flat preview, with an Enlarge button. */
function PhotoTile({ photo, onEnlarge }: { photo: RecoveredPhoto; onEnlarge: () => void }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const near = useNearViewport(hostRef);
  const source = useMemo(() => photoPanoSource(photo), [photo]);
  return (
    <Box ref={hostRef} data-testid="recovered-photo-tile"sx={{ position: 'relative', aspectRatio: '4 / 3', borderRadius: { xs: '10px', sm: '14px' }, overflow: 'hidden', background: '#e5e7eb', boxShadow: '0 1px 3px rgba(15,23,42,0.08)' }}>
      <Box sx={{ position: 'absolute', inset: 0 }}><PhotoImage photo={photo} /></Box>
      {source.url && near && <PanoramaView source={source} mounted showHint={false} />}
      <Button
        size="small" onClick={onEnlarge} aria-label="Enlarge photo"
        sx={{ position: 'absolute', bottom: 8, right: 8, zIndex: 4, minWidth: 0, px: 1, py: 0.25, fontSize: '0.6875rem', fontWeight: 600, color: '#fff', backgroundColor: 'rgba(0,0,0,0.55)', '&:hover': { backgroundColor: 'rgba(0,0,0,0.75)' } }}
      >
        Enlarge
      </Button>
    </Box>
  );
}

/** How many photos are waiting to be placed. Used for the "Unassigned photos" entry in the tower menu. */
export function useRecoveredCount(enabled: boolean) {
  const [total, setTotal] = useState(0);
  const reload = useCallback(async () => {
    if (!enabled) return;
    try {
      const res = await workflowApiService.listRecoveredPhotos(0, 1);
      setTotal(res.total ?? 0);
    } catch {
      setTotal(0);
    }
  }, [enabled]);
  useEffect(() => { void reload(); }, [reload]);
  return { total, reload };
}

/**
 * Photos that were stored but are not attached to any capture point, shown like the rest of the gallery
 * (same grid, same page size, same pagination). Nothing existing is changed: a photo only becomes a capture
 * when a person picks its point.
 */
export default function RecoveredPhotosView({
  isAdmin, projectId, pageSize, isMobile, onChanged,
}: {
  isAdmin: boolean;
  /** The project selected in the gallery ('' or 'all' when none). Pre-selects the project in the Assign dialog. */
  projectId: string;
  pageSize: number;
  isMobile: boolean;
  onChanged: () => void;
}) {
  const [items, setItems] = useState<RecoveredPhoto[]>([]);
  const [total, setTotal] = useState(0);
  const [hiddenTotal, setHiddenTotal] = useState(0);
  // Photos whose image file is gone are kept out of the list; this switches to them.
  const [showHidden, setShowHidden] = useStickyState('recovered-hidden', false);
  const [page, setPage] = useStickyPage('recovered', [showHidden]);
  const [checking, setChecking] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [scan, setScan] = useState<number | null>(null);
  const [target, setTarget] = useState<RecoveredPhoto | null>(null);
  const [viewing, setViewing] = useState<RecoveredPhoto | null>(null);
  const [dlgProject, setDlgProject] = useState('');
  const [towerId, setTowerId] = useState('');
  const [floorId, setFloorId] = useState('');
  const [pinId, setPinId] = useState('');
  const unchecked = useRef(0);
  const autoChecked = useRef(false);

  const projects = useWorkflowStore(s => s.projects);
  const towers = useWorkflowStore(s => s.towers);
  const floors = useWorkflowStore(s => s.floors);
  const pins = useWorkflowStore(s => s.capturePins);
  const resync = useWorkflowStore(s => s.resyncFromServer);

  const load = useCallback(async (p: number) => {
    setLoading(true);
    try {
      const res = await workflowApiService.listRecoveredPhotos((p - 1) * pageSize, pageSize, showHidden ? 'missing' : 'ok');
      setItems(res.items ?? []);
      setTotal(res.total ?? 0);
      setHiddenTotal(res.hiddenTotal ?? 0);
      unchecked.current = res.uncheckedTotal ?? 0;
      // Stepped past the last page after assigning/hiding the final photo of a page.
      if ((res.items ?? []).length === 0 && (res.total ?? 0) > 0 && p > 1) setPage(Math.min(p - 1, Math.ceil((res.total ?? 0) / pageSize)));
    } catch {
      setItems([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [pageSize, showHidden, setPage]);

  useEffect(() => { void load(page); }, [load, page]);

  /** Works out which photos have their image file, a batch at a time, then reloads. Runs by itself when needed. */
  const checkFiles = useCallback(async (recheck = false) => {
    setChecking(true);
    try {
      let r = await workflowApiService.checkRecoveredFiles(recheck);
      while (r.remaining > 0 && r.checked > 0) r = await workflowApiService.checkRecoveredFiles(false);
    } catch {
      /* leave the list as it is: unchecked photos stay visible, with the preview fallback */
    } finally {
      setChecking(false);
    }
    await load(page);
    onChanged();
  }, [load, page, onChanged]);

  useEffect(() => {
    if (!loading && unchecked.current > 0 && !checking && !autoChecked.current) {
      autoChecked.current = true;      // once per visit: a failing check must not loop
      void checkFiles();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  // Only what exists in the chosen project: its towers, then the floors of that tower, then that floor's points.
  const projectTowers = useMemo(
    () => towers.filter(t => t.projectId === dlgProject).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
    [towers, dlgProject],
  );
  const towerFloors = useMemo(
    () => floors.filter(f => f.towerId === towerId).sort((a, b) => a.number - b.number),
    [floors, towerId],
  );
  const floorPins = useMemo(
    () => pins.filter(p => p.floorId === floorId && p.roomId).sort((a, b) => a.sequenceNumber - b.sequenceNumber),
    [pins, floorId],
  );

  const openAssign = (p: RecoveredPhoto) => {
    setTarget(p);
    setDlgProject(projectId && projectId !== 'all' ? projectId : '');
    setTowerId(''); setFloorId(''); setPinId('');
  };

  const refreshAll = async () => {
    await load(page);
    onChanged();
  };

  const runScan = async (apply: boolean) => {
    setBusy(true);
    setMessage(null);
    try {
      const r = await workflowApiService.importRecoveredPhotos(apply);
      if (apply) {
        setMessage(`Added ${r.imported ?? 0} photos.`);
        setScan(null);
        setPage(1);
        await refreshAll();
      } else {
        setScan(r.found ?? 0);
        if ((r.found ?? 0) === 0) setMessage('No new unattached photos found.');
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
      setMessage('Photo added to the capture point.');
      await resync();
      await refreshAll();
    } catch {
      setMessage('Could not add this photo. Nothing was changed.');
    } finally {
      setBusy(false);
    }
  };

  const hide = async (p: RecoveredPhoto) => {
    setBusy(true);
    setMessage(null);
    try {
      await workflowApiService.dismissRecoveredPhoto(p.id);
      setMessage('Photo hidden (kept, not deleted).');
      await refreshAll();
    } catch {
      setMessage('Could not hide this photo. Nothing was changed.');
    } finally {
      setBusy(false);
    }
  };

  const pointLabel = (p: (typeof floorPins)[number]) =>
    `${p.sequenceNumber}. ${[p.flatName, p.roomName || p.label].filter(Boolean).join(' - ') || 'Capture point'}`;

  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, mb: 1.75, flexWrap: 'wrap' }}>
        <Box sx={{ minWidth: 0, mr: 'auto' }}>
          <Typography sx={{ fontSize: '1rem', fontWeight: 700, color: colors.textStrong, letterSpacing: '-0.02em' }}>
            Unassigned photos
          </Typography>
          <Typography sx={{ fontSize: '0.75rem', color: colors.textMuted }}>
            {showHidden
              ? `${total} photo${total !== 1 ? 's' : ''} whose image file is missing from storage. They are kept, but cannot be viewed or assigned.`
              : `${total} photo${total !== 1 ? 's' : ''} saved but not on any capture point. Assign each to its point, or hide it.`}
            {checking ? ' Checking image files…' : ''}
          </Typography>
        </Box>
        {(hiddenTotal > 0 || showHidden) && (
          <Button
            size="small" variant={showHidden ? 'contained' : 'outlined'} color="inherit" data-testid="toggle-hidden-photos"
            onClick={() => { setShowHidden(v => !v); }}
          >
            {showHidden ? 'Back to photos' : `Show hidden photos (${hiddenTotal})`}
          </Button>
        )}
        {isAdmin && showHidden && (
          <Button size="small" variant="outlined" disabled={checking} onClick={() => void checkFiles(true)}>Re-check files</Button>
        )}
        {isAdmin && (
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
            <Button size="small" variant="outlined" disabled={busy || checking} onClick={() => runScan(false)}>Scan for unattached photos</Button>
            {scan !== null && scan > 0 && (
              <Button size="small" variant="contained" disabled={busy} onClick={() => runScan(true)}>Add {scan} photos</Button>
            )}
          </Box>
        )}
      </Box>

      {message && <Typography sx={{ fontSize: '0.8125rem', mb: 1.5 }}>{message}</Typography>}

      {!loading && items.length === 0 ? (
        <Box sx={{ py: 8, textAlign: 'center', border: `1.5px dashed ${colors.border}`, borderRadius: '18px', backgroundColor: colors.white }}>
          <Typography sx={{ fontSize: '1rem', fontWeight: 700, color: colors.textStrong }}>
            {showHidden ? 'No hidden photos' : 'No unassigned photos'}
          </Typography>
        </Box>
      ) : (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0,1fr))', sm: 'repeat(3, minmax(0,1fr))', md: 'repeat(4, minmax(0,1fr))' }, gap: { xs: 1.25, sm: 2 } }}>
          {items.map(p => {
            return (
              <Box key={p.id} sx={{ minWidth: 0 }}>
                {showHidden ? (
                  <Box sx={{ aspectRatio: '4 / 3', borderRadius: { xs: '10px', sm: '14px' }, background: '#e5e7eb', display: 'flex', alignItems: 'center', justifyContent: 'center', p: 1, textAlign: 'center' }}>
                    <Typography sx={{ fontSize: '0.6875rem', color: colors.textMuted }}>Image file missing</Typography>
                  </Box>
                ) : (
                  <PhotoTile photo={p} onEnlarge={() => setViewing(p)} />
                )}
                <Typography noWrap sx={{ fontSize: '0.75rem', fontWeight: 600, color: colors.textStrong, mt: 0.75 }}>
                  {p.cameraTimeLocal || p.uploadedAt || p.filename}
                </Typography>
                {!showHidden && (
                  <Box sx={{ display: 'flex', gap: 0.5, ml: -0.75 }}>
                    <Button size="small" disabled={busy} onClick={() => openAssign(p)}>Assign</Button>
                    <Button size="small" color="inherit" disabled={busy} onClick={() => hide(p)}>Hide</Button>
                  </Box>
                )}
              </Box>
            );
          })}
        </Box>
      )}

      {totalPages > 1 && (
        <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, width: '100%', mt: 3 }}>
          <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted }}>
            Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total} photos
          </Typography>
          <Pagination
            count={totalPages}
            page={page}
            onChange={(_, p) => { setPage(p); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
            color="primary"
            size={isMobile ? 'small' : 'medium'}
            siblingCount={isMobile ? 0 : 1}
            boundaryCount={1}
            sx={{ maxWidth: '100%', '& .MuiPaginationItem-root': { fontWeight: 600 } }}
          />
        </Box>
      )}

      <Dialog open={!!viewing} onClose={() => setViewing(null)} fullWidth maxWidth="lg">
        <DialogTitle sx={{ fontSize: '0.9375rem' }}>{viewing?.cameraTimeLocal || viewing?.filename}</DialogTitle>
        <DialogContent>
          <Box sx={{ position: 'relative', width: '100%', height: { xs: '55vh', md: '70vh' }, borderRadius: '12px', overflow: 'hidden', background: '#111827' }}>
            {viewing && <PanoramaView source={photoPanoSource(viewing)} mounted />}
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setViewing(null)}>Close</Button>
          <Button color="inherit" disabled={busy} onClick={() => { const p = viewing; setViewing(null); if (p) void hide(p); }}>Hide</Button>
          <Button variant="contained" onClick={() => { const p = viewing; setViewing(null); if (p) openAssign(p); }}>Assign</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!target} onClose={() => setTarget(null)} fullWidth maxWidth="xs">
        <DialogTitle>Add photo to a capture point</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, pt: '8px !important' }}>
          <TextField select size="small" label="Project" value={dlgProject}
            onChange={e => { setDlgProject(e.target.value); setTowerId(''); setFloorId(''); setPinId(''); }}>
            {projects.map(p => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Tower" value={towerId} disabled={!dlgProject}
            onChange={e => { setTowerId(e.target.value); setFloorId(''); setPinId(''); }}>
            {projectTowers.map(t => <MenuItem key={t.id} value={t.id}>{formatTowerLabel(t.name)}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Floor" value={floorId} disabled={!towerId}
            onChange={e => { setFloorId(e.target.value); setPinId(''); }}>
            {towerFloors.map(f => <MenuItem key={f.id} value={f.id}>{f.label}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Capture point" value={pinId} disabled={!floorId}
            onChange={e => setPinId(e.target.value)}
            helperText={floorId && floorPins.length === 0 ? 'This floor has no capture points yet. Add them on its floor plan first.' : undefined}>
            {floorPins.map(p => <MenuItem key={p.id} value={p.id}>{pointLabel(p)}</MenuItem>)}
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
