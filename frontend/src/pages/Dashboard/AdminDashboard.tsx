import React, { useEffect, useState } from 'react';
import { Box, Typography } from '@mui/material';
import {
  FolderRounded, PeopleRounded, CameraAltRounded,
  ViewInArRounded, AddRounded,
} from '@mui/icons-material';
import { colors } from '@theme/tokens';
import { useAuthStore } from '@store/authStore';
import { useWorkflowStore } from '@store/workflowStore';
import { computeDashboardStats } from '@store/workflowSelectors';
import DashboardHero from '@shared/components/DashboardHero/DashboardHero';
import { userService } from '@services/userService';
import CapturedFloorsPanel from './CapturedFloorsPanel';
import { StatTile, StatTileGrid } from './StatTile';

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
    <Box sx={{ maxWidth: 960, mx: 'auto', pb: 4 }}>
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

      <StatTileGrid>
        <StatTile label="Projects" value={fmt(stats.projectCount)} sub={snapshotLoading ? 'loading…' : `${stats.activeProjectCount} active`} color={colors.primary} icon={<FolderRounded />} to="/projects" />
        <StatTile label="Members" value={realUserCount !== null ? String(realUserCount) : '—'} sub="all roles" color="#7c3aed" icon={<PeopleRounded />} to="/users" />
        <StatTile label="Captures" value={fmt(stats.captureCount)} sub={snapshotLoading ? 'loading…' : `${stats.capturesLast7Days} in the last 7 days`} color="#0891b2" icon={<CameraAltRounded />} to="/captures" />
        <StatTile label="Published" value={fmt(stats.publishedTourCount)} sub={snapshotLoading ? 'loading…' : 'engineer walkthroughs'} color="#059669" icon={<ViewInArRounded />} to="/tours" />
      </StatTileGrid>

      {/* Every tower and floor captured, across all live projects, with photo counts and last visit */}
      <CapturedFloorsPanel
        captures={captures.filter(c => liveProjectIds.has(c.projectId))}
        loading={snapshotLoading}
        title="Captured projects, towers and floors"
      />
    </Box>
  );
}
