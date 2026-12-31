import React, { useState, useRef, useCallback, useEffect, useLayoutEffect } from 'react';
import { Box, Typography, Snackbar, Alert, Dialog } from '@mui/material';
import {
  DeleteOutlineRounded, ImageRounded,
  FolderRounded, DomainRounded, LayersRounded, PhotoCameraRounded,
  CheckCircleRounded, ArrowForwardRounded, ArrowBackRounded,
  CloudUploadRounded, AddLocationAltRounded, ZoomInRounded, ZoomOutRounded,
  CenterFocusStrongRounded, FullscreenRounded, FullscreenExitRounded,
  AddAPhotoRounded, HistoryRounded, CloseRounded,
  CameraAltRounded, VisibilityRounded, VisibilityOffRounded,
  AddCircleOutlineRounded, RemoveCircleOutlineRounded,
  Rotate90DegreesCwRounded,
} from '@mui/icons-material';
import {
  loadPlanRotation, nextRotation, savePlanRotation, toPlanPoint, type PlanRotation,
} from '@/utils/planRotation';
import { Link, useNavigate } from 'react-router-dom';
import { useAuthStore, isFieldEngineer } from '@store/authStore';
import { useWorkflowStore } from '@store/workflowStore';
import { getFloorPlanByFloor, getFloorsWithPlanByTower, countFloorsWithPlanByTower } from '@store/workflowSelectors';
import { uploadCaptureFiles } from '@/services/uploadService';
import {
  enqueueFileUpload, discardFileUpload, retryFileUpload,
  fileUploadStatusForPin, allQueuedPinStatuses, queuedPinStatuses,
  fileUploadErrorForPin, fileUploadFailKindForPin, fileUploadCreatedAtForPin,
  fileUploadAwaitingAttach, fileUploadStitchJobIdForPin,
  FILE_QUEUE_CHANGED_EVENT, FILE_UPLOAD_SUCCEEDED_EVENT,
} from '@store/fileUploadQueue';
import { pendingUploadPins } from '@store/pendingUploadRegistry';
import { isUploadHeld } from '@store/uploadHold';
import { useDeviceType, usesCameraCapture } from '@/hooks/useDeviceType';
import { useDoubleTap } from '@/hooks/useDoubleTap';
import CameraCaptureDialog from '@/features/capturePins/CameraCaptureDialog';
import { Insta360Camera } from '@/plugins/insta360Camera';
import FloorReadyPanel from '@/features/capturePins/FloorReadyPanel';
import { ownCaptureIdSet, pinHasOwnCapture } from '@/utils/captureOwnership';
import { resolveMediaUrl } from '@/config/env';
import ConfirmDialog from '@shared/components/ConfirmDialog/ConfirmDialog';
import { captureAwaitingPanorama } from '@/utils/captureMedia';
import { formatPinLocationLabel, formatCaptureDateTime } from '@/utils/pinLabels';
import { friendlyUploadMessage } from '@/utils/friendlyErrors';
import {
  canGrowPoints, canShrinkPoints, loadPointScale, pointScaleLabel, savePointScale, stepPointScale,
} from '@/utils/pointScale';

/** Best full-size image for one capture (panorama first, then original, then thumbnail). */
function captureViewUrl(c: unknown): string | null {
  const r = (c ?? {}) as Record<string, unknown> & {
    mediaAssets?: Array<Record<string, string | undefined>>;
  };
  const a = r.mediaAssets?.[0];
  return resolveMediaUrl(
    (r.processedPanoramaUrl as string | undefined)
    ?? (r.processed_panorama_url as string | undefined)
    ?? a?.processed_panorama_url
    ?? a?.processedPanoramaUrl
    ?? (r.original_url as string | undefined)
    ?? (r.originalFileUrl as string | undefined)
    ?? a?.original_url
    ?? (r.thumbnailUrl as string | undefined)
    ?? (r.thumbnail_url as string | undefined)
    ?? a?.thumbnail_url
    ?? null,
  );
}

/* ── palette ────────────────────────────────────────────────────────────── */
const P = {
  border:    '#e4e7ec',
  muted:     '#6b7280',
  subtle:    '#9ca3af',
  strong:    '#111827',
  blue:      '#2563eb',
  blueHover: '#1d4ed8',
  blueSoft:  'rgba(37,99,235,0.08)',
  blueRing:  'rgba(37,99,235,0.18)',
  red:       '#dc2626',
  white:     '#ffffff',
  bg:        '#f7f8fa',
  ink:       '#111318',
};
const T = `all 160ms cubic-bezier(0.4,0,0.2,1)`;

type Step = 'project' | 'tower' | 'floor' | 'capture';
const STEPS: { key: Step; label: string; num: number }[] = [
  { key: 'project', label: 'Project', num: 1 },
  { key: 'tower',   label: 'Tower',   num: 2 },
  { key: 'floor',   label: 'Floor',   num: 3 },
  { key: 'capture', label: 'Capture', num: 4 },
];

/* ── Last-viewed capture location, persisted across an app restart ───────
   Landing back on the Overview after a force-close (very likely mid-capture,
   e.g. the offline-capture-then-kill flow this page's file queue exists for)
   meant re-selecting Project → Tower → Floor by hand every time before
   reaching the exact floor plan pins live on. Restored on mount ONLY if the
   referenced project/tower/floor still exist (see the validation effect
   below) — a stale reference (deleted/reassigned since) must fall back to a
   normal fresh start, not a broken restored selection. */
const LAST_CAPTURE_LOCATION_KEY = 'sitesurelabs-last-capture-location-v1';

interface LastCaptureLocation {
  step: Step;
  projectId: string;
  towerId: string;
  floorId: string;
}

function captureLocationStorageKey(userId?: string | null): string {
  return `${LAST_CAPTURE_LOCATION_KEY}:${(userId || 'anon').trim() || 'anon'}`;
}

function loadLastCaptureLocation(userId?: string | null): LastCaptureLocation | null {
  try {
    const raw = localStorage.getItem(captureLocationStorageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LastCaptureLocation>;
    if (!parsed.step || !parsed.projectId) return null;
    return {
      step: parsed.step,
      projectId: parsed.projectId,
      towerId: parsed.towerId ?? '',
      floorId: parsed.floorId ?? '',
    };
  } catch {
    return null;
  }
}

function saveLastCaptureLocation(userId: string | null | undefined, loc: LastCaptureLocation): void {
  try {
    localStorage.setItem(captureLocationStorageKey(userId), JSON.stringify(loc));
  } catch {
    /* best-effort — losing this only means landing on Overview, not data loss */
  }
}

/* Which physical camera captures pins on this device — sticky per-device
   choice (an engineer either carries the Insta360 for a shoot or doesn't;
   re-prompting every pin would be busywork). The camera model is not assumed:
   the WiFi name filters and the password live in features/capturePins/insta360Config. */
const CAMERA_SOURCE_KEY = 'sitesurelabs-camera-source-v1';
type CameraSource = 'device' | 'insta360';

function loadCameraSource(): CameraSource {
  // The Insta360 is the only camera this workflow captures with now — the
  // in-app switch-to-phone-camera toggle was removed, but a device-only
  // record can still exist from before that decision, so an explicit
  // 'device' value is honored rather than silently overridden.
  try {
    return localStorage.getItem(CAMERA_SOURCE_KEY) === 'device' ? 'device' : 'insta360';
  } catch {
    return 'insta360';
  }
}

function saveCameraSource(source: CameraSource): void {
  try {
    localStorage.setItem(CAMERA_SOURCE_KEY, source);
  } catch {
    /* best-effort */
  }
}

/* ── Step indicator — clickable to go back ──────────────────────────────── */
function StepIndicator({
  current, selections, onStepClick,
}: {
  current: Step;
  selections: Partial<Record<Step, string>>;
  onStepClick: (step: Step) => void;
}) {
  const currentIdx = STEPS.findIndex(s => s.key === current);
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', mb: { xs: 3, md: 4 } }}>
      {STEPS.map((s, i) => {
        const isDone   = i < currentIdx;
        const isActive = s.key === current;
        const canClick = isDone;
        return (
          <React.Fragment key={s.key}>
            <Box
              onClick={() => canClick && onStepClick(s.key)}
              sx={{
                display: 'flex', flexDirection: 'column', alignItems: 'center',
                gap: 0.5, minWidth: { xs: 48, sm: 64 },
                cursor: canClick ? 'pointer' : 'default',
              }}
            >
              <Box sx={{
                width: { xs: 32, sm: 38 }, height: { xs: 32, sm: 38 }, borderRadius: '50%',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                transition: T,
                backgroundColor: isActive ? P.blue : isDone ? P.blueSoft : P.bg,
                border: `2px solid ${isActive ? P.blue : isDone ? P.blue : P.border}`,
                color: isActive ? P.white : isDone ? P.blue : P.subtle,
                boxShadow: isActive ? '0 4px 14px rgba(37,99,235,0.32)' : 'none',
                ...(canClick ? { '&:hover': { backgroundColor: P.blue, color: P.white, borderColor: P.blue } } : {}),
              }}>
                {isDone
                  ? <CheckCircleRounded sx={{ fontSize: { xs: 15, sm: 18 } }} />
                  : <Typography sx={{ fontSize: { xs: '0.6875rem', sm: '0.8125rem' }, fontWeight: 700 }}>{s.num}</Typography>}
              </Box>
              <Typography sx={{
                fontSize: { xs: '0.5rem', sm: '0.625rem' },
                fontWeight: isActive ? 700 : 500,
                letterSpacing: '0.04em', textTransform: 'uppercase',
                color: isActive ? P.blue : isDone ? P.muted : P.subtle,
                maxWidth: { xs: 44, sm: 60 }, overflow: 'hidden',
                textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'center',
              }}>
                {isDone && selections[s.key] ? selections[s.key] : s.label}
              </Typography>
            </Box>
            {i < STEPS.length - 1 && (
              <Box sx={{ flex: 1, height: 2, mx: 0.5, mb: 3.5, borderRadius: 1, backgroundColor: isDone ? P.blue : P.border, transition: T }} />
            )}
          </React.Fragment>
        );
      })}
    </Box>
  );
}

/* ── Context breadcrumb bar ──────────────────────────────────────────────── */
function ContextBar({ items }: { items: { label: string; value: string | undefined }[] }) {
  const visible = items.filter(i => i.value);
  if (!visible.length) return null;
  return (
    <Box sx={{ mb: 3, px: 2.5, py: 1.75, borderRadius: '12px', backgroundColor: P.white, border: `1.5px solid ${P.border}`, display: 'flex', alignItems: 'center', gap: 0, flexWrap: 'wrap' }}>
      {visible.map((item, idx) => (
        <React.Fragment key={item.label}>
          {idx > 0 && <Box sx={{ mx: 1.5, color: P.subtle, fontSize: '0.75rem' }}>/</Box>}
          <Box>
            <Typography sx={{ fontSize: '0.5625rem', fontWeight: 700, color: P.subtle, textTransform: 'uppercase', letterSpacing: '0.08em', lineHeight: 1 }}>{item.label}</Typography>
            <Typography sx={{ fontSize: '0.875rem', fontWeight: 700, color: P.strong, letterSpacing: '-0.01em', lineHeight: 1.2 }}>{item.value}</Typography>
          </Box>
        </React.Fragment>
      ))}
    </Box>
  );
}

/* ── Section heading ─────────────────────────────────────────────────────── */
function SectionHead({ title, sub }: { title: string; sub: string }) {
  return (
    <Box sx={{ mb: 3 }}>
      <Typography sx={{ fontFamily: '"Google Sans Flex","Google Sans",Inter,sans-serif', fontSize: { xs: '1.25rem', sm: '1.375rem' }, fontWeight: 800, color: P.strong, letterSpacing: '-0.04em', lineHeight: 1.1, mb: 0.5 }}>{title}</Typography>
      <Typography sx={{ fontSize: '0.9375rem', color: P.muted }}>{sub}</Typography>
    </Box>
  );
}

/* ── Project card ────────────────────────────────────────────────────────── */
function ProjectCard({ name, location, gradient, accent, towers, onClick }: {
  name: string; location: string; gradient: string; accent: string; towers: number; onClick: () => void;
}) {
  return (
    <Box onClick={onClick} sx={{
      display: 'flex', alignItems: 'center', gap: 2,
      px: { xs: 2, sm: 2.5 }, py: { xs: 1.75, sm: 2 }, borderRadius: '14px',
      border: `1.5px solid ${P.border}`, backgroundColor: P.white,
      cursor: 'pointer', transition: T,
      '&:hover': { borderColor: accent + '88', transform: 'translateY(-1px)', boxShadow: `0 6px 20px ${accent}14` },
      '&:hover .proj-arrow': { transform: 'translateX(3px)', color: accent },
    }}>
      <Box sx={{ width: { xs: 40, sm: 44 }, height: { xs: 40, sm: 44 }, borderRadius: '12px', background: gradient, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: `0 4px 12px ${accent}28` }}>
        <FolderRounded sx={{ color: '#fff', fontSize: { xs: 19, sm: 22 } }} />
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography noWrap sx={{ fontSize: { xs: '0.875rem', sm: '0.9375rem' }, fontWeight: 700, color: P.strong, letterSpacing: '-0.01em' }}>{name}</Typography>
        <Typography noWrap sx={{ fontSize: '0.8125rem', color: P.muted }}>{location}</Typography>
      </Box>
      <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
        <Typography sx={{ fontSize: '0.75rem', fontWeight: 700, color: accent, mb: 0.25 }}>{towers} towers</Typography>
        <ArrowForwardRounded className="proj-arrow" sx={{ fontSize: 16, color: P.subtle, transition: T, display: 'block', ml: 'auto' }} />
      </Box>
    </Box>
  );
}

/* ── Tower card — 2-col grid tile ────────────────────────────────────────── */
function TowerCard({ name, floors, index, onClick }: { name: string; floors: number; index: number; onClick: () => void }) {
  const ACCENTS = ['#2563eb', '#7c3aed', '#059669', '#d97706', '#dc2626', '#0891b2'];
  const accent  = ACCENTS[index % ACCENTS.length];
  return (
    <Box onClick={onClick} sx={{
      position: 'relative', overflow: 'hidden',
      px: 2, pt: 2.25, pb: 2,
      borderRadius: '16px', border: `1.5px solid ${P.border}`,
      backgroundColor: P.white, cursor: 'pointer', transition: T,
      '&:hover': {
        borderColor: `${accent}60`,
        transform: 'translateY(-3px)',
        boxShadow: `0 10px 28px ${accent}18`,
      },
      '&:hover .tw-icon-box': { background: accent, borderColor: accent },
      '&:hover .tw-icon': { color: '#fff' },
      '&:hover .tw-name': { color: accent },
    }}>
      <Box sx={{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, background: `linear-gradient(90deg, ${accent} 0%, ${accent}44 100%)`, borderRadius: '16px 16px 0 0' }} />
      <Box className="tw-icon-box" sx={{
        width: 40, height: 40, borderRadius: '11px', mb: 1.5,
        background: `${accent}14`, border: `1.5px solid ${accent}28`,
        display: 'flex', alignItems: 'center', justifyContent: 'center', transition: T,
      }}>
        <DomainRounded className="tw-icon" sx={{ fontSize: 20, color: accent, transition: T }} />
      </Box>
      <Typography className="tw-name" sx={{
        fontSize: '0.9375rem', fontWeight: 700, color: P.strong,
        letterSpacing: '-0.02em', lineHeight: 1.2, mb: 0.375, transition: T,
      }}>{name}</Typography>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <Typography sx={{ fontSize: '0.75rem', color: P.muted }}>{floors} floors</Typography>
        <Box sx={{ px: 0.875, py: 0.25, borderRadius: '6px', backgroundColor: `${accent}12` }}>
          <Typography sx={{ fontSize: '0.6875rem', fontWeight: 700, color: accent }}>{floors}F</Typography>
        </Box>
      </Box>
    </Box>
  );
}

/* ── Floor card ───────────────────────────────────────────────────────────── */
function FloorCard({ label, number, onClick }: { label: string; number: number; onClick: () => void }) {
  return (
    <Box onClick={onClick} sx={{
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
      gap: 0.375, py: { xs: 1.75, sm: 2.25 }, px: 1, borderRadius: '14px',
      border: `1.5px solid ${P.border}`, backgroundColor: P.white,
      cursor: 'pointer', transition: T, textAlign: 'center',
      '&:hover': {
        borderColor: P.blue,
        backgroundColor: P.blueSoft,
        transform: 'translateY(-2px)',
        boxShadow: '0 6px 18px rgba(37,99,235,0.12)',
      },
      '&:hover .fl-num': { color: P.blue },
      '&:hover .fl-lbl': { color: P.blue },
    }}>
      <Box sx={{
        width: 34, height: 34, borderRadius: '10px', mb: 0.5,
        backgroundColor: P.bg, border: `1.5px solid ${P.border}`,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        <Typography className="fl-num" sx={{ fontSize: '0.875rem', fontWeight: 800, color: P.strong, letterSpacing: '-0.03em', transition: T, lineHeight: 1 }}>
          {number}
        </Typography>
      </Box>
      <Typography className="fl-lbl" sx={{ fontSize: { xs: '0.6875rem', sm: '0.75rem' }, fontWeight: 600, color: P.muted, transition: T, lineHeight: 1.1 }}>
        {label}
      </Typography>
    </Box>
  );
}

/* ── Persisted pin shape for rendering ──────────────────────────────────── */
// 'queued' = written to on-device storage, waiting for connectivity to
// actually upload (see fileUploadQueue.ts) — distinct from 'uploading' so the
// UI can tell "captured, will send later" apart from "sending right now".
type PinUploadStatus = 'queued' | 'uploading' | 'processing' | 'failed';

interface RenderPin {
  id: string;
  sequenceNumber: number;
  /** 1-based order among uploaded pins on this floor (only set after capture). */
  uploadSequence?: number;
  x: number;
  y: number;
  hasCapture: boolean;
  /** How many captures (visits) this point already has. Shown on the marker in recapture mode. */
  visitCount?: number;
  /** Recapture mode: this point was photographed in the current session, so it is drawn as the orange (sending)
   *  / green (done) pin on the point itself instead of a plain dot. */
  recapturedNow?: boolean;
  /** Optimistic-upload state: set while this pin's capture is uploading or after it failed. */
  status?: PinUploadStatus;
  roomName?: string;
  flatName?: string;
  label?: string;
}

/** Shared map-pin silhouette — smooth head + soft tip (stroke-linejoin round). */
const MAP_PIN_PATH =
  'M24 3.5C13.8 3.5 5.5 11.9 5.5 22.4c0 14.6 16.2 36.1 17.6 37.9a1.2 1.2 0 0 0 1.8 0C26.3 58.5 42.5 37 42.5 22.4 42.5 11.9 34.2 3.5 24 3.5z';

function NumberedMapPinSvg({
  fill,
  label,
  size = 28,
}: {
  fill: string;
  label: string;
  size?: number;
}) {
  const digits = label.length;
  const fontSize = digits >= 3 ? 11 : digits === 2 ? 13 : 15;
  return (
    <Box
      component="svg"
      viewBox="0 0 48 64"
      sx={{
        width: size,
        height: size * (64 / 48),
        display: 'block',
        filter: 'drop-shadow(0 2px 3px rgba(0,0,0,0.28))',
        flexShrink: 0,
        overflow: 'visible',
      }}
      aria-hidden
    >
      <path
        d={MAP_PIN_PATH}
        fill={fill}
        stroke="#ffffff"
        strokeWidth="3"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <text
        x="24"
        y="24"
        textAnchor="middle"
        dominantBaseline="central"
        fill="#ffffff"
        fontSize={fontSize}
        fontWeight="800"
        fontFamily="system-ui, -apple-system, Segoe UI, sans-serif"
      >
        {label}
      </text>
    </Box>
  );
}

/** Classic green map pin — shown on the active/selected capture point so
 *  engineers can see clearly "we are capturing here". Tip sits on (x,y). */
function GreenTargetPin({
  x, y, label, rotation = 0,
}: {
  rotation?: number;
  x: number;
  y: number;
  label?: string;
}) {
  return (
    <Box
      sx={{
        position: 'absolute',
        left: `${x}%`,
        top: `${y}%`,
        transform: `rotate(${-rotation}deg) translate(-50%, -100%)`,
        transformOrigin: '0 0',
        zIndex: 12,
        pointerEvents: 'none',
      }}
    >
      <Box
        sx={{
          // --inv-scale is set once on the zoomed wrapper (1 / zoom), so zooming never
          // generates a new CSS class per scale value. --pin-scale is the size the field engineer chose.
          transform: 'scale(calc(var(--inv-scale, 1) * var(--pin-scale, 1)))',
          transformOrigin: 'bottom center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.22))',
        }}
      >
        <Box
          component="svg"
          viewBox="0 0 48 64"
          sx={{ width: 26, height: 35, display: 'block', overflow: 'visible' }}
          aria-hidden
        >
          <path
            d={MAP_PIN_PATH}
            fill="#22c55e"
            stroke="#ffffff"
            strokeWidth="3"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <circle cx="24" cy="22" r="9" fill="#ffffff" />
          <circle cx="24" cy="22" r="4.2" fill="#22c55e" />
        </Box>
        {label ? (
          <Typography
            sx={{
              mt: 0.25,
              px: 0.6,
              py: 0.15,
              borderRadius: '4px',
              backgroundColor: 'rgba(255,255,255,0.96)',
              fontSize: '0.5625rem',
              fontWeight: 700,
              color: '#166534',
              maxWidth: 96,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              lineHeight: 1.2,
              boxShadow: '0 1px 3px rgba(0,0,0,0.16)',
            }}
          >
            {label}
          </Typography>
        ) : null}
      </Box>
    </Box>
  );
}

/** Capture-point marker:
 *  - Empty: plain blue dot (no number)
 *  - Queued / uploading offline: orange teardrop with upload sequence #
 *  - Uploaded: green teardrop with upload sequence #
 *  - Tap = select · long-press / double-tap = open capture */
function WorkflowFloorPinMarkerImpl({
  pin,
  selected,
  highlighted,
  onPinClick,
  onPinActivate,
  plainDots = false,
  rotation = 0,
}: {
  /** How far the plan is turned; the marker is turned back so numbers read upright. */
  rotation?: number;
  pin: RenderPin;
  /** Recapture mode: every point is a plain dot, no numbers or badges. */
  plainDots?: boolean;
  selected: boolean;
  /** True when the green target pin is sitting on this point — hide the
   *  marker so it doesn't fight the selection teardrop. */
  highlighted?: boolean;
  onPinClick: (pinId: string) => void;
  onPinActivate: (pinId: string) => void;
}) {
  const LONG_PRESS_MS = 450;
  const MOVE_TOL = 12;
  const longPressTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressFiredRef = React.useRef(false);
  const pressStartRef = React.useRef({ x: 0, y: 0 });

  const clearLongPress = React.useCallback(() => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  const { handlers } = useDoubleTap(() => onPinActivate(pin.id), {
    onSingleTap: () => {
      // Long-press already opened capture — don't also toggle selection.
      if (longPressFiredRef.current) {
        longPressFiredRef.current = false;
        return;
      }
      onPinClick(pin.id);
    },
  });

  const isBusy = pin.status === 'processing' || pin.status === 'uploading' || pin.status === 'queued';
  const isFailed = pin.status === 'failed';
  // Recapture draws idle points as plain dots, but a point photographed in this session gets the same orange
  // (sending) then green (done) teardrop as the normal capture, sitting on its own spot.
  const showNumberedPin = (!plainDots || !!pin.recapturedNow) && (pin.hasCapture || isBusy) && !isFailed;
  const pinFill = isBusy ? '#f59e0b' : '#22c55e';

  const hit = 44;
  // Upload order only (1, 2, 3…) — never fall back to layout stop index.
  const seqNum = pin.uploadSequence != null && pin.uploadSequence >= 1 ? pin.uploadSequence : null;
  const seqLabel = seqNum != null ? String(seqNum) : '';

  return (
    <Box
      sx={{
        position: 'absolute',
        left: `${pin.x}%`,
        top: `${pin.y}%`,
        // Numbered teardrop: tip on the point. Empty dots: center on the point.
        transform: `rotate(${-rotation}deg) ${showNumberedPin && !highlighted ? 'translate(-50%, -100%)' : 'translate(-50%, -50%)'}`,
        transformOrigin: '0 0',
        zIndex: selected || highlighted || showNumberedPin ? 8 : 5,
        pointerEvents: 'none',
      }}
    >
      <Box
        data-pin-id={pin.id}
        onPointerDown={(e) => {
          e.stopPropagation();
          handlers.onPointerDown(e);
          longPressFiredRef.current = false;
          pressStartRef.current = { x: e.clientX, y: e.clientY };
          clearLongPress();
          longPressTimerRef.current = setTimeout(() => {
            longPressTimerRef.current = null;
            longPressFiredRef.current = true;
            onPinActivate(pin.id);
          }, LONG_PRESS_MS);
        }}
        onPointerMove={(e) => {
          e.stopPropagation();
          handlers.onPointerMove(e);
          const dx = e.clientX - pressStartRef.current.x;
          const dy = e.clientY - pressStartRef.current.y;
          if (Math.hypot(dx, dy) > MOVE_TOL) clearLongPress();
        }}
        onPointerUp={(e) => {
          e.stopPropagation();
          clearLongPress();
          handlers.onPointerUp(e);
        }}
        onPointerCancel={(e) => {
          e.stopPropagation();
          clearLongPress();
        }}
        onContextMenu={(e) => {
          // Suppress the native long-press context menu on mobile/tablet.
          e.preventDefault();
          e.stopPropagation();
        }}
        sx={{
          transform: 'scale(var(--inv-scale, 1))',
          transformOrigin: showNumberedPin && !highlighted ? 'bottom center' : 'center center',
          cursor: 'pointer',
          pointerEvents: 'auto',
          touchAction: 'none',
          width: hit,
          height: showNumberedPin && !highlighted ? 42 : hit,
          display: 'flex',
          alignItems: showNumberedPin && !highlighted ? 'flex-end' : 'center',
          justifyContent: 'center',
          position: 'relative',
          WebkitTouchCallout: 'none',
          userSelect: 'none',
        }}
      >
        {/* Only what is DRAWN is scaled by the chosen point size. The 44px tap area above is not, so a bigger
            dot never steals taps from its neighbours on a dense plan. Scales about the same anchor the marker
            is positioned by (tip for a numbered pin, centre for a dot), so it stays on its spot. */}
        <Box
          data-testid="pin-visual"
          sx={{
            position: 'absolute', inset: 0,
            display: 'flex',
            alignItems: showNumberedPin && !highlighted ? 'flex-end' : 'center',
            justifyContent: 'center',
            transform: 'scale(var(--pin-scale, 1))',
            transformOrigin: showNumberedPin && !highlighted ? 'bottom center' : 'center center',
            pointerEvents: 'none',
          }}
        >
        {!highlighted && showNumberedPin && seqLabel && (
          <NumberedMapPinSvg fill={pinFill} label={seqLabel} size={28} />
        )}

        {/* Blue spinner on orange pin while upload / stitch is in progress */}
        {!highlighted && isBusy && showNumberedPin && (
          <Box
            sx={{
              position: 'absolute',
              top: showNumberedPin ? 0 : 2,
              right: showNumberedPin ? 2 : 2,
              width: 12,
              height: 12,
              borderRadius: '50%',
              border: '2px solid #fff',
              borderTopColor: 'transparent',
              backgroundColor: P.blue,
              boxShadow: '0 1px 3px rgba(0,0,0,0.3)',
              animation: 'pinspin 0.75s linear infinite',
              '@keyframes pinspin': { to: { transform: 'rotate(360deg)' } },
              pointerEvents: 'none',
            }}
          />
        )}

        {!highlighted && !showNumberedPin && (
          <Box sx={{
            width: plainDots ? 11 : 8,
            height: plainDots ? 11 : 8,
            borderRadius: '50%',
            backgroundColor: isFailed ? '#dc2626' : '#2563eb',
            border: '1.5px solid #fff',
            boxShadow: '0 1px 2px rgba(0,0,0,0.25)',
            flexShrink: 0,
          }} />
        )}

        {isFailed && (
          <Box sx={{
            position: 'absolute', top: 1, right: 1,
            width: 11, height: 11, borderRadius: '50%',
            backgroundColor: '#dc2626', border: '1.5px solid #fff',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <Typography sx={{ fontSize: '0.5rem', fontWeight: 900, color: '#fff', lineHeight: 1 }}>!</Typography>
          </Box>
        )}
        </Box>
      </Box>
    </Box>
  );
}

/** Memoised so panning/zooming the plan (which only changes the wrapper transform) does not
 *  re-render every marker on every frame. */
const WorkflowFloorPinMarker = React.memo(WorkflowFloorPinMarkerImpl);

/* ── Floor plan viewer with pin, fullscreen, pinch-to-zoom ──────────────── */
function FloorPlanWithPin({
  floorPlan, pin, pins, onPinPlace, onPinClick, onPinActivate, isCaptureModeUI, onLongPressCapture,
  pinsVisible = true, onTogglePinsVisible, selectedPinId = null, activeCapturePinId = null, pointsOnly = false,
  plainDots = false,
}: {
  /** Recapture mode: every marker is a plain dot, no numbers or badges. */
  plainDots?: boolean;
  floorPlan: Record<string, unknown> | null;
  pin: { x: number; y: number } | null;
  pins: RenderPin[];
  onPinPlace: (x: number, y: number) => void;
  onPinClick: (pinId: string) => void;
  onPinActivate: (pinId: string) => void;
  isCaptureModeUI?: boolean;
  /** When set, holding a press on empty floor-plan space for ~500ms places a
   *  pin AND immediately triggers a capture at that spot — skipping the
   *  separate tap-then-Take-Picture step. Only wired up for the Insta360
   *  source (see CaptureWorkflowPage's cameraSource), since the phone-camera
   *  path still needs a live preview to compose the shot. */
  onLongPressCapture?: (x: number, y: number) => void;
  pinsVisible?: boolean;
  onTogglePinsVisible?: () => void;
  selectedPinId?: string | null;
  /** Pin currently in the upload/camera flow — keep the green target visible. */
  activeCapturePinId?: string | null;
  /** The floor has a predefined layout: only the marked points can be captured, empty space is inert. */
  pointsOnly?: boolean;
}) {
  const [isDragging, setIsDragging] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  // Animate ONLY discrete jumps (zoom buttons, double-tap, fit-to-screen); see applyView/paintMover below. While a
  // finger/mouse/wheel is driving the view the transform must follow it 1:1; a transition there made panning jagged.
  // Capture-point size the field engineer picked (separate from zooming the plan). Remembered on this device.
  const [pointScale, setPointScale] = useState<number>(() => loadPointScale());
  const changePointScale = (dir: 1 | -1) => {
    setPointScale(prev => {
      const next = stepPointScale(prev, dir);
      savePointScale(next);
      return next;
    });
  };
  // Source of truth for the current view, read by every gesture handler so none of them works from a stale
  // render's closure.
  const viewRef = useRef({ scale: 1, x: 0, y: 0 });
  const dragStart  = useRef({ x: 0, y: 0, ox: 0, oy: 0 });
  const mouseMovedRef = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const imgWrapRef   = useRef<HTMLDivElement>(null);

  // Touch / pinch state
  const touchesRef      = useRef<React.Touch[]>([]);
  const pinchStartRef   = useRef<{ dist: number; scale: number; ox: number; oy: number; midX: number; midY: number } | null>(null);
  const touchDragStart  = useRef({ ox: 0, oy: 0, mx: 0, my: 0 });
  const touchMovedRef   = useRef(false);

  // Double-tap zoom on empty floor plan space
  const lastTapRef = useRef<{ t: number; x: number; y: number }>({ t: 0, x: 0, y: 0 });

  // Long-press-to-capture (Insta360 fast-capture flow — see onLongPressCapture prop).
  const LONG_PRESS_MS = 500;
  const LONG_PRESS_MOVE_TOLERANCE = 10; // px — cancels the hold if it turns into a pan
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const longPressFiredRef = useRef(false);

  // Rotation is view only: taps are turned back into the drawing's own percentages before anything is saved.
  const rotationPlanId = floorPlan ? String((floorPlan as any).id ?? '') : '';
  const [rotationState, setRotationState] = useState<{ id: string; value: PlanRotation }>({ id: '', value: 0 });
  const rotation = rotationState.id === rotationPlanId ? rotationState.value : loadPlanRotation(rotationPlanId);
  const rotationRef = useRef<PlanRotation>(rotation);
  useLayoutEffect(() => { rotationRef.current = rotation; }, [rotation]);
  const quarterTurned = rotation === 90 || rotation === 270;

  function clientToPlanPercent(clientX: number, clientY: number): { x: number; y: number } | null {
    const wrap = imgWrapRef.current;
    if (!wrap) return null;
    const rect = wrap.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const x = ((clientX - rect.left) / rect.width) * 100;
    const y = ((clientY - rect.top) / rect.height) * 100;
    if (x < 0 || y < 0 || x > 100 || y > 100) return null;
    return toPlanPoint({ x, y }, { w: 100, h: 100 }, rotationRef.current);
  }

  function cancelLongPress() {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  }

  function armLongPress(clientX: number, clientY: number) {
    if (!onLongPressCapture) return;
    cancelLongPress();
    longPressFiredRef.current = false;
    longPressStartRef.current = { x: clientX, y: clientY };
    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = null;
      const start = longPressStartRef.current;
      longPressStartRef.current = null;
      if (!start) return;
      const pos = clientToPlanPercent(clientX, clientY);
      if (!pos) return;
      longPressFiredRef.current = true;
      onLongPressCapture(pos.x, pos.y);
    }, LONG_PRESS_MS);
  }

  /** Cancels the pending long-press if the pointer has moved past the pan
   *  tolerance since the press started — called from the existing move
   *  handlers so a real pan/drag never turns into an accidental capture. */
  function maybeCancelLongPressOnMove(clientX: number, clientY: number) {
    const start = longPressStartRef.current;
    if (!start) return;
    const dist = Math.hypot(clientX - start.x, clientY - start.y);
    if (dist > LONG_PRESS_MOVE_TOLERANCE) cancelLongPress();
  }

  const clampOffset = useCallback((ox: number, oy: number, s: number) => {
    const el = containerRef.current;
    const wrap = imgWrapRef.current;
    if (!el || !wrap) return { x: ox, y: oy };
    const cw = el.clientWidth;
    const ch = el.clientHeight;
    // offsetWidth/offsetHeight are LAYOUT sizes, unaffected by the CSS transform, so they are the image's natural
    // size at any moment (the old getBoundingClientRect()/scale maths read a half-animated size mid-transition,
    // which made the clamp wobble). Then apply the TARGET scale s.
    const turned = rotationRef.current === 90 || rotationRef.current === 270;
    const scaledW = (turned ? wrap.offsetHeight : wrap.offsetWidth) * s;
    const scaledH = (turned ? wrap.offsetWidth : wrap.offsetHeight) * s;
    // Keep at least 80px of the plan on screen on each axis.
    const margin = 80;
    const maxX = Math.max(0, (scaledW - cw) / 2 + (cw / 2 - margin));
    const maxY = Math.max(0, (scaledH - ch) / 2 + (ch / 2 - margin));
    return {
      x: Math.max(-maxX, Math.min(maxX, ox)),
      y: Math.max(-maxY, Math.min(maxY, oy)),
    };
  }, []);

  /** Single place that changes the view: keeps viewRef (read by handlers) and the render state in step. */
  // The view is written straight to the DOM (transform + --inv-scale on the mover element) and NOT through React
  // state. It used to call setScale/setOffset on every touchmove, which re-rendered this whole panel (every pin
  // marker, the toolbars) 60-120 times a second and was the real cause of the laggy pan and pinch.
  const moverRef = useRef<HTMLDivElement>(null);
  const paintMover = useCallback((animate: boolean) => {
    const el = moverRef.current;
    if (!el) return;
    const { scale: s, x, y } = viewRef.current;
    el.style.transition = animate ? 'transform 0.16s ease-out' : 'none';
    el.style.transform = `translate(${x}px,${y}px) scale(${s})`;
    el.style.setProperty('--inv-scale', String(1 / s));
  }, []);
  useLayoutEffect(() => { paintMover(false); }, [paintMover]);
  const applyView = useCallback((s: number, x: number, y: number, animate = false) => {
    viewRef.current = { scale: s, x, y };
    paintMover(animate);
  }, [paintMover]);

  const zoom = useCallback((dir: 1 | -1) => {
    const v = viewRef.current;
    const next = Math.min(6, Math.max(0.5, +(v.scale + dir * 0.3).toFixed(2)));
    const o = clampOffset(v.x, v.y, next);
    applyView(next, o.x, o.y, true);
  }, [clampOffset, applyView]);

  const resetView = useCallback(() => { applyView(1, 0, 0, true); }, [applyView]);
  const rotatePlan = () => {
    if (!rotationPlanId) return;
    const value = nextRotation(rotation);
    savePlanRotation(rotationPlanId, value);
    setRotationState({ id: rotationPlanId, value });
    applyView(1, 0, 0, false);
  };

  // ── Ctrl/⌘ + scroll wheel zoom (desktop), zooming toward the cursor ───────
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return; // plain scroll = let the page scroll
      e.preventDefault();
      e.stopPropagation();
      const rect = el.getBoundingClientRect();
      // Cursor position relative to the container centre (the transform origin).
      const cx = e.clientX - (rect.left + rect.width / 2);
      const cy = e.clientY - (rect.top + rect.height / 2);
      // Proportional to how far the wheel/pinch actually moved. A fixed 12% per event made trackpad pinch (many
      // tiny events) race away and a mouse notch lurch; this keeps one mouse notch at about the old 12%.
      const dy = (e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY);
      const factor = Math.exp(-Math.max(-60, Math.min(60, dy)) * 0.002);
      const v = viewRef.current;
      const next = Math.min(6, Math.max(0.5, +(v.scale * factor).toFixed(3)));
      if (next === v.scale) return;
      const ratio = next / v.scale;
      // Keep the point under the cursor stationary while zooming.
      const o = clampOffset(cx - ratio * (cx - v.x), cy - ratio * (cy - v.y), next);
      applyView(next, o.x, o.y, false);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [clampOffset, applyView]);

  useEffect(() => {
    if (!fullscreen) return;
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') setFullscreen(false); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [fullscreen]);

  // ── Mouse pan (desktop) ─────────────────────────────────────────────────
  function onMouseDown(e: React.MouseEvent) {
    if (e.button !== 0) return;
    if ((e.target as Element).closest?.('[data-pin-id]')) return;
    setIsDragging(true);
    mouseMovedRef.current = false;
    paintMover(false);
    dragStart.current = { x: e.clientX, y: e.clientY, ox: viewRef.current.x, oy: viewRef.current.y };
    armLongPress(e.clientX, e.clientY);
  }
  function onMouseMove(e: React.MouseEvent) {
    maybeCancelLongPressOnMove(e.clientX, e.clientY);
    if (!isDragging) return;
    const dx = e.clientX - dragStart.current.x;
    const dy = e.clientY - dragStart.current.y;
    if (Math.hypot(dx, dy) > 4) mouseMovedRef.current = true;
    const v = viewRef.current;
    const o = clampOffset(dragStart.current.ox + dx, dragStart.current.oy + dy, v.scale);
    applyView(v.scale, o.x, o.y, false);
  }
  function onMouseUp() { setIsDragging(false); cancelLongPress(); }

  // ── Desktop click → place pin ───────────────────────────────────────────
  function onCanvasClick(e: React.MouseEvent) {
    if (isDragging) return;
    // A drag that ends over the plan still fires a click; it was a pan, not a tap, so ignore it.
    if (mouseMovedRef.current) { mouseMovedRef.current = false; return; }
    if ((e.target as Element).closest?.('[data-pin-id]')) return;
    // Long-press already placed + captured this exact press — don't also
    // fire the ordinary tap-to-place-pending-pin behavior for the same click.
    if (longPressFiredRef.current) { longPressFiredRef.current = false; return; }
    const pos = clientToPlanPercent(e.clientX, e.clientY);
    if (pos) onPinPlace(pos.x, pos.y);
  }

  // ── Touch handlers (pan, pinch-zoom, double-tap zoom, tap-to-place) ─────
  function getTouchDist(t1: React.Touch, t2: React.Touch) {
    return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
  }
  function getTouchMid(t1: React.Touch, t2: React.Touch) {
    return { x: (t1.clientX + t2.clientX) / 2, y: (t1.clientY + t2.clientY) / 2 };
  }

  function onTouchStart(e: React.TouchEvent) {
    // Don't prevent default on pin elements — they need their pointer events.
    if ((e.target as Element).closest?.('[data-pin-id]')) return;
    touchMovedRef.current = false;
    touchesRef.current = Array.from(e.touches) as unknown as React.Touch[];
    paintMover(false); // stop any running zoom animation so the finger drives the view 1:1
    const v = viewRef.current;

    if (e.touches.length === 2) {
      cancelLongPress(); // a second finger means pinch-zoom, never a long-press
      const [t1, t2] = [e.touches[0], e.touches[1]] as unknown as [React.Touch, React.Touch];
      const mid = getTouchMid(t1, t2);
      // Snapshot the view at the start of the pinch; every move is computed from this, never accumulated.
      pinchStartRef.current = { dist: getTouchDist(t1, t2), scale: v.scale, ox: v.x, oy: v.y, midX: mid.x, midY: mid.y };
    } else if (e.touches.length === 1) {
      const t = e.touches[0];
      touchDragStart.current = { ox: v.x, oy: v.y, mx: t.clientX, my: t.clientY };
      armLongPress(t.clientX, t.clientY);
    }
  }

  function onTouchMove(e: React.TouchEvent) {
    if ((e.target as Element).closest?.('[data-pin-id]')) return;
    touchMovedRef.current = true;

    const container = containerRef.current;
    if (e.touches.length === 2 && pinchStartRef.current && container) {
      cancelLongPress();
      const ps = pinchStartRef.current;
      const [t1, t2] = [e.touches[0], e.touches[1]] as unknown as [React.Touch, React.Touch];
      if (ps.dist <= 0) return;
      const newScale = Math.min(6, Math.max(0.5, +((getTouchDist(t1, t2) / ps.dist) * ps.scale).toFixed(3)));
      const ratio = newScale / ps.scale;
      // Coordinates relative to the container centre (the transform origin). The plan point that was under the
      // fingers' starting midpoint stays under their CURRENT midpoint, which gives zoom-about-the-fingers and
      // two-finger pan in one formula, computed from the pinch-start snapshot (nothing accumulates between events).
      const rect = container.getBoundingClientRect();
      const ccx = rect.left + rect.width / 2;
      const ccy = rect.top + rect.height / 2;
      const mid = getTouchMid(t1, t2);
      const o = clampOffset(
        (mid.x - ccx) - ratio * ((ps.midX - ccx) - ps.ox),
        (mid.y - ccy) - ratio * ((ps.midY - ccy) - ps.oy),
        newScale,
      );
      applyView(newScale, o.x, o.y, false);
    } else if (e.touches.length === 1 && !pinchStartRef.current) {
      const t = e.touches[0];
      maybeCancelLongPressOnMove(t.clientX, t.clientY);
      const dx = t.clientX - touchDragStart.current.mx;
      const dy = t.clientY - touchDragStart.current.my;
      const v = viewRef.current;
      const o = clampOffset(touchDragStart.current.ox + dx, touchDragStart.current.oy + dy, v.scale);
      applyView(v.scale, o.x, o.y, false);
    }
  }

  function onTouchEnd(e: React.TouchEvent) {
    if ((e.target as Element).closest?.('[data-pin-id]')) return;

    cancelLongPress();
    if (e.touches.length < 2) pinchStartRef.current = null;
    // One finger left after a pinch: re-anchor the pan on it, otherwise its next move is measured from where the
    // FIRST finger started and the plan jumps.
    if (e.touches.length === 1) {
      const rest = e.touches[0];
      const v = viewRef.current;
      touchDragStart.current = { ox: v.x, oy: v.y, mx: rest.clientX, my: rest.clientY };
      touchMovedRef.current = true; // the remaining finger is mid-gesture, never a tap
    }

    // Double-tap to zoom in/out on empty floor plan space
    if (e.changedTouches.length === 1 && !touchMovedRef.current) {
      const t = e.changedTouches[0];
      const now = performance.now();
      const last = lastTapRef.current;
      const elapsed = now - last.t;
      const dist = Math.hypot(t.clientX - last.x, t.clientY - last.y);

      if (elapsed < 300 && dist < 40) {
        // Double tap — zoom in if near 1×, zoom out if zoomed in
        if (viewRef.current.scale < 1.4) {
          const target = 2.5;
          // Center on the tap point
          const wrap = imgWrapRef.current;
          if (wrap) {
            const rect = wrap.getBoundingClientRect();
            const cx = rect.left + rect.width / 2;
            const cy = rect.top + rect.height / 2;
            const o = clampOffset(-(t.clientX - cx) * 0.8, -(t.clientY - cy) * 0.8, target);
            applyView(target, o.x, o.y, true);
          } else {
            applyView(target, viewRef.current.x, viewRef.current.y, true);
          }
        } else {
          resetView();
        }
        lastTapRef.current = { t: 0, x: 0, y: 0 };
      } else {
        lastTapRef.current = { t: now, x: t.clientX, y: t.clientY };
      }
      return;
    }
  }

  function onTouchCancel() {
    cancelLongPress();
    pinchStartRef.current = null;
    touchMovedRef.current = false;
  }

  // ── Touch tap on pin → place pin if nothing selected ────────────────────
  function onTouchPinPlace(e: React.TouchEvent) {
    // Long-press already placed + captured this exact press — don't also
    // fire the ordinary tap-to-place-pending-pin behavior for the same touch.
    if (longPressFiredRef.current) { longPressFiredRef.current = false; return; }
    if (touchMovedRef.current) return;
    if ((e.target as Element).closest?.('[data-pin-id]')) return;
    if (e.changedTouches.length !== 1) return;

    const t = e.changedTouches[0];
    const pos = clientToPlanPercent(t.clientX, t.clientY);
    if (pos) onPinPlace(pos.x, pos.y);
  }

  const imageUrl = floorPlan
    ? resolveMediaUrl(
        (floorPlan as any).fileUrl
        ?? (floorPlan as any).file_url
        ?? ((floorPlan as any).mediaAssets as any)?.[0]?.original_url
        ?? null,
      )
    : null;

  const controls = (
    <Box sx={{ display: 'flex', gap: 0.5 }}>
      {([
        { icon: <ZoomInRounded sx={{ fontSize: 15 }} />, fn: () => zoom(1), title: 'Zoom in' },
        { icon: <ZoomOutRounded sx={{ fontSize: 15 }} />, fn: () => zoom(-1), title: 'Zoom out' },
        { icon: <CenterFocusStrongRounded sx={{ fontSize: 15 }} />, fn: resetView, title: 'Fit to screen' },
        { icon: <Rotate90DegreesCwRounded sx={{ fontSize: 15 }} />, fn: rotatePlan, title: 'Rotate floor plan' },
        // Make the capture points themselves bigger or smaller (the plan's zoom is not touched).
        {
          icon: <AddCircleOutlineRounded sx={{ fontSize: 15 }} />,
          fn: () => changePointScale(1),
          title: 'Bigger capture points',
          disabled: !canGrowPoints(pointScale),
        },
        {
          icon: <RemoveCircleOutlineRounded sx={{ fontSize: 15 }} />,
          fn: () => changePointScale(-1),
          title: 'Smaller capture points',
          disabled: !canShrinkPoints(pointScale),
        },
        ...(onTogglePinsVisible
          ? [{
              icon: pinsVisible
                ? <VisibilityOffRounded sx={{ fontSize: 15 }} />
                : <VisibilityRounded sx={{ fontSize: 15 }} />,
              fn: onTogglePinsVisible,
              title: pinsVisible ? 'Hide empty capture points' : 'Show empty capture points',
            }]
          : []),
        ...(isCaptureModeUI
          ? []
          : [{
              icon: fullscreen ? <FullscreenExitRounded sx={{ fontSize: 15 }} /> : <FullscreenRounded sx={{ fontSize: 15 }} />,
              fn: () => setFullscreen(f => !f),
              title: fullscreen ? 'Exit fullscreen' : 'Fullscreen',
            }]),
      ] as { icon: React.ReactNode; fn: () => void; title: string; disabled?: boolean }[]).map((b, i) => (
        <Box
          key={i}
          role="button"
          title={b.title}
          aria-label={b.title}
          aria-disabled={b.disabled || undefined}
          data-no-pan
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); if (!b.disabled) b.fn(); }}
          sx={{
            width: 28, height: 28, borderRadius: '7px', backgroundColor: 'rgba(255,255,255,0.1)', backdropFilter: 'blur(8px)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', touchAction: 'manipulation', transition: T,
            cursor: b.disabled ? 'default' : 'pointer', opacity: b.disabled ? 0.35 : 1,
            '&:hover': { backgroundColor: b.disabled ? 'rgba(255,255,255,0.1)' : 'rgba(37,99,235,0.7)' },
          }}
        >
          {b.icon}
        </Box>
      ))}
      {pointScale !== 1 && (
        // Shows the chosen size while it is not the normal one, so nobody wonders why the points look different.
        <Box
          data-no-pan
          data-testid="point-scale-badge"
          sx={{ px: 0.75, height: 28, borderRadius: '7px', display: 'flex', alignItems: 'center', backgroundColor: 'rgba(37,99,235,0.55)', color: '#fff', fontSize: '0.6875rem', fontWeight: 700, userSelect: 'none' }}
        >
          {pointScaleLabel(pointScale)}
        </Box>
      )}
    </Box>
  );

  const isBorderless = fullscreen || isCaptureModeUI;
  const highlightId = activeCapturePinId || selectedPinId;
  const highlightPin = highlightId ? pins.find(p => p.id === highlightId) ?? null : null;
  const targetPos = pin ?? (highlightPin ? { x: highlightPin.x, y: highlightPin.y } : null);
  const targetLabel = highlightPin
    ? (highlightPin.flatName && highlightPin.roomName
      ? `${highlightPin.flatName} · ${highlightPin.roomName}`
      : (highlightPin.label || highlightPin.roomName || '').trim() || undefined)
    : pin
      ? 'New capture point'
      : undefined;

  const viewer = (
    <Box sx={{
      borderRadius: isBorderless ? 0 : '18px', overflow: 'hidden',
      border: isBorderless ? 'none' : `1.5px solid ${P.border}`,
      backgroundColor: '#0f172a', position: 'relative',
      width: '100%', height: '100%',
      boxShadow: isBorderless ? 'none' : '0 8px 32px rgba(15,23,42,0.16)',
    }}>
      {/* Top bar */}
      <Box sx={{ position: 'absolute', top: 0, left: 0, right: 0, px: 2, py: 1.25, background: 'linear-gradient(180deg,rgba(10,12,20,0.92) 0%,transparent 100%)', zIndex: 10, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
          {fullscreen && !isCaptureModeUI && (
            <Box onClick={() => setFullscreen(false)} sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.625, mr: 1.5, px: 1.25, py: 0.5, borderRadius: '8px', backgroundColor: 'rgba(255,255,255,0.08)', backdropFilter: 'blur(8px)', cursor: 'pointer', color: 'rgba(255,255,255,0.85)', fontSize: '0.8125rem', fontWeight: 600, transition: T, '&:hover': { backgroundColor: 'rgba(255,255,255,0.15)' } }}>
              <ArrowBackRounded sx={{ fontSize: 14 }} /> Back
            </Box>
          )}
          <Box sx={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: targetPos ? '#22c55e' : '#f59e0b', boxShadow: targetPos ? '0 0 6px #22c55e' : '0 0 6px #f59e0b', flexShrink: 0 }} />
          <Typography sx={{ fontSize: '0.875rem', color: 'rgba(255,255,255,0.95)', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {(() => {
              if (targetPos) {
                return activeCapturePinId ? 'Capturing here' : selectedPinId ? 'Selected · ready to capture' : 'Point placed';
              }
              const n = pins.filter(p => p.hasCapture || p.status === 'queued' || p.status === 'uploading' || p.status === 'processing').length;
              if (n > 0) return `${n} capture${n !== 1 ? 's' : ''} · tap a point to add more`;
              if (pointsOnly) return 'Tap a capture point';
              if (onLongPressCapture) return 'Hold to capture';
              return 'Tap to capture';
            })()}
          </Typography>
        </Box>
        {controls}
      </Box>

      {/* Canvas */}
      <Box
        ref={containerRef}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        onMouseLeave={onMouseUp}
        onClick={onCanvasClick}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={(e) => { onTouchEnd(e); onTouchPinPlace(e); }}
        onTouchCancel={onTouchCancel}
        sx={{
          width: '100%', height: '100%', overflow: 'hidden',
          cursor: isDragging ? 'grabbing' : 'crosshair',
          position: 'relative', userSelect: 'none',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          touchAction: 'none',
        }}
      >
        {/* The moving transform goes in an inline style, not sx: sx would mint a new CSS class for every
            distinct offset/scale value during a drag or pinch, which is slow and was part of the jank. */}
        <Box
          ref={moverRef}
          style={{
            // transform and --inv-scale (markers read it to stay a constant on-screen size whatever the zoom) are
            // written directly by paintMover(), so React never re-renders on a gesture and never resets them.
            // (no will-change / translate3d on purpose: they make browsers keep the plan rasterised at its
            // starting size, so a zoomed-in plan would look blurry.)
            // The capture-point size the field engineer chose; markers multiply it into their drawn size.
            ['--pin-scale' as string]: String(pointScale),
          }}
          sx={{
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            maxWidth: '100%', maxHeight: '100%',
          }}
        >
          {imageUrl ? (
            <Box ref={imgWrapRef} style={{ transform: rotation ? `rotate(${rotation}deg)` : undefined }} sx={{ position: 'relative', display: 'inline-block', lineHeight: 0, flexShrink: 0 }}>
              <Box component="img" src={imageUrl} alt="Floor plan" draggable={false}
                sx={{
                  display: 'block',
                  width: 'auto',
                  height: 'auto',
                  // Capture mode: use more of the tablet viewport (was leaving large dark gutters).
                  // Turned a quarter, the picture's width is what stands vertically on screen, so the limits swap.
                  [quarterTurned ? 'maxHeight' : 'maxWidth']: isCaptureModeUI
                    ? { xs: '96vw', sm: '97vw', md: '98vw' }
                    : { xs: '92vw', sm: '94vw' },
                  [quarterTurned ? 'maxWidth' : 'maxHeight']: isCaptureModeUI
                    ? { xs: '56vh', sm: '80vh', md: '84vh' }
                    : { xs: '48vh', sm: '72vh', md: '76vh' },
                }}
              />

              {/* Empty capture points respect visibility; user uploads always stay. */}
              {pins
                .filter(p => {
                  const isUserUpload =
                    p.hasCapture
                    || p.status === 'queued'
                    || p.status === 'uploading'
                    || p.status === 'processing'
                    || p.status === 'failed';
                  return isUserUpload || pinsVisible;
                })
                .map(p => (
                <WorkflowFloorPinMarker
                  key={p.id}
                  pin={p}
                  selected={selectedPinId === p.id}
                  highlighted={highlightId === p.id || (pin != null && Math.hypot(p.x - pin.x, p.y - pin.y) < 0.01)}
                  onPinClick={onPinClick}
                  onPinActivate={onPinActivate}
                  plainDots={plainDots}
                  rotation={rotation}
                />
              ))}

              {/* Green target pin — selected / active / pending free-place */}
              {targetPos && (
                <GreenTargetPin
                  rotation={rotation}
                  x={targetPos.x}
                  y={targetPos.y}
                  label={targetLabel}
                />
              )}
            </Box>
          ) : (
            <Box sx={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 1.5 }}>
              <Box sx={{ width: 64, height: 64, borderRadius: '18px', backgroundColor: 'rgba(255,255,255,0.05)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <LayersRounded sx={{ fontSize: 32, color: 'rgba(255,255,255,0.18)' }} />
              </Box>
              <Typography sx={{ color: 'rgba(255,255,255,0.4)', fontSize: '0.9375rem', fontWeight: 600 }}>No floor plan uploaded yet</Typography>
              <Typography sx={{ color: 'rgba(255,255,255,0.22)', fontSize: '0.8125rem', textAlign: 'center', maxWidth: 260 }}>A floor plan is required to place capture pins.</Typography>
            </Box>
          )}
        </Box>
      </Box>

      {!pin && !highlightPin && !isCaptureModeUI && (
        <Box sx={{ position: 'absolute', bottom: 20, left: '50%', transform: 'translateX(-50%)', px: 2, py: 1, backgroundColor: 'rgba(15, 23, 42, 0.85)', backdropFilter: 'blur(8px)', borderRadius: '24px', boxShadow: '0 4px 12px rgba(0,0,0,0.3)', zIndex: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1, width: 'max-content', maxWidth: '90%' }}>
          <AddLocationAltRounded sx={{ fontSize: 18, color: '#f59e0b' }} />
          <Typography sx={{ fontSize: '0.875rem', color: 'rgba(255,255,255,0.95)', fontWeight: 500, textAlign: 'center' }}>
            {pointsOnly
              ? (pinsVisible ? 'Tap a capture point to select it' : 'Capture points are hidden. Tap the eye icon to show them')
              : onLongPressCapture ? 'Hold anywhere to place a pin and capture' : 'Tap anywhere to drop pin'}
          </Typography>
        </Box>
      )}

      {fullscreen && (
        <Box sx={{ position: 'absolute', bottom: 16, right: 16, px: 1.25, py: 0.5, borderRadius: '8px', backgroundColor: 'rgba(255,255,255,0.07)', backdropFilter: 'blur(8px)', zIndex: 10 }}>
          <Typography sx={{ fontSize: '0.6875rem', color: 'rgba(255,255,255,0.4)', fontWeight: 500, letterSpacing: '0.02em' }}>Press Esc or Back to exit</Typography>
        </Box>
      )}
    </Box>
  );

  if (isCaptureModeUI) {
    return (
      <Box sx={{ width: '100%', height: '100%' }}>
        {viewer}
      </Box>
    );
  }
  if (!fullscreen) {
    return (
      <Box sx={{
        height: { xs: 'clamp(260px, 52vh, 380px)', sm: 'auto' },
        aspectRatio: { xs: 'unset', sm: '16/9' },
      }}>
        {viewer}
      </Box>
    );
  }
  return (
    <Box sx={{ position: 'fixed', inset: 0, zIndex: 1400, backgroundColor: '#0a0c14' }}>
      {viewer}
    </Box>
  );
}

/* ══════════════════════════════════════════════════════════════════════════
   MAIN PAGE
══════════════════════════════════════════════════════════════════════════ */
export default function CaptureWorkflowPage() {
  const user       = useAuthStore(s => s.user);
  const projects   = useWorkflowStore(s => s.projects);
  const towers     = useWorkflowStore(s => s.towers);
  const floors     = useWorkflowStore(s => s.floors);
  const floorPlans = useWorkflowStore(s => s.floorPlans);
  const flats      = useWorkflowStore(s => s.flats);
  const rooms      = useWorkflowStore(s => s.rooms);
  const allPins    = useWorkflowStore(s => s.capturePins);
  const allCaptures = useWorkflowStore(s => s.captures);
  const createRoom         = useWorkflowStore(s => s.createRoom);
  const uploadCapture      = useWorkflowStore(s => s.uploadCapture);
  const createCapturePin   = useWorkflowStore(s => s.createCapturePin);
  // Removes ONE capture (visit). The capture point itself always stays on the plan (see store.deleteCapture).
  const deleteCapture      = useWorkflowStore(s => s.deleteCapture);
  const [viewCaptureId, setViewCaptureId]     = useState<string | null>(null);
  const [deleteCaptureId, setDeleteCaptureId] = useState<string | null>(null);
  // attachCaptureToPin is called from fileUploadQueue.ts now (via getState()),
  // not from this component — the queue may finish an upload long after this
  // page unmounts (offline capture, app restart, later reconnect).
  // Site Engineers must never delete capture points (click / upload only).
  const setFloorPlanPinsVisible = useWorkflowStore(s => s.setFloorPlanPinsVisible);
  const navigate = useNavigate();

  const deviceType  = useDeviceType();
  const isMobile    = usesCameraCapture(deviceType);
  const ownCaptureIds = isFieldEngineer(user) ? ownCaptureIdSet(allCaptures, user) : null;

  // Lazy initializers so a restored location is present on the FIRST render
  // (myTowers/myFloors below already filter correctly) rather than flashing
  // an empty Overview step before an effect could restore it.
  const [step, setStep]               = useState<Step>(() => loadLastCaptureLocation(user?.id)?.step ?? 'project');
  const [selectedProject, setProject] = useState<string>(() => loadLastCaptureLocation(user?.id)?.projectId ?? '');
  const [selectedTower, setTower]     = useState<string>(() => loadLastCaptureLocation(user?.id)?.towerId ?? '');
  const [selectedFloor, setFloor]     = useState<string>(() => loadLastCaptureLocation(user?.id)?.floorId ?? '');
  const [pinPos, setPinPos]           = useState<{ x: number; y: number } | null>(null);
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [activeCapturePinId, setActiveCapturePinId] = useState<string | null>(null);
  const [isCaptureMode, setIsCaptureMode]           = useState(false);
  // Recapture: a session that only adds NEW photos at the floor's existing capture points (nothing is replaced or removed).
  const [recaptureMode, setRecaptureMode]            = useState(false);
  // Recapture: points photographed in this session, in the order they were taken (their pin number 1, 2, 3...).
  const [recapturedIds, setRecapturedIds]            = useState<string[]>([]);

  // Desktop upload state
  const [dragging, setDragging]       = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  // Synchronous re-entry guard — React batches setIsUploading(true), so a rapid
  // second call (double-tap "Use Photo", double file-input fire) could read a
  // stale isUploading===false and create a duplicate capture. The ref flips
  // immediately, before any await, so the second call is rejected at once.
  // (Now only guards the legacy no-floor-plan fallback branch; pin uploads use
  // the per-pin guards below.)
  const uploadingRef = useRef(false);

  /* ── Optimistic pin upload tracking ─────────────────────────────────────
     The numbered pin is created in the store BEFORE the upload starts (it's
     already optimistic + writeQueue-persisted), so it renders immediately.
     These track the background upload per pin:
     - pinStatus:        drives the marker/panel UI ('uploading' | 'failed').
     - uploadingPinsRef: synchronous in-flight set — rejects a double-fire on
                         the same pin before React re-renders.
     - failedFilesRef:   original Files kept for "Retry Upload" after failure.
     - pinPosRef:        synchronous mirror of pinPos — consuming it atomically
                         guarantees one placement can never create two pins.   */
  const [pinStatus, setPinStatus] = useState<Record<string, PinUploadStatus>>({});
  // Remember each point the moment a photo starts going up in recapture mode; leaving recapture clears the list.
  useEffect(() => {
    if (!recaptureMode) {
      setRecapturedIds(prev => (prev.length ? [] : prev));
      return;
    }
    const busyNow = Object.entries(pinStatus)
      .filter(([, s]) => s === 'queued' || s === 'uploading' || s === 'processing')
      .map(([id]) => id);
    if (busyNow.length === 0) return;
    setRecapturedIds(prev => {
      const fresh = busyNow.filter(id => !prev.includes(id));
      return fresh.length ? [...prev, ...fresh] : prev;
    });
  }, [recaptureMode, pinStatus]);
  const uploadingPinsRef = useRef<Set<string>>(new Set());
  const failedFilesRef   = useRef<Map<string, File[]>>(new Map());
  const pinPosRef        = useRef<{ x: number; y: number } | null>(null);
  const [errorToast, setErrorToast] = useState('');

  /** Keep pinPos state and its synchronous ref mirror in lockstep. */
  const setPendingPin = useCallback((pos: { x: number; y: number } | null) => {
    pinPosRef.current = pos;
    setPinPos(pos);
  }, []);

  /** True while this pin has an in-flight, queued-on-device, or failed
      upload — such pins must never be pruned as "empty", or the queued
      file / retry would be orphaned. Also checks the sync pending-upload
      registry: Preferences load is async, so fileUploadStatusForPin alone
      can miss a still-queued pin on cold start and prune it mid-upload. */
  const isPinBusy = (id: string) =>
    uploadingPinsRef.current.has(id) ||
    failedFilesRef.current.has(id) ||
    !!fileUploadStatusForPin(id) ||
    pendingUploadPins().has(id);

  // Mobile camera state
  const [cameraOpen, setCameraOpen]   = useState(false);
  const [cameraSource, setCameraSource] = useState<CameraSource>(() => loadCameraSource());
  // Hidden file input for mobile fallback (capture="environment")
  const mobileInputRef = useRef<HTMLInputElement>(null);

  function toggleCameraSource() {
    setCameraSource(prev => {
      const next = prev === 'insta360' ? 'device' : 'insta360';
      saveCameraSource(next);
      return next;
    });
  }

  // The Insta360 WiFi connection is intentionally kept alive across captures
  // (see CameraCaptureDialog's close-lifecycle comment) so Android's "Connect
  // to device" system picker only appears once per session instead of once
  // per pin. Release it when the engineer actually leaves this page — not
  // sooner — so the underlying NetworkCallback doesn't linger past the
  // workflow it was opened for.
  useEffect(() => {
    return () => { void Insta360Camera.disconnect(); };
  }, []);

  // The camera can drop without anyone touching the tablet (it sleeps, powers off, or goes out of range). Say so
  // plainly instead of letting the next shot fail; the next capture reconnects by itself.
  useEffect(() => {
    if (cameraSource !== 'insta360') return;
    let handle: { remove: () => Promise<void> } | null = null;
    let cancelled = false;
    Insta360Camera.addListener('connectionLost', (event) => {
      console.warn('[insta360] connection lost:', event?.reason, `after ${Math.round((event?.connectedForMs ?? 0) / 1000)} s`);
      setErrorToast('The camera disconnected. Turn it on if it has gone to sleep. It reconnects when you take the next photo.');
    }).then(h => { if (cancelled) void h.remove(); else handle = h; }).catch(() => { /* not running on the tablet */ });
    return () => { cancelled = true; void handle?.remove(); };
  }, [cameraSource]);

  const [toast, setToast] = useState('');

  const assignedIds = new Set(user?.assignedProjectIds ?? []);
  const myProjects  = assignedIds.size
    ? projects.filter(p => assignedIds.has(p.id) && !p.archived)
    : projects.filter(p => !p.archived);

  const myTowers = [...towers.filter(t => t.projectId === selectedProject)]
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  const myFloors = [...getFloorsWithPlanByTower(floors, floorPlans, selectedTower)]
    .sort((a, b) => a.number - b.number);

  // A floor can accumulate more than one floor-plan record: re-uploading a plan
  // adds a new record on the backend (the old one is only dropped from local
  // state), so a freshly-hydrated device — e.g. the same user on mobile — sees
  // duplicates. The plainly-newest record is often NOT the one the existing pins
  // were placed on, which made the capture workflow show an empty plan even
  // though captures exist. Prefer the record that actually owns pins so every
  // pin shows up and new captures stay on the same plan.
  const floorPlansForFloor = floorPlans.filter(
    fp => fp.towerId === selectedTower && fp.floorId === selectedFloor,
  );
  const floorPlan =
    floorPlansForFloor.find(fp => allPins.some(p => p.floorPlanId === fp.id && pinHasOwnCapture(p.captureIds, ownCaptureIds))) ??
    floorPlansForFloor.find(fp => allPins.some(p => p.floorPlanId === fp.id)) ??
    floorPlansForFloor[0] ??
    getFloorPlanByFloor(floorPlans, selectedTower, selectedFloor);

  const floorPins: RenderPin[] = floorPlan
    ? (() => {
        // Pins for the chosen plan, falling back to every pin on this floor
        // (covers pins attached to a sibling/older floor-plan record).
        const byPlan = allPins.filter(p => p.floorPlanId === floorPlan.id);
        const source = byPlan.length > 0 ? byPlan : allPins.filter(p => p.floorId === selectedFloor);
        const mapped = [...source]
          .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
          .map(p => ({
            id: p.id,
            sequenceNumber: p.sequenceNumber,
            x: p.x,
            y: p.y,
            hasCapture: pinHasOwnCapture(p.captureIds, ownCaptureIds),
            status: pinStatus[p.id],
            roomName: p.roomName,
            flatName: p.flatName,
            label: p.label,
            captureIds: ownCaptureIds
              ? p.captureIds.filter(id => ownCaptureIds.has(id))
              : p.captureIds as string[],
          }));

        // Upload order on this floor (1 = first capture / queued upload),
        // including offline-queued pins so orange teardrops get the right #.
        const isPendingUpload = (status?: PinUploadStatus) =>
          status === 'queued' || status === 'uploading' || status === 'processing';
        const captureTime = (captureIds: string[]) => {
          let earliest = Number.POSITIVE_INFINITY;
          for (const cid of captureIds) {
            const c = allCaptures.find(x => x.id === cid);
            if (!c) continue;
            const ms = Date.parse(c.capturedAt || c.uploadedAt || '');
            if (Number.isFinite(ms) && ms < earliest) earliest = ms;
          }
          return earliest;
        };
        const sortKey = (p: typeof mapped[number]) => {
          const fromCapture = captureTime(p.captureIds);
          if (Number.isFinite(fromCapture)) return fromCapture;
          const fromQueue = fileUploadCreatedAtForPin(p.id);
          if (fromQueue != null) return fromQueue;
          // Just marked queued before disk write lands — keep stable order.
          return Number.MAX_SAFE_INTEGER - (1_000_000 - p.sequenceNumber);
        };
        const numbered = mapped
          .filter(p => p.hasCapture || isPendingUpload(p.status))
          .sort((a, b) => {
            const ta = sortKey(a);
            const tb = sortKey(b);
            if (ta !== tb) return ta - tb;
            return a.sequenceNumber - b.sequenceNumber;
          });
        const uploadSeqById = new Map(numbered.map((p, i) => [p.id, i + 1]));

        return mapped.map(({ captureIds: ids, ...p }) => {
          // Recapture: number only this session's photos 1, 2, 3... (floor-wide numbers would mean nothing here).
          const sessionIndex = recaptureMode ? recapturedIds.indexOf(p.id) : -1;
          return {
            ...p,
            visitCount: ids.length,
            recapturedNow: sessionIndex >= 0,
            uploadSequence: sessionIndex >= 0 ? sessionIndex + 1 : uploadSeqById.get(p.id),
          };
        });
      })()
    : [];
  const pinsVisible = floorPlan?.pinsVisible !== false;

  // Validate a RESTORED location once the real project/tower/floor lists
  // have loaded (they're empty on the very first render) — a project/tower
  // deleted or reassigned since the last session must fall back to a plain
  // fresh start, not a broken restored selection stuck on missing data.
  const didValidateRestoredLocation = useRef(false);
  useEffect(() => {
    if (didValidateRestoredLocation.current) return;
    if (!projects.length) return; // wait for real data before judging validity
    didValidateRestoredLocation.current = true;
    if (selectedProject && !myProjects.some(p => p.id === selectedProject)) {
      setStep('project'); setProject(''); setTower(''); setFloor('');
    } else if (selectedTower && !myTowers.some(t => t.id === selectedTower)) {
      setStep('tower'); setTower(''); setFloor('');
    } else if (selectedFloor && !myFloors.some(f => f.id === selectedFloor)) {
      setStep('floor'); setFloor('');
    }
  }, [projects.length, myProjects, myTowers, myFloors, selectedProject, selectedTower, selectedFloor]);

  // Persist the current location on every change so a force-close during
  // capture reopens on the same floor plan instead of the Overview step.
  useEffect(() => {
    saveLastCaptureLocation(user?.id, { step, projectId: selectedProject, towerId: selectedTower, floorId: selectedFloor });
  }, [step, selectedProject, selectedTower, selectedFloor, user?.id]);

  function handlePinClick(pinId: string) {
    setSelectedPinId(prev => (prev === pinId ? null : pinId));
    setPendingPin(null);
  }

  // Double-tap on an existing selected pin → immediate capture
  function handlePinActivate(pinId: string) {
    setActiveCapturePinId(pinId);
    setSelectedPinId(null);
    setPendingPin(null);
    if (isMobile) {
      setCameraOpen(true);
    }
    // Desktop: the upload zone below becomes active, user clicks Browse
  }

  /** Nearest pin on the floor (optionally capped). Prefer labeled Flat · Room points. */
  function findNearestFloorPin(x: number, y: number, maxDistPct?: number): RenderPin | null {
    const pool = hasLabeledLayout ? labeledLayoutPins : floorPins;
    let best: RenderPin | null = null;
    let bestD = maxDistPct ?? Number.POSITIVE_INFINITY;
    for (const p of pool) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d <= bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  const labeledLayoutPins = floorPins.filter(p => p.flatName && p.roomName);
  const hasLabeledLayout = labeledLayoutPins.length > 0;

  /**
   * Plan tap:
   *   - With a labeled admin layout → always map to the nearest labeled point
   *     (free tap anywhere; never create a duplicate pin).
   *   - Without labeled points → free-place a new pin (legacy).
   */
  function handlePlanTap(x: number, y: number) {
    if (!floorPlan || !selectedFloor) return;
    // Recapture only adds photos to points that already exist: a tap on empty space never creates a point.
    if (recaptureMode) {
      const near = findNearestFloorPin(x, y, 2.5);
      if (near) { setSelectedPinId(near.id); setPendingPin(null); setActiveCapturePinId(null); }
      return;
    }
    // Predefined layout: ONLY the marked points are capturable. A tap on empty plan space does nothing (it used to
    // snap to the nearest point and open its capture panel, so a stray tap or a pan could start a capture for a
    // room the engineer never meant). Points are selected through their own marker, see handlePinClick.
    if (hasLabeledLayout) return;
    const nearest = findNearestFloorPin(x, y, 2.5);
    if (nearest) {
      setSelectedPinId(nearest.id);
      setPendingPin(null);
      setActiveCapturePinId(null);
      return;
    }
    const pinId = createCapturePin({
      floorPlanId: floorPlan.id,
      floorId: selectedFloor,
      towerId: selectedTower,
      projectId: selectedProject,
      x,
      y,
    });
    if (!pinsVisible) setFloorPlanPinsVisible(floorPlan.id, true);
    setPendingPin(null);
    setActiveCapturePinId(null);
    setSelectedPinId(pinId);
    const created = useWorkflowStore.getState().capturePins.find(p => p.id === pinId);
    if (created) {
      const loc = created.roomName
        ? `${created.flatName ? `${created.flatName} · ` : ''}${created.roomName}`
        : 'Capture point placed';
      setToast(loc);
    }
  }

  /** Accidental unlabeled free-place taps only — never auto-delete real pins. */
  function pruneAccidentalFreeplacePins(floorId?: string) {
    const fid = floorId || selectedFloor;
    if (!fid) return;
    // Disabled as a silent mass-delete path. Empty freeplace pins with Flat·Room
    // labels were being wiped whenever a manager opened a floor (especially after
    // stitch failures emptied captureIds). Manual cleanup remains in Settings.
    void fid;
  }

  const selectedPinObj = selectedPinId ? allPins.find(p => p.id === selectedPinId) ?? null : null;
  const selectedPinHasCapture = selectedPinObj
    ? pinHasOwnCapture(selectedPinObj.captureIds, ownCaptureIds)
    : false;
  const selectedPinMineIds = selectedPinObj
    ? (ownCaptureIds
        ? selectedPinObj.captureIds.filter(id => ownCaptureIds.has(id))
        : selectedPinObj.captureIds)
    : [];

  const stepIdx = STEPS.findIndex(s => s.key === step);
  const selectedProjectObj = projects.find(p => p.id === selectedProject);
  const selectedTowerObj   = towers.find(t => t.id === selectedTower);
  const selectedFloorObj   = floors.find(f => f.id === selectedFloor);

  const selections: Partial<Record<Step, string>> = {
    project: selectedProjectObj?.name,
    tower:   selectedTowerObj?.name,
    floor:   selectedFloorObj?.label,
  };

  function pruneEmptyPinsOnCurrentFloor() {
    // Intentionally no-op for empty layout / free-place pins: placed points must
    // stay until the user deletes them or attaches a capture. Auto-pruning was
    // wiping predefined labeled points and freshly placed capture points.
    if (!floorPlan) return;
  }

  // Empty pins are kept on purpose (predefined layout + place-then-capture).
  // Do not auto-delete when entering the capture step.

  function jumpToStep(target: Step) {
    const targetIdx = STEPS.findIndex(s => s.key === target);
    if (targetIdx >= stepIdx) return;
    if (step === 'capture') {
      setIsCaptureMode(false);
    }
    setStep(target);
    if (targetIdx <= 0) { setProject(''); setTower(''); setFloor(''); setPendingPin(null); setActiveCapturePinId(null); }
    else if (targetIdx <= 1) { setTower(''); setFloor(''); setPendingPin(null); setActiveCapturePinId(null); }
    else if (targetIdx <= 2) { setFloor(''); setPendingPin(null); setActiveCapturePinId(null); }
  }

  function goBack() {
    const prev = STEPS[stepIdx - 1];
    if (prev) jumpToStep(prev.key);
  }

  /* ── Background upload for one pin (Phase 1: on-device file queue) ──────
     The pin already exists in the store (numbered, rendered, persisted via
     the writeQueue). The captured file is registered with enqueueFileUpload
     (memory-first POST + background disk durability). That keeps captures
     alive across camera-WiFi hangs and app kills: writeQueue flushes rooms/
     pins on reconnect, and the photo bytes upload from RAM or disk on the
     same reconnect flush. fileUploadQueue owns the network upload +
     attachCaptureToPin from here on. Queue status changes (queued →
     uploading → gone/failed) are mirrored by the FILE_QUEUE_CHANGED_EVENT
     listener below. */
  async function runPinUpload(pinId: string, files: File[]) {
    uploadingPinsRef.current.add(pinId);            // synchronous — blocks double-fire
    failedFilesRef.current.delete(pinId);         // fresh capture supersedes a disk-write failure
    setPinStatus(s => ({ ...s, [pinId]: 'queued' }));
    try {
      // Every file goes through the durable queue. Same-session uploads still
      // skip the disk→base64 decode via fileUploadQueue's memoryFiles cache —
      // durability is never traded for that fast path.
      for (const file of files) {
        await enqueueFileUpload(pinId, file);
      }
      failedFilesRef.current.delete(pinId);
    } catch (err) {
      // Only Filesystem.writeFile (disk full, permission revoked) throws here
      // — network failures are handled entirely inside the queue's own flush
      // loop and surface as a 'failed' queue status, not a thrown error.
      const e = err as { message?: string };
      const msg = e?.message || 'Could not save the capture on this device. Please try again.';
      const pinStillExists = useWorkflowStore.getState().capturePins.some(p => p.id === pinId);
      if (pinStillExists) {
        failedFilesRef.current.set(pinId, files);
        setPinStatus(s => ({ ...s, [pinId]: 'failed' }));
        setErrorToast(msg);
      }
    } finally {
      uploadingPinsRef.current.delete(pinId);
    }
  }

  /** Re-send a pin's queued upload — either replays the on-device queue entry
      (network failure) or, if nothing was ever written to disk (a pure
      writeFile failure), re-enqueues the originally-captured files. */
  function retryPinUpload(pinId: string) {
    if (uploadingPinsRef.current.has(pinId)) return;
    if (fileUploadStatusForPin(pinId)) {
      retryFileUpload(pinId);
      return;
    }
    const files = failedFilesRef.current.get(pinId);
    if (files?.length) void runPinUpload(pinId, files);
  }

  /* Mirror fileUploadQueue.ts's per-pin status into pinStatus so the pin
     marker / action panel reflect 'queued' (on-device, awaiting network) and
     clear automatically once the queue finishes uploading — without this
     page having to poll the queue or duplicate its retry/backoff logic.

     Seed from the FULL queue on mount, not just pins already known to this
     page's local state: pinStatus starts empty on every fresh mount, but a
     pin captured in a PREVIOUS app session (before a kill/restart) already
     has a real, persisted queue entry — without this seed, only pins
     captured within the CURRENT page lifetime ever show the queued/
     uploading marker, even though every pin's file is uploading correctly
     (reproduced: after an offline-capture + app-kill + reopen, only the
     newest pin showed the upload spinner; the earlier pins uploaded and
     turned green with no visible progress indicator at all). */
  useEffect(() => {
    let cancelled = false;
    void allQueuedPinStatuses().then(seed => {
      if (cancelled || !Object.keys(seed).length) return;
      setPinStatus(prev => ({ ...seed, ...prev }));
    });

    function syncFromQueue() {
      setPinStatus(prev => {
        // Whole queue in one synchronous read, so a pin that has just GAINED an
        // entry is picked up too. Iterating only `prev` meant this handler could
        // update or remove a status but never add one, so pin state only ever
        // decayed — a pin enqueued after mount could never show a spinner.
        const fromQueue = queuedPinStatuses();
        const next: Record<string, PinUploadStatus> = {};
        let changed = false;
        for (const pinId of new Set([...Object.keys(prev), ...Object.keys(fromQueue)])) {
          const queued = fromQueue[pinId];
          if (queued) {
            next[pinId] = queued;
            if (queued !== prev[pinId]) changed = true;
          } else if (uploadingPinsRef.current.has(pinId)) {
            // enqueueFileUpload is still writing this pin's file to disk — the
            // queue entry (and its status) does not exist yet. "Absent from the
            // queue" must not clear the 'queued' marker for an in-progress save;
            // this event is global and fires on every other pin's queue write.
            if (prev[pinId]) next[pinId] = prev[pinId];
          } else if (prev[pinId] === 'failed' && !failedFilesRef.current.has(pinId)) {
            // Failed queue row was cleared (Capture Again) — drop stale red chrome.
            changed = true;
          } else if (prev[pinId] !== 'failed' || failedFilesRef.current.has(pinId)) {
            // Queue entry is gone (uploaded, or never queued e.g. legacy
            // in-memory retry) — drop the status unless it's a writeFile-
            // level failure being tracked purely via failedFilesRef.
            changed = true;
          } else {
            next[pinId] = prev[pinId];
          }
        }
        return changed ? next : prev;
      });
    }
    window.addEventListener(FILE_QUEUE_CHANGED_EVENT, syncFromQueue);
    return () => {
      cancelled = true;
      window.removeEventListener(FILE_QUEUE_CHANGED_EVENT, syncFromQueue);
    };
  }, []);

  /* The actual attachCaptureToPin call now happens inside fileUploadQueue.ts,
     possibly long after this page queued the file (offline capture, app
     restart, then reconnect) — listen for its success event to show the same
     toast the old inline-upload code used to show synchronously. */
  useEffect(() => {
    function onUploadSucceeded(e: Event) {
      const pinId = (e as CustomEvent<{ pinId: string }>).detail?.pinId;
      if (!pinId) return;
      // Clear stuck Queued/Uploading chrome once this pin has no remaining
      // queue rows (View History can already show while a leftover entry lingered).
      if (!fileUploadStatusForPin(pinId)) {
        setPinStatus(s => {
          if (!(pinId in s)) return s;
          const { [pinId]: _gone, ...rest } = s;
          return rest;
        });
      }
      const pin = useWorkflowStore.getState().capturePins.find(p => p.id === pinId);
      const loc = pin?.roomName
        ? `${pin.flatName ? `${pin.flatName} · ` : ''}${pin.roomName}`
        : 'point';
      setToast(`Capture uploaded for ${loc} · sent for review`);
    }
    window.addEventListener(FILE_UPLOAD_SUCCEEDED_EVENT, onUploadSucceeded);
    return () => window.removeEventListener(FILE_UPLOAD_SUCCEEDED_EVENT, onUploadSucceeded);
  }, []);

  /* ── Core upload pipeline — optimistic pin, background upload ─────────── */
  async function handleCaptureFiles(fileList: FileList | File[] | null) {
    const files = fileList ? Array.from(fileList as FileList) : [];
    if (!files.length || !selectedFloor) return;
    setUploadError('');

    /* Re-capture / upload onto an existing selected or active pin. */
    const targetPinId = activeCapturePinId || selectedPinId;
    if (targetPinId) {
      const pinId = targetPinId;
      if (uploadingPinsRef.current.has(pinId)) {
        // One in-flight save per pin (blocks a double-fire). Say so, instead of silently discarding the photo.
        setErrorToast('The previous photo for this point is still being saved. Please wait a moment, then capture again.');
        return;
      }
      setActiveCapturePinId(null);
      setPendingPin(null);
      void runPinUpload(pinId, files);
      return;
    }

    /* Legacy: pending position without a persisted pin yet. */
    const pos = pinPosRef.current;
    if (floorPlan && pos) {
      pinPosRef.current = null;
      setPendingPin(null);
      const pinId = createCapturePin({
        floorPlanId: floorPlan.id,
        floorId: selectedFloor,
        towerId: selectedTower,
        projectId: selectedProject,
        x: pos.x,
        y: pos.y,
      });
      const created = useWorkflowStore.getState().capturePins.find(p => p.id === pinId);
      if (created?.roomName) {
        setToast(created.roomName
          ? `${created.flatName ? `${created.flatName} · ` : ''}${created.roomName}`
          : 'Capture point ready');
      }
      void runPinUpload(pinId, files);
      return;
    }

    /* Legacy fallback (no floor plan → room-backed capture): unchanged awaited
       flow, still guarded by the original synchronous re-entry ref. */
    if (pos) {
      if (isUploading || uploadingRef.current) return;
      uploadingRef.current = true;
      setIsUploading(true);
      try {
        const result = await uploadCaptureFiles(files);
        const fileCount = result.count || files.length;
        const flat = flats.find(f => f.floorId === selectedFloor);
        const flatId = flat?.id ?? `${selectedFloor}-flat-a`;
        const seq = rooms.filter(r => r.floorId === selectedFloor).length + 1;
        const roomId = createRoom(flatId, `Capture Point ${seq}`, 'custom');
        uploadCapture(roomId, fileCount, result.files);
        setToast('Capture uploaded · sent for review');
        setPendingPin(null);
      } catch (err) {
        const e = err as { message?: string; response?: { data?: { message?: string } } };
        const msg =
          e?.response?.data?.message ||
          e?.message ||
          'Upload failed. Please check your connection and try again.';
        setUploadError(msg);
      } finally {
        setIsUploading(false);
        uploadingRef.current = false;
      }
    }
  }

  /* ── Mobile camera capture ──────────────────────────────────────────── */
  async function handleCameraCapture(file: File) {
    await handleCaptureFiles([file]);
  }

  /* ── Mobile file-input fallback (capture="environment") ─────────────── */
  async function handleMobileFileInput(e: React.ChangeEvent<HTMLInputElement>) {
    if (e.target.files?.length) {
      await handleCaptureFiles(e.target.files);
    }
    e.target.value = '';
  }

  function openMobileCapture() {
    // Try getUserMedia first (CameraCaptureDialog); if not available the input fallback handles it.
    setCameraOpen(true);
  }

  /* ── "Take Picture" button — places pin + opens camera ─────────────── */
  function handleTakePicture(pinObj: NonNullable<typeof selectedPinObj> | null) {
    if (pinObj) {
      setActiveCapturePinId(pinObj.id);
      setSelectedPinId(null);
    }
    setPendingPin(pinPos); // keep pending pin if set
    openMobileCapture();
  }

  const BackBtn = step !== 'project' ? (
    <Box onClick={goBack} sx={{
      display: 'inline-flex', alignItems: 'center', gap: 0.75,
      px: 1.75, py: 0.875, borderRadius: '10px',
      border: `1.5px solid ${P.border}`, cursor: 'pointer',
      fontSize: '0.875rem', fontWeight: 600, color: P.muted,
      transition: T, '&:hover': { borderColor: P.blue, color: P.blue, backgroundColor: P.blueSoft },
    }}>
      <ArrowBackRounded sx={{ fontSize: 16 }} /> Back
    </Box>
  ) : undefined;

  return (
    <Box sx={{ maxWidth: 800, mx: 'auto', pb: 6 }}>

      {/* Back to overview */}
      <Box component={Link} to="/dashboard/engineer" sx={{
        display: 'inline-flex', alignItems: 'center', gap: 0.75, mb: 3,
        px: 1.25, py: 0.625, borderRadius: '8px',
        border: `1.5px solid ${P.border}`, color: P.muted,
        fontSize: '0.8125rem', fontWeight: 600, textDecoration: 'none',
        transition: T, '&:hover': { borderColor: P.blue, color: P.blue, backgroundColor: P.blueSoft },
      }}>
        <ArrowBackRounded sx={{ fontSize: 15 }} /> Overview
      </Box>

      {/* Page heading + Back button */}
      <Box sx={{ mb: 4, display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap' }}>
        <Box>
          <Typography sx={{
            fontFamily: '"Google Sans Flex","Google Sans",Inter,sans-serif',
            fontSize: { xs: '1.75rem', md: '2.25rem' }, fontWeight: 800,
            color: P.strong, letterSpacing: '-0.05em', lineHeight: 1.05, mb: 0.5,
          }}>New Capture</Typography>
          <Typography sx={{ fontSize: '0.9375rem', color: P.muted }}>
            {user?.name?.split(' ')[0] ?? 'Engineer'} · {new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
          </Typography>
        </Box>
        {BackBtn}
      </Box>

      <StepIndicator current={step} selections={selections} onStepClick={jumpToStep} />

      {/* ── PROJECT ─────────────────────────────────────────────────────── */}
      {step === 'project' && (
        <Box>
          <SectionHead title="Select Project" sub="Which site are you visiting today?" />
          {myProjects.length === 0 ? (
            <Box sx={{ py: 8, textAlign: 'center', border: `1.5px dashed ${P.border}`, borderRadius: '18px', backgroundColor: P.white }}>
              <FolderRounded sx={{ fontSize: 44, color: P.subtle, mb: 1.5 }} />
              <Typography sx={{ fontSize: '1rem', fontWeight: 700, color: P.strong }}>No projects assigned</Typography>
              <Typography sx={{ fontSize: '0.875rem', color: P.muted, mt: 0.5 }}>Contact your admin to get assigned.</Typography>
            </Box>
          ) : (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
              {myProjects.map(p => (
                <ProjectCard key={p.id} name={p.name} location={p.location} gradient={p.gradient} accent={p.accent}
                  towers={towers.filter(t => t.projectId === p.id).length}
                  onClick={() => { setProject(p.id); setStep('tower'); }} />
              ))}
            </Box>
          )}
        </Box>
      )}

      {/* ── TOWER ───────────────────────────────────────────────────────── */}
      {step === 'tower' && (
        <Box>
          <ContextBar items={[{ label: 'Project', value: selectedProjectObj?.name }]} />
          <SectionHead title="Select Tower" sub="Which tower are you capturing today?" />
          {myTowers.length === 0 ? (
            <Box sx={{ py: 6, textAlign: 'center', border: `1.5px dashed ${P.border}`, borderRadius: '16px' }}>
              <Typography sx={{ color: P.muted }}>No towers found for this project.</Typography>
            </Box>
          ) : (
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2,1fr)', sm: 'repeat(3,1fr)', md: 'repeat(4,1fr)' }, gap: 1.25 }}>
              {myTowers.map((t, i) => (
                <TowerCard key={t.id} name={t.name} floors={countFloorsWithPlanByTower(floors, floorPlans, t.id)} index={i}
                  onClick={() => { setTower(t.id); setStep('floor'); }} />
              ))}
            </Box>
          )}
        </Box>
      )}

      {/* ── FLOOR ───────────────────────────────────────────────────────── */}
      {step === 'floor' && (
        <Box>
          <ContextBar items={[
            { label: 'Project', value: selectedProjectObj?.name },
            { label: 'Tower',   value: selectedTowerObj?.name },
          ]} />
          <SectionHead title="Select Floor" sub="Which floor are you capturing?" />
          {myFloors.length === 0 ? (
            <Box sx={{ py: 6, textAlign: 'center', border: `1.5px dashed ${P.border}`, borderRadius: '16px' }}>
              <Typography sx={{ color: P.muted }}>No floors with uploaded plans for this tower.</Typography>
            </Box>
          ) : (
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(3,1fr)', sm: 'repeat(4,1fr)', md: 'repeat(5,1fr)' }, gap: 1 }}>
              {myFloors.map(f => (
                <FloorCard key={f.id} label={f.label} number={f.number}
                  onClick={() => {
                    setFloor(f.id);
                    setStep('capture');
                    pruneAccidentalFreeplacePins(f.id);
                    // Say where the person is first; capture mode (or recapture) starts from that screen.
                    setRecaptureMode(false);
                    setIsCaptureMode(false);
                  }} />
              ))}
            </Box>
          )}
        </Box>
      )}

      {/* ── CAPTURE ─────────────────────────────────────────────────────── */}
      {step === 'capture' && (
        <Box>
          <ContextBar items={[
            { label: 'Project', value: selectedProjectObj?.name },
            { label: 'Tower',   value: selectedTowerObj?.name },
            { label: 'Floor',   value: selectedFloorObj?.label },
          ]} />

          {!isCaptureMode ? (
            <FloorReadyPanel
              floorLabel={selectedFloorObj?.label ?? 'this floor'}
              pointsWithCaptures={floorPins.filter(p => p.hasCapture).length}
              onCapture={() => {
                pruneAccidentalFreeplacePins();
                setRecaptureMode(false);
                setIsCaptureMode(true);
              }}
              onRecapture={() => {
                setRecaptureMode(true);
                setSelectedPinId(null);
                setActiveCapturePinId(null);
                setPendingPin(null);
                setIsCaptureMode(true);
              }}
              historyHref={`/floor-plans/${selectedProject}/${selectedTower}/${selectedFloor}?pinsOnly=1&returnTo=${encodeURIComponent('/capture-workflow')}`}
            />
          ) : (
            <Box sx={{ position: 'fixed', inset: 0, zIndex: 1400, backgroundColor: '#0f172a', display: 'flex', flexDirection: 'column' }}>
              {/* Header inside Capture Mode */}
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, px: 2, py: 1.5, background: 'rgba(15,23,42,0.95)', zIndex: 20 }}>
                <Typography sx={{ fontSize: '0.875rem', color: 'rgba(255,255,255,0.7)', fontWeight: 500, minWidth: 0, flex: 1, lineHeight: 1.35 }}>
                  {recaptureMode
                    ? (
                      <>
                        <Box component="span" data-testid="recapture-badge" sx={{ display: 'inline-block', px: 0.875, py: 0.125, mr: 1, borderRadius: '999px', backgroundColor: '#2563eb', color: '#fff', fontSize: '0.6875rem', fontWeight: 800 }}>RECAPTURE</Box>
                        {selectedFloorObj?.label} · tap a point, then add new photos. Previous captures are kept.
                      </>
                    )
                    : (() => {
                      const n = floorPins.filter(p => p.hasCapture || p.status === 'queued' || p.status === 'uploading' || p.status === 'processing').length;
                      return n === 0
                        ? 'No captures yet · long-press a point to capture'
                        : `${n} capture${n !== 1 ? 's' : ''} · long-press a point to capture`;
                    })()}
                </Typography>
                <Box onClick={() => { setIsCaptureMode(false); setRecaptureMode(false); }} sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1.5, py: 0.75, borderRadius: '8px', border: `1.5px solid rgba(255,255,255,0.2)`, color: 'rgba(255,255,255,0.9)', fontSize: '0.8125rem', fontWeight: 600, cursor: 'pointer', flexShrink: 0, transition: T, '&:hover': { backgroundColor: 'rgba(255,255,255,0.1)' } }}>
                  <CloseRounded sx={{ fontSize: 14 }} /> Exit
                </Box>
              </Box>
              
              <Box sx={{ flex: 1, position: 'relative', overflow: 'hidden' }}>

                <Box sx={{ position: 'absolute', inset: 0 }}>
                  <FloorPlanWithPin
                    floorPlan={(floorPlan as unknown) as Record<string, unknown> | null}
                    pin={pinPos}
                    pins={floorPins}
                    pinsVisible={recaptureMode ? true : pinsVisible}
                    plainDots={recaptureMode}
                    selectedPinId={selectedPinId}
                    activeCapturePinId={activeCapturePinId}
                    onTogglePinsVisible={() => {
                      if (!floorPlan || !selectedFloor) return;
                      const next = !pinsVisible;
                      const ids = floorPlans
                        .filter(fp => fp.floorId === selectedFloor)
                        .map(fp => fp.id);
                      (ids.length ? ids : [floorPlan.id]).forEach(id => {
                        setFloorPlanPinsVisible(id, next);
                      });
                    }}
                    onPinPlace={handlePlanTap}
                    onPinClick={handlePinClick}
                    onPinActivate={handlePinActivate}
                    isCaptureModeUI={true}
                    pointsOnly={hasLabeledLayout || recaptureMode}
                    // No hold-on-empty-space capture any more: the camera opens only from a marked point
                    // (tap the point, or hold / double-tap the point itself).
                  />
                </Box>
                {/* Overlaid Controls Container */}
                <Box sx={{ position: 'absolute', bottom: 0, left: 0, right: 0, p: { xs: 2, sm: 3 }, pointerEvents: 'none', display: 'flex', flexDirection: 'column', alignItems: 'center', zIndex: 20, '& > *': { pointerEvents: 'auto', width: '100%', maxWidth: 420, boxShadow: '0 8px 32px rgba(0,0,0,0.25)' } }}>

          {/* Pin action panel */}
          {selectedPinObj && (() => {
            const selStatus = pinStatus[selectedPinObj.id];
            const failKind = selStatus === 'failed' ? fileUploadFailKindForPin(selectedPinObj.id) : undefined;
            const failMessage =
              selStatus === 'failed'
                ? (fileUploadErrorForPin(selectedPinObj.id)
                  || friendlyUploadMessage(undefined, failKind))
                : undefined;
            // The point's most recent capture (if any) drives View Capture / View History / Delete below.
            const latestCaptureId = selectedPinMineIds[selectedPinMineIds.length - 1];
            const captureExists = !!latestCaptureId && allCaptures.some(c => c.id === latestCaptureId);
            const latestCap = captureExists ? allCaptures.find(c => c.id === latestCaptureId) : undefined;
            // Deletable only when finished: a capture still uploading/stitching belongs to the upload queue.
            const canDeleteLatest = !!latestCap && !selStatus
              && !captureAwaitingPanorama(latestCap as Parameters<typeof captureAwaitingPanorama>[0]);

            // One shared look for every button in this panel, so they line up and read as a set.
            const btnBase = {
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 0.75,
              minHeight: 42, px: 1.5, borderRadius: '12px', minWidth: 0, textAlign: 'center',
              fontSize: '0.8125rem', fontWeight: 600, cursor: 'pointer', userSelect: 'none', transition: T,
            } as const;
            const btnPrimary = {
              ...btnBase,
              background: 'linear-gradient(135deg,#2563eb,#1a56db)', color: '#fff',
              boxShadow: '0 3px 10px rgba(37,99,235,0.28)',
              '&:hover': { filter: 'brightness(1.06)' }, '&:active': { transform: 'scale(0.98)' },
            } as const;
            const btnOutline = {
              ...btnBase,
              border: `1.5px solid ${P.border}`, color: P.muted, backgroundColor: P.white,
              '&:hover': { borderColor: P.blue, color: P.blue, backgroundColor: P.blueSoft },
            } as const;
            const btnAccent = {
              ...btnBase,
              border: `1.5px solid ${P.blue}`, color: P.blue, backgroundColor: P.blueSoft,
              '&:hover': { backgroundColor: 'rgba(37,99,235,0.14)' },
            } as const;
            // Quiet text buttons for the secondary row.
            const btnGhost = {
              display: 'inline-flex', alignItems: 'center', gap: 0.625, px: 1, py: 0.75, borderRadius: '8px',
              fontSize: '0.8125rem', fontWeight: 600, cursor: 'pointer', color: P.muted, userSelect: 'none', transition: T,
              '&:hover': { color: P.blue, backgroundColor: P.blueSoft },
            } as const;
            const btnGhostDanger = {
              ...btnGhost, color: '#dc2626',
              '&:hover': { color: '#b91c1c', backgroundColor: '#fef2f2' },
            } as const;
            const FULL_ROW = { gridColumn: '1 / -1' } as const;
            // Layout rule: two buttons share a row; a button with no partner takes the whole row (never a lone half).
            const hasRecoveryButton = selStatus === 'failed' && (failKind === 'upload' || failKind === 'stitch');
            const primaryHasPartner = captureExists || hasRecoveryButton;

            // Take a (new) photo at this point: phone camera on mobile, upload zone on desktop.
            const startCapture = () => {
              if (isMobile) {
                handleTakePicture(selectedPinObj);
              } else {
                setActiveCapturePinId(selectedPinObj.id);
                setPendingPin(null);
                setSelectedPinId(null);
              }
            };
            const captureIcon = isMobile ? <CameraAltRounded sx={{ fontSize: 17 }} /> : <AddAPhotoRounded sx={{ fontSize: 17 }} />;

            return (
            <Box sx={{ mb: 2.5, p: 2, borderRadius: '16px', border: `1.5px solid ${selStatus === 'failed' ? '#fca5a5' : P.border}`, backgroundColor: P.white, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              {/* Header: status dot, title + status line, close */}
              <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.5, minWidth: 0 }}>
                <Box sx={{
                  width: 14, height: 14, borderRadius: '50%', flexShrink: 0, mt: '3px',
                  backgroundColor: selStatus === 'failed' ? '#dc2626' : selectedPinHasCapture ? '#16a34a' : '#2563eb',
                  border: '2px solid #fff',
                  boxShadow: selectedPinHasCapture
                    ? '0 0 0 2px rgba(22,163,74,0.35)'
                    : '0 0 0 2px rgba(37,99,235,0.35)',
                }} />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontSize: '0.9375rem', fontWeight: 700, color: P.strong, lineHeight: 1.3 }}>
                    {selectedPinObj.flatName && selectedPinObj.roomName
                      ? `${selectedPinObj.flatName} · ${selectedPinObj.roomName}`
                      : selectedPinObj.roomName || selectedPinObj.label || `Point ${selectedPinObj.sequenceNumber}`}
                  </Typography>
                  <Typography sx={{ fontSize: '0.75rem', color: selStatus === 'failed' ? '#dc2626' : P.muted, fontWeight: selStatus ? 600 : 400, mt: 0.25 }}>
                    {selStatus === 'uploading'
                      ? 'Uploading capture…'
                      : selStatus === 'processing'
                        ? 'Uploaded — stitching 360° in background'
                        : selStatus === 'queued'
                          ? (fileUploadAwaitingAttach(selectedPinObj.id)
                            ? 'Uploaded — linking to this point…'
                            : isUploadHeld()
                              ? 'Saved on this phone — sends when you tap Upload now'
                              : (typeof navigator !== 'undefined' && navigator.onLine
                                ? 'Saved — uploading…'
                                : 'Saved on device — will upload once online'))
                          : selStatus === 'failed'
                            ? failMessage
                            : selectedPinHasCapture
                              ? (recaptureMode
                                ? `${selectedPinMineIds.length} previous capture${selectedPinMineIds.length === 1 ? '' : 's'} kept · new photos are added to this point`
                                : `Uploaded · #${floorPins.find(p => p.id === selectedPinObj.id)?.uploadSequence ?? '—'}`)
                              : 'No capture yet — tap Upload Capture'}
                  </Typography>
                </Box>
                <Box
                  component="button"
                  type="button"
                  onClick={() => setSelectedPinId(null)}
                  aria-label="Close"
                  title="Close"
                  sx={{
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                    width: 32, height: 32, p: 0, border: 'none', borderRadius: '50%', cursor: 'pointer',
                    backgroundColor: 'transparent', color: P.muted, transition: T,
                    '&:hover': { backgroundColor: P.bg, color: P.strong },
                  }}
                >
                  <CloseRounded sx={{ fontSize: 18 }} />
                </Box>
              </Box>

              {/* Main actions: equal-width buttons in a two-column grid */}
              <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 1 }}>
                {/* Progress / queue state spans the full row so it reads as a status, not a button. */}
                {(selStatus === 'uploading' || selStatus === 'processing') && (
                  <Box sx={{ ...btnOutline, ...FULL_ROW, cursor: 'default', '&:hover': {} }}>
                    <Box sx={{ width: 14, height: 14, borderRadius: '50%', border: `2px solid ${P.blue}`, borderTopColor: 'transparent', animation: 'pinspin 0.8s linear infinite', '@keyframes pinspin': { to: { transform: 'rotate(360deg)' } } }} />
                    {selStatus === 'processing' ? 'Stitching…' : 'Uploading…'}
                  </Box>
                )}
                {selStatus === 'queued' && (
                  <Box sx={{ ...btnOutline, ...FULL_ROW, cursor: 'default', '&:hover': {} }}>
                    <CloudUploadRounded sx={{ fontSize: 17 }} />
                    {fileUploadAwaitingAttach(selectedPinObj.id) ? 'Linking…' : 'Queued'}
                  </Box>
                )}

                {/* Capture / Capture Again. Always offered (also while a photo is uploading, so a new visit can be
                    queued on the same point; the file queue handles one pin sequentially). */}
                <Box
                  onClick={startCapture}
                  sx={{ ...btnPrimary, ...(primaryHasPartner ? {} : FULL_ROW) }}
                >
                  {captureIcon}
                  {recaptureMode
                    ? (isMobile ? 'Take New Photo' : 'Add New Photo')
                    : selStatus === 'failed' || selectedPinHasCapture ? 'Capture Again' : (isMobile ? 'Take Picture' : 'Upload Capture')}
                </Box>

                {/* Failed uploads / stitches: recovery actions beside Capture Again. */}
                {selStatus === 'failed' && failKind === 'upload' && (
                  <Box onClick={() => { retryPinUpload(selectedPinObj.id); }} sx={btnOutline}>
                    <CloudUploadRounded sx={{ fontSize: 17 }} /> Retry Upload
                  </Box>
                )}
                {selStatus === 'failed' && failKind === 'stitch' && (
                  <Box onClick={() => { retryPinUpload(selectedPinObj.id); }} sx={btnOutline}>
                    <CloudUploadRounded sx={{ fontSize: 17 }} /> Retry Stitch
                  </Box>
                )}
                {/* Studio equirect JPEG replaces the failed raw stitch. */}
                {selStatus === 'failed' && failKind === 'stitch' && (
                  <Box component="label" sx={{ ...btnOutline, ...FULL_ROW }}>
                    <AddAPhotoRounded sx={{ fontSize: 17 }} /> Upload Studio JPEG
                    <Box
                      component="input"
                      type="file"
                      accept=".jpg,.jpeg,.png"
                      sx={{ display: 'none' }}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                        const file = e.target.files?.[0];
                        (e.target as HTMLInputElement).value = '';
                        if (!file) return;
                        void (async () => {
                          const jobId = fileUploadStitchJobIdForPin(selectedPinObj.id);
                          await discardFileUpload(selectedPinObj.id);
                          if (jobId) {
                            useWorkflowStore.getState().discardStitchFailedCapture(selectedPinObj.id, jobId);
                          }
                          await enqueueFileUpload(selectedPinObj.id, file);
                        })();
                      }}
                    />
                  </Box>
                )}

                {/* View the point's latest capture right here, in a dialog. */}
                {captureExists && (
                  <Box onClick={() => setViewCaptureId(latestCaptureId)} sx={{ ...btnAccent, ...(hasRecoveryButton ? FULL_ROW : {}) }}>
                    <ImageRounded sx={{ fontSize: 17 }} /> View Capture
                  </Box>
                )}
              </Box>

              {/* Secondary row: history on the left, delete on the right, quieter than the main actions */}
              {captureExists && (
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: canDeleteLatest ? 'space-between' : 'flex-start', pt: 1, borderTop: `1px solid ${P.border}` }}>
                  <Box onClick={() => navigate(`/captures/${latestCaptureId}`)} sx={btnGhost}>
                    <HistoryRounded sx={{ fontSize: 16 }} /> View History
                  </Box>
                  {canDeleteLatest && (
                    <Box
                      onClick={() => setDeleteCaptureId(latestCaptureId)}
                      title="Delete this capture"
                      aria-label="Delete this capture"
                      sx={btnGhostDanger}
                    >
                      <DeleteOutlineRounded sx={{ fontSize: 16 }} /> Delete
                    </Box>
                  )}
                </Box>
              )}
            </Box>
            );
          })()}

          {/* Mobile: "Take Picture" CTA when a pin is placed and no pin is selected —
              a compact button, not a big card, so it doesn't cover the floor plan. */}
          {isMobile && pinPos && !selectedPinObj && (
            <Box sx={{ display: 'flex', justifyContent: 'center', boxShadow: 'none !important' }}>
              <Box
                onClick={() => openMobileCapture()}
                sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, px: 2.5, py: 1.25, borderRadius: '999px', background: `linear-gradient(135deg,${P.blue},${P.blueHover})`, color: '#fff', fontSize: '0.9375rem', fontWeight: 700, cursor: 'pointer', boxShadow: '0 4px 16px rgba(37,99,235,0.35)', transition: T, '&:active': { transform: 'scale(0.97)' } }}
              >
                <CameraAltRounded sx={{ fontSize: 18 }} /> Take Picture
              </Box>
            </Box>
          )}

          {/* Mobile: prompt to place pin first — a small pill, not a card,
              so it never blocks the floor plan the engineer is looking at. */}
          {isMobile && !pinPos && !selectedPinObj && !activeCapturePinId && (
            <Box sx={{ display: 'flex', justifyContent: 'center', boxShadow: 'none !important' }}>
              <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 1, px: 2, py: 1, borderRadius: '999px', backgroundColor: 'rgba(15,23,42,0.85)', backdropFilter: 'blur(8px)' }}>
                <AddLocationAltRounded sx={{ fontSize: 16, color: '#f59e0b', flexShrink: 0 }} />
                <Typography sx={{ fontSize: '0.8125rem', color: 'rgba(255,255,255,0.95)', fontWeight: 500 }}>
                  {recaptureMode
                    ? 'Tap a point, then add a new photo'
                    : cameraSource === 'insta360' ? 'Long-press a point (or the plan) to capture' : 'Long-press a point to capture'}
                </Typography>
              </Box>
            </Box>
          )}

          {/* Mobile: re-capture active (no pin panel shown, camera will open) */}
          {isMobile && activeCapturePinId && !cameraOpen && (
            <Box sx={{ mb: 2.5 }}>
              <Box
                onClick={() => openMobileCapture()}
                sx={{ borderRadius: '16px', p: 3, textAlign: 'center', border: `2px solid ${P.blue}55`, backgroundColor: 'rgba(255,255,255,0.96)', backdropFilter: 'blur(12px)', cursor: 'pointer', transition: T, '&:active': { backgroundColor: P.blueSoft } }}
              >
                <Box sx={{ width: 52, height: 52, borderRadius: '14px', background: `linear-gradient(135deg,${P.blue},${P.blueHover})`, display: 'flex', alignItems: 'center', justifyContent: 'center', mx: 'auto', mb: 1.5, boxShadow: '0 6px 18px rgba(37,99,235,0.3)' }}>
                  <CameraAltRounded sx={{ fontSize: 26, color: P.white }} />
                </Box>
                <Typography sx={{ fontSize: '1rem', fontWeight: 700, color: P.strong, mb: 0.5 }}>
                  {(() => {
                    const p = allPins.find(x => x.id === activeCapturePinId);
                    return p?.roomName
                      ? `Recapture · ${p.flatName ? `${p.flatName} · ` : ''}${p.roomName}`
                      : 'Recapture this point';
                  })()}
                </Typography>
                <Typography sx={{ fontSize: '0.875rem', color: P.muted }}>Tap to open camera</Typography>
              </Box>
            </Box>
          )}

          {/* Desktop upload zone — hidden on mobile/tablet */}
          {!isMobile && (() => {
            const ready = !!(pinPos || activeCapturePinId || selectedPinId);
            const recapPin = activeCapturePinId
              ? allPins.find(p => p.id === activeCapturePinId)
              : selectedPinId
                ? allPins.find(p => p.id === selectedPinId)
                : null;
            return (
              <Box
                onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => { e.preventDefault(); setDragging(false); if (ready && !isUploading) void handleCaptureFiles(e.dataTransfer.files); }}
                sx={{
                  borderRadius: '16px', p: { xs: 2, sm: 2.5 }, textAlign: 'center',
                  border: `2px dashed ${dragging ? P.blue : ready ? P.blue + '55' : P.border}`,
                  backgroundColor: dragging ? P.blueSoft : 'rgba(255,255,255,0.96)',
                  backdropFilter: 'blur(12px)',
                  transition: T, cursor: ready ? 'pointer' : 'default',
                }}
              >
                {ready ? (
                  <>
                    <Box sx={{ width: 44, height: 44, borderRadius: '12px', background: `linear-gradient(135deg,${P.blue},${P.blueHover})`, display: 'flex', alignItems: 'center', justifyContent: 'center', mx: 'auto', mb: 1.25, boxShadow: '0 6px 18px rgba(37,99,235,0.3)' }}>
                      <CloudUploadRounded sx={{ fontSize: 22, color: P.white }} />
                    </Box>
                    <Typography sx={{ fontSize: '0.9375rem', fontWeight: 700, color: P.strong, mb: 0.5 }}>
                      {recapPin
                        ? `Upload capture · ${recapPin.roomName || recapPin.label || 'selected point'}`
                        : 'Upload Capture Image'}
                    </Typography>
                    <Typography sx={{ fontSize: '0.8125rem', color: P.muted, mb: 1 }}>Drag & drop or click to browse</Typography>
                    <Typography sx={{ fontSize: '0.6875rem', color: P.subtle, mb: 2 }}>Supported: .jpg .jpeg .png .dng .insp .insv</Typography>
                    <Box component="label" htmlFor="capture-file-input" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.625, px: 2, py: 0.875, borderRadius: '8px', background: `linear-gradient(135deg,${P.blue},${P.blueHover})`, cursor: isUploading ? 'default' : 'pointer', fontSize: '0.8125rem', fontWeight: 700, color: P.white, boxShadow: '0 4px 14px rgba(37,99,235,0.3)', opacity: isUploading ? 0.7 : 1, '&:hover': { opacity: isUploading ? 0.7 : 0.9 } }}>
                      <PhotoCameraRounded sx={{ fontSize: 16 }} /> {isUploading ? 'Uploading…' : 'Browse & Upload'}
                    </Box>
                    <Box component="input" id="capture-file-input" type="file" multiple accept=".jpg,.jpeg,.png,.dng,.insp,.insv" disabled={isUploading} onChange={(e: React.ChangeEvent<HTMLInputElement>) => { void handleCaptureFiles(e.target.files); (e.target as HTMLInputElement).value = ''; }} sx={{ display: 'none' }} />
                    {uploadError && <Typography sx={{ mt: 1.75, fontSize: '0.8125rem', color: P.red }}>{uploadError}</Typography>}
                  </>
                ) : (
                  <>
                    <Box sx={{ width: 52, height: 52, borderRadius: '14px', backgroundColor: P.bg, border: `1.5px solid ${P.border}`, display: 'flex', alignItems: 'center', justifyContent: 'center', mx: 'auto', mb: 1.5 }}>
                      <AddLocationAltRounded sx={{ fontSize: 26, color: P.subtle }} />
                    </Box>
                    <Typography sx={{ fontSize: '1rem', fontWeight: 700, color: P.strong, mb: 0.5 }}>
                      {floorPins.length > 0 ? 'Select a capture point' : 'Place a capture point first'}
                    </Typography>
                    <Typography sx={{ fontSize: '0.875rem', color: P.muted }}>
                      {hasLabeledLayout
                        ? 'Tap a capture point on the floor plan to capture or recapture it'
                        : floorPins.length > 0
                          ? 'Tap a green pin to recapture, or tap empty floor to place a new point'
                          : 'Tap anywhere on the floor plan above to mark your location'}
                    </Typography>
                  </>
                )}
              </Box>
            );
          })()}
                </Box>
              </Box>
            </Box>
          )}
        </Box>
      )}

      {/* View one capture in place (so the engineer can judge it without leaving the plan) */}
      {(() => {
        const cap = viewCaptureId ? allCaptures.find(c => c.id === viewCaptureId) : undefined;
        const capPin = viewCaptureId ? allPins.find(p => p.captureIds.includes(viewCaptureId)) : undefined;
        const src = cap ? captureViewUrl(cap) : null;
        const when = cap
          ? formatCaptureDateTime((cap as { capturedAt?: string }).capturedAt, cap.uploadedAt)
          : '';
        const queueStatus = capPin ? pinStatus[capPin.id] : undefined;
        // Only a finished capture can be deleted. One that is still stitching/uploading is owned by the upload
        // queue, and removing it here would let the queue re-attach it a moment later.
        const canDelete = !!cap && !queueStatus && !captureAwaitingPanorama(cap as Parameters<typeof captureAwaitingPanorama>[0]);
        return (
          <Dialog
            open={!!cap}
            onClose={() => setViewCaptureId(null)}
            maxWidth="md"
            fullWidth
            // Above the full-screen capture screen (layer 1400) and the camera (1500). At the default modal layer
            // (1300) this dialog opened BEHIND the capture screen, so "View Capture" looked like it did nothing.
            // The delete confirmation is layered above this one (1700).
            sx={{ zIndex: 1600 }}
            slotProps={{ paper: { sx: { borderRadius: '16px', overflow: 'hidden', backgroundColor: '#0f172a' } } }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2, py: 1.25, color: '#fff' }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontSize: '0.9375rem', fontWeight: 700 }} noWrap>
                  {formatPinLocationLabel(capPin, cap?.roomName || 'Capture')}
                </Typography>
                {when && <Typography sx={{ fontSize: '0.75rem', color: 'rgba(255,255,255,0.65)' }}>{when}</Typography>}
              </Box>
              <Box
                component="button"
                type="button"
                onClick={() => setViewCaptureId(null)}
                aria-label="Close"
                title="Close"
                sx={{
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 36, height: 36, p: 0,
                  border: 'none', borderRadius: '10px', cursor: 'pointer', color: '#fff',
                  backgroundColor: 'rgba(255,255,255,0.12)', '&:hover': { backgroundColor: 'rgba(255,255,255,0.22)' },
                }}
              >
                <CloseRounded sx={{ fontSize: 20 }} />
              </Box>
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 220, backgroundColor: '#020617' }}>
              {src ? (
                <Box component="img" src={src} alt="Capture" sx={{ display: 'block', width: '100%', maxHeight: '68vh', objectFit: 'contain' }} />
              ) : (
                <Typography sx={{ color: 'rgba(255,255,255,0.6)', fontSize: '0.875rem', p: 4, textAlign: 'center' }}>
                  This capture has no image yet. It may still be processing.
                </Typography>
              )}
            </Box>
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', justifyContent: 'flex-end', px: 2, py: 1.5 }}>
              {/* Stays on this screen: closing returns to the floor plan exactly as it was (no navigation). */}
              {canDelete && (
                <Box
                  onClick={() => setDeleteCaptureId(viewCaptureId)}
                  sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.625, px: 1.375, py: 0.75, borderRadius: '8px', backgroundColor: '#dc2626', color: '#fff', fontSize: '0.8125rem', fontWeight: 600, cursor: 'pointer', '&:hover': { opacity: 0.9 } }}
                >
                  <DeleteOutlineRounded sx={{ fontSize: 15 }} /> Delete capture
                </Box>
              )}
            </Box>
          </Dialog>
        );
      })()}

      <ConfirmDialog
        open={!!deleteCaptureId}
        destructive
        title="Delete this capture?"
        description={(() => {
          const pin = deleteCaptureId ? allPins.find(p => p.captureIds.includes(deleteCaptureId)) : undefined;
          return `This photo will be removed from ${formatPinLocationLabel(pin, 'this point')}. The capture point stays on the floor plan, so you can capture it again. This cannot be undone.`;
        })()}
        confirmLabel="Delete capture"
        onCancel={() => setDeleteCaptureId(null)}
        onConfirm={() => {
          const id = deleteCaptureId;
          setDeleteCaptureId(null);
          setViewCaptureId(null);
          if (!id) return;
          deleteCapture(id);
          setToast('Capture deleted. You can capture this point again.');
        }}
      />

      {/* Mobile camera dialog (full-screen getUserMedia) */}
      <CameraCaptureDialog
        open={cameraOpen}
        pinLabel={
          (() => {
            const p = activeCapturePinId
              ? allPins.find(x => x.id === activeCapturePinId)
              : null;
            if (p?.roomName) {
              return `${p.flatName ? `${p.flatName} · ` : ''}${p.roomName}`;
            }
            if (pinPos) return 'New capture point';
            return 'Capture';
          })()
        }
        onCapture={handleCameraCapture}
        onClose={() => {
          setCameraOpen(false);
          // If camera was for a new pin but no image taken, clear the pending pin
          // so the user isn't stuck with a pin they can't complete.
        }}
        insta360={cameraSource === 'insta360'}
      />

      {/* Hidden file input for mobile fallback when getUserMedia is blocked */}
      <Box
        ref={mobileInputRef}
        component="input"
        type="file"
        accept="image/*"
        // @ts-ignore — capture is a valid HTML attribute but not in React's typedefs
        capture="environment"
        onChange={handleMobileFileInput}
        sx={{ display: 'none' }}
      />

      {/* Toast */}
      <Snackbar open={!!toast} autoHideDuration={3500} onClose={() => setToast('')} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
        <Alert severity="success" icon={<CheckCircleRounded sx={{ fontSize: 20 }} />} onClose={() => setToast('')} sx={{ borderRadius: '12px', boxShadow: '0 8px 24px rgba(0,0,0,0.16)', fontWeight: 600 }}>
          {toast}
        </Alert>
      </Snackbar>

      {/* Background upload failure — the pin stays on the plan with a failed badge */}
      <Snackbar open={!!errorToast} autoHideDuration={6000} onClose={() => setErrorToast('')} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
        <Alert severity="error" onClose={() => setErrorToast('')} sx={{ borderRadius: '12px', boxShadow: '0 8px 24px rgba(0,0,0,0.16)', fontWeight: 600 }}>
          {errorToast} — tap the red pin to capture again.
        </Alert>
      </Snackbar>
    </Box>
  );
}
