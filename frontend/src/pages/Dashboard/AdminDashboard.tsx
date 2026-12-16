import React, { useEffect, useState } from 'react';
import { Box, Typography, Grid } from '@mui/material';
import {
  FolderRounded, PeopleRounded, CameraAltRounded,
  ViewInArRounded, AddRounded, MapRounded, BarChartRounded,
} from '@mui/icons-material';
import { Link } from 'react-router-dom';
import { colors, motion } from '@theme/tokens';
import { useAuthStore } from '@store/authStore';
import { useWorkflowStore } from '@store/workflowStore';
import { computeDashboardStats } from '@store/workflowSelectors';
import DashboardHero from '@shared/components/DashboardHero/DashboardHero';
import { userService } from '@services/userService';
import CapturedFloorsPanel from './CapturedFloorsPanel';

function StatCard({ label, value, sub, color, icon, to }: { label: string; value: string; sub: string; color: string; icon: React.ReactNode; to?: string }) {
  return (
    <Box
      {...(to ? { component: Link, to } : {})}
      sx={{
        position: 'relative', overflow: 'hidden', minWidth: 0, height: '100%',
        p: { xs: 1.5, sm: 1.75 }, borderRadius: '14px',
        border: `1px solid ${colors.borderLight}`,
        backgroundColor: colors.card,
        textDecoration: 'none', display: 'flex', flexDirection: 'column',
        transition: `box-shadow 150ms, transform 150ms`,
        ...(to && { cursor: 'pointer', '&:hover': { transform: 'translateY(-1px)', boxShadow: '0 4px 16px rgba(0,0,0,0.07)' } }),
      }}
    >
      <Box sx={{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, borderRadius: '14px 14px 0 0', backgroundColor: color, opacity: 0.7 }} />
      <Box sx={{
        width: { xs: 30, sm: 32 }, height: { xs: 30, sm: 32 }, borderRadius: '9px',
        backgroundColor: color + '18', color,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        mb: { xs: 1, sm: 1.125 }, flexShrink: 0,
        '& svg': { fontSize: { xs: 16, sm: 17 } },
      }}>
        {icon}
      </Box>
      <Typography noWrap sx={{ fontSize: { xs: '0.6875rem', sm: '0.75rem' }, fontWeight: 600, color: colors.textMuted, mb: 0.25 }}>
        {label}
      </Typography>
      <Typography sx={{
        fontSize: { xs: '1.125rem', sm: '1.375rem' }, fontWeight: 800,
        color: colors.textStrong, lineHeight: 1, letterSpacing: '-0.03em',
      }}>
        {value}
      </Typography>
      <Typography noWrap sx={{ fontSize: '0.6875rem', color: colors.textMuted, mt: 0.375 }}>
        {sub}
      </Typography>
    </Box>
  );
}

function ActionCard({ label, desc, path, color, icon }: { label: string; desc: string; path: string; color: string; icon: React.ReactNode }) {
  return (
    <Box component={Link} to={path} sx={{ p: 2.5, borderRadius: '14px', border: `1px solid ${colors.border}`, backgroundColor: colors.card, textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 2, transition: `all ${motion.durationFast}`, '&:hover': { borderColor: color + '55', transform: 'translateY(-2px)', boxShadow: '0 8px 24px rgba(15,23,42,0.07)' } }}>
      <Box sx={{ width: 38, height: 38, borderRadius: '10px', backgroundColor: color + '12', color, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, '& svg': { fontSize: 18 } }}>
        {icon}
      </Box>
      <Box>
        <Typography sx={{ fontSize: '0.875rem', fontWeight: 600, color: colors.textStrong }}>{label}</Typography>
        <Typography sx={{ fontSize: '0.75rem', color: colors.textMuted }}>{desc}</Typography>
      </Box>
    </Box>
  );
}

export default function AdminDashboard() {
  const user = useAuthStore((s) => s.user);
  const projects = useWorkflowStore(s => s.projects);
  const captures = useWorkflowStore(s => s.captures);
  const tours    = useWorkflowStore(s => s.tours);
  const towers   = useWorkflowStore(s => s.towers);
  const floors   = useWorkflowStore(s => s.floors);
  const flats    = useWorkflowStore(s => s.flats);
  const rooms    = useWorkflowStore(s => s.rooms);
  const floorPlans = useWorkflowStore(s => s.floorPlans);
  const defects    = useWorkflowStore(s => s.defects);
  const notifications = useWorkflowStore(s => s.notifications);
  const auditLogs  = useWorkflowStore(s => s.auditLogs);
  const apiSnapshotError = useWorkflowStore(s => s.apiSnapshotError);
  const apiSnapshotStatus = useWorkflowStore(s => s.apiSnapshotStatus);
  const retryApiSnapshot = useWorkflowStore(s => s.retryApiSnapshot);
  const snapshotLoading = apiSnapshotStatus === 'loading' || apiSnapshotStatus === 'idle';
  const fmt = (n: number) => (snapshotLoading ? '…' : String(n));

  const [realUserCount, setRealUserCount] = useState<number | null>(null);

  useEffect(() => {
    userService.listUsers({ limit: 1 })
      .then(res => setRealUserCount(res.total ?? res.items?.length ?? null))
      .catch(() => setRealUserCount(null));
  }, []);

  const stats = computeDashboardStats({ projects, towers, floors, flats, rooms, captures, tours, floorPlans, defects, notifications, auditLogs, users: [] });
  const liveProjectIds = new Set(projects.filter(p => !p.archived).map(p => p.id));
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <Box sx={{ maxWidth: 800, mx: 'auto' }}>
      {apiSnapshotError && (
        <Box sx={{ mb: 2.5, p: 1.5, borderRadius: '12px', border: '1px solid #fecaca', backgroundColor: '#fef2f2', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1.5 }}>
          <Typography sx={{ fontSize: '0.8125rem', color: '#b91c1c' }}>
            Could not load workspace data. {apiSnapshotError}
          </Typography>
          <Box
            component="button"
            type="button"
            onClick={() => retryApiSnapshot()}
            sx={{ border: 'none', background: '#b91c1c', color: '#fff', borderRadius: '8px', px: 1.25, py: 0.5, fontSize: '0.75rem', fontWeight: 600, cursor: 'pointer' }}
          >
            Retry
          </Box>
        </Box>
      )}
      <DashboardHero
        eyebrow="My Overview"
        greeting={`${greeting}, ${user?.name?.split(' ')[0] ?? 'Admin'}`}
        subtitle="Platform overview — all projects and teams"
        ctaLabel="New Project"
        ctaIcon={<AddRounded sx={{ fontSize: 19 }} />}
        ctaTo="/projects/new"
        accent="#2563eb"
        accentHover="#1d4ed8"
      />

      {/* KPI Stats — single row */}
      <Box sx={{
        display: 'grid',
        gridTemplateColumns: {
          xs: 'repeat(4, minmax(120px, 1fr))',
          sm: 'repeat(4, minmax(0, 1fr))',
        },
        gap: { xs: 1, sm: 1.25, md: 1.5 },
        mb: 4,
        width: '100%',
        minWidth: 0,
        overflowX: { xs: 'auto', sm: 'visible' },
        pb: { xs: 0.5, sm: 0 },
        scrollbarWidth: 'none',
        '&::-webkit-scrollbar': { display: 'none' },
      }}>
        {[
          { label: 'Projects',        value: fmt(stats.projectCount),                              sub: snapshotLoading ? 'loading…' : `${stats.activeProjectCount} active`,        color: colors.primary, icon: <FolderRounded />,     to: '/projects' },
          { label: 'Members',         value: realUserCount !== null ? String(realUserCount) : '—', sub: 'all roles',                                 color: '#7c3aed',     icon: <PeopleRounded />,      to: '/users' },
          { label: 'Captures',        value: fmt(stats.captureCount),                              sub: snapshotLoading ? 'loading…' : `${fmt(stats.capturesLast7Days)} in the last 7 days`, color: '#0891b2',     icon: <CameraAltRounded />,   to: '/captures' },
          { label: 'Published',       value: fmt(stats.publishedTourCount),                        sub: snapshotLoading ? 'loading…' : 'engineer walkthroughs',                     color: '#059669',     icon: <ViewInArRounded />,    to: '/tours' },
        ].map((s) => (
          <StatCard key={s.label} {...s} />
        ))}
      </Box>

      {/* Every tower and floor captured, across all live projects, with photo counts and last visit */}
      <CapturedFloorsPanel
        captures={captures.filter(c => liveProjectIds.has(c.projectId))}
        loading={snapshotLoading}
        title="Captured projects, towers and floors"
      />

      <Grid container spacing={3}>
        {/* Quick Actions */}
        <Grid size={{ xs: 12 }}>
          <Box sx={{ p: 3, borderRadius: '16px', border: `1px solid ${colors.border}`, backgroundColor: colors.card }}>
            <Typography sx={{ fontSize: '0.9375rem', fontWeight: 700, color: colors.textStrong, letterSpacing: '-0.02em', mb: 2 }}>Quick Actions</Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              <ActionCard label="Projects"    desc="View and manage all projects"   path="/projects"    color="#2563eb" icon={<FolderRounded />} />
              <ActionCard label="Floor Plans" desc="Browse uploaded site blueprints" path="/floor-plans" color="#7c3aed" icon={<MapRounded />} />
              <ActionCard label="Analytics"   desc="Coverage, reviews & site progress" path="/analytics"   color="#059669" icon={<BarChartRounded />} />
            </Box>
          </Box>
        </Grid>
      </Grid>
    </Box>
  );
}
