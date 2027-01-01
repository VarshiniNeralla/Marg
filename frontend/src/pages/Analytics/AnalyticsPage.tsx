import {
  buildIstWeekBuckets, captureActivity, captureTrend, computeInsights, coverageGaps, fmtNum, fmtPct,
  projectBreakdown, recentCaptures, scopeAnalytics, toMs, tourTrend,
} from '@/utils/analyticsStats';
import { useAnalyticsRecords } from './useAnalyticsRecords';
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert, Box, Button, Grid, IconButton, MenuItem, Select, Tooltip, Typography, type SelectChangeEvent,
} from '@mui/material';
import {
  RateReviewRounded, MapRounded, ArrowBackRounded,
  CameraAltRounded, ViewInArRounded, PlaceRounded, InsightsRounded,
  FolderRounded, RefreshRounded,
} from '@mui/icons-material';
import { colors, motion } from '@theme/tokens';
import { useWorkflowStore } from '@store/workflowStore';
import { useAuthStore, getRoleLandingPath } from '@store/authStore';
import {
  constructionProgressService,
  type FloorSummary,
} from '@/services/constructionProgressService';

// ── Interactive chart primitives ───────────────────────────────────────────────
interface ChartPoint {
  label: string;
  value: number;
  displayValue: string;
}

function TrendLineChart({
  data,
  maxValue,
  height = 168,
  accent,
  onHoverChange,
}: {
  data: ChartPoint[];
  maxValue: number;
  height?: number;
  accent: string;
  onHoverChange?: (point: ChartPoint | null) => void;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const width = 100;
  const padX = 4;
  const padTop = 10;
  const padBottom = 20;
  const plotH = height - padTop - padBottom;
  const step = data.length > 1 ? (width - padX * 2) / (data.length - 1) : 0;
  const safeMax = Math.max(maxValue, 1);

  const points = data.map((d, i) => ({
    x: padX + step * i,
    y: padTop + plotH - (Math.max(0, d.value) / safeMax) * plotH,
    d,
  }));

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
  const areaPath = `${linePath} L ${points[points.length - 1]?.x ?? 0} ${padTop + plotH} L ${points[0]?.x ?? 0} ${padTop + plotH} Z`;
  const gradientId = `trend-fill-${accent.replace('#', '')}`;

  function handleHover(i: number | null) {
    setHovered(i);
    onHoverChange?.(i !== null ? data[i] : null);
  }

  return (
    <Box sx={{ position: 'relative', height, overflow: 'visible' }}>
      {[0.25, 0.5, 0.75, 1].map(pct => (
        <Box
          key={pct}
          sx={{
            position: 'absolute', left: 0, right: 0,
            bottom: padBottom + plotH * pct,
            height: '1px', backgroundColor: colors.borderLight, opacity: 0.55, pointerEvents: 'none',
          }}
        />
      ))}

      <Box
        component="svg"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        sx={{ width: '100%', height, display: 'block', overflow: 'visible' }}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={accent} stopOpacity="0.28" />
            <stop offset="100%" stopColor={accent} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill={`url(#${gradientId})`} stroke="none" />
        <path
          d={linePath}
          fill="none"
          stroke={accent}
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
        {hovered !== null && points[hovered] && (
          <line
            x1={points[hovered].x} x2={points[hovered].x}
            y1={padTop} y2={padTop + plotH}
            stroke={accent} strokeOpacity={0.25} strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
        )}
      </Box>

      {hovered !== null && points[hovered] && (
        <Box
          sx={{
            position: 'absolute',
            left: `${(points[hovered].x / width) * 100}%`,
            top: points[hovered].y,
            width: 8, height: 8, borderRadius: '50%',
            backgroundColor: accent, border: `1.5px solid ${colors.card}`,
            boxShadow: '0 1px 4px rgba(0,0,0,0.2)',
            transform: 'translate(-50%, -50%)', pointerEvents: 'none',
          }}
        />
      )}

      <Box sx={{ position: 'absolute', inset: 0, display: 'flex' }}>
        {data.map((d, i) => (
          <Box
            key={d.label}
            onMouseEnter={() => handleHover(i)}
            onMouseLeave={() => handleHover(null)}
            onFocus={() => handleHover(i)}
            onBlur={() => handleHover(null)}
            tabIndex={0}
            role="img"
            aria-label={`${d.label}: ${d.displayValue}`}
            sx={{ flex: 1, minWidth: 0, position: 'relative', cursor: 'pointer', outline: 'none' }}
          >
            <Typography
              noWrap
              sx={{
                position: 'absolute', bottom: 0, left: '50%', transform: 'translateX(-50%)',
                fontSize: { xs: '0.5rem', sm: '0.625rem' },
                fontWeight: hovered === i ? 700 : 500,
                color: hovered === i ? colors.textStrong : colors.textSubdued,
                visibility: hovered === i || i % 2 === 0 ? 'visible' : 'hidden',
              }}
            >
              {d.label}
            </Typography>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

function Card({ title, subtitle, right, children }: {
  title?: string; subtitle?: string; right?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <Box sx={{
      p: 3, borderRadius: '18px', backgroundColor: colors.card,
      border: `1px solid ${colors.borderLight}`, height: '100%',
      display: 'flex', flexDirection: 'column', overflow: 'visible',
    }}>
      {(title || right) && (
        <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', mb: 2.5, gap: 1 }}>
          <Box sx={{ minWidth: 0 }}>
            {title && (
              <Typography sx={{ fontSize: '1rem', fontWeight: 700, color: colors.textStrong, letterSpacing: '-0.01em' }}>
                {title}
              </Typography>
            )}
            {subtitle && (
              <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted, mt: 0.25 }}>
                {subtitle}
              </Typography>
            )}
          </Box>
          {right}
        </Box>
      )}
      <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }}>{children}</Box>
    </Box>
  );
}

function StatTile({
  icon, label, value, sub, color, bg, to,
}: {
  icon: React.ReactNode; label: string; value: React.ReactNode; sub?: string;
  color: string; bg: string; to?: string;
}) {
  return (
    <Box
      {...(to ? { component: Link, to } : {})}
      sx={{
        borderRadius: '16px', backgroundColor: colors.card, border: `1px solid ${colors.borderLight}`,
        p: 2, overflow: 'hidden', position: 'relative', textDecoration: 'none',
        display: 'flex', flexDirection: { xs: 'row' }, alignItems: 'center', gap: 1.75,
        '@media (min-width: 480px)': { flexDirection: 'column', alignItems: 'flex-start', gap: 1.25, p: 2.25 },
        transition: 'box-shadow 150ms, transform 150ms',
        ...(to ? { cursor: 'pointer', '&:hover': { boxShadow: '0 4px 16px rgba(0,0,0,0.07)', transform: 'translateY(-1px)' } } : {
          '&:hover': { boxShadow: '0 4px 16px rgba(0,0,0,0.07)', transform: 'translateY(-1px)' },
        }),
      }}
    >
      <Box sx={{
        display: 'none', position: 'absolute', top: 0, left: 0, right: 0, height: 3,
        borderRadius: '16px 16px 0 0', backgroundColor: color, opacity: 0.7,
        '@media (min-width: 480px)': { display: 'block' },
      }} />
      <Box sx={{
        width: 36, height: 36, borderRadius: '10px', backgroundColor: bg,
        display: 'flex', alignItems: 'center', justifyContent: 'center', color, flexShrink: 0,
        '& svg': { fontSize: 18 },
      }}>
        {icon}
      </Box>
      <Box sx={{
        flex: 1, display: 'flex', flexDirection: 'row', alignItems: 'center',
        justifyContent: 'space-between', gap: 0, minWidth: 0,
        '@media (min-width: 480px)': {
          flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'flex-start', gap: 0.375, width: '100%',
        },
      }}>
        <Typography noWrap sx={{ fontSize: '0.8125rem', fontWeight: 500, color: colors.textMuted }}>{label}</Typography>
        <Box sx={{ textAlign: 'right', '@media (min-width: 480px)': { textAlign: 'left' } }}>
          <Typography sx={{
            fontSize: '1.25rem', '@media (min-width: 480px)': { fontSize: '1.5rem' },
            fontWeight: 800, color: colors.textStrong, letterSpacing: '-0.03em', lineHeight: 1,
          }}>
            {value}
          </Typography>
          {sub && <Typography sx={{ fontSize: '0.6875rem', color: colors.textMuted, mt: 0.375 }}>{sub}</Typography>}
        </Box>
      </Box>
    </Box>
  );
}
function HorizontalBar({
  label, valueLabel, pct, color, to,
}: {
  label: string; valueLabel: string; pct: number; color: string; to?: string;
}) {
  const width = Math.max(0, Math.min(100, pct));
  return (
    <Box
      {...(to ? { component: Link, to } : {})}
      sx={{
        py: 1.25, textDecoration: 'none', display: 'block',
        borderBottom: `1px solid ${colors.borderLight}`,
        '&:last-child': { borderBottom: 'none' },
        ...(to ? { '&:hover .bar-label': { color: colors.primary } } : {}),
      }}
    >
      <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, mb: 0.75 }}>
        <Typography className="bar-label" noWrap sx={{ fontSize: '0.8125rem', fontWeight: 600, color: colors.textStrong }}>
          {label}
        </Typography>
        <Typography sx={{ fontSize: '0.75rem', fontWeight: 600, color: colors.textMuted, flexShrink: 0 }}>
          {valueLabel}
        </Typography>
      </Box>
      <Box sx={{ height: 8, borderRadius: '999px', backgroundColor: colors.bg, overflow: 'hidden' }}>
        <Box sx={{
          width: `${width}%`, height: '100%', borderRadius: '999px',
          backgroundColor: color, transition: 'width 280ms ease',
        }} />
      </Box>
    </Box>
  );
}

function SectionHeading({ title, help }: { title: string; help?: string }) {
  return (
    <Box sx={{ mt: 4, mb: 1.5 }}>
      <Typography component="h2" sx={{ fontSize: '1.0625rem', fontWeight: 800, color: colors.textStrong, letterSpacing: '-0.02em' }}>
        {title}
      </Typography>
      {help && <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted }}>{help}</Typography>}
    </Box>
  );
}

function EmptyNote({ title, body }: { title: string; body?: string }) {
  return (
    <Box sx={{ py: 2.5, textAlign: 'center' }}>
      <Typography sx={{ fontSize: '0.875rem', fontWeight: 600, color: colors.textStrong, mb: 0.5 }}>{title}</Typography>
      {body && <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted }}>{body}</Typography>}
    </Box>
  );
}

const progressColor = (pct: number) => (pct >= 80 ? '#16a34a' : pct >= 40 ? '#d97706' : '#2563eb');

function formatAsOf(ms: number): string {
  return `${new Intl.DateTimeFormat('en-IN', {
    day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata',
  }).format(new Date(ms))} IST`;
}

export default function AnalyticsPage() {
  const user = useAuthStore(s => s.user);
  const overviewPath = getRoleLandingPath(user?.role);

  const projects = useWorkflowStore(s => s.projects);
  const towers = useWorkflowStore(s => s.towers);
  const floors = useWorkflowStore(s => s.floors);
  const tours = useWorkflowStore(s => s.tours);
  const snapshotStatus = useWorkflowStore(s => s.apiSnapshotStatus);
  const workspaceError = useWorkflowStore(s => s.apiSnapshotError);
  const retryApiSnapshot = useWorkflowStore(s => s.retryApiSnapshot);
  const counted = useAnalyticsRecords();
  const { floorPlans, captures, pins } = counted;
  const snapshotError = workspaceError || counted.error;
  const storeLoading = snapshotStatus === 'loading' || snapshotStatus === 'idle' || counted.loading;

  const [projectId, setProjectId] = useState('all');
  const [progressFloors, setProgressFloors] = useState<FloorSummary[]>([]);
  const [progressLoading, setProgressLoading] = useState(true);
  const [progressError, setProgressError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [asOf, setAsOf] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    setProgressLoading(true);
    setProgressError(false);
    constructionProgressService.listFloors()
      .then(list => { if (!cancelled) { setProgressFloors(list); setAsOf(Date.now()); } })
      .catch(() => { if (!cancelled) { setProgressFloors([]); setProgressError(true); } })
      .finally(() => { if (!cancelled) setProgressLoading(false); });
    return () => { cancelled = true; };
  }, [reloadKey]);

  const liveProjects = useMemo(() => projects.filter(p => !p.archived), [projects]);
  const activeProjects = useMemo(() => liveProjects.filter(p => p.status === 'active'), [liveProjects]);

  const scoped = useMemo(() => scopeAnalytics({
    projectId, projects, towers, floors, floorPlans, captures, tours, pins, progress: progressFloors,
  }), [projectId, projects, towers, floors, floorPlans, captures, tours, pins, progressFloors]);

  const insights = useMemo(() => computeInsights(scoped), [scoped]);
  const gaps = useMemo(() => coverageGaps(scoped), [scoped]);
  const breakdown = useMemo(() => projectBreakdown(scoped), [scoped]);
  const recent = useMemo(() => recentCaptures(scoped.captures, 6), [scoped.captures]);
  const activity = useMemo(() => captureActivity(scoped.captures, Date.now()), [scoped.captures, asOf]); // eslint-disable-line react-hooks/exhaustive-deps

  const weeks = useMemo(() => buildIstWeekBuckets(Date.now(), 8), [asOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const captureSeries = useMemo(() => {
    const counts = captureTrend(scoped, weeks);
    return weeks.map((w, i) => ({ label: w.label, value: counts[i], displayValue: fmtNum(counts[i]) }));
  }, [scoped, weeks]);
  const tourSeries = useMemo(() => {
    const counts = tourTrend(scoped, weeks);
    return weeks.map((w, i) => ({ label: w.label, value: counts[i], displayValue: fmtNum(counts[i]) }));
  }, [scoped, weeks]);

  const progressLeaders = useMemo(() => [...scoped.progress]
    .filter(f => f.analyzed && f.overallProgressPct != null)
    .sort((a, b) => (b.overallProgressPct ?? 0) - (a.overallProgressPct ?? 0))
    .slice(0, 6), [scoped.progress]);

  const [captureHover, setCaptureHover] = useState<ChartPoint | null>(null);
  const [tourHover, setTourHover] = useState<ChartPoint | null>(null);
  const maxCapture = Math.max(...captureSeries.map(d => d.value), 1);
  const maxTour = Math.max(...tourSeries.map(d => d.value), 1);
  const weekRange = `${weeks[0].label} to ${weeks[weeks.length - 1].label} (weeks start Monday, IST)`;

  const KPIs = [
    {
      key: 'pending', icon: <RateReviewRounded />, label: 'Captures to Review',
      value: fmtNum(insights.pendingCaptures), sub: 'waiting for a manager',
      help: 'Captures whose status is "review". Rejected and still-uploading captures are not included.',
      color: '#d97706', bg: 'rgba(217,119,6,0.08)', to: '/captures',
    },
    {
      key: 'tours', icon: <ViewInArRounded />, label: 'Published Tours',
      value: fmtNum(insights.publishedTours),
      sub: insights.tourSignOffBacklog > 0
        ? `${fmtNum(insights.tourSignOffBacklog)} awaiting sign-off${insights.draftTours ? ` · ${fmtNum(insights.draftTours)} not published` : ''}`
        : `all signed off${insights.draftTours ? ` · ${fmtNum(insights.draftTours)} not published` : ''}`,
      help: 'Walkthrough tours that are live. "Not published" tours (draft, processing or in review) are not counted in the number.',
      color: '#2563eb', bg: 'rgba(37,99,235,0.08)', to: '/tours',
    },
    {
      key: 'pins', icon: <PlaceRounded />, label: 'Capture Points Done',
      value: fmtPct(insights.pinsTotal ? insights.pinCoverage : null),
      sub: insights.pinsTotal ? `${fmtNum(insights.pinsWithCapture)} of ${fmtNum(insights.pinsTotal)} points have a capture` : 'no capture points yet',
      help: 'Capture points (numbered pins on floor plans) that have at least one capture, out of all points.',
      color: '#16a34a', bg: 'rgba(22,163,74,0.08)', to: '/floor-plans',
    },
    {
      key: 'plans', icon: <MapRounded />, label: 'Floors With a Plan',
      value: fmtPct(insights.floorsTotal ? insights.floorPlanCoverage : null),
      sub: `${fmtNum(insights.floorsMapped)} of ${fmtNum(insights.floorsTotal)} floors have a floor plan`,
      help: 'Floors that have a floor plan uploaded. Floors without one cannot get capture points.',
      color: '#7c3aed', bg: 'rgba(124,58,237,0.08)', to: '/floor-plans',
    },
    {
      key: 'projects', icon: <FolderRounded />, label: projectId === 'all' ? 'Active Projects' : 'Project',
      value: projectId === 'all' ? fmtNum(activeProjects.length) : (scoped.projects[0]?.status === 'active' ? 'Active' : (scoped.projects[0]?.status ?? '—')),
      sub: `${fmtNum(insights.captureTotal)} captures · ${fmtNum(activity.last7Days)} in the last 7 days`,
      help: 'Projects that are active and not in the recycle bin. Captures are counted for the projects in view.',
      color: '#0891b2', bg: 'rgba(8,145,178,0.08)', to: '/projects',
    },
    {
      key: 'progress', icon: <InsightsRounded />, label: 'Site Progress',
      value: progressLoading ? '…' : progressError ? '—' : fmtPct(insights.avgProgress),
      sub: progressLoading ? 'loading floors…'
        : progressError ? 'could not load progress'
          : insights.analyzedFloors
            ? `average of ${fmtNum(insights.analyzedFloors)} analysed floors (latest report each)`
            : 'no floor analysed yet',
      help: 'Average finishing completion across floors, using each floor\'s latest analysis. Same figures as the Construction Progress page; floors never analysed are not counted.',
      color: '#c2410c', bg: 'rgba(194,65,12,0.08)', to: '/construction-progress',
    },
  ];

  const noData = !storeLoading && scoped.projects.length === 0;

  return (
    <Box sx={{
      maxWidth: 1080, mx: 'auto', p: 1,
      animation: `fadeIn ${motion.durationNormal} ${motion.easeOut}`,
      '@keyframes fadeIn': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'translateY(0)' } },
    }}>
      <Box sx={{ mb: { xs: 2.5, md: 3 } }}>
        <Box component={Link} to={overviewPath} sx={{
          display: 'inline-flex', alignItems: 'center', gap: 0.75, mb: 3,
          px: 1.25, py: 0.625, borderRadius: '8px',
          border: `1.5px solid ${colors.borderLight}`, color: colors.textMuted,
          fontSize: '0.8125rem', fontWeight: 600, textDecoration: 'none',
          transition: `all ${motion.durationFast} ${motion.easeOut}`,
          '&:hover': { borderColor: colors.primary, color: colors.primary, backgroundColor: colors.primarySoft },
        }}>
          <ArrowBackRounded sx={{ fontSize: 15 }} /> Overview
        </Box>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 2 }}>
          <Box sx={{ minWidth: 0 }}>
            <Typography component="h1" sx={{
              fontFamily: '"Google Sans Flex","Google Sans",Inter,sans-serif',
              fontSize: { xs: '1.75rem', md: '2.25rem' }, fontWeight: 800,
              color: colors.textStrong, letterSpacing: '-0.05em', lineHeight: 1.05, mb: 0.5,
            }}>
              Dashboard Analytics
            </Typography>
            <Typography sx={{ fontSize: '0.9375rem', color: colors.textMuted }}>
              Reviews, capture coverage, tours and finishing progress, for projects that are not in the recycle bin.
            </Typography>
            <Typography sx={{ fontSize: '0.75rem', color: colors.textSubdued, mt: 0.5 }}>
              As of {formatAsOf(asOf)} · times shown in IST
            </Typography>
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Select
              size="small"
              value={projectId}
              onChange={(e: SelectChangeEvent) => setProjectId(e.target.value)}
              inputProps={{ 'aria-label': 'Project filter' }}
              sx={{ minWidth: 180, borderRadius: '10px', backgroundColor: colors.card, fontSize: '0.8125rem', fontWeight: 600 }}
            >
              <MenuItem value="all">All projects</MenuItem>
              {liveProjects.map(p => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
            </Select>
            <Tooltip title="Reload progress figures">
              <IconButton
                aria-label="Refresh analytics"
                onClick={() => { setReloadKey(k => k + 1); counted.reload(); retryApiSnapshot(); }}
                sx={{ border: `1.5px solid ${colors.borderLight}`, borderRadius: '10px', backgroundColor: colors.card }}
              >
                <RefreshRounded sx={{ fontSize: 18 }} />
              </IconButton>
            </Tooltip>
          </Box>
        </Box>
      </Box>

      {snapshotError && (
        <Alert severity="error" sx={{ mb: 2, borderRadius: '12px' }}
          action={<Button color="inherit" size="small" onClick={() => { if (workspaceError) retryApiSnapshot(); else counted.reload(); }} sx={{ textTransform: 'none', fontWeight: 600 }}>Retry</Button>}>
          Could not load the latest workspace data, so some numbers below may be out of date or empty. {snapshotError}
        </Alert>
      )}
      {progressError && (
        <Alert severity="warning" sx={{ mb: 2, borderRadius: '12px' }}
          action={<Button color="inherit" size="small" onClick={() => setReloadKey(k => k + 1)} sx={{ textTransform: 'none', fontWeight: 600 }}>Retry</Button>}>
          Could not load construction progress. Progress figures are hidden until it loads.
        </Alert>
      )}

      {storeLoading && (
        <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted, mb: 1.5 }}>Loading workspace data…</Typography>
      )}
      {noData ? (
        <Card><EmptyNote title="No projects to analyse yet" body="Create a project and add floor plans and captures to see analytics here." /></Card>
      ) : (<>
        <SectionHeading title="At a glance" help="Counts for the projects in view. Hover a tile for exactly what it counts." />
        <Box sx={{
          display: 'grid', gridTemplateColumns: { xs: '1fr' }, gap: { xs: 1.25, md: 1.5 }, mb: 1,
          '@media (min-width: 480px)': { gridTemplateColumns: 'repeat(2, 1fr)' },
          '@media (min-width: 900px)': { gridTemplateColumns: 'repeat(3, 1fr)' },
        }}>
          {KPIs.map(({ key, help, ...k }) => (
            <Tooltip key={key} title={help} placement="top" arrow enterDelay={300}>
              <Box sx={{ minWidth: 0 }}><StatTile {...k} /></Box>
            </Tooltip>
          ))}
        </Box>

        <SectionHeading title="Capture activity" help={`Photos captured per week. ${weekRange}`} />
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mb: 1.5 }}>
          {[
            { label: 'Today', value: activity.today },
            { label: 'This week', value: activity.thisWeek },
            { label: 'Last 7 days', value: activity.last7Days },
          ].map(x => (
            <Box key={x.label} sx={{ px: 1.5, py: 0.75, borderRadius: '10px', border: `1px solid ${colors.borderLight}`, backgroundColor: colors.card }}>
              <Typography component="span" sx={{ fontSize: '0.8125rem', color: colors.textMuted }}>{x.label}: </Typography>
              <Typography component="span" sx={{ fontSize: '0.875rem', fontWeight: 800, color: colors.textStrong }}>{fmtNum(x.value)}</Typography>
            </Box>
          ))}
        </Box>
        <Grid container spacing={2.5} sx={{ mb: 1 }}>
          <Grid size={{ xs: 12, md: 7 }}>
            <Card
              title="Captures per week"
              subtitle={captureHover ? `Week of ${captureHover.label}` : 'Last 8 weeks'}
              right={
                <Typography sx={{ fontSize: '1.25rem', fontWeight: 800, color: '#16a34a', letterSpacing: '-0.03em' }}>
                  {captureHover ? captureHover.displayValue : fmtNum(insights.captureTotal)}
                  {!captureHover && (
                    <Typography component="span" sx={{ fontSize: '0.8125rem', fontWeight: 600, color: colors.textMuted, ml: 0.5 }}>
                      all time
                    </Typography>
                  )}
                </Typography>
              }
            >
              {insights.captureTotal === 0
                ? <EmptyNote title="No captures yet" body="Captures uploaded from site will appear here." />
                : <TrendLineChart data={captureSeries} maxValue={maxCapture} height={168} accent="#16a34a" onHoverChange={setCaptureHover} />}
            </Card>
          </Grid>
          <Grid size={{ xs: 12, md: 5 }}>
            <Card
              title="Published tours per week"
              subtitle={tourHover ? `Week of ${tourHover.label}` : 'By the week of the tour\'s capture (last 8 weeks)'}
              right={
                <Typography sx={{ fontSize: '1.25rem', fontWeight: 800, color: colors.primary, letterSpacing: '-0.03em' }}>
                  {tourHover ? tourHover.displayValue : fmtNum(insights.publishedTours)}
                </Typography>
              }
            >
              {insights.publishedTours === 0
                ? <EmptyNote title="No published tours yet" body="Tours appear here once they are published." />
                : <TrendLineChart data={tourSeries} maxValue={maxTour} height={168} accent={colors.primary} onHoverChange={setTourHover} />}
            </Card>
          </Grid>
        </Grid>

        <SectionHeading
          title="Coverage by project and tower"
          help="Coverage = average over every floor of the share of its capture points that have a capture. A floor with no plan or no points counts as 0%."
        />
        <Card
          right={<Box component={Link} to="/projects" sx={{ fontSize: '0.75rem', fontWeight: 700, color: colors.primary, textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}>View projects</Box>}
        >
          {breakdown.length === 0 ? (
            <EmptyNote title="No projects in this view" />
          ) : (
            <Box>
              {breakdown.map(row => (
                <Box key={row.id} sx={{ mb: 1.5 }}>
                  <HorizontalBar
                    label={row.name}
                    valueLabel={`${row.coverage}% · ${fmtNum(row.floorsCaptured)}/${fmtNum(row.floors)} floors captured · ${fmtNum(row.captures)} captures · ${fmtNum(row.tours)} published tours`}
                    pct={row.coverage}
                    color="#2563eb"
                    to={`/projects/${row.id}`}
                  />
                  {row.towers.map(t => (
                    <Box key={t.towerId} sx={{ pl: 2 }}>
                      <HorizontalBar
                        label={t.name}
                        valueLabel={`${t.coverage}% · ${fmtNum(t.floorsCaptured)}/${fmtNum(t.floors)} floors captured · ${fmtNum(t.floorsMapped)} with plan${t.analyzedFloors ? ` · progress ${fmtPct(t.avgProgress)}` : ''}`}
                        pct={t.coverage}
                        color="#60a5fa"
                      />
                    </Box>
                  ))}
                </Box>
              ))}
            </Box>
          )}
        </Card>

        <SectionHeading title="Gaps to close" help="Floors that still need work, so nothing is missed." />
        <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, 1fr)' } }}>
          {[
            { label: 'Floors without a floor plan', value: gaps.floorsWithoutPlan, to: '/floor-plans' },
            { label: 'Floors with a plan but nothing captured', value: gaps.floorsWithPlanNoCapture, to: '/floor-plans' },
            { label: 'Floors captured but not analysed', value: gaps.floorsCapturedNotAnalysed, to: '/construction-progress' },
          ].map(g => (
            <Box key={g.label} component={Link} to={g.to} sx={{
              p: 2, borderRadius: '14px', border: `1px solid ${colors.borderLight}`, backgroundColor: colors.card,
              textDecoration: 'none', '&:hover': { borderColor: colors.primary },
            }}>
              <Typography sx={{ fontSize: '1.5rem', fontWeight: 800, color: g.value > 0 ? '#d97706' : '#16a34a', lineHeight: 1 }}>
                {progressLoading && g.to === '/construction-progress' ? '…' : fmtNum(g.value)}
              </Typography>
              <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted, mt: 0.5 }}>{g.label}</Typography>
            </Box>
          ))}
        </Box>

        <SectionHeading
          title="Construction progress"
          help="Latest analysis of each floor (same figures as the Construction Progress page). Gypsum and Punning are one activity; False Ceiling is not applicable and not counted."
        />
        <Card
          title="Most complete floors"
          subtitle={progressLoading
            ? 'Loading floor finishing analysis…'
            : `${fmtNum(insights.analyzedFloors)} of ${fmtNum(insights.capturedFloors)} floors with captures analysed${insights.avgProgress != null ? ` · average ${insights.avgProgress}% complete` : ''}`}
          right={<Box component={Link} to="/construction-progress" sx={{ fontSize: '0.75rem', fontWeight: 700, color: colors.primary, textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}>Open progress</Box>}
        >
          {progressLoading ? (
            <Typography sx={{ fontSize: '0.875rem', color: colors.textMuted, py: 2 }}>Loading…</Typography>
          ) : progressError ? (
            <EmptyNote title="Progress could not be loaded" body="Use the retry button above." />
          ) : progressLeaders.length === 0 ? (
            <EmptyNote title="No floors analysed yet" body="Run AI progress analysis on a floor to see finishing completion here." />
          ) : (
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: { xs: 0, sm: 3 } }}>
              {progressLeaders.map(floor => (
                <HorizontalBar
                  key={floor.floorId}
                  label={`${floor.projectName} · ${floor.towerName} · ${floor.floorName}`}
                  valueLabel={fmtPct(floor.overallProgressPct)}
                  pct={floor.overallProgressPct ?? 0}
                  color={progressColor(floor.overallProgressPct ?? 0)}
                  to={`/construction-progress/${floor.floorId}`}
                />
              ))}
            </Box>
          )}
        </Card>

        <SectionHeading title="Recent captures" help="The newest captures in view." />
        <Card>
          {recent.length === 0 ? (
            <EmptyNote title="No captures yet" />
          ) : recent.map(c => {
            const ms = toMs(c.capturedAt || c.uploadedAt);
            return (
              <Box key={c.id} sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, py: 1, borderBottom: `1px solid ${colors.borderLight}`, '&:last-child': { borderBottom: 'none' } }}>
                <Typography noWrap sx={{ fontSize: '0.8125rem', fontWeight: 600, color: colors.textStrong }}>
                  {[c.projectName, c.towerName, c.floorLabel, c.roomName].filter(Boolean).join(' · ')}
                </Typography>
                <Typography sx={{ fontSize: '0.75rem', color: colors.textMuted, flexShrink: 0 }}>
                  {ms !== null ? formatAsOf(ms) : '—'}
                </Typography>
              </Box>
            );
          })}
        </Card>
      </>)}

      <Box sx={{ mt: 3, display: 'flex', flexWrap: 'wrap', gap: 1.25 }}>
        {[
          { label: 'Review captures', to: '/captures', icon: <CameraAltRounded sx={{ fontSize: 15 }} /> },
          { label: 'Publish tours', to: '/tours', icon: <ViewInArRounded sx={{ fontSize: 15 }} /> },
          { label: 'Floor plans', to: '/floor-plans', icon: <MapRounded sx={{ fontSize: 15 }} /> },
          { label: 'Construction progress', to: '/construction-progress', icon: <InsightsRounded sx={{ fontSize: 15 }} /> },
        ].map(link => (
          <Box
            key={link.to}
            component={Link}
            to={link.to}
            sx={{
              display: 'inline-flex', alignItems: 'center', gap: 0.75,
              px: 1.5, py: 0.875, borderRadius: '10px',
              border: `1.5px solid ${colors.borderLight}`, backgroundColor: colors.card,
              color: colors.textStrong, fontSize: '0.8125rem', fontWeight: 600, textDecoration: 'none',
              '&:hover': { borderColor: colors.primary, color: colors.primary, backgroundColor: colors.primarySoft },
            }}
          >
            {link.icon} {link.label}
          </Box>
        ))}
      </Box>
    </Box>
  );
}
