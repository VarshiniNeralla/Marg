import { useStickyPage, useStickyState } from '@/hooks/useStickyPage';
import React, { useState, useEffect, useCallback } from 'react';
import {
  Box, Typography, Chip, Dialog, DialogTitle, DialogContent, DialogActions,
  Select, MenuItem, IconButton, Divider, Button as MuiButton, CircularProgress,
  Tooltip, OutlinedInput, ListItemText, Checkbox, Pagination,
} from '@mui/material';
import {
  AddRounded, EditRounded, DeleteRounded, SearchRounded,
  PeopleRounded, EmailRounded, WorkOutlineRounded,
  RefreshRounded, ErrorRounded, ArrowBackRounded,
  AdminPanelSettingsRounded, ManageAccountsRounded, EngineeringRounded, VerifiedUserRounded,
} from '@mui/icons-material';
import { Link } from 'react-router-dom';
import { colors, motion } from '@theme/tokens';
import Button from '@shared/components/Button/Button';
import { userService } from '@services/userService';
import { authService as backendAuth } from '@services/authService';
import { projectService } from '@services/projectService';
import { useAuthStore, getRoleLandingPath } from '@store/authStore';
import apiClient, { normaliseError } from '@services/apiClient';
import type { ProjectResponse } from '@/types/dto';

type AppRole = 'admin' | 'manager' | 'field_engineer';

const ROLE_OPTIONS: { value: AppRole; label: string; color: string; bg: string }[] = [
  { value: 'admin', label: 'Admin', color: '#2563eb', bg: 'rgba(37,99,235,0.08)' },
  { value: 'manager', label: 'Manager', color: '#7c3aed', bg: 'rgba(124,58,237,0.08)' },
  { value: 'field_engineer', label: 'Field Engineer', color: '#059669', bg: 'rgba(5,150,105,0.08)' },
];

const DESIGNATION_OPTIONS = ['Site Manager', 'Site Engineer', 'Platform Admin'];

function roleMeta(role: string) {
  if (role === 'super_admin') return ROLE_OPTIONS[0];
  return ROLE_OPTIONS.find(r => r.value === role || r.value === role.replace(' ', '_'))
    ?? { label: role.replace(/_/g, ' '), color: '#64748b', bg: 'rgba(100,116,139,0.08)' };
}

interface ApiUser {
  id: string;
  name: string;
  email: string;
  role: string;
  is_active: boolean;
  designation?: string;
  created_at?: string;
  last_login?: string | null;
}

interface CreateForm {
  name: string;
  email: string;
  role: AppRole;
  designation: string;
  password: string;
  assignedProjectIds: string[];
}

interface EditForm {
  name: string;
  designation: string;
  role: AppRole;
  newPassword: string;
  assignedProjectIds: string[];
}

function generateTempPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789@$!%*?&';
  let out = 'Aa1@';
  for (let i = 0; i < 10; i++) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

const EMPTY_CREATE = (): CreateForm => ({
  name: '',
  email: '',
  role: 'field_engineer',
  designation: '',
  password: generateTempPassword(),
  assignedProjectIds: [],
});
const EMPTY_EDIT: EditForm = { name: '', designation: '', role: 'field_engineer', newPassword: '', assignedProjectIds: [] };
const USERS_PAGE_SIZE = 6;

const USERS_GRID_SX = {
  display: 'grid',
  width: '100%',
  minWidth: 0,
  gridTemplateColumns: {
    xs: 'repeat(2, minmax(0, 1fr))',
    sm: 'repeat(3, minmax(0, 1fr))',
  },
  gap: { xs: 1, sm: 1.25, md: 1.5 },
} as const;

const T = `all 160ms cubic-bezier(0.4,0,0.2,1)`;

const inputSx = {
  width: '100%', px: 1.75, py: 1.25, borderRadius: '10px',
  border: `1px solid ${colors.border}`, fontSize: '0.9375rem',
  fontFamily: 'inherit', color: colors.textStrong, outline: 'none',
  backgroundColor: '#fff', boxSizing: 'border-box' as const,
  '&:focus': { borderColor: colors.primary, boxShadow: '0 0 0 3px rgba(37,99,235,0.1)' },
};

function ErrorBanner({ msg }: { msg: string }) {
  return (
    <Box sx={{
      display: 'flex', alignItems: 'flex-start', gap: 1.25,
      px: 2, py: 1.5, mb: 2, borderRadius: '10px',
      backgroundColor: '#fef2f2',
      border: '1px solid #fecaca',
    }}>
      <ErrorRounded sx={{ fontSize: 18, color: '#dc2626', flexShrink: 0, mt: '1px' }} />
      <Typography sx={{ fontSize: '0.875rem', color: '#b91c1c', lineHeight: 1.5 }}>{msg}</Typography>
    </Box>
  );
}

function UserCard({
  user,
  isSelf,
  canDelete,
  onEdit,
  onDelete,
}: {
  user: ApiUser;
  isSelf: boolean;
  canDelete: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const rm = roleMeta(user.role);
  const isActive = user.is_active !== false;
  const initials = user.name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase();

  return (
    <Box sx={{
      position: 'relative', overflow: 'hidden', minWidth: 0, height: '100%',
      display: 'flex', flexDirection: 'column',
      borderRadius: '14px',
      border: `1px solid ${colors.borderLight}`,
      backgroundColor: colors.card,
      opacity: isActive ? 1 : 0.6,
      transition: `box-shadow ${motion.durationFast}, transform ${motion.durationFast}, border-color ${motion.durationFast}`,
      '&:hover': {
        transform: 'translateY(-2px)',
        boxShadow: '0 10px 28px rgba(15,23,42,0.08)',
        borderColor: rm.color + '44',
      },
    }}>
      <Box sx={{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, backgroundColor: rm.color, opacity: 0.75 }} />

      <Box sx={{ p: { xs: 1.25, sm: 1.5 }, pb: { xs: 1, sm: 1.25 }, flex: 1 }}>
        <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.125, mb: 1.25 }}>
          <Box sx={{
            width: { xs: 38, sm: 42 }, height: { xs: 38, sm: 42 }, borderRadius: '11px',
            backgroundColor: rm.bg, color: rm.color,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontWeight: 800, fontSize: { xs: '0.75rem', sm: '0.8125rem' },
            flexShrink: 0, letterSpacing: '-0.02em',
          }}>
            {initials}
          </Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography noWrap sx={{ fontSize: { xs: '0.8125rem', sm: '0.875rem' }, fontWeight: 700, color: colors.textStrong, lineHeight: 1.25 }}>
              {user.name}
              {isSelf && (
                <Typography component="span" sx={{ fontSize: '0.625rem', color: colors.primary, fontWeight: 600, ml: 0.5 }}>
                  (you)
                </Typography>
              )}
            </Typography>
            <Chip
              label={rm.label}
              size="small"
              sx={{
                height: 18, mt: 0.375, fontSize: '0.625rem', fontWeight: 700,
                color: rm.color, backgroundColor: rm.bg, borderRadius: '5px',
              }}
            />
          </Box>
          <Box sx={{
            width: 8, height: 8, borderRadius: '50%', flexShrink: 0, mt: 0.375,
            backgroundColor: isActive ? colors.success : colors.danger,
            boxShadow: isActive ? '0 0 0 3px rgba(22,163,74,0.15)' : '0 0 0 3px rgba(220,38,38,0.12)',
          }} />
        </Box>

        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
          {user.designation && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
              <WorkOutlineRounded sx={{ fontSize: 13, color: colors.textSubdued, flexShrink: 0 }} />
              <Typography noWrap sx={{ fontSize: '0.75rem', color: colors.textMuted }}>{user.designation}</Typography>
            </Box>
          )}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
            <EmailRounded sx={{ fontSize: 13, color: colors.textSubdued, flexShrink: 0 }} />
            <Typography noWrap sx={{ fontSize: '0.75rem', color: colors.textMuted }} title={user.email}>
              {user.email}
            </Typography>
          </Box>
          {user.created_at && (
            <Typography sx={{ fontSize: '0.6875rem', color: colors.textSubdued, mt: 0.125 }}>
              Joined {new Date(user.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
            </Typography>
          )}
        </Box>
      </Box>

      <Box sx={{
        display: 'flex', gap: 0.75, px: { xs: 1.25, sm: 1.5 }, py: 1,
        borderTop: `1px solid ${colors.borderLight}`,
        backgroundColor: colors.bg,
        borderRadius: '0 0 14px 14px',
      }}>
        <Box
          onClick={onEdit}
          sx={{
            flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0.5,
            py: 0.625, borderRadius: '8px', cursor: 'pointer',
            fontSize: '0.75rem', fontWeight: 600, color: colors.textSecondary,
            transition: T,
            '&:hover': { backgroundColor: colors.card, color: colors.primary },
          }}
        >
          <EditRounded sx={{ fontSize: 14 }} /> Edit
        </Box>
        {canDelete && (
        <Tooltip title={isSelf ? "Can't delete your own account" : ''}>
          <Box
            onClick={isSelf ? undefined : onDelete}
            sx={{
              flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0.5,
              py: 0.625, borderRadius: '8px',
              fontSize: '0.75rem', fontWeight: 600,
              color: isSelf ? colors.textSubdued : colors.danger,
              cursor: isSelf ? 'not-allowed' : 'pointer',
              opacity: isSelf ? 0.45 : 1,
              transition: T,
              ...(!isSelf && { '&:hover': { backgroundColor: colors.dangerBg } }),
            }}
          >
            <DeleteRounded sx={{ fontSize: 14 }} /> Delete
          </Box>
        </Tooltip>
        )}
      </Box>
    </Box>
  );
}

export default function UserManagementPage() {
  const currentUser = useAuthStore(s => s.user);
  const isManagerCaller = currentUser?.role === 'manager';

  const [users, setUsers] = useState<ApiUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useStickyState('users-search', '');
  const [roleFilter, setRoleFilter] = useStickyState('users-role', 'all');
  const [wantedPage, setPage] = useStickyPage('users', [search, roleFilter]);

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState<CreateForm>(() => EMPTY_CREATE());
  const [createErr, setCreateErr] = useState('');
  const [creating, setCreating] = useState(false);
  const [createdInfo, setCreatedInfo] = useState<{ name: string; email: string; password: string } | null>(null);

  const [editTarget, setEditTarget] = useState<ApiUser | null>(null);
  const [editForm, setEditForm] = useState<EditForm>(EMPTY_EDIT);
  const [editErr, setEditErr] = useState('');
  const [editing, setEditing] = useState(false);
  const [pwSuccess, setPwSuccess] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<ApiUser | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [projects, setProjects] = useState<ProjectResponse[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(false);

  const loadProjects = useCallback(async () => {
    setProjectsLoading(true);
    try {
      const res = await projectService.listProjects({ limit: 200 });
      setProjects(res.items ?? []);
    } catch {
      // non-fatal — project selector just shows empty
    } finally {
      setProjectsLoading(false);
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await userService.listUsers({ limit: 100 });
      setUsers((res?.items as unknown as ApiUser[]) ?? []);
    } catch (err) {
      const apiErr = normaliseError(err);
      setError(
        apiErr.status === 0
          ? 'Failed to load users. Check your connection — the API may be offline or pointing at an old tunnel URL.'
          : apiErr.message || 'Failed to load users.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const filtered = users.filter(u => {
    const matchSearch = u.name.toLowerCase().includes(search.toLowerCase()) ||
      u.email.toLowerCase().includes(search.toLowerCase());
    const matchRole = roleFilter === 'all' || u.role === roleFilter;
    return matchSearch && matchRole;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / USERS_PAGE_SIZE));
  const page = Math.min(wantedPage, totalPages);
  const paginatedUsers = filtered.slice((page - 1) * USERS_PAGE_SIZE, page * USERS_PAGE_SIZE);

  // ── Create ────────────────────────────────────────────────────────────────────
  async function handleCreate() {
    setCreateErr('');
    if (!createForm.name.trim() || !createForm.email.trim() || !createForm.password.trim()) {
      setCreateErr('Name, email and password are required.');
      return;
    }
    // A manager only ever sees the site(s) chosen here, so an account without one would see nothing.
    if (createForm.role === 'manager' && createForm.assignedProjectIds.length === 0) {
      setCreateErr('Select the project (site) this manager will manage.');
      return;
    }
    // Same rule the server enforces (app/schemas/auth.py): say what is wrong before a round trip.
    if (!/^(?=.*[A-Z])(?=.*[0-9])(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]{8,}$/.test(createForm.password)) {
      setCreateErr('Password must be at least 8 characters with an uppercase letter, a digit and a special character (@$!%*?&), and no other symbols or spaces. Example: Myhome@26');
      return;
    }
    setCreating(true);
    try {
      const orgSlug = currentUser?.org_slug;
      if (!orgSlug) {
        setCreateErr('Your session is missing an organization slug. Sign out and sign in again.');
        return;
      }
      await apiClient.post('/auth/register', {
        name: createForm.name.trim(),
        email: createForm.email.trim().toLowerCase(),
        password: createForm.password,
        org_slug: orgSlug,
        role: createForm.role,
        designation: createForm.designation.trim() || undefined,
        assigned_project_ids: createForm.assignedProjectIds.length > 0 ? createForm.assignedProjectIds : undefined,
      });
      setCreatedInfo({ name: createForm.name.trim(), email: createForm.email.trim().toLowerCase(), password: createForm.password });
      setCreateOpen(false);
      setCreateForm(EMPTY_CREATE());
      await load();
    } catch (e: any) {
      // The raw axios error only says "status code 422": read the server's own explanation.
      const apiErr = normaliseError(e);
      const detail = apiErr.detail;
      const fieldMsg = Array.isArray(detail)
        ? detail.map((d: any) => d.message ?? d.msg).filter(Boolean).join('; ')
        : null;
      setCreateErr((fieldMsg || apiErr.message || 'Failed to create user.').replace(/Value error,\s*/g, ''));
    } finally {
      setCreating(false);
    }
  }

  // ── Edit ──────────────────────────────────────────────────────────────────────
  async function openEdit(u: ApiUser) {
    setEditTarget(u);
    setEditForm({ name: u.name, designation: u.designation ?? '', role: (u.role as AppRole) ?? 'field_engineer', newPassword: '', assignedProjectIds: [] });
    setEditErr('');
    setPwSuccess(false);
    loadProjects();
    // Load this user's current project assignments
    try {
      const detail = await userService.getUser(u.id);
      const ids = (detail.assigned_projects ?? []).map(p => p.project_id);
      setEditForm(f => ({ ...f, assignedProjectIds: ids }));
    } catch {
      // non-fatal — selector starts empty
    }
  }

  async function handleEdit() {
    if (!editTarget) return;
    setEditErr('');
    setEditing(true);
    try {
      await userService.updateUser(editTarget.id, {
        name: editForm.name.trim() || undefined,
        designation: editForm.designation.trim() || undefined,
        // Managers can't change role — omit it entirely so the backend's
        // admin-only-field check (which triggers on mere presence, not just
        // a changed value) doesn't reject an otherwise-valid manager edit.
        role: isManagerCaller ? undefined : editForm.role,
      } as any);
      if (!isManagerCaller && editForm.newPassword.trim()) {
        await userService.setUserPassword(editTarget.id, editForm.newPassword.trim());
        setPwSuccess(true);
      }
      // Persist project assignments (meaningful for field engineers and managers)
      const scopedRoles = new Set(['field_engineer', 'manager']);
      await userService.setUserProjects(editTarget.id, scopedRoles.has(editForm.role) ? editForm.assignedProjectIds : []);
      setEditTarget(null);
      await load();
    } catch (e: any) {
      setEditErr(e?.message ?? 'Failed to update user.');
    } finally {
      setEditing(false);
    }
  }

  // ── Delete ────────────────────────────────────────────────────────────────────
  const [deleteErr, setDeleteErr] = useState('');
  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteErr('');
    try {
      await userService.deactivateUser(deleteTarget.id);
      setDeleteTarget(null);
      await load();
    } catch (e: any) {
      setDeleteErr(e?.message ?? 'Failed to delete user. The last admin cannot be removed.');
    } finally {
      setDeleting(false);
    }
  }

  const adminCount = users.filter(u => u.role === 'admin' || u.role === 'super_admin').length;
  const managerCount = users.filter(u => u.role === 'manager').length;
  const engCount = users.filter(u => u.role === 'field_engineer').length;
  const activeCount = users.filter(u => u.is_active !== false).length;

  return (
    <Box sx={{ maxWidth: 800, mx: 'auto' }}>
      {/* Back to overview */}
      <Box component={Link} to={getRoleLandingPath(currentUser?.role)} sx={{
          display: 'inline-flex', alignItems: 'center', gap: 0.75, mb: 3,
          px: 1.25, py: 0.625, borderRadius: '8px',
          border: `1.5px solid ${colors.borderLight}`, color: colors.textMuted,
          fontSize: '0.8125rem', fontWeight: 600, textDecoration: 'none',
          transition: `all ${motion.durationFast} ${motion.easeOut}`,
          '&:hover': { borderColor: colors.primary, color: colors.primary, backgroundColor: colors.primarySoft },
        }}>
          <ArrowBackRounded sx={{ fontSize: 15 }} /> Overview
        </Box>

      <Box sx={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 2, mb: 4, flexWrap: 'wrap' }}>
        <Box>
          <Typography sx={{
            fontFamily: '"Google Sans Flex","Google Sans",Inter,sans-serif',
            fontSize: { xs: '1.75rem', md: '2.25rem' }, fontWeight: 800,
            color: colors.textStrong, letterSpacing: '-0.05em', lineHeight: 1.05, mb: 0.5,
          }}>
            {isManagerCaller ? 'Field Engineers' : 'User Management'}
          </Typography>
          <Typography sx={{ fontSize: '0.9375rem', color: colors.textMuted }}>
            {users.length} {isManagerCaller ? 'engineers' : 'members'} · {activeCount} active
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 1 }}>
          <Tooltip title="Refresh">
            <IconButton onClick={load} size="small" sx={{ border: `1px solid ${colors.border}`, borderRadius: '8px' }}>
              <RefreshRounded sx={{ fontSize: 18 }} />
            </IconButton>
          </Tooltip>
          {!isManagerCaller && (
          <Button variant="primary" onClick={() => { setCreateForm(EMPTY_CREATE()); setCreateErr(''); setCreateOpen(true); loadProjects(); }} sx={{ gap: 0.75, height: 38, fontSize: '0.875rem' }}>
            <AddRounded sx={{ fontSize: 18 }} /> Create User
          </Button>
          )}
        </Box>
      </Box>

      {error && <ErrorBanner msg={error} />}

      {/* Success banner after user creation */}
      {createdInfo && (
        <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 2, px: 2.5, py: 2, mb: 2.5, borderRadius: '12px', backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0' }}>
          <Box>
            <Typography sx={{ fontSize: '0.875rem', fontWeight: 600, color: '#15803d', mb: 0.25 }}>
              User created successfully
            </Typography>
            <Typography sx={{ fontSize: '0.8125rem', color: '#166534', lineHeight: 1.6 }}>
              <strong>{createdInfo.name}</strong> ({createdInfo.email})<br />
              Temporary password: <Box component="span" sx={{ fontFamily: 'monospace', backgroundColor: '#dcfce7', px: 0.75, py: 0.125, borderRadius: '4px', fontSize: '0.875rem', letterSpacing: '0.05em' }}>{createdInfo.password}</Box>
            </Typography>
            <Typography sx={{ fontSize: '0.75rem', color: '#15803d', mt: 0.5 }}>Share these credentials with the user. They should change their password on first login.</Typography>
          </Box>
          <Box onClick={() => setCreatedInfo(null)} sx={{ cursor: 'pointer', color: '#15803d', fontSize: '1.25rem', lineHeight: 1, flexShrink: 0, '&:hover': { opacity: 0.7 } }}>✕</Box>
        </Box>
      )}

      {/* Summary cards */}
      {!isManagerCaller && (
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2,1fr)', sm: 'repeat(4,1fr)' }, gap: { xs: 1, sm: 1.5 }, mb: 3 }}>
        {[
          { label: 'Admins',          value: adminCount,   color: '#2563eb', icon: <AdminPanelSettingsRounded /> },
          { label: 'Managers',        value: managerCount, color: '#7c3aed', icon: <ManageAccountsRounded /> },
          { label: 'Field Engineers', value: engCount,     color: '#059669', icon: <EngineeringRounded /> },
          { label: 'Active',          value: activeCount,  color: '#0891b2', icon: <VerifiedUserRounded /> },
        ].map(s => (
          <Box key={s.label} sx={{
            borderRadius: '16px', backgroundColor: colors.card, border: `1px solid ${colors.borderLight}`,
            p: { xs: 2, md: 2.25 }, overflow: 'hidden', position: 'relative',
            display: 'flex', flexDirection: { xs: 'row', sm: 'column' },
            alignItems: { xs: 'center', sm: 'flex-start' },
            gap: { xs: 1.75, sm: 1.25 },
            transition: `box-shadow 150ms, transform 150ms`,
            '&:hover': { boxShadow: `0 4px 16px rgba(0,0,0,0.07)`, transform: 'translateY(-1px)' },
          }}>
            {/* colored top accent bar */}
            <Box sx={{ display: { xs: 'none', sm: 'block' }, position: 'absolute', top: 0, left: 0, right: 0, height: 3, borderRadius: '16px 16px 0 0', backgroundColor: s.color, opacity: 0.7 }} />
            <Box sx={{ width: 36, height: 36, borderRadius: '10px', backgroundColor: s.color + '18', color: s.color, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, '& svg': { fontSize: 18 } }}>{s.icon}</Box>
            <Box sx={{ flex: 1, display: 'flex', flexDirection: { xs: 'row', sm: 'column' }, alignItems: { xs: 'center', sm: 'flex-start' }, justifyContent: { xs: 'space-between', sm: 'flex-start' }, gap: { xs: 0, sm: 0.375 }, width: { sm: '100%' }, minWidth: 0 }}>
              <Typography sx={{ fontSize: '0.8125rem', fontWeight: 500, color: colors.textMuted }}>{s.label}</Typography>
              <Typography sx={{ fontSize: { xs: '1.25rem', sm: '1.5rem' }, fontWeight: 800, color: colors.textStrong, letterSpacing: '-0.03em', lineHeight: 1 }}>{s.value}</Typography>
            </Box>
          </Box>
        ))}
      </Box>
      )}

      {/* Search + filter */}
      <Box sx={{ display: 'flex', gap: 1.5, mb: 3, flexWrap: 'wrap' }}>
        <Box sx={{ flex: 1, minWidth: { xs: '100%', sm: 200 }, display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 0.875, borderRadius: '10px', border: `1px solid ${colors.border}`, backgroundColor: colors.card }}>
          <SearchRounded sx={{ fontSize: 18, color: colors.textMuted }} />
          <Box component="input" value={search} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)} placeholder="Search by name or email…" sx={{ border: 'none', outline: 'none', background: 'transparent', fontSize: '0.875rem', color: colors.textStrong, flex: 1, minWidth: 0, fontFamily: 'inherit', '&::placeholder': { color: colors.textSubdued } }} />
        </Box>
        {!isManagerCaller && (
        <Select value={roleFilter} onChange={e => setRoleFilter(e.target.value)} size="small" sx={{ borderRadius: '10px', fontSize: '0.875rem', minWidth: { xs: '100%', sm: 160 }, '.MuiOutlinedInput-notchedOutline': { borderColor: colors.border } }}>
          <MenuItem value="all">All roles</MenuItem>
          <MenuItem value="admin">Admin</MenuItem>
          <MenuItem value="manager">Manager</MenuItem>
          <MenuItem value="field_engineer">Field Engineer</MenuItem>
        </Select>
        )}
      </Box>

      {/* User cards */}
      {loading ? (
        <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress size={32} /></Box>
      ) : filtered.length === 0 ? (
        <Box sx={{ py: 8, textAlign: 'center' }}>
          <PeopleRounded sx={{ fontSize: 48, color: colors.textSubdued, mb: 1 }} />
          <Typography sx={{ fontSize: '0.9375rem', color: colors.textMuted }}>No users found.</Typography>
        </Box>
      ) : (
        <>
          <Box sx={USERS_GRID_SX}>
            {paginatedUsers.map(u => (
              <UserCard
                key={u.id}
                user={u}
                isSelf={u.id === currentUser?.id}
                canDelete={!isManagerCaller}
                onEdit={() => openEdit(u)}
                onDelete={() => setDeleteTarget(u)}
              />
            ))}
          </Box>
          {totalPages > 1 && (
            <Box sx={{ display: 'flex', justifyContent: 'center', mt: 2.5 }}>
              <Pagination
                count={totalPages}
                page={page}
                onChange={(_, p) => setPage(p)}
                color="primary"
                size="small"
                siblingCount={0}
                boundaryCount={1}
                sx={{ maxWidth: '100%', '& .MuiPaginationItem-root': { fontWeight: 600 } }}
              />
            </Box>
          )}
        </>
      )}

      {/* ── Create User Dialog ─────────────────────────────────────────────── */}
      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="sm" fullWidth slotProps={{ paper: { sx: { borderRadius: '20px' } } }}>
        <DialogTitle sx={{ fontSize: '1.0625rem', fontWeight: 700, pb: 1 }}>Create New User</DialogTitle>
        <Divider />
        <DialogContent sx={{ pt: 2.5 }}>
          {createErr && <ErrorBanner msg={createErr} />}
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
            {/* Role selector */}
            <Box>
              <Typography sx={{ fontSize: '0.8125rem', fontWeight: 500, color: colors.textSecondary, mb: 0.75 }}>Role</Typography>
              <Box sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 1 }}>
                {ROLE_OPTIONS.map(opt => (
                  <Box key={opt.value} onClick={() => setCreateForm(f => ({ ...f, role: opt.value }))} sx={{ flex: 1, p: 1.5, borderRadius: '10px', border: `1.5px solid ${createForm.role === opt.value ? opt.color : colors.border}`, backgroundColor: createForm.role === opt.value ? opt.bg : 'transparent', cursor: 'pointer', textAlign: 'center', transition: 'all 140ms', '&:hover': { borderColor: opt.color } }}>
                    <Typography sx={{ fontSize: '0.8125rem', fontWeight: 600, color: createForm.role === opt.value ? opt.color : colors.textMuted }}>{opt.label}</Typography>
                  </Box>
                ))}
              </Box>
            </Box>

            {([
              { label: 'Full Name', key: 'name' as const, type: 'text', placeholder: 'e.g. Rahul Sharma' },
              { label: 'Email', key: 'email' as const, type: 'email', placeholder: 'e.g. rahul@myhomeconstructions.com' },
            ] as const).map(field => (
              <Box key={field.key}>
                <Typography sx={{ fontSize: '0.8125rem', fontWeight: 500, color: colors.textSecondary, mb: 0.75 }}>{field.label}</Typography>
                <Box component="input" type={field.type} value={createForm[field.key]} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCreateForm(f => ({ ...f, [field.key]: e.target.value }))} placeholder={field.placeholder} sx={inputSx} />
              </Box>
            ))}

            {/* Designation dropdown */}
            <Box>
              <Typography sx={{ fontSize: '0.8125rem', fontWeight: 500, color: colors.textSecondary, mb: 0.75 }}>Designation</Typography>
              <Select
                value={createForm.designation}
                onChange={e => setCreateForm(f => ({ ...f, designation: e.target.value }))}
                displayEmpty
                size="small"
                fullWidth
                sx={{ borderRadius: '10px', fontSize: '0.9375rem', '.MuiOutlinedInput-notchedOutline': { borderColor: colors.border } }}
              >
                <MenuItem value=""><em style={{ color: colors.textMuted }}>Select designation… (optional)</em></MenuItem>
                {DESIGNATION_OPTIONS.map(d => <MenuItem key={d} value={d}>{d}</MenuItem>)}
              </Select>
            </Box>

            {/* Project assignment — field engineers and managers are both scoped by assignment */}
            {(createForm.role === 'field_engineer' || createForm.role === 'manager') && (
              <Box>
                <Typography sx={{ fontSize: '0.8125rem', fontWeight: 500, color: colors.textSecondary, mb: 0.75 }}>
                  Assign to Project
                  <Typography component="span" sx={{ fontSize: '0.75rem', color: colors.textMuted, ml: 0.75 }}>{createForm.role === 'manager' ? '(required)' : '(optional)'}</Typography>
                </Typography>
                {projectsLoading ? (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 1 }}>
                    <CircularProgress size={14} />
                    <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted }}>Loading projects…</Typography>
                  </Box>
                ) : projects.length === 0 ? (
                  <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted, py: 1 }}>No projects available.</Typography>
                ) : (
                  <Select
                    multiple
                    value={createForm.assignedProjectIds}
                    onChange={e => setCreateForm(f => ({ ...f, assignedProjectIds: e.target.value as string[] }))}
                    displayEmpty
                    size="small"
                    fullWidth
                    input={<OutlinedInput />}
                    renderValue={(selected) => {
                      if ((selected as string[]).length === 0) return <em style={{ color: colors.textMuted }}>Select project(s)…{createForm.role === 'manager' ? '' : ' (optional)'}</em>;
                      return (selected as string[]).map(id => projects.find(p => p.id === id)?.name ?? id).join(', ');
                    }}
                    sx={{ borderRadius: '10px', fontSize: '0.9375rem', '.MuiOutlinedInput-notchedOutline': { borderColor: colors.border } }}
                  >
                    {projects.map(p => (
                      <MenuItem key={p.id} value={p.id} sx={{ gap: 1 }}>
                        <Checkbox checked={createForm.assignedProjectIds.includes(p.id)} size="small" />
                        <ListItemText
                          primary={<Typography sx={{ fontSize: '0.875rem' }}>{p.name}</Typography>}
                          secondary={<Typography sx={{ fontSize: '0.75rem' }}>{p.status}</Typography>}
                        />
                      </MenuItem>
                    ))}
                  </Select>
                )}
                <Typography sx={{ fontSize: '0.75rem', color: colors.textMuted, mt: 0.5 }}>
                  {createForm.role === 'manager'
                    ? 'The manager will only see captures, tours and reports of the selected project(s), and no other project.'
                    : 'The user will only see towers and floors from their assigned project(s).'}
                </Typography>
              </Box>
            )}

            {/* Password — shown as plain text so admin can verify what they're setting */}
            <Box>
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 0.75 }}>
                <Typography sx={{ fontSize: '0.8125rem', fontWeight: 500, color: colors.textSecondary }}>Temporary Password</Typography>
                <Typography sx={{ fontSize: '0.75rem', color: colors.textMuted }}>Must: 8+ chars, uppercase, digit, special (@$!%*?&)</Typography>
              </Box>
              <Box component="input" type="text" value={createForm.password} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCreateForm(f => ({ ...f, password: e.target.value }))} placeholder="e.g. Prangan@123" sx={{ ...inputSx, fontFamily: 'monospace', letterSpacing: '0.04em' }} />
              <Typography sx={{ fontSize: '0.75rem', color: colors.textMuted, mt: 0.5 }}>
                This password will be shown to you after creation. Share it with the user.
              </Typography>
            </Box>
          </Box>
        </DialogContent>
        <Divider />
        <DialogActions sx={{ p: 2, gap: 1 }}>
          <MuiButton onClick={() => setCreateOpen(false)} sx={{ borderRadius: '10px', textTransform: 'none', color: colors.textMuted }}>Cancel</MuiButton>
          <Button variant="primary" onClick={handleCreate} loading={creating} sx={{ borderRadius: '10px', px: 3 }}>Create User</Button>
        </DialogActions>
      </Dialog>

      {/* ── Edit User Dialog ───────────────────────────────────────────────── */}
      <Dialog open={Boolean(editTarget)} onClose={() => setEditTarget(null)} maxWidth="sm" fullWidth slotProps={{ paper: { sx: { borderRadius: '20px' } } }}>
        <DialogTitle sx={{ fontSize: '1.0625rem', fontWeight: 700, pb: 1 }}>Edit User</DialogTitle>
        <Divider />
        <DialogContent sx={{ pt: 2.5 }}>
          {editErr && <ErrorBanner msg={editErr} />}
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
            {/* Full Name */}
            <Box>
              <Typography sx={{ fontSize: '0.8125rem', fontWeight: 500, color: colors.textSecondary, mb: 0.75 }}>Full Name</Typography>
              <Box component="input" value={editForm.name} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEditForm(f => ({ ...f, name: e.target.value }))} sx={inputSx} />
            </Box>

            {/* Designation dropdown */}
            <Box>
              <Typography sx={{ fontSize: '0.8125rem', fontWeight: 500, color: colors.textSecondary, mb: 0.75 }}>Designation</Typography>
              <Select
                value={editForm.designation}
                onChange={e => setEditForm(f => ({ ...f, designation: e.target.value }))}
                displayEmpty
                size="small"
                fullWidth
                sx={{ borderRadius: '10px', fontSize: '0.9375rem', '.MuiOutlinedInput-notchedOutline': { borderColor: colors.border } }}
              >
                <MenuItem value=""><em style={{ color: colors.textMuted }}>Select designation…</em></MenuItem>
                {DESIGNATION_OPTIONS.map(d => <MenuItem key={d} value={d}>{d}</MenuItem>)}
              </Select>
            </Box>

            {/* Role — managers can't change a field engineer's role */}
            {!isManagerCaller && (
            <Box>
              <Typography sx={{ fontSize: '0.8125rem', fontWeight: 500, color: colors.textSecondary, mb: 0.75 }}>Role</Typography>
              <Box sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 1 }}>
                {ROLE_OPTIONS.map(opt => (
                  <Box key={opt.value} onClick={() => setEditForm(f => ({ ...f, role: opt.value }))} sx={{ flex: 1, p: 1.25, borderRadius: '10px', border: `1.5px solid ${editForm.role === opt.value ? opt.color : colors.border}`, backgroundColor: editForm.role === opt.value ? opt.bg : 'transparent', cursor: 'pointer', textAlign: 'center', transition: 'all 140ms' }}>
                    <Typography sx={{ fontSize: '0.75rem', fontWeight: 600, color: editForm.role === opt.value ? opt.color : colors.textMuted }}>{opt.label}</Typography>
                  </Box>
                ))}
              </Box>
            </Box>
            )}

            {/* Project assignment — field engineers and managers are both scoped by assignment */}
            {(editForm.role === 'field_engineer' || editForm.role === 'manager') && (
              <Box>
                <Typography sx={{ fontSize: '0.8125rem', fontWeight: 500, color: colors.textSecondary, mb: 0.75 }}>
                  Assigned Projects
                  <Typography component="span" sx={{ fontSize: '0.75rem', color: colors.textMuted, ml: 0.75 }}>(controls what this user sees)</Typography>
                </Typography>
                {projectsLoading ? (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 1 }}>
                    <CircularProgress size={14} />
                    <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted }}>Loading projects…</Typography>
                  </Box>
                ) : projects.length === 0 ? (
                  <Typography sx={{ fontSize: '0.8125rem', color: colors.textMuted, py: 1 }}>No projects available.</Typography>
                ) : (
                  <Select
                    multiple
                    value={editForm.assignedProjectIds}
                    onChange={e => setEditForm(f => ({ ...f, assignedProjectIds: e.target.value as string[] }))}
                    displayEmpty
                    size="small"
                    fullWidth
                    input={<OutlinedInput />}
                    renderValue={(selected) => {
                      if ((selected as string[]).length === 0) return <em style={{ color: colors.textMuted }}>{editForm.role === 'manager' ? 'No projects assigned — manager sees nothing' : 'No projects assigned — user sees all'}</em>;
                      return (selected as string[]).map(id => projects.find(p => p.id === id)?.name ?? id).join(', ');
                    }}
                    sx={{ borderRadius: '10px', fontSize: '0.9375rem', '.MuiOutlinedInput-notchedOutline': { borderColor: colors.border } }}
                  >
                    {projects.map(p => (
                      <MenuItem key={p.id} value={p.id} sx={{ gap: 1 }}>
                        <Checkbox checked={editForm.assignedProjectIds.includes(p.id)} size="small" />
                        <ListItemText
                          primary={<Typography sx={{ fontSize: '0.875rem' }}>{p.name}</Typography>}
                          secondary={<Typography sx={{ fontSize: '0.75rem' }}>{p.status}</Typography>}
                        />
                      </MenuItem>
                    ))}
                  </Select>
                )}
              </Box>
            )}

            {/* Admin-only: managers cannot reset another user's password via API */}
            {!isManagerCaller && (
              <Box sx={{ pt: 0.5, borderTop: `1px solid ${colors.borderLight}` }}>
                <Typography sx={{ fontSize: '0.8125rem', fontWeight: 600, color: colors.textStrong, mb: 0.25 }}>Change Password</Typography>
                <Typography sx={{ fontSize: '0.75rem', color: colors.textMuted, mb: 0.875 }}>Leave blank to keep the current password unchanged.</Typography>
                <Box component="input" type="password" value={editForm.newPassword} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEditForm(f => ({ ...f, newPassword: e.target.value }))} placeholder="New password (min 8 chars)" sx={{ ...inputSx, fontFamily: 'monospace', letterSpacing: '0.04em' }} />
              </Box>
            )}
          </Box>
        </DialogContent>
        <Divider />
        <DialogActions sx={{ p: 2, gap: 1 }}>
          <MuiButton onClick={() => setEditTarget(null)} sx={{ borderRadius: '10px', textTransform: 'none', color: colors.textMuted }}>Cancel</MuiButton>
          <Button variant="primary" onClick={handleEdit} loading={editing} sx={{ borderRadius: '10px', px: 3 }}>Save Changes</Button>
        </DialogActions>
      </Dialog>

      {/* ── Delete Confirmation ────────────────────────────────────────────── */}
      <Dialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} maxWidth="xs" fullWidth slotProps={{ paper: { sx: { borderRadius: '20px' } } }}>
        <DialogTitle sx={{ fontSize: '1.0625rem', fontWeight: 700, pb: 1 }}>Delete User</DialogTitle>
        <Divider />
        <DialogContent sx={{ pt: 2 }}>
          <Typography sx={{ fontSize: '0.9375rem', color: colors.textSecondary }}>
            Permanently delete <strong>{deleteTarget?.name}</strong> ({deleteTarget?.email})?
            This action cannot be undone. The last administrator cannot be removed.
          </Typography>
          {deleteErr && (
            <Typography sx={{ mt: 1.5, fontSize: '0.8125rem', color: colors.danger }}>{deleteErr}</Typography>
          )}
        </DialogContent>
        <Divider />
        <DialogActions sx={{ p: 2, gap: 1 }}>
          <MuiButton onClick={() => { setDeleteTarget(null); setDeleteErr(''); }} sx={{ borderRadius: '10px', textTransform: 'none', color: colors.textMuted }}>Cancel</MuiButton>
          <MuiButton onClick={handleDelete} disabled={deleting} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 600, color: '#fff', backgroundColor: colors.danger, px: 2.5, '&:hover': { backgroundColor: '#b91c1c' } }}>
            {deleting ? <CircularProgress size={16} sx={{ color: '#fff' }} /> : 'Delete'}
          </MuiButton>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
