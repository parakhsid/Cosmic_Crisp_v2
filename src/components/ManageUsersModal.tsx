import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {useCallback, useEffect, useState} from 'react';
import {
  createAdminUserApi,
  deleteAdminUserApi,
  listAdminUsersApi,
  resetAdminUserPasswordApi,
  updateAdminUserRoleApi,
} from '../lib/apiClient';
import type {AuthUser, UserRole} from '../types/agronomy';

interface ManageUsersModalProps {
  currentUser: AuthUser;
  onClose: () => void;
}

export function ManageUsersModal({
  currentUser,
  onClose,
}: ManageUsersModalProps) {
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Add user form state
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [newRole, setNewRole] = useState<UserRole>('farmer');
  const [creating, setCreating] = useState(false);

  // Inline password reset state
  const [resetTargetId, setResetTargetId] = useState<string | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState('');
  const [resetting, setResetting] = useState(false);

  // Inline delete confirmation state
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listAdminUsersApi();
      setUsers(res.users);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load users.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const adminCount = users.filter((u) => u.role === 'admin').length;

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const trimmedUsername = newUsername.trim();
    if (!/^[a-zA-Z0-9._-]{3,32}$/.test(trimmedUsername)) {
      setError(
        'Username must be 3–32 characters using letters, numbers, dots, underscores, or hyphens.'
      );
      return;
    }
    if (newPassword.length < 8) {
      setError('Initial password must be at least 8 characters long.');
      return;
    }

    setCreating(true);
    try {
      const res = await createAdminUserApi({
        username: trimmedUsername,
        displayName: newDisplayName.trim() || trimmedUsername,
        password: newPassword,
        role: newRole,
      });
      setUsers(res.users);
      setNewUsername('');
      setNewDisplayName('');
      setNewPassword('');
      setNewRole('farmer');
      setNotice(`Account "${res.user.username}" created with private farm workspace.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create user.');
    } finally {
      setCreating(false);
    }
  };

  const handleRoleChange = async (user: AuthUser, nextRole: UserRole) => {
    if (user.role === nextRole) return;
    setError(null);
    setNotice(null);
    setBusyUserId(user.id);
    try {
      const res = await updateAdminUserRoleApi(user.id, nextRole);
      setUsers(res.users);
      setNotice(
        `Updated "${user.username}" role to ${nextRole === 'admin' ? 'Admin' : 'Farmer'}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update role.');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleResetPasswordSubmit = async (user: AuthUser) => {
    if (resetPasswordVal.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    setError(null);
    setNotice(null);
    setResetting(true);
    try {
      await resetAdminUserPasswordApi(user.id, resetPasswordVal);
      setResetTargetId(null);
      setResetPasswordVal('');
      setNotice(
        `Password reset for "${user.username}". Any previous sessions for this account were revoked.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset password.');
    } finally {
      setResetting(false);
    }
  };

  const handleDeleteUser = async (user: AuthUser) => {
    setError(null);
    setNotice(null);
    setBusyUserId(user.id);
    try {
      const res = await deleteAdminUserApi(user.id);
      setUsers(res.users);
      setConfirmDeleteId(null);
      setNotice(`Deleted user "${user.username}" and their private farm profiles.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete user.');
    } finally {
      setBusyUserId(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="manage-users-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[#E2E8F0] bg-white shadow-lg">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E2E8F0] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <Users className="h-5 w-5 text-[#15803D]" aria-hidden="true" />
            <div>
              <h2
                id="manage-users-title"
                className="font-display text-lg font-bold text-[#0F172A]"
              >
                Manage Users
              </h2>
              <p className="text-xs text-[#64748B]">
                Only administrators can add accounts, assign roles, reset passwords, or remove users.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close user management"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-[#B91C1C]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-[#F0FDF4] px-3.5 py-2.5 text-xs font-medium text-[#166534]"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#15803D]" aria-hidden="true" />
              <span>{notice}</span>
            </div>
          )}

          {/* Add New User Form */}
          <section className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-4">
            <div className="mb-3 flex items-center gap-2">
              <UserPlus className="h-4 w-4 text-[#15803D]" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-[#0F172A]">
                Add New User
              </h3>
            </div>
            <form
              onSubmit={handleCreateUser}
              className="grid grid-cols-1 gap-3 sm:grid-cols-2"
            >
              <div>
                <label
                  htmlFor="new-user-username"
                  className="block text-[11px] font-semibold uppercase tracking-wide text-[#475569]"
                >
                  Username
                </label>
                <input
                  id="new-user-username"
                  type="text"
                  required
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  placeholder="e.g. rajesh.patil"
                  className="mt-1 min-h-[38px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs text-[#0F172A] focus:border-[#15803D] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="new-user-display"
                  className="block text-[11px] font-semibold uppercase tracking-wide text-[#475569]"
                >
                  Display Name
                </label>
                <input
                  id="new-user-display"
                  type="text"
                  value={newDisplayName}
                  onChange={(e) => setNewDisplayName(e.target.value)}
                  placeholder="e.g. Rajesh Patil"
                  className="mt-1 min-h-[38px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs text-[#0F172A] focus:border-[#15803D] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="new-user-password"
                  className="block text-[11px] font-semibold uppercase tracking-wide text-[#475569]"
                >
                  Initial Password
                </label>
                <div className="relative mt-1">
                  <input
                    id="new-user-password"
                    type={showNewPassword ? 'text' : 'password'}
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="min-h-[38px] w-full rounded-lg border border-[#CBD5E1] bg-white pl-3 pr-9 text-xs text-[#0F172A] focus:border-[#15803D] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((v) => !v)}
                    aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                  >
                    {showNewPassword ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <label
                    htmlFor="new-user-role"
                    className="block text-[11px] font-semibold uppercase tracking-wide text-[#475569]"
                  >
                    Role
                  </label>
                  <select
                    id="new-user-role"
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as UserRole)}
                    className="mt-1 min-h-[38px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs font-medium text-[#0F172A] focus:border-[#15803D] focus:outline-none cursor-pointer"
                  >
                    <option value="farmer">Farmer</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>

                <button
                  type="submit"
                  disabled={creating}
                  className="min-h-[38px] rounded-lg bg-[#15803D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {creating ? 'Adding...' : 'Add User'}
                </button>
              </div>
            </form>
          </section>

          {/* Existing Users Directory */}
          <section>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#0F172A]">
                Workspace Accounts ({users.length})
              </h3>
              <span className="text-xs text-[#64748B]">
                Each user has isolated private farm profiles
              </span>
            </div>

            {loading ? (
              <div className="rounded-lg border border-[#E2E8F0] p-6 text-center text-xs text-[#64748B]">
                Loading user accounts...
              </div>
            ) : (
              <div className="divide-y divide-[#E2E8F0] rounded-lg border border-[#E2E8F0]">
                {users.map((u) => {
                  const isSelf = u.id === currentUser.id;
                  const isLastAdmin = u.role === 'admin' && adminCount <= 1;
                  const isBusy = busyUserId === u.id;
                  const isResetOpen = resetTargetId === u.id;
                  const isDeleteConfirm = confirmDeleteId === u.id;

                  return (
                    <div key={u.id} className="p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-[#0F172A] truncate">
                              {u.displayName}
                            </span>
                            {isSelf && (
                              <span className="text-[11px] font-semibold text-[#15803D]">
                                (You)
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[#64748B]">
                            <span>@{u.username}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {u.farmCount ?? 0}{' '}
                              {(u.farmCount ?? 0) === 1 ? 'farm' : 'farms'}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <div className="flex items-center gap-1.5">
                            <Shield
                              className={`h-3.5 w-3.5 ${
                                u.role === 'admin'
                                  ? 'text-[#15803D]'
                                  : 'text-[#94A3B8]'
                              }`}
                              aria-hidden="true"
                            />
                            <label htmlFor={`role-${u.id}`} className="sr-only">
                              Role for {u.username}
                            </label>
                            <select
                              id={`role-${u.id}`}
                              value={u.role}
                              disabled={isBusy || isLastAdmin}
                              title={
                                isLastAdmin
                                  ? 'Cannot demote the last remaining administrator'
                                  : 'Change user role'
                              }
                              onChange={(e) =>
                                void handleRoleChange(u, e.target.value as UserRole)
                              }
                              className="min-h-[34px] rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs font-medium text-[#0F172A] focus:border-[#15803D] focus:outline-none disabled:bg-[#F8FAFC] disabled:text-[#64748B] cursor-pointer disabled:cursor-not-allowed"
                            >
                              <option value="farmer">Farmer</option>
                              <option value="admin">Admin</option>
                            </select>
                          </div>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setConfirmDeleteId(null);
                              if (isResetOpen) {
                                setResetTargetId(null);
                                setResetPasswordVal('');
                              } else {
                                setResetTargetId(u.id);
                                setResetPasswordVal('');
                              }
                            }}
                            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
                          >
                            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                            Reset Password
                          </button>

                          {!isDeleteConfirm ? (
                            <button
                              type="button"
                              disabled={isSelf || isLastAdmin || isBusy}
                              title={
                                isSelf
                                  ? 'You cannot delete your own active account'
                                  : isLastAdmin
                                  ? 'Cannot delete the last remaining administrator'
                                  : `Delete ${u.username}`
                              }
                              onClick={() => {
                                setResetTargetId(null);
                                setConfirmDeleteId(u.id);
                              }}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs font-medium text-[#B91C1C] hover:bg-red-50 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              Delete
                            </button>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDeleteUser(u)}
                                className="min-h-[34px] rounded-lg bg-[#DC2626] px-2.5 text-xs font-semibold text-white hover:bg-[#B91C1C] cursor-pointer"
                              >
                                Confirm Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="min-h-[34px] rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs font-medium text-[#475569] hover:bg-[#F8FAFC] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      {isResetOpen && (
                        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
                          <input
                            type="password"
                            value={resetPasswordVal}
                            onChange={(e) => setResetPasswordVal(e.target.value)}
                            placeholder={`New password for @${u.username} (min 8 chars)`}
                            autoFocus
                            className="min-h-[34px] flex-1 min-w-[200px] rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs text-[#0F172A] focus:border-[#15803D] focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={resetting}
                            onClick={() => void handleResetPasswordSubmit(u)}
                            className="min-h-[34px] rounded-lg bg-[#0F172A] px-3 text-xs font-semibold text-white hover:bg-[#1E293B] disabled:opacity-60 cursor-pointer"
                          >
                            {resetting ? 'Saving...' : 'Save Password'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setResetTargetId(null);
                              setResetPasswordVal('');
                            }}
                            className="min-h-[34px] rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs font-medium text-[#475569] hover:bg-[#F1F5F9] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-[#E2E8F0] bg-[#F8FAFC] px-6 py-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] rounded-lg border border-[#CBD5E1] bg-white px-4 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9] cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
