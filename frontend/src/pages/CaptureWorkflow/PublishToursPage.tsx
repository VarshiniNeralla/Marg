import { useStickyPage, useStickyState } from '@/hooks/useStickyPage';
import React, { useState, useMemo, useEffect } from 'react';
import { Box, Typography, Snackbar, Alert, useMediaQuery, useTheme } from '@mui/material';
import {
  ArrowBackRounded, ArrowForwardRounded, ViewInArRounded, PublishRounded,
  CheckCircleRounded, RadioButtonUncheckedRounded, LayersRounded,
  ChevronLeftRounded, ChevronRightRounded,
  CheckBoxRounded, CheckBoxOutlineBlankRounded, IndeterminateCheckBoxRounded,
} from '@mui/icons-material';
import { Link, useNavigate } from 'react-router-dom';
import { useAuthStore } from '@store/authStore';
import { useWorkflowStore, formatPublishFloorPlanTourMessage } from '@store/workflowStore';
import { getFloorsByTower, resolveFloorPlanForFloor, getCapturePinsForFloor } from '@store/workflowSelectors';
import { resolveCaptureThumbnailUrl, captureAwaitingPanorama } from '@/utils/captureMedia';
import { findOwnFloorPlanTour } from '@/utils/captureOwnership';
import { isFloorPublishedUpToDate } from '@/utils/publishedFloors';
import type { MockCapture, TourStep } from '@/data/mockData';

const P = {
  border: '#e4e7ec', muted: '#6b7280', subtle: '#9ca3af', strong: '#111827',
  blue: '#2563eb', blueHover: '#1d4ed8', blueSoft: 'rgba(37,99,235,0.08)',
  white: '#ffffff', bg: '#f7f8fa',
};
const T = `all 160ms cubic-bezier(0.4,0,0.2,1)`;

const fieldSx = {
  width: '100%', px: 1.25, py: 0.875, borderRadius: '10px',
  border: `1.5px solid ${P.border}`, fontSize: '0.9375rem', fontFamily: 'inherit',
  color: P.strong, backgroundColor: P.white, outline: 'none', cursor: 'pointer',
  boxSizing: 'border-box' as const,
};

const fieldSxCompact = {
  ...fieldSx,
  px: 1, py: 0.625, fontSize: '0.875rem',
};

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Box sx={{ flex: 1, minWidth: 140 }}>
      <Typography component="label" sx={{ display: 'block', fontSize: '0.6875rem', fontWeight: 700, color: P.subtle, textTransform: 'uppercase', letterSpacing: '0.06em', mb: 0.5 }}>{label}</Typography>
      {children}
    </Box>
  );
}

export default function PublishToursPage() {
  const theme   = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));

  const user       = useAuthStore(s => s.user);
  const projects   = useWorkflowStore(s => s.projects);
  const towers     = useWorkflowStore(s => s.towers);
  const floors     = useWorkflowStore(s => s.floors);
  const floorPlans = useWorkflowStore(s => s.floorPlans);
  const allPins    = useWorkflowStore(s => s.capturePins);
  const captures   = useWorkflowStore(s => s.captures);
  const tours      = useWorkflowStore(s => s.tours);
  const publishFloorPlanTour = useWorkflowStore(s => s.publishFloorPlanTour);
  const navigate = useNavigate();

  const [projectId, setProjectId] = useStickyState('publish-project', '');
  const [towerId, setTowerId]     = useStickyState('publish-tower', '');
  const [floorId, setFloorId]     = useStickyState('publish-floor', '');
  const dataReady = useWorkflowStore(s => s.apiSnapshotStatus === 'ready');
  const [toast, setToast]         = useState('');
  const [publishing, setPublishing] = useState(false);
  const [wantedPinPage, setPinPage] = useStickyPage('publish-pins', floorId);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const PAGE_SIZE = 5;

  const assignedIds = new Set(user?.assignedProjectIds ?? []);
  const myProjects  = assignedIds.size
    ? projects.filter(p => assignedIds.has(p.id) && !p.archived)
    : projects.filter(p => !p.archived);

  // Publish Tours should only offer towers/floors that already have media —
  // empty locations confuse engineers into thinking a tour can be published there.
  const liveCaptureIds = useMemo(
    () => new Set(captures.map(c => c.id)),
    [captures],
  );
  const floorIdsWithUploads = useMemo(() => {
    const ids = new Set<string>();
    for (const p of allPins) {
      if (!p.floorId) continue;
      if (p.captureIds.some(id => liveCaptureIds.has(id))) ids.add(p.floorId);
    }
    return ids;
  }, [allPins, liveCaptureIds]);
  const towerIdsWithUploads = useMemo(() => {
    const ids = new Set<string>();
    for (const p of allPins) {
      if (!p.towerId) continue;
      if (p.captureIds.some(id => liveCaptureIds.has(id))) ids.add(p.towerId);
    }
    // Also include towers that own a floor with uploads (pin.towerId can lag).
    for (const f of floors) {
      if (floorIdsWithUploads.has(f.id) && f.towerId) ids.add(f.towerId);
    }
    return ids;
  }, [allPins, liveCaptureIds, floors, floorIdsWithUploads]);

  const myTowers = useMemo(
    () => [...towers.filter(t => t.projectId === projectId && towerIdsWithUploads.has(t.id))]
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
    [towers, projectId, towerIdsWithUploads],
  );
  const myFloors = useMemo(
    () => [...getFloorsByTower(floors, towerId).filter(f => floorIdsWithUploads.has(f.id))]
      .sort((a, b) => a.number - b.number),
    [floors, towerId, floorIdsWithUploads],
  );

  // Floors already published as a walkthrough with nothing new uploaded since get a green tick in the floor list.
  const publishedFloorIds = useMemo(() => {
    const ids = new Set<string>();
    for (const f of myFloors) {
      const plan = resolveFloorPlanForFloor(floorPlans, allPins, towerId, f.id);
      const tour = plan ? findOwnFloorPlanTour(tours, plan.id, user) : undefined;
      if (isFloorPublishedUpToDate(tour as never, getCapturePinsForFloor(allPins, f.id, plan?.id), liveCaptureIds)) ids.add(f.id);
    }
    return ids;
  }, [myFloors, floorPlans, allPins, towerId, tours, user, liveCaptureIds]);

  // Drop stale selections when the filtered lists shrink (e.g. after deletes).
  useEffect(() => {
    if (!dataReady) return;   // after a refresh the lists are empty for a moment
    if (towerId && !myTowers.some(t => t.id === towerId)) {
      setTowerId('');
      setFloorId('');
    }
  }, [dataReady, towerId, myTowers, setTowerId, setFloorId]);
  useEffect(() => {
    if (!dataReady) return;
    if (floorId && !myFloors.some(f => f.id === floorId)) {
      setFloorId('');
    }
  }, [dataReady, floorId, myFloors, setFloorId]);

  const floorPlan = resolveFloorPlanForFloor(floorPlans, allPins, towerId, floorId);
  const pins = floorId ? getCapturePinsForFloor(allPins, floorId, floorPlan?.id) : [];
  // Ready = live capture with a viewable panorama (not still stitching).
  const pinsWithCapture = pins.filter(p =>
    p.captureIds.some(id => {
      const cap = captures.find(c => c.id === id) as (MockCapture & Record<string, unknown>) | undefined;
      if (!cap) return false;
      return !captureAwaitingPanorama(cap);
    }),
  );
  // Uploaded but not yet viewable: the capture exists, its 360° panorama is still being stitched (or failed).
  const stitchingCount = pins.filter(p => {
    const caps = p.captureIds
      .map(id => captures.find(c => c.id === id) as (MockCapture & Record<string, unknown>) | undefined)
      .filter((c): c is MockCapture & Record<string, unknown> => !!c);
    return caps.length > 0 && caps.every(c => captureAwaitingPanorama(c));
  }).length;
  // The walkthrough this person already published for this floor plan (publishing always reuses it, never duplicates).
  const publishedTour = floorPlan ? findOwnFloorPlanTour(tours, floorPlan.id, user) : undefined;
  const isPublished = !!publishedTour && publishedTour.status === 'published';
  const publishedPinIds = useMemo(
    () => new Set(((publishedTour as unknown as { steps?: TourStep[] } | undefined)?.steps ?? []).map(s => s.pinId)),
    [publishedTour],
  );
  // Ready pins with no stop in the published tour yet (photos added after publishing).
  const newPins = isPublished ? pinsWithCapture.filter(p => !publishedPinIds.has(p.id)) : [];
  const readyIds = useMemo(() => pinsWithCapture.map(p => p.id), [pinsWithCapture]);
  const readyKey = readyIds.join('|');
  const floorPlanId = floorPlan?.id ?? '';

  // Default-select every ready pin whenever the floor's ready set changes.
  useEffect(() => {
    setSelectedIds(new Set(readyIds));
  }, [floorPlanId, readyKey]); // eslint-disable-line react-hooks/exhaustive-deps -- readyIds derived from readyKey

  const selectedReady = useMemo(
    () => pinsWithCapture.filter(p => selectedIds.has(p.id)),
    [pinsWithCapture, selectedIds],
  );
  const selectedCount = selectedReady.length;
  const allReadySelected = readyIds.length > 0 && readyIds.every(id => selectedIds.has(id));
  const someReadySelected = readyIds.some(id => selectedIds.has(id));
  const canPublish = selectedCount > 0 && !publishing;

  const totalPinPages = Math.ceil(pinsWithCapture.length / PAGE_SIZE);
  const pinPage = Math.max(0, Math.min(wantedPinPage, totalPinPages) - 1);   // counted from 0 below
  const visiblePins = useMemo(
    () => pinsWithCapture.slice(pinPage * PAGE_SIZE, (pinPage + 1) * PAGE_SIZE),
    [pinsWithCapture, pinPage],
  );

  function toggleSelectAll() {
    if (allReadySelected) setSelectedIds(new Set());
    else setSelectedIds(new Set(readyIds));
  }

  function togglePin(pinId: string, ready: boolean) {
    if (!ready) return;
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(pinId)) next.delete(pinId);
      else next.add(pinId);
      return next;
    });
  }

  function handlePublish() {
    if (!canPublish) return;
    // Prefer the resolved plan; if pins drifted onto another plan id, stamp the
    // tour with a plan those pins actually belong to so the viewer can resolve media.
    const publishPlanId = floorPlan?.id
      ?? selectedReady[0]?.floorPlanId
      ?? '';
    if (!publishPlanId) {
      setToast('No floor plan available to publish this walkthrough');
      return;
    }
    setPublishing(true);
    const result = publishFloorPlanTour(publishPlanId, [...selectedIds]);
    setPublishing(false);
    if (result.tourIds.length) {
      setToast(formatPublishFloorPlanTourMessage(result));
      setTimeout(() => navigate(`/tours/${result.tourIds[0]}`), 600);
    } else {
      setToast(formatPublishFloorPlanTourMessage(result));
    }
  }

  function handleAddNew() {
    if (!isPublished || newPins.length === 0 || publishing || !floorPlan) return;
    setPublishing(true);
    const result = publishFloorPlanTour(floorPlan.id, newPins.map(p => p.id), { addOnly: true });
    setPublishing(false);
    setToast(formatPublishFloorPlanTourMessage(result));
  }

  function pinThumbUrl(pin: { captureIds: string[] }): string | null {
    const latestId = [...pin.captureIds].reverse().find(id => captures.some(c => c.id === id));
    if (!latestId) return null;
    const cap = captures.find(c => c.id === latestId);
    if (!cap) return null;
    return resolveCaptureThumbnailUrl(cap as MockCapture & Record<string, unknown>);
  }

  const SelectAllIcon = allReadySelected
    ? CheckBoxRounded
    : someReadySelected
      ? IndeterminateCheckBoxRounded
      : CheckBoxOutlineBlankRounded;

  return (
    <Box sx={{ maxWidth: 800, mx: 'auto', pb: { xs: 3, sm: 6 } }}>

      {/* ── Back link ── */}
      <Box component={Link} to="/dashboard/engineer" sx={{
        display: 'inline-flex', alignItems: 'center', gap: 0.75,
        mb: { xs: 2, sm: 3 },
        px: 1.25, py: 0.625, borderRadius: '8px',
        border: `1.5px solid ${P.border}`, color: P.muted,
        fontSize: '0.8125rem', fontWeight: 600, textDecoration: 'none',
        transition: T, '&:hover': { borderColor: P.blue, color: P.blue, backgroundColor: P.blueSoft },
      }}>
        <ArrowBackRounded sx={{ fontSize: 15 }} /> Overview
      </Box>

      {/* ── Heading ── */}
      <Box sx={{ mb: { xs: 2, sm: 4 } }}>
        <Typography sx={{
          fontFamily: '"Google Sans Flex","Google Sans",Inter,sans-serif',
          fontSize: { xs: '1.75rem', md: '2.25rem' }, fontWeight: 800,
          color: P.strong, letterSpacing: '-0.05em', lineHeight: 1.05, mb: 0.5,
        }}>Publish Tours</Typography>
        <Typography sx={{ fontSize: '0.9375rem', color: P.muted }}>
          Select pins to include, then publish them as a sequential walkthrough tour.
        </Typography>
      </Box>

      {/* ── Selectors ── */}
      <Box sx={{
        display: 'grid',
        gridTemplateColumns: { xs: '1fr 1fr', sm: '1fr 1fr 1fr' },
        gap: { xs: 1, sm: 1.5 },
        mb: { xs: 1.5, sm: 3 },
        p: { xs: 1.5, sm: 2.5 },
        borderRadius: '14px',
        border: `1.5px solid ${P.border}`,
        backgroundColor: P.white,
      }}>
        <Box sx={{ gridColumn: { xs: '1 / -1', sm: 'auto' } }}>
          <Field label="Project">
            <Box component="select" value={projectId}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => { setProjectId(e.target.value); setTowerId(''); setFloorId(''); }}
              sx={isMobile ? fieldSxCompact : fieldSx}>
              <option value="">Select project</option>
              {myProjects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Box>
          </Field>
        </Box>
        <Field label="Tower">
          <Box component="select" value={towerId} disabled={!projectId}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => { setTowerId(e.target.value); setFloorId(''); }}
            sx={isMobile ? { ...fieldSxCompact, opacity: projectId ? 1 : 0.5 } : { ...fieldSx, opacity: projectId ? 1 : 0.5 }}>
            <option value="">
              {!projectId ? 'Select tower' : myTowers.length ? 'Select tower' : 'No towers with uploads'}
            </option>
            {myTowers.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Box>
        </Field>
        <Field label="Floor">
          <Box component="select" value={floorId} disabled={!towerId}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => { setFloorId(e.target.value); }}
            sx={isMobile ? { ...fieldSxCompact, opacity: towerId ? 1 : 0.5 } : { ...fieldSx, opacity: towerId ? 1 : 0.5 }}>
            <option value="">
              {!towerId ? 'Select floor' : myFloors.length ? 'Select floor' : 'No floors with uploads'}
            </option>
            {myFloors.map(f => (
              <option key={f.id} value={f.id} style={publishedFloorIds.has(f.id) ? { color: '#15803d' } : undefined}>
                {publishedFloorIds.has(f.id) ? `${f.label}  \u2705` : f.label}
              </option>
            ))}
          </Box>
        </Field>
      </Box>

      {/* ── Pin sequence / empty states ── */}
      {!floorId ? (
        <Box sx={{ py: { xs: 5, sm: 8 }, textAlign: 'center', border: `1.5px dashed ${P.border}`, borderRadius: '18px', backgroundColor: P.white }}>
          <ViewInArRounded sx={{ fontSize: { xs: 34, sm: 44 }, color: P.subtle, mb: 1 }} />
          <Typography sx={{ fontSize: '0.875rem', color: P.muted }}>Pick a project, tower and floor above.</Typography>
        </Box>
      ) : !floorPlan && pins.length === 0 ? (
        <Box sx={{ py: { xs: 5, sm: 8 }, textAlign: 'center', border: `1.5px dashed ${P.border}`, borderRadius: '18px', backgroundColor: P.white }}>
          <LayersRounded sx={{ fontSize: { xs: 34, sm: 44 }, color: P.subtle, mb: 1 }} />
          <Typography sx={{ fontSize: '0.9375rem', fontWeight: 700, color: P.strong }}>No floor plan for this floor</Typography>
          <Typography sx={{ fontSize: '0.875rem', color: P.muted, mt: 0.5 }}>A floor plan with capture pins is required.</Typography>
        </Box>
      ) : pins.length === 0 ? (
        <Box sx={{ py: { xs: 5, sm: 8 }, textAlign: 'center', border: `1.5px dashed ${P.border}`, borderRadius: '18px', backgroundColor: P.white }}>
          <ViewInArRounded sx={{ fontSize: { xs: 34, sm: 44 }, color: P.subtle, mb: 1 }} />
          <Typography sx={{ fontSize: '0.9375rem', fontWeight: 700, color: P.strong }}>No capture pins placed yet</Typography>
          <Typography sx={{ fontSize: '0.875rem', color: P.muted, mt: 0.5 }}>Place pins and attach captures from Capture Workflow first.</Typography>
        </Box>
      ) : pinsWithCapture.length === 0 ? (
        <Box sx={{ py: { xs: 5, sm: 8 }, textAlign: 'center', border: `1.5px dashed ${P.border}`, borderRadius: '18px', backgroundColor: P.white }}>
          <ViewInArRounded sx={{ fontSize: { xs: 34, sm: 44 }, color: P.subtle, mb: 1 }} />
          {stitchingCount > 0 ? (
            <>
              <Typography sx={{ fontSize: '0.9375rem', fontWeight: 700, color: P.strong }}>
                {stitchingCount} capture{stitchingCount !== 1 ? 's' : ''} uploaded - still being stitched
              </Typography>
              <Typography sx={{ fontSize: '0.875rem', color: P.muted, mt: 0.5, px: 2 }}>
                Each photo becomes a 360° panorama on the server, a little over a minute per photo. They appear here as they finish; refresh the page to see the latest.
              </Typography>
            </>
          ) : (
            <>
              <Typography sx={{ fontSize: '0.9375rem', fontWeight: 700, color: P.strong }}>No uploaded captures on this floor yet</Typography>
              <Typography sx={{ fontSize: '0.875rem', color: P.muted, mt: 0.5 }}>
                {pins.length} annotated pin{pins.length !== 1 ? 's' : ''} found — upload photos from Capture Workflow to publish a tour.
              </Typography>
            </>
          )}
        </Box>
      ) : (
        <Box>
          {stitchingCount > 0 && (
            <Box sx={{ mb: 1.5, px: 2, py: 1.25, borderRadius: '12px', border: `1px solid ${P.border}`, backgroundColor: P.white }}>
              <Typography sx={{ fontSize: '0.8125rem', fontWeight: 600, color: P.strong }}>
                {readyIds.length} ready · {stitchingCount} still being stitched
              </Typography>
              <Typography sx={{ fontSize: '0.75rem', color: P.muted, mt: 0.25 }}>
                Photos that are uploaded but not yet stitched into a 360° panorama can't be in the tour yet. Refresh later to include them.
              </Typography>
            </Box>
          )}
          {/* Publish status: is this floor's tour already live, and is anything new waiting? */}
          {isPublished && (
            <Box data-testid="publish-status" sx={{
              mb: 1.5, p: { xs: 1.5, sm: 2 }, borderRadius: '14px',
              border: `1.5px solid ${newPins.length ? '#f59e0b' : '#16a34a'}`,
              backgroundColor: newPins.length ? 'rgba(245,158,11,0.07)' : 'rgba(22,163,74,0.06)',
            }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                <CheckCircleRounded sx={{ fontSize: 20, color: '#16a34a' }} />
                <Typography data-testid="already-published" sx={{ fontSize: '0.9375rem', fontWeight: 800, color: P.strong }}>
                  Already Published
                </Typography>
                <Typography sx={{ fontSize: '0.8125rem', color: P.muted, flex: 1, minWidth: 140 }}>
                  {publishedPinIds.size} stop{publishedPinIds.size === 1 ? '' : 's'} live
                </Typography>
                <Box component={Link} to={`/tours/${publishedTour!.id}`} sx={{ fontSize: '0.8125rem', fontWeight: 700, color: P.blue, textDecoration: 'none' }}>
                  View tour
                </Box>
              </Box>
              {newPins.length > 0 ? (
                <Box sx={{ mt: 1.25 }}>
                  <Typography data-testid="new-photos-note" sx={{ fontSize: '0.8125rem', color: P.strong, mb: 1 }}>
                    {newPins.length} new photo{newPins.length === 1 ? '' : 's'} added since you published. Add {newPins.length === 1 ? 'it' : 'them'} to the
                    live tour. Stops that are already published stay exactly as they are.
                  </Typography>
                  <Box
                    role="button" data-testid="add-new-stops" onClick={handleAddNew}
                    sx={{
                      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1, py: 1.125, borderRadius: '10px',
                      color: '#fff', fontWeight: 700, fontSize: '0.875rem', cursor: publishing ? 'default' : 'pointer', userSelect: 'none',
                      background: 'linear-gradient(135deg, #16a34a 0%, #15803d 100%)', opacity: publishing ? 0.6 : 1,
                    }}
                  >
                    <PublishRounded sx={{ fontSize: 17 }} />
                    {publishing ? 'Adding…' : `Add ${newPins.length} new stop${newPins.length === 1 ? '' : 's'} to published tour`}
                  </Box>
                </Box>
              ) : (
                <Typography sx={{ mt: 0.5, fontSize: '0.75rem', color: P.muted }}>
                  Up to date. When new photos are uploaded you can add them here without republishing everything.
                </Typography>
              )}
            </Box>
          )}

          {/* Walkthrough order */}
          <Box sx={{ borderRadius: '14px', border: `1.5px solid ${P.border}`, backgroundColor: P.white, overflow: 'hidden', mb: 2 }}>
            {/* Header row with Select all */}
            <Box sx={{ px: { xs: 1.75, sm: 2.5 }, py: { xs: 1.25, sm: 1.75 }, borderBottom: `1px solid ${P.border}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1.5 }}>
              <Box
                onClick={readyIds.length ? toggleSelectAll : undefined}
                sx={{
                  display: 'flex', alignItems: 'center', gap: 1,
                  cursor: readyIds.length ? 'pointer' : 'default',
                  userSelect: 'none',
                  minWidth: 0,
                }}
              >
                <SelectAllIcon sx={{
                  fontSize: 22,
                  color: allReadySelected || someReadySelected ? P.blue : P.subtle,
                  flexShrink: 0,
                }} />
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontSize: '0.875rem', fontWeight: 700, color: P.strong, lineHeight: 1.2 }}>
                    Walkthrough order
                  </Typography>
                  <Typography sx={{ fontSize: '0.6875rem', color: P.muted, fontWeight: 600 }}>
                    {readyIds.length ? (allReadySelected ? 'Deselect all' : 'Select all') : 'No captures'}
                  </Typography>
                </Box>
              </Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexShrink: 0 }}>
                <Typography sx={{ fontSize: '0.75rem', color: selectedCount > 0 ? '#16a34a' : P.muted, fontWeight: 600 }}>
                  {selectedCount} of {pinsWithCapture.length} selected
                </Typography>
                {selectedCount > 0 && selectedCount === pinsWithCapture.length && (
                  <CheckCircleRounded sx={{ fontSize: 14, color: '#16a34a' }} />
                )}
              </Box>
            </Box>

            {/* Pin list — paginated */}
            <Box>
              {visiblePins.map((pin, i) => {
                const liveCaptureCount = pin.captureIds.filter(id => captures.some(c => c.id === id)).length;
                const ready = liveCaptureCount > 0;
                const selected = selectedIds.has(pin.id);
                const latestCaptureId = [...pin.captureIds].reverse().find(id => captures.some(c => c.id === id));
                const thumbUrl = pinThumbUrl(pin);
                const isLast = i === visiblePins.length - 1 && totalPinPages <= 1;
                const pinTitle = pin.flatName && pin.roomName
                  ? `${pin.flatName} · ${pin.roomName}`
                  : pin.roomName || pin.label || `Pin ${pin.sequenceNumber}`;
                return (
                  <Box
                    key={pin.id}
                    onClick={() => togglePin(pin.id, ready)}
                    sx={{
                      display: 'flex', alignItems: 'center', gap: { xs: 1.25, sm: 1.5 },
                      px: { xs: 1.75, sm: 2.5 }, py: { xs: 1, sm: 1.25 },
                      borderBottom: isLast ? 'none' : `1px solid ${P.border}`,
                      cursor: ready ? 'pointer' : 'default',
                      opacity: ready ? 1 : 0.55,
                      backgroundColor: selected ? 'rgba(37,99,235,0.04)' : 'transparent',
                      transition: T, '&:hover': ready ? { backgroundColor: selected ? 'rgba(37,99,235,0.07)' : P.bg } : {},
                    }}
                  >
                    {ready
                      ? (selected
                        ? <CheckBoxRounded sx={{ fontSize: 22, color: P.blue, flexShrink: 0 }} />
                        : <CheckBoxOutlineBlankRounded sx={{ fontSize: 22, color: P.subtle, flexShrink: 0 }} />)
                      : <RadioButtonUncheckedRounded sx={{ fontSize: 22, color: P.subtle, flexShrink: 0 }} />}

                    {/* Thumbnail (or dashed placeholder) */}
                    <Box
                      onClick={(e) => {
                        if (!latestCaptureId) return;
                        e.stopPropagation();
                        navigate(`/captures/${latestCaptureId}`);
                      }}
                      sx={{
                        width: { xs: 40, sm: 44 }, height: { xs: 40, sm: 44 },
                        borderRadius: '10px', overflow: 'hidden', flexShrink: 0,
                        border: `1.5px solid ${ready ? P.border : P.subtle}`,
                        backgroundColor: P.bg,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        cursor: latestCaptureId ? 'pointer' : 'default',
                      }}
                    >
                      {thumbUrl ? (
                        <Box
                          component="img"
                          src={thumbUrl}
                          alt=""
                          loading="lazy"
                          sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                        />
                      ) : (
                        <Typography sx={{ fontSize: '0.75rem', fontWeight: 800, color: P.subtle }}>
                          {pin.sequenceNumber}
                        </Typography>
                      )}
                    </Box>

                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontSize: { xs: '0.8125rem', sm: '0.875rem' }, fontWeight: 600, color: P.strong, lineHeight: 1.3 }} noWrap>
                        {pinTitle}
                      </Typography>
                      <Typography sx={{ fontSize: '0.6875rem', color: ready ? P.muted : P.subtle, lineHeight: 1.3 }}>
                        {ready
                          ? `Stop #${pin.sequenceNumber} · ${liveCaptureCount} capture${liveCaptureCount !== 1 ? 's' : ''}`
                          : `Stop #${pin.sequenceNumber} · No capture yet`}
                      </Typography>
                    </Box>

                    {isPublished && ready && (
                      <Box data-testid={publishedPinIds.has(pin.id) ? 'pin-published' : 'pin-new'} sx={{
                        px: 0.875, py: 0.125, borderRadius: '5px', flexShrink: 0, fontSize: '0.625rem', fontWeight: 800,
                        ...(publishedPinIds.has(pin.id)
                          ? { color: '#15803d', backgroundColor: 'rgba(22,163,74,0.12)' }
                          : { color: '#b45309', backgroundColor: 'rgba(245,158,11,0.16)' }),
                      }}>
                        {publishedPinIds.has(pin.id) ? 'Published' : 'New'}
                      </Box>
                    )}

                    {ready
                      ? <CheckCircleRounded sx={{ fontSize: { xs: 16, sm: 18 }, color: '#16a34a', flexShrink: 0 }} />
                      : <RadioButtonUncheckedRounded sx={{ fontSize: { xs: 16, sm: 18 }, color: P.subtle, flexShrink: 0 }} />}
                  </Box>
                );
              })}
            </Box>

            {/* Pagination footer */}
            {totalPinPages > 1 && (
              <Box sx={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                px: { xs: 1.75, sm: 2.5 }, py: { xs: 0.875, sm: 1.125 },
                borderTop: `1px solid ${P.border}`,
              }}>
                <Box
                  onClick={() => setPinPage(Math.max(1, pinPage))}
                  sx={{
                    display: 'flex', alignItems: 'center', gap: 0.5,
                    px: 1, py: 0.5, borderRadius: '8px', cursor: pinPage === 0 ? 'default' : 'pointer',
                    border: `1.5px solid ${P.border}`,
                    color: pinPage === 0 ? P.subtle : P.strong,
                    opacity: pinPage === 0 ? 0.4 : 1,
                    transition: T, userSelect: 'none',
                    '&:hover': pinPage > 0 ? { borderColor: P.blue, color: P.blue, backgroundColor: P.blueSoft } : {},
                  }}
                >
                  <ChevronLeftRounded sx={{ fontSize: 16 }} />
                  <Typography sx={{ fontSize: '0.75rem', fontWeight: 600 }}>Prev</Typography>
                </Box>

                <Typography sx={{ fontSize: '0.75rem', color: P.muted, fontWeight: 500 }}>
                  Pins {pinPage * PAGE_SIZE + 1}–{Math.min((pinPage + 1) * PAGE_SIZE, pinsWithCapture.length)} of {pinsWithCapture.length}
                </Typography>

                <Box
                  onClick={() => setPinPage(Math.min(totalPinPages, pinPage + 2))}
                  sx={{
                    display: 'flex', alignItems: 'center', gap: 0.5,
                    px: 1, py: 0.5, borderRadius: '8px',
                    cursor: pinPage === totalPinPages - 1 ? 'default' : 'pointer',
                    border: `1.5px solid ${P.border}`,
                    color: pinPage === totalPinPages - 1 ? P.subtle : P.strong,
                    opacity: pinPage === totalPinPages - 1 ? 0.4 : 1,
                    transition: T, userSelect: 'none',
                    '&:hover': pinPage < totalPinPages - 1 ? { borderColor: P.blue, color: P.blue, backgroundColor: P.blueSoft } : {},
                  }}
                >
                  <Typography sx={{ fontSize: '0.75rem', fontWeight: 600 }}>Next</Typography>
                  <ChevronRightRounded sx={{ fontSize: 16 }} />
                </Box>
              </Box>
            )}
          </Box>

          {/* Publish button */}
          <Box
            onClick={handlePublish}
            sx={{
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1,
              py: { xs: 1.25, sm: 1.375 }, borderRadius: '12px',
              background: canPublish ? `linear-gradient(135deg, #16a34a 0%, #15803d 100%)` : P.bg,
              color: canPublish ? '#fff' : P.subtle,
              fontSize: { xs: '0.875rem', sm: '0.9375rem' }, fontWeight: 700,
              cursor: canPublish ? 'pointer' : 'not-allowed',
              boxShadow: canPublish ? '0 4px 14px rgba(22,163,74,0.3)' : 'none',
              transition: T, '&:hover': canPublish ? { filter: 'brightness(1.05)' } : {},
            }}
          >
            <PublishRounded sx={{ fontSize: 17 }} />
            {publishing
              ? 'Publishing…'
              : selectedCount > 0
                ? `${isPublished ? 'Republish whole tour' : 'Generate & Publish Tour'} (${selectedCount} pin${selectedCount !== 1 ? 's' : ''})`
                : 'Select pins to publish'}
          </Box>
          {selectedCount === 0 && (
            <Typography sx={{ mt: 1, fontSize: '0.75rem', color: P.subtle, textAlign: 'center' }}>
              Select at least one uploaded room to publish.
            </Typography>
          )}

          {/* Already published tours for this floor */}
          {(() => {
            const floorTours = tours.filter(t =>
              pins.some(p => p.captureIds.includes(t.captureId)) && t.status === 'published'
            );
            if (!floorTours.length) return null;
            return (
              <Box sx={{ mt: 2.5 }}>
                <Typography sx={{ fontSize: '0.8125rem', fontWeight: 700, color: P.strong, mb: 1 }}>Published tours for this floor</Typography>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
                  {floorTours.map(t => (
                    <Box key={t.id} component={Link} to={`/tours/${t.id}`} sx={{ display: 'flex', alignItems: 'center', gap: 1.25, px: 1.5, py: 1, borderRadius: '10px', border: `1px solid ${P.border}`, textDecoration: 'none', transition: T, '&:hover': { borderColor: P.blue, backgroundColor: P.blueSoft } }}>
                      <ViewInArRounded sx={{ fontSize: 16, color: '#7c3aed', flexShrink: 0 }} />
                      <Typography sx={{ flex: 1, fontSize: '0.8125rem', fontWeight: 600, color: P.strong }}>{t.roomName}</Typography>
                      <Box sx={{ px: 1, py: 0.25, borderRadius: '5px', backgroundColor: 'rgba(37,99,235,0.08)', color: P.blue, fontSize: '0.6875rem', fontWeight: 700 }}>Live</Box>
                      <ArrowForwardRounded sx={{ fontSize: 14, color: P.subtle }} />
                    </Box>
                  ))}
                </Box>
              </Box>
            );
          })()}
        </Box>
      )}

      <Snackbar open={!!toast} autoHideDuration={4000} onClose={() => setToast('')} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
        <Alert severity="success" onClose={() => setToast('')} sx={{ borderRadius: '12px', boxShadow: '0 8px 24px rgba(0,0,0,0.16)', fontWeight: 600 }}>
          {toast}
        </Alert>
      </Snackbar>
    </Box>
  );
}
