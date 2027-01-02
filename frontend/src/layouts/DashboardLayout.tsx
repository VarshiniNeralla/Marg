import ProjectDataGate from '@shared/components/ProjectLoading/ProjectDataGate';
import BrandLogo from '@/shared/components/BrandLogo';
import React, { useEffect, useState } from 'react';
import ConfirmDialog from '@shared/components/ConfirmDialog/ConfirmDialog';
import { Outlet, useNavigate, useLocation, Link } from 'react-router-dom';
import {
  Box, IconButton, Avatar, Menu, MenuItem, Divider, Typography, Drawer, useMediaQuery, Tooltip,
} from '@mui/material';
import {
  GridViewRounded, FolderOpenRounded, CameraAltRounded, ViewInArRounded,
  MapRounded, BarChartRounded, PeopleRounded, TuneRounded,
  LogoutRounded, PersonRounded, MenuRounded,
  CloudUploadRounded, StorageRounded, RateReviewRounded,
  PhotoCameraRounded, ChevronLeftRounded, ChevronRightRounded, HistoryRounded,
  AutoAwesomeRounded, InsightsRounded, ChatBubbleOutlineRounded, AssessmentRounded, DeleteOutlineRounded,
} from '@mui/icons-material';
import { useTheme } from '@mui/material/styles';
import { colors, motion, zIndex } from '@theme/tokens';
import { useAuthStore, isAdmin, isManager, isFieldEngineer, getRoleLabel } from '@store/authStore';
import { authService } from '@features/auth/services/authService';
import { endClientSession } from '@store/sessionIsolation';
import { initUploadNow } from '@store/uploadNow';
// Registers the "use the floor plan saved on this phone first" lookup before any page shows a plan.
import '@store/offlinePlanStore';
import UploadNowPanel from '@shared/components/UploadNow/UploadNowPanel';
import UploadCompletionNotice from '@shared/components/UploadNow/UploadCompletionNotice';
import BackgroundAnalysisWatcher from '@shared/components/BackgroundAnalysis/BackgroundAnalysisWatcher';
import BackgroundAnalysisIndicator from '@shared/components/BackgroundAnalysis/BackgroundAnalysisIndicator';
import TowerImportIndicator from '@shared/components/BackgroundAnalysis/TowerImportIndicator';
import { pendingFileUploadCount } from '@store/fileUploadQueue';
import { pendingWriteCount, failedWriteCount } from '@store/writeQueue';
import NotificationCenter from '@/shared/components/NotificationCenter/NotificationCenter';
import DrishtiFloatingLauncher from '@/components/drishti/DrishtiFloatingLauncher';

const SIDEBAR_W = 248;
const SIDEBAR_W_COLLAPSED = 60;
const NAV_H = 56;

interface NavItem { label: string; path: string; icon: React.ReactNode; }
interface NavSection { heading: string; items: NavItem[]; }

// ── Navigation definitions per role ───────────────────────────────────────────

const ADMIN_NAV: NavSection[] = [
  {
    heading: 'Overview',
    items: [
      { label: 'Overview', path: '/dashboard/admin', icon: <GridViewRounded /> },
    ],
  },
  {
    heading: 'Projects',
    items: [
      { label: 'Projects',    path: '/projects',    icon: <FolderOpenRounded /> },
      { label: 'Floor Plans', path: '/floor-plans', icon: <MapRounded /> },
      { label: 'Captures',   path: '/captures',    icon: <CameraAltRounded /> },
      { label: 'Tours',       path: '/tours',       icon: <ViewInArRounded /> },
      { label: 'Reviews',     path: '/review-remarks', icon: <RateReviewRounded /> },
      { label: 'Construction Progress', path: '/construction-progress', icon: <InsightsRounded /> },
      { label: 'Project Analysis', path: '/construction-progress/project-analysis', icon: <AssessmentRounded /> },
      { label: 'Drishti',     path: '/drishti',     icon: <ChatBubbleOutlineRounded /> },
      { label: 'Analytics',   path: '/analytics',   icon: <BarChartRounded /> },
    ],
  },
  {
    heading: 'Administration',
    items: [
      { label: 'Users',         path: '/users',          icon: <PeopleRounded /> },
      { label: 'Media',         path: '/admin/media',    icon: <StorageRounded /> },
      { label: 'Audit',         path: '/admin/audit',    icon: <HistoryRounded /> },
      { label: 'Recycle Bin',   path: '/recycle-bin',    icon: <DeleteOutlineRounded /> },
      { label: 'Settings',      path: '/settings',       icon: <TuneRounded /> },
    ],
  },
];

const MANAGER_NAV: NavSection[] = [
  {
    heading: 'Overview',
    items: [
      { label: 'Overview', path: '/dashboard/manager', icon: <GridViewRounded /> },
    ],
  },
  {
    heading: 'Review',
    items: [
      { label: 'Reviews',     path: '/reviews',   icon: <RateReviewRounded /> },
      { label: 'Captures',   path: '/captures',  icon: <CameraAltRounded /> },
      { label: 'Virtual Tours', path: '/tours',  icon: <ViewInArRounded /> },
      { label: 'Construction Progress', path: '/construction-progress', icon: <InsightsRounded /> },
      { label: 'Project Analysis', path: '/construction-progress/project-analysis', icon: <AssessmentRounded /> },
      { label: 'Drishti',     path: '/drishti',     icon: <ChatBubbleOutlineRounded /> },
    ],
  },
  {
    heading: 'Monitor',
    items: [
      { label: 'Projects',    path: '/projects',    icon: <FolderOpenRounded /> },
      { label: 'Floor Plans', path: '/floor-plans', icon: <MapRounded /> },
      { label: 'Analytics',   path: '/analytics',   icon: <BarChartRounded /> },
    ],
  },
  {
    heading: 'Team',
    items: [
      { label: 'Field Engineers', path: '/users', icon: <PeopleRounded /> },
      { label: 'Recycle Bin',     path: '/recycle-bin', icon: <DeleteOutlineRounded /> },
    ],
  },
];

const ENGINEER_NAV: NavSection[] = [
  {
    heading: 'Overview',
    items: [
      { label: 'My Overview', path: '/dashboard/engineer', icon: <GridViewRounded /> },
    ],
  },
  {
    heading: 'Capture',
    items: [
      { label: 'Capture Workflow',  path: '/capture-workflow', icon: <PhotoCameraRounded /> },
      { label: 'Capture History',   path: '/my-captures',      icon: <HistoryRounded /> },
      { label: 'Publish Tours',     path: '/publish-tours',    icon: <CloudUploadRounded /> },
    ],
  },
  {
    heading: 'View',
    items: [
      { label: 'Floor Plans',   path: '/floor-plans', icon: <MapRounded /> },
      { label: 'Virtual Tours', path: '/tours',       icon: <ViewInArRounded /> },
      { label: 'Reviews',       path: '/review-remarks', icon: <RateReviewRounded /> },
    ],
  },
  {
    heading: 'Manage',
    items: [
      { label: 'Recycle Bin', path: '/recycle-bin', icon: <DeleteOutlineRounded /> },
    ],
  },
];

// ── Role badge color ───────────────────────────────────────────────────────────

function roleBadge(role: string | undefined) {
  if (!role) return { color: '#64748b', bg: 'rgba(100,116,139,0.1)', label: 'User' };
  if (role === 'admin' || role === 'super_admin') return { color: '#2563eb', bg: 'rgba(37,99,235,0.08)', label: 'Admin' };
  if (role === 'manager')      return { color: '#7c3aed', bg: 'rgba(124,58,237,0.08)', label: 'Manager' };
  if (role === 'field_engineer') return { color: '#059669', bg: 'rgba(5,150,105,0.08)', label: 'Field Engineer' };
  return { color: '#64748b', bg: 'rgba(100,116,139,0.1)', label: role };
}

export default function DashboardLayout() {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const navigate = useNavigate();
  const location = useLocation();

  const user = useAuthStore((s) => s.user);
  const clearAuth = useAuthStore((s) => s.clearAuth);

  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [avatarAnchor, setAvatarAnchor] = useState<null | HTMLElement>(null);

  // If an Upload now was running when the app was closed or killed, carry on where it stopped.
  useEffect(() => { initUploadNow(); }, []);

  // Every page is a separate lazily-loaded chunk, so each first visit paid a download before anything could
  // render. Once the app is idle after sign-in, fetch the busiest pages' code in the background so opening them is
  // instant. These are small, content-hashed files cached for a year, so this is a one-time cost. Skipped when the
  // device asks to save data. A failed prefetch is harmless: the router just loads the page normally later.
  useEffect(() => {
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;
    const warm = () => {
      void import('@/pages/FloorPlans/FloorPlansPage').catch(() => undefined);
      void import('@/pages/Captures/CapturesPage').catch(() => undefined);
      void import('@/pages/Tours/ToursPage').catch(() => undefined);
      void import('@/pages/Tours/TourViewerPage').catch(() => undefined);
      void import('@/pages/FloorPlans/FloorPlanViewerPage').catch(() => undefined);
      void import('@/pages/CaptureWorkflow/CaptureWorkflowPage').catch(() => undefined);
    };
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(warm, { timeout: 4000 });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = window.setTimeout(warm, 2000);
    return () => window.clearTimeout(t);
  }, []);

  const sidebarW = sidebarCollapsed ? SIDEBAR_W_COLLAPSED : SIDEBAR_W;

  // Pick nav sections based on role
  const navSections: NavSection[] =
    isAdmin(user)         ? ADMIN_NAV :
    isManager(user)       ? MANAGER_NAV :
    isFieldEngineer(user) ? ENGINEER_NAV :
    ENGINEER_NAV;

  const badge = roleBadge(user?.role);

  const [logoutPrompt, setLogoutPrompt] = useState<string | null>(null);

  async function performLogout() {
    try { await authService.logout(); } catch { /* ignore */ }
    await endClientSession('logout');
    clearAuth();
    navigate('/login');
  }

  function handleLogout() {
    setAvatarAnchor(null);
    const pendingUploads = pendingFileUploadCount();
    const pendingWrites = pendingWriteCount();
    const failedWrites = failedWriteCount();
    if (pendingUploads > 0 || pendingWrites > 0 || failedWrites > 0) {
      // Nothing is discarded: waiting photos and changes stay saved on this device for your next sign-in.
      setLogoutPrompt(
        pendingUploads > 0
          ? `${pendingUploads} photo(s) have not been uploaded yet. They stay safely saved on this device and upload after you sign in again. Do not clear the app data or uninstall the app until then.`
          : `${pendingWrites + failedWrites} change(s) have not synced yet. They stay saved on this device and sync after you sign in again.`,
      );
      return;
    }
    void performLogout();
  }

  function active(path: string) {
    if (path.endsWith('/admin') || path.endsWith('/manager') || path.endsWith('/engineer')) {
      return location.pathname === path;
    }
    // Project Analysis lives under /construction-progress but has its own menu entry.
    if (path === '/construction-progress' && location.pathname.startsWith('/construction-progress/project-analysis')) return false;
    return location.pathname === path || location.pathname.startsWith(path + '/');
  }

  function NavLink({ item, collapsed }: { item: NavItem; collapsed?: boolean }) {
    const on = active(item.path);
    const content = (
      <Box
        component={Link}
        to={item.path}
        onClick={() => isMobile && setMobileOpen(false)}
        sx={{
          display: 'flex', alignItems: 'center',
          gap: collapsed ? 0 : 1.5,
          px: collapsed ? 0 : 1.5,
          py: collapsed ? 0 : 0.875,
          justifyContent: collapsed ? 'center' : 'flex-start',
          ...(collapsed && {
            width: 40,
            height: 40,
            flexShrink: 0,
          }),
          borderRadius: '10px', textDecoration: 'none',
          color: on ? colors.textStrong : colors.textMuted,
          backgroundColor: on ? (collapsed ? colors.primarySoft : colors.bg) : 'transparent',
          transition: `all ${motion.durationFast} ${motion.easeOut}`,
          '&:hover': {
            color: colors.textStrong,
            backgroundColor: collapsed ? colors.primarySoft : colors.bg,
          },
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: on ? colors.primary : 'inherit', '& svg': { fontSize: 18 }, flexShrink: 0 }}>
          {item.icon}
        </Box>
        {!collapsed && (
          <Typography noWrap sx={{ fontSize: '0.8125rem', fontWeight: on ? 600 : 400, letterSpacing: on ? '-0.01em' : 0, lineHeight: 1, color: 'inherit', minWidth: 0, flex: 1 }}>
            {item.label}
          </Typography>
        )}
        {on && !collapsed && <Box sx={{ ml: 'auto', width: 4, height: 4, borderRadius: '50%', backgroundColor: colors.primary, flexShrink: 0 }} />}
      </Box>
    );
    return collapsed
      ? (
        <Tooltip title={item.label} placement="right" arrow>
          <Box sx={{ display: 'flex', justifyContent: 'center', width: '100%' }}>{content}</Box>
        </Tooltip>
      )
      : content;
  }

  function SidebarInner({ collapsed = false }: { collapsed?: boolean }) {
    // ── COLLAPSED: clean icon-rail layout ────────────────────────────────────
    if (collapsed) {
      return (
        <Box
          sx={{
            display: 'flex', flexDirection: 'column', height: '100%',
            alignItems: 'center', py: 1.5, overflow: 'hidden',
          }}
        >
          {/* Top zone: logo + toggle stacked */}
          <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, mb: 2 }}>
            {/* Logo */}
            {/* Collapsed rail is too narrow for the wordmark: S mark only */}
            <BrandLogo markOnly height={40} sx={{ mt: 0.5 }} />
            {/* Collapse toggle */}
            {!isMobile && (
              <Tooltip title="Expand sidebar" placement="right">
                <IconButton
                  size="small"
                  onClick={() => setSidebarCollapsed(c => !c)}
                  sx={{
                    width: 26, height: 26, borderRadius: '8px',
                    color: colors.textSubdued,
                    border: `1px solid ${colors.border}`,
                    backgroundColor: colors.card,
                    '&:hover': { backgroundColor: colors.bg, color: colors.textStrong },
                    transition: `all ${motion.durationFast}`,
                  }}
                >
                  <ChevronRightRounded sx={{ fontSize: 15 }} />
                </IconButton>
              </Tooltip>
            )}
          </Box>

          {/* Middle zone: nav icon groups, scrollable */}
          <Box
            sx={{
              flex: 1, overflow: 'hidden auto', width: '100%',
              display: 'flex', flexDirection: 'column', alignItems: 'center',
              gap: 1.5, px: 0.75,
            }}
          >
            {navSections.map((section, idx) => (
              <Box
                key={section.heading}
                sx={{
                  width: '100%', display: 'flex', flexDirection: 'column',
                  alignItems: 'center', gap: 0.25,
                  // tiny gap between groups but no divider lines
                  pt: idx === 0 ? 0 : 0.5,
                }}
              >
                {section.items.map((item) => (
                  <NavLink key={item.path} item={item} collapsed={true} />
                ))}
              </Box>
            ))}
          </Box>

          {/* Bottom zone: avatar */}
          <Tooltip title={user?.name ?? ''} placement="right">
            <Box
              sx={{ mb: 0.5, cursor: 'pointer' }}
              onClick={(e) => setAvatarAnchor(e.currentTarget as HTMLElement)}
            >
              <Avatar
                src={user?.avatar_url ?? undefined}
                sx={{ width: 30, height: 30, fontSize: '0.6875rem', fontWeight: 700, bgcolor: colors.ink }}
              >
                {user?.name?.[0]?.toUpperCase()}
              </Avatar>
            </Box>
          </Tooltip>
        </Box>
      );
    }

    // ── EXPANDED: original layout, unchanged ─────────────────────────────────
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', py: 1.5, px: 1.5, overflow: 'hidden' }}>
        {/* Logo row + collapse toggle */}
        <Box sx={{ pt: 0.5, pb: 2.5, display: 'flex', alignItems: 'center', justifyContent: 'space-between', px: 0.5, gap: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, minWidth: 0, flex: 1 }}>
            <BrandLogo height={34} />
            <Box sx={{ minWidth: 0, display: 'flex', flexDirection: 'column' }}>
              <Typography sx={{ fontFamily: '"Google Sans Flex","Google Sans",Inter,sans-serif', fontWeight: 800, fontSize: '1.05rem', color: colors.textStrong, letterSpacing: '-0.03em', lineHeight: 1 }}>SiteVision</Typography>
            </Box>
          </Box>
          {/* Collapse toggle — only on desktop */}
          {!isMobile && (
            <Tooltip title="Collapse sidebar" placement="right">
              <IconButton
                size="small"
                onClick={() => setSidebarCollapsed(c => !c)}
                sx={{
                  width: 26, height: 26, borderRadius: '8px', flexShrink: 0,
                  color: colors.textSubdued,
                  border: `1px solid ${colors.border}`,
                  backgroundColor: colors.card,
                  '&:hover': { backgroundColor: colors.bg, color: colors.textStrong },
                  transition: `all ${motion.durationFast}`,
                }}
              >
                <ChevronLeftRounded sx={{ fontSize: 15 }} />
              </IconButton>
            </Tooltip>
          )}
        </Box>

        {/* Nav sections */}
        <Box sx={{ flex: 1, overflow: 'hidden auto', display: 'flex', flexDirection: 'column', gap: 2.5 }}>
          {navSections.map((section) => (
            <Box key={section.heading}>
              <Typography sx={{ px: 1.5, mb: 0.75, fontSize: '0.625rem', fontWeight: 600, color: colors.textSubdued, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                {section.heading}
              </Typography>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
                {section.items.map((item) => <NavLink key={item.path} item={item} collapsed={false} />)}
              </Box>
            </Box>
          ))}
        </Box>

        {/* User pill */}
        <Box
          sx={{ display: 'flex', alignItems: 'center', gap: 1.25, px: 1.25, py: 1, borderRadius: '10px', backgroundColor: colors.bg, cursor: 'pointer', mt: 1.5, '&:hover': { backgroundColor: colors.bgDeep }, transition: `background ${motion.durationFast} ${motion.easeOut}` }}
          onClick={(e) => setAvatarAnchor(e.currentTarget as HTMLElement)}
        >
          <Avatar src={user?.avatar_url ?? undefined} sx={{ width: 28, height: 28, fontSize: '0.6875rem', fontWeight: 700, bgcolor: colors.ink, flexShrink: 0 }}>
            {user?.name?.[0]?.toUpperCase()}
          </Avatar>
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <Typography noWrap sx={{ fontSize: '0.8125rem', fontWeight: 500, color: colors.textStrong, lineHeight: 1.2 }}>{user?.name}</Typography>
              <Box sx={{ 
                width: 6, height: 6, borderRadius: '50%', backgroundColor: badge.color, flexShrink: 0,
                position: 'relative',
                '&::after': {
                  content: '""', position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
                  borderRadius: '50%', backgroundColor: badge.color,
                  animation: 'ping 1.5s cubic-bezier(0, 0, 0.2, 1) infinite',
                },
                '@keyframes ping': {
                  '75%, 100%': { transform: 'scale(2.5)', opacity: 0 },
                }
              }} />
            </Box>
            <Typography noWrap sx={{ fontSize: '0.6875rem', color: badge.color, fontWeight: 600 }}>{badge.label}</Typography>
          </Box>
        </Box>
      </Box>
    );
  }

  return (
    <Box sx={{ display: 'flex', minHeight: '100dvh', backgroundColor: colors.bg }}>
      {/* Desktop sidebar */}
      {!isMobile && (
        <Box sx={{ width: sidebarW, flexShrink: 0, transition: `width 220ms cubic-bezier(0.4,0,0.2,1)` }}>
          <Box component="nav" sx={{ position: 'fixed', top: 0, left: 0, width: sidebarW, height: '100dvh', backgroundColor: colors.card, boxShadow: '1px 0 0 rgba(15,23,42,0.05)', zIndex: zIndex.sidebar, overflow: 'hidden', transition: `width 220ms cubic-bezier(0.4,0,0.2,1)` }}>
            <SidebarInner collapsed={sidebarCollapsed} />
          </Box>
        </Box>
      )}

      {/* Mobile drawer */}
      {isMobile && (
        <Drawer open={mobileOpen} onClose={() => setMobileOpen(false)} slotProps={{ paper: { sx: { width: { xs: '82vw', sm: SIDEBAR_W }, maxWidth: SIDEBAR_W, backgroundColor: colors.card, boxShadow: 'none', border: 'none' } } }}>
          <SidebarInner collapsed={false} />
        </Drawer>
      )}

      {/* Main content */}
      <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        {/* Top bar */}
        <Box sx={{ height: NAV_H, display: 'flex', alignItems: 'center', px: { xs: 1.75, sm: 3, md: 4, lg: 5 }, gap: 1.5, backgroundColor: colors.navBg, backdropFilter: 'blur(20px) saturate(180%)', position: 'sticky', top: 0, zIndex: zIndex.nav, boxShadow: '0 1px 0 rgba(15,23,42,0.06)' }}>
          {isMobile && (
            <IconButton size="small" onClick={(e) => { setMobileOpen(true); e.currentTarget.blur(); }} sx={{ color: colors.textMuted, mr: 0.5 }}>
              <MenuRounded />
            </IconButton>
          )}
          <Box sx={{ flex: 1 }} />

          {/* Capture shortcut — only for Field Engineer */}
          {isFieldEngineer(user) && (
            <Box
              component={Link}
              to="/capture-workflow"
              sx={{ display: { xs: 'none', sm: 'flex' }, alignItems: 'center', gap: 0.75, px: 1.5, py: 0.625, borderRadius: '8px', border: `1px solid ${colors.borderLight}`, color: colors.textSecondary, fontSize: '0.8125rem', fontWeight: 500, textDecoration: 'none', '&:hover': { borderColor: colors.primary, color: colors.primary, backgroundColor: colors.primarySoft } }}
            >
              <CloudUploadRounded sx={{ fontSize: 15 }} />
              Capture
            </Box>
          )}

          {/* Manager: quick review link */}
          {isManager(user) && (
            <Box
              component={Link}
              to="/reviews"
              sx={{ display: { xs: 'none', sm: 'flex' }, alignItems: 'center', gap: 0.75, px: 1.5, py: 0.625, borderRadius: '8px', border: `1px solid ${colors.borderLight}`, color: colors.textSecondary, fontSize: '0.8125rem', fontWeight: 500, textDecoration: 'none', '&:hover': { borderColor: '#7c3aed', color: '#7c3aed', backgroundColor: 'rgba(124,58,237,0.05)' } }}
            >
              <RateReviewRounded sx={{ fontSize: 15 }} /> Reviews
            </Box>
          )}

          <NotificationCenter />

          <IconButton size="small" onClick={(e) => { setAvatarAnchor(e.currentTarget); e.currentTarget.blur(); }} sx={{ p: '3px', borderRadius: '8px' }}>
            <Avatar src={user?.avatar_url ?? undefined} sx={{ width: 28, height: 28, fontSize: '0.75rem', bgcolor: colors.ink }}>
              {user?.name?.[0]?.toUpperCase()}
            </Avatar>
          </IconButton>
        </Box>

        {/* Page */}
        <Box
          component="main"
          key={location.pathname}
          sx={{
            flex: 1, width: '100%', maxWidth: 1280, mx: 'auto',
            px: { xs: 1.75, sm: 3, md: 4, lg: 5 }, py: { xs: 2.5, md: 5 },
            animation: 'pageFadeIn 200ms ease-out',
            '@keyframes pageFadeIn': { from: { opacity: 0, transform: 'translateY(6px)' }, to: { opacity: 1, transform: 'translateY(0)' } },
          }}
        >
          <ProjectDataGate><Outlet /></ProjectDataGate>
        </Box>
      </Box>

      <UploadNowPanel />
      <UploadCompletionNotice />
      <BackgroundAnalysisWatcher />
      <BackgroundAnalysisIndicator />
      <TowerImportIndicator />

      {/* Account menu */}
      <Menu
        anchorEl={avatarAnchor}
        open={Boolean(avatarAnchor)}
        onClose={() => setAvatarAnchor(null)}
        transformOrigin={{ horizontal: 'right', vertical: 'top' }}
        anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}
        slotProps={{ paper: { sx: { minWidth: 220, mt: 0.5, borderRadius: '14px', border: `1px solid ${colors.border}`, boxShadow: '0 20px 48px rgba(15,23,42,0.10)', overflow: 'hidden' } } }}
      >
        <Box sx={{ px: 2, pt: 1.75, pb: 1.25 }}>
          <Typography sx={{ fontSize: '0.875rem', fontWeight: 600, color: colors.textStrong }}>{user?.name}</Typography>
          <Typography sx={{ fontSize: '0.75rem', color: colors.textMuted, mt: 0.125 }}>{user?.email}</Typography>
          <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, mt: 0.75, px: 1, py: 0.25, borderRadius: '6px', backgroundColor: badge.bg }}>
            <Typography sx={{ fontSize: '0.6875rem', fontWeight: 600, color: badge.color }}>{badge.label}</Typography>
          </Box>
        </Box>
        <Divider sx={{ borderColor: colors.border }} />
        <Box sx={{ p: 0.75 }}>
          <MenuItem onClick={() => { setAvatarAnchor(null); navigate(isAdmin(user) ? '/settings' : '/profile'); }} sx={{ gap: 1.5, py: 0.875, borderRadius: '8px', '&:hover': { backgroundColor: colors.bg } }}>
            <PersonRounded sx={{ fontSize: 16, color: colors.textMuted }} />
            <Typography sx={{ fontSize: '0.875rem', color: colors.textSecondary }}>Profile</Typography>
          </MenuItem>
          {isAdmin(user) && (
            <MenuItem onClick={() => { setAvatarAnchor(null); navigate('/settings'); }} sx={{ gap: 1.5, py: 0.875, borderRadius: '8px', '&:hover': { backgroundColor: colors.bg } }}>
              <TuneRounded sx={{ fontSize: 16, color: colors.textMuted }} />
              <Typography sx={{ fontSize: '0.875rem', color: colors.textSecondary }}>Settings</Typography>
            </MenuItem>
          )}
          <Divider sx={{ borderColor: colors.borderLight, my: 0.5 }} />
          <MenuItem onClick={handleLogout} sx={{ gap: 1.5, py: 0.875, borderRadius: '8px', '&:hover': { backgroundColor: colors.dangerBg }, color: colors.danger }}>
            <LogoutRounded sx={{ fontSize: 16 }} />
            <Typography sx={{ fontSize: '0.875rem' }}>Sign out</Typography>
          </MenuItem>
        </Box>
      </Menu>

      {(isAdmin(user) || isManager(user)) && <DrishtiFloatingLauncher />}

      <ConfirmDialog
        open={logoutPrompt !== null}
        title="Sign out?"
        description={logoutPrompt ?? ''}
        confirmLabel="Sign out"
        cancelLabel="Stay signed in"
        destructive
        onCancel={() => setLogoutPrompt(null)}
        onConfirm={() => { setLogoutPrompt(null); void performLogout(); }}
      />
    </Box>
  );
}
