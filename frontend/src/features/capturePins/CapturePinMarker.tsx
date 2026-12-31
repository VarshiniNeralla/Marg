import React from 'react';
import type { WfCapturePin } from '@store/workflowStore';

interface CapturePinMarkerProps {
  pin: WfCapturePin;
  pageW: number;
  pageH: number;
  scale: number;
  /** How far the plan is turned; the point and its label are turned back so they read upright. */
  rotation?: number;
  selected: boolean;
  /** When many pins are on screen, shrink further and hide labels unless selected. */
  dense?: boolean;
  /**
   * Annotation mode: always render as an unlabeled capture point (blue).
   * Hides whether the field engineer has already uploaded to this pin.
   */
  annotationOnly?: boolean;
  /** Capture Pins review: show sequence # on the marker (green uploads). */
  showSequence?: boolean;
  /** Override displayed sequence (e.g. 1..N among captured pins). */
  sequenceNumber?: number;
  /** Single tap — select pin (Edit / Delete). */
  onSelect: (pin: WfCapturePin) => void;
  /**
   * Review filter. 'highlight' = a point the user asked to see (larger, ringed); 'dim' = every other point
   * (faded). Leave undefined for the normal look, so nothing changes unless a filter is switched on.
   */
  focus?: 'highlight' | 'dim';
}

/**
 * Compact capture point on the floor plan.
 * Size stays roughly constant on screen, but shrinks when zoomed out / dense
 * so a full-floor view stays readable.
 */
function CapturePinMarkerImpl({
  pin, pageW, pageH, scale, selected, dense = false, annotationOnly = false,
  showSequence = false, sequenceNumber, focus, rotation = 0,
}: CapturePinMarkerProps) {
  const cx = (pin.x / 100) * pageW;
  const cy = (pin.y / 100) * pageH;
  const hasCapture = !annotationOnly && pin.captureIds.length > 0;
  const emphasis = focus === 'highlight';

  // Zoomed-out views: slightly smaller so dense plans stay readable.
  const zoomT = Math.min(1, Math.max(0, (scale - 0.25) / 1.1));
  const baseR = dense
    ? 3.6 + 1.4 * zoomT   // ~3.6–5.0px
    : 4.2 + 1.6 * zoomT;  // ~4.2–5.8px
  // Sequence badge needs a slightly larger disc so the number stays readable.
  const seqBoost = showSequence ? (dense ? 2.2 : 2.8) : 0;
  const screenR = (selected ? baseR + 1.25 : baseR) + seqBoost + (emphasis ? 1.5 : 0);
  const screenRing = screenR + (dense ? 3 : 3.5);
  const r = screenR / scale;
  const ringR = screenRing / scale;

  const showLabel = !showSequence && (selected || (!dense && scale >= 0.85));
  const labelFs = (dense ? 7 : 8) / scale;
  const seqFs = Math.max(8, Math.min(13, screenR * 1.15)) / scale;
  const seqNum = sequenceNumber ?? pin.sequenceNumber;

  const fill   = hasCapture ? '#16a34a' : '#2563eb';
  const stroke = hasCapture ? '#15803d' : '#1d4ed8';
  // Prefer Flat · Room (same wording as the save dialog) so the on-map label
  // does not look like it "changed" after save when only roomName was shown.
  const flat = (pin.flatName || '').trim();
  const room = (pin.roomName || pin.label || '').trim();
  const roomLabel = flat && room ? `${flat} · ${room}` : (room || flat);

  // Hit target in page units ≈ 28 CSS px — large enough for a finger, but the
  // viewer owns pointer events (no stopPropagation). Stealing pointerdown used
  // to swallow tablet taps: jitter then exceeded the pin's 10px slop AND the
  // viewer never saw the gesture, so neither select nor place ran.
  const hitR = Math.max(r * 2.2, 28 / Math.max(scale, 0.05));

  return (
    <g
      data-capture-pin={pin.id}
      transform={rotation ? `rotate(${-rotation} ${cx} ${cy})` : undefined}
      style={{ cursor: 'pointer', opacity: focus === 'dim' ? 0.2 : 1, transition: 'opacity 160ms' }}
    >
      {/* Invisible hit target — easier taps without making the visible dot huge */}
      <circle
        cx={cx} cy={cy} r={hitR}
        fill="transparent"
        pointerEvents="all"
      />

      {(selected || emphasis) && (
        <circle
          cx={cx} cy={cy} r={ringR}
          fill={`${stroke}${emphasis ? '2a' : '18'}`}
          stroke={stroke}
          strokeOpacity={emphasis ? 0.9 : 0.45}
          strokeWidth={emphasis ? 1.75 : 1}
          vectorEffect="non-scaling-stroke"
        />
      )}

      {/* A plain offset disc stands in for the old CSS drop-shadow filter: a blur filter on every point was
          re-rasterised on each pan/zoom frame, which made big plans flicker and stutter. */}
      <circle cx={cx} cy={cy + 1 / scale} r={r + 0.8 / scale} fill={fill} fillOpacity={0.28} pointerEvents="none" />
      <circle
        cx={cx} cy={cy} r={r}
        fill={fill}
        stroke="#ffffff"
        strokeWidth={1.35}
        vectorEffect="non-scaling-stroke"
      />

      {showSequence ? (
        <text
          x={cx}
          y={cy}
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={seqFs}
          fontWeight={800}
          fill="#ffffff"
          fontFamily="Inter, system-ui, sans-serif"
          style={{ pointerEvents: 'none', userSelect: 'none' }}
        >
          {seqNum}
        </text>
      ) : null}

      {showLabel && roomLabel ? (
        <text
          x={cx}
          y={cy + r + labelFs * 1.15}
          textAnchor="middle"
          dominantBaseline="hanging"
          fontSize={labelFs}
          fontWeight={700}
          fill="#111827"
          fillOpacity={0.88}
          fontFamily="Inter, system-ui, sans-serif"
          style={{ pointerEvents: 'none', userSelect: 'none' }}
        >
          {roomLabel.length > 22 ? `${roomLabel.slice(0, 20)}…` : roomLabel}
        </text>
      ) : null}
    </g>
  );
}

/**
 * Panning only moves the viewport, so a point does not need to redraw unless something it shows changed. `onSelect`
 * is not used by the marker (the viewer handles taps itself) and is a fresh closure on every render, so it is left
 * out of the comparison; including it would defeat the memo.
 */
const CapturePinMarker = React.memo(CapturePinMarkerImpl, (a, b) =>
  a.pin === b.pin && a.pageW === b.pageW && a.pageH === b.pageH && a.scale === b.scale && a.rotation === b.rotation
  && a.selected === b.selected && a.dense === b.dense && a.annotationOnly === b.annotationOnly
  && a.showSequence === b.showSequence && a.sequenceNumber === b.sequenceNumber && a.focus === b.focus);

export default CapturePinMarker;
