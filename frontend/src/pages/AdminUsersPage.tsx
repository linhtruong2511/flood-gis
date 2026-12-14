import axios from 'axios';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Lock,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  Shield,
  Unlock,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import AdminLayout from '../components/admin/AdminLayout';
import { useAuth } from '../context/AuthContext';
import {
  createAdminUser,
  fetchAdminUsers,
  lockAdminUser,
  unlockAdminUser,
  updateAdminUser,
  updateUserAdminUnits,
} from '../services/authService';
import { fetchAdminUnits } from '../services/basemapService';
import type { AdminUnitOption, AdminUserItem, UserRole } from '../types/gis';
import { extractErrorMessage } from '../utils/error';
import { formatDateTime } from '../utils/format';

type RoleFilter = 'ALL' | UserRole;
type StatusFilter = 'ALL' | 'ACTIVE' | 'LOCKED';

const ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: 'Quản trị viên',
  OFFICER: 'Cán bộ',
  CITIZEN: 'Người dân',
};

interface AdminUnitSelectorProps {
  provinces: Array<{ code: string; name: string }>;
  communes: AdminUnitOption[];
  selectedProvinces: string[];
  selectedCommunes: number[];
  unitSearch: string;
  onUnitSearchChange: (value: string) => void;
  onToggleProvince: (code: string) => void;
  onToggleCommune: (id: number) => void;
}

function AdminUnitSelector({
  provinces,
  communes,
  selectedProvinces,
  selectedCommunes,
  unitSearch,
  onUnitSearchChange,
  onToggleProvince,
  onToggleCommune,
}: AdminUnitSelectorProps) {
  const filteredCommunes = useMemo(() => {
    const q = unitSearch.trim().toLowerCase();
    if (!q) return communes;
    return communes.filter(
      (u) =>
        (u.commune_name || '').toLowerCase().includes(q) ||
        (u.province_name || '').toLowerCase().includes(q) ||
        (u.commune_code || '').toLowerCase().includes(q)
    );
  }, [communes, unitSearch]);

  return (
    <div className="assign-units-modal-body">
      <div className="form-group">
        <label>Cấp Tỉnh / Thành phố (bao gồm toàn bộ xã/phường trực thuộc):</label>
        <div className="assign-checkbox-grid">
          {provinces.map((prov) => {
            const checked = selectedProvinces.includes(prov.code);
            return (
              <label key={prov.code} className="assign-checkbox-item">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => onToggleProvince(prov.code)}
                />
                <span>
                  {prov.name} ({prov.code})
                </span>
              </label>
            );
          })}
        </div>
      </div>

      <div className="form-group">
        <label>Cấp Xã / Phường ({selectedCommunes.length} đã chọn):</label>
        <input
          type="text"
          value={unitSearch}
          onChange={(e) => onUnitSearchChange(e.target.value)}
          placeholder="Tìm nhanh tên xã/phường..."
          className="assign-unit-search"
        />
        <div className="assign-commune-list">
          {filteredCommunes.map((unit) => {
            const checked = selectedCommunes.includes(unit.id);
            return (
              <label key={unit.id} className="assign-checkbox-item">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => onToggleCommune(unit.id)}
                />
                <span>
                  {unit.commune_name} — {unit.province_name}
                </span>
              </label>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default function AdminUsersPage() {
  const { isAdmin, user: currentUser } = useAuth();

  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [adminUnits, setAdminUnits] = useState<AdminUnitOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [roleFilter, setRoleFilter] = useState<RoleFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [searchText, setSearchText] = useState('');

  // Modal tạo / sửa thông tin & vai trò tài khoản
  const [formOpen, setFormOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<AdminUserItem | null>(null);
  const [formUsername, setFormUsername] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formFirstName, setFormFirstName] = useState('');
  const [formLastName, setFormLastName] = useState('');
  const [formRole, setFormRole] = useState<UserRole>('OFFICER');
  const [formPassword, setFormPassword] = useState('');
  const [formPassword2, setFormPassword2] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [formSubmitting, setFormSubmitting] = useState(false);

  // Modal gán đơn vị hành chính (dùng chung state province/commune)
  const [assigningUser, setAssigningUser] = useState<AdminUserItem | null>(null);
  const [selectedProvinces, setSelectedProvinces] = useState<string[]>([]);
  const [selectedCommunes, setSelectedCommunes] = useState<number[]>([]);
  const [unitSearch, setUnitSearch] = useState('');
  const [savingUnits, setSavingUnits] = useState(false);

  // Confirm Khóa / Mở khóa
  const [lockDialog, setLockDialog] = useState<{
    mode: 'lock' | 'unlock';
    target: AdminUserItem;
  } | null>(null);
  const [lockBusyId, setLockBusyId] = useState<number | null>(null);

  const loadData = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const [usersData, unitsData] = await Promise.all([
        fetchAdminUsers(signal),
        fetchAdminUnits(false, signal),
      ]);
      if (signal?.aborted) return;
      setUsers(usersData);
      setAdminUnits(unitsData);
    } catch (err) {
      if (signal?.aborted || axios.isCancel(err)) return;
      setError(extractErrorMessage(err, 'Không thể tải danh sách người dùng và đơn vị hành chính.'));
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    void loadData(controller.signal);
    return () => controller.abort();
  }, [isAdmin, loadData]);

  const provinces = useMemo(() => {
    const map = new Map<string, string>();
    adminUnits.forEach((u) => {
      if (u.province_code && !map.has(u.province_code)) {
        map.set(u.province_code, u.province_name || u.province_code);
      }
    });
    return Array.from(map.entries()).map(([code, name]) => ({ code, name }));
  }, [adminUnits]);

  const filteredUsers = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
      if (statusFilter !== 'ALL' && u.status !== statusFilter) return false;
      if (!q) return true;
      const fullName = `${u.first_name || ''} ${u.last_name || ''}`.toLowerCase();
      return (
        u.username.toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        fullName.includes(q)
      );
    });
  }, [users, roleFilter, statusFilter, searchText]);

  const toggleProvince = (code: string) => {
    setSelectedProvinces((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const toggleCommune = (id: number) => {
    setSelectedCommunes((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const openCreateModal = () => {
    setNotice(null);
    setError(null);
    setFormError(null);
    setEditingUser(null);
    setFormUsername('');
    setFormEmail('');
    setFormFirstName('');
    setFormLastName('');
    setFormRole('OFFICER');
    setFormPassword('');
    setFormPassword2('');
    setSelectedProvinces([]);
    setSelectedCommunes([]);
    setUnitSearch('');
    setFormOpen(true);
  };

  const openEditModal = (target: AdminUserItem) => {
    setNotice(null);
    setError(null);
    setFormError(null);
    setEditingUser(target);
    setFormUsername(target.username);
    setFormEmail(target.email || '');
    setFormFirstName(target.first_name || '');
    setFormLastName(target.last_name || '');
    setFormRole(target.role);
    setFormPassword('');
    setFormPassword2('');
    setFormOpen(true);
  };

  const openAssignModal = (target: AdminUserItem) => {
    setError(null);
    setNotice(null);
    setUnitSearch('');
    setAssigningUser(target);
    setSelectedProvinces(
      target.assigned_admin_units
        .filter((item) => item.scope_level === 'PROVINCE' && item.province_code)
        .map((item) => item.province_code as string)
    );
    setSelectedCommunes(
      target.assigned_admin_units
        .filter((item) => item.scope_level === 'COMMUNE' && item.commune_gid !== null)
        .map((item) => item.commune_gid as number)
    );
  };

  const handleSubmitUserForm = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);

    if (!formEmail.trim()) {
      setFormError('Email không được để trống.');
      return;
    }

    if (!editingUser) {
      if (!formUsername.trim()) {
        setFormError('Tên đăng nhập không được để trống.');
        return;
      }
      if (!formPassword) {
        setFormError('Mật khẩu không được để trống khi tạo tài khoản.');
        return;
      }
    }

    if (formPassword && formPassword !== formPassword2) {
      setFormError('Mật khẩu xác nhận không khớp.');
      return;
    }

    setFormSubmitting(true);
    try {
      if (editingUser) {
        const updated = await updateAdminUser(editingUser.id, {
          email: formEmail.trim(),
          first_name: formFirstName.trim(),
          last_name: formLastName.trim(),
          role: formRole,
          ...(formPassword ? { password: formPassword, password2: formPassword2 } : {}),
        });
        setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
        setNotice(`Đã cập nhật tài khoản "${updated.username}".`);
      } else {
        const created = await createAdminUser({
          username: formUsername.trim(),
          email: formEmail.trim(),
          first_name: formFirstName.trim(),
          last_name: formLastName.trim(),
          role: formRole,
          password: formPassword,
          password2: formPassword2,
          ...(formRole === 'OFFICER'
            ? { province_codes: selectedProvinces, commune_ids: selectedCommunes }
            : {}),
        });
        setUsers((prev) => [...prev, created]);
        setNotice(`Đã tạo tài khoản "${created.username}" (${ROLE_LABELS[created.role]}).`);
      }
      setFormOpen(false);
    } catch (err) {
      setFormError(extractErrorMessage(err, 'Không thể lưu thông tin tài khoản.'));
    } finally {
      setFormSubmitting(false);
    }
  };

  const handleSaveAssignment = async () => {
    if (!assigningUser) return;
    setSavingUnits(true);
    setError(null);
    try {
      const res = await updateUserAdminUnits(assigningUser.id, {
        province_codes: selectedProvinces,
        commune_ids: selectedCommunes,
      });
      setUsers((prev) =>
        prev.map((u) =>
          u.id === assigningUser.id
            ? { ...u, assigned_admin_units: res.assigned_admin_units }
            : u
        )
      );
      setNotice(`Đã cập nhật đơn vị hành chính cho tài khoản "${assigningUser.username}".`);
      setAssigningUser(null);
    } catch (err) {
      setError(extractErrorMessage(err, 'Không thể cập nhật phân quyền đơn vị hành chính.'));
    } finally {
      setSavingUnits(false);
    }
  };

  const handleConfirmLockUnlock = async () => {
    if (!lockDialog) return;
    const { mode, target } = lockDialog;
    setLockBusyId(target.id);
    setError(null);
    setNotice(null);
    try {
      const updated =
        mode === 'lock'
          ? await lockAdminUser(target.id)
          : await unlockAdminUser(target.id);
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      setNotice(
        mode === 'lock'
          ? `Đã khóa tài khoản "${target.username}" và thu hồi phiên đăng nhập.`
          : `Đã mở khóa tài khoản "${target.username}".`
      );
      setLockDialog(null);
    } catch (err) {
      setError(
        extractErrorMessage(
          err,
          mode === 'lock' ? 'Không thể khóa tài khoản.' : 'Không thể mở khóa tài khoản.'
        )
      );
      setLockDialog(null);
    } finally {
      setLockBusyId(null);
    }
  };

  return (
    <AdminLayout>
      <div className="admin-container">
        <div className="admin-page-header">
          <div>
            <h1>Quản lý người dùng &amp; Phân quyền đơn vị</h1>
            <p className="admin-page-subtitle">
              Tạo tài khoản, gán vai trò, khóa/mở khóa tài khoản và phân công đơn vị hành chính
              cho Cán bộ theo FR-11 &amp; BR-09.
            </p>
          </div>
          <div className="admin-header-actions">
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => void loadData()}
              disabled={loading}
            >
              <RefreshCw size={15} className={loading ? 'spin' : ''} />
              <span>Làm mới</span>
            </button>
            <button type="button" className="btn btn-primary" onClick={openCreateModal}>
              <Plus size={16} />
              <span>Thêm người dùng</span>
            </button>
          </div>
        </div>

        {notice && (
          <div className="alert alert-success admin-alert-row" role="status">
            <CheckCircle2 size={16} />
            <span>{notice}</span>
          </div>
        )}

        {error && (
          <div className="alert alert-error admin-alert-row" role="alert">
            <AlertTriangle size={16} />
            <span>{error}</span>
          </div>
        )}

        <div className="admin-toolbar">
          <div className="admin-search-box">
            <Search size={15} />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Tìm theo tên đăng nhập, họ tên hoặc email..."
            />
          </div>

          <div className="admin-filter-chips">
            {(
              [
                { key: 'ALL', label: `Tất cả (${users.length})` },
                {
                  key: 'ADMIN',
                  label: `Admin (${users.filter((u) => u.role === 'ADMIN').length})`,
                },
                {
                  key: 'OFFICER',
                  label: `Cán bộ (${users.filter((u) => u.role === 'OFFICER').length})`,
                },
                {
                  key: 'CITIZEN',
                  label: `Người dân (${users.filter((u) => u.role === 'CITIZEN').length})`,
                },
              ] as const
            ).map((chip) => (
              <button
                key={chip.key}
                type="button"
                className={`chip-btn ${roleFilter === chip.key ? 'active' : ''}`}
                onClick={() => setRoleFilter(chip.key)}
              >
                {chip.label}
              </button>
            ))}

            <select
              className="admin-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              aria-label="Lọc theo trạng thái tài khoản"
            >
              <option value="ALL">Mọi trạng thái</option>
              <option value="ACTIVE">Đang hoạt động</option>
              <option value="LOCKED">Đã khóa</option>
            </select>
          </div>
        </div>

        <div className="admin-table-card">
          {loading ? (
            <div className="admin-empty-state">
              <Loader2 size={22} className="spin" />
              <span>Đang tải danh sách người dùng...</span>
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="admin-empty-state">
              <Users size={28} />
              <strong>Không tìm thấy người dùng phù hợp</strong>
            </div>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Tài khoản</th>
                    <th>Vai trò</th>
                    <th>Trạng thái</th>
                    <th>Đơn vị hành chính phụ trách</th>
                    <th>Ngày tạo</th>
                    <th className="text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredUsers.map((u) => {
                    const isSelf = currentUser?.id === u.id || currentUser?.username === u.username;
                    const isLocked = u.status === 'LOCKED' || !u.is_active;
                    const fullName = `${u.first_name || ''} ${u.last_name || ''}`.trim();
                    const isBusy = lockBusyId === u.id;

                    return (
                      <tr key={u.id} className={isLocked ? 'row-hidden' : ''}>
                        <td>
                          <div className="event-name-cell">
                            <strong>
                              {u.username}
                              {isSelf ? ' (Bạn)' : ''}
                            </strong>
                            {fullName && <span className="event-desc-sub">{fullName}</span>}
                            <span className="event-code-sub">{u.email || '—'}</span>
                          </div>
                        </td>
                        <td>
                          <span
                            className={`status-badge ${
                              u.role === 'ADMIN'
                                ? 'status-ongoing'
                                : u.role === 'OFFICER'
                                  ? 'status-visible'
                                  : 'status-hidden'
                            }`}
                          >
                            <Shield size={12} />
                            <span>{ROLE_LABELS[u.role] || u.role}</span>
                          </span>
                        </td>
                        <td>
                          {isLocked ? (
                            <span className="status-badge status-locked">
                              <Lock size={11} />
                              <span>Đã khóa</span>
                            </span>
                          ) : (
                            <span className="status-badge status-visible">Hoạt động</span>
                          )}
                        </td>
                        <td>
                          {u.role === 'ADMIN' ? (
                            <span className="text-muted">Toàn khu vực quản lý</span>
                          ) : u.role !== 'OFFICER' ? (
                            <span className="text-muted">—</span>
                          ) : u.assigned_admin_units.length === 0 ? (
                            <span className="text-warn-inline">Chưa gán đơn vị</span>
                          ) : (
                            <div className="assigned-units-pills">
                              {u.assigned_admin_units.map((item) => (
                                <span key={item.id} className="unit-pill">
                                  {item.scope_level === 'PROVINCE'
                                    ? `Tỉnh/TP: ${item.province_name || item.province_code}`
                                    : `${item.commune_name} (${item.province_name})`}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td>
                          <div className="zone-time-cell">{formatDateTime(u.date_joined)}</div>
                        </td>
                        <td>
                          <div className="admin-row-actions">
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              onClick={() => openEditModal(u)}
                              disabled={isBusy}
                            >
                              <Pencil size={13} />
                              <span>Sửa</span>
                            </button>
                            {u.role === 'OFFICER' && (
                              <button
                                type="button"
                                className="btn btn-outline btn-sm"
                                onClick={() => openAssignModal(u)}
                                disabled={isBusy}
                              >
                                <MapPin size={13} />
                                <span>Gán đơn vị</span>
                              </button>
                            )}
                            {!isSelf &&
                              (isLocked ? (
                                <button
                                  type="button"
                                  className="btn btn-outline btn-sm"
                                  onClick={() => setLockDialog({ mode: 'unlock', target: u })}
                                  disabled={isBusy}
                                >
                                  <Unlock size={13} />
                                  <span>Mở khóa</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="btn btn-outline btn-sm btn-danger-outline"
                                  onClick={() => setLockDialog({ mode: 'lock', target: u })}
                                  disabled={isBusy}
                                >
                                  <Lock size={13} />
                                  <span>Khóa</span>
                                </button>
                              ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Modal tạo / sửa người dùng */}
      {formOpen && (
        <div className="flood-modal-overlay event-modal-overlay" role="dialog" aria-modal="true">
          <div className="event-form-modal confirm-dialog-wide">
            <div className="flood-modal-header">
              <div className="flood-modal-title-wrap">
                <Users size={18} className="brand-icon" />
                <h3>
                  {editingUser
                    ? `Chỉnh sửa tài khoản ${editingUser.username}`
                    : 'Thêm tài khoản người dùng mới'}
                </h3>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setFormOpen(false)}
                disabled={formSubmitting}
              >
                <X size={18} />
              </button>
            </div>

            <form className="event-form-body" onSubmit={(e) => void handleSubmitUserForm(e)}>
              {formError && (
                <div className="alert alert-error admin-alert-row" role="alert">
                  <AlertTriangle size={15} />
                  <span>{formError}</span>
                </div>
              )}

              <div className="zone-editor-grid-2">
                <div className="form-group">
                  <label htmlFor="um-username">Tên đăng nhập *</label>
                  <input
                    id="um-username"
                    type="text"
                    value={formUsername}
                    onChange={(e) => setFormUsername(e.target.value)}
                    disabled={Boolean(editingUser)}
                    placeholder="vd: canbo.hanoi"
                    required
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="um-email">Email *</label>
                  <input
                    id="um-email"
                    type="email"
                    value={formEmail}
                    onChange={(e) => setFormEmail(e.target.value)}
                    placeholder="vd: canbo@example.com"
                    required
                  />
                </div>
              </div>

              <div className="zone-editor-grid-2">
                <div className="form-group">
                  <label htmlFor="um-first-name">Họ</label>
                  <input
                    id="um-first-name"
                    type="text"
                    value={formFirstName}
                    onChange={(e) => setFormFirstName(e.target.value)}
                    placeholder="Nguyễn"
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="um-last-name">Tên</label>
                  <input
                    id="um-last-name"
                    type="text"
                    value={formLastName}
                    onChange={(e) => setFormLastName(e.target.value)}
                    placeholder="Văn A"
                  />
                </div>
              </div>

              <div className="form-group">
                <label htmlFor="um-role">Vai trò *</label>
                <select
                  id="um-role"
                  value={formRole}
                  disabled={
                    Boolean(editingUser) &&
                    (currentUser?.id === editingUser?.id ||
                      currentUser?.username === editingUser?.username)
                  }
                  onChange={(e) => setFormRole(e.target.value as UserRole)}
                >
                  <option value="OFFICER">Cán bộ (OFFICER)</option>
                  <option value="CITIZEN">Người dân (CITIZEN)</option>
                  <option value="ADMIN">Quản trị viên (ADMIN)</option>
                </select>
              </div>

              <div className="zone-editor-grid-2">
                <div className="form-group">
                  <label htmlFor="um-pw">
                    {editingUser ? 'Mật khẩu mới (để trống nếu giữ nguyên)' : 'Mật khẩu *'}
                  </label>
                  <input
                    id="um-pw"
                    type="password"
                    value={formPassword}
                    onChange={(e) => setFormPassword(e.target.value)}
                    required={!editingUser}
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="um-pw2">
                    {editingUser ? 'Xác nhận mật khẩu mới' : 'Xác nhận mật khẩu *'}
                  </label>
                  <input
                    id="um-pw2"
                    type="password"
                    value={formPassword2}
                    onChange={(e) => setFormPassword2(e.target.value)}
                    required={!editingUser || Boolean(formPassword)}
                  />
                </div>
              </div>

              {!editingUser && formRole === 'OFFICER' && (
                <div className="user-initial-units-box">
                  <AdminUnitSelector
                    provinces={provinces}
                    communes={adminUnits}
                    selectedProvinces={selectedProvinces}
                    selectedCommunes={selectedCommunes}
                    unitSearch={unitSearch}
                    onUnitSearchChange={setUnitSearch}
                    onToggleProvince={toggleProvince}
                    onToggleCommune={toggleCommune}
                  />
                </div>
              )}

              <div className="export-modal-footer">
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => setFormOpen(false)}
                  disabled={formSubmitting}
                >
                  Hủy
                </button>
                <button type="submit" className="btn btn-primary" disabled={formSubmitting}>
                  {formSubmitting ? (
                    <Loader2 size={14} className="spin" />
                  ) : (
                    <Save size={14} />
                  )}
                  <span>
                    {formSubmitting
                      ? 'Đang lưu...'
                      : editingUser
                        ? 'Cập nhật tài khoản'
                        : 'Tạo tài khoản'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal gán đơn vị hành chính */}
      {assigningUser && (
        <div className="flood-modal-overlay event-modal-overlay" role="dialog" aria-modal="true">
          <div className="confirm-dialog confirm-dialog-wide">
            <div className="flood-modal-header">
              <div className="flood-modal-title-wrap">
                <MapPin size={18} className="brand-icon" />
                <h3>Gán đơn vị hành chính cho {assigningUser.username}</h3>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setAssigningUser(null)}
                disabled={savingUnits}
              >
                <X size={18} />
              </button>
            </div>

            <AdminUnitSelector
              provinces={provinces}
              communes={adminUnits}
              selectedProvinces={selectedProvinces}
              selectedCommunes={selectedCommunes}
              unitSearch={unitSearch}
              onUnitSearchChange={setUnitSearch}
              onToggleProvince={toggleProvince}
              onToggleCommune={toggleCommune}
            />

            <div className="export-modal-footer">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setAssigningUser(null)}
                disabled={savingUnits}
              >
                Hủy
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleSaveAssignment()}
                disabled={savingUnits}
              >
                {savingUnits ? <Loader2 size={14} className="spin" /> : <Save size={14} />}
                <span>{savingUnits ? 'Đang lưu...' : 'Lưu phân quyền'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal xác nhận Khóa / Mở khóa */}
      {lockDialog && (
        <div className="flood-modal-overlay event-modal-overlay" role="dialog" aria-modal="true">
          <div className="confirm-dialog">
            <div className="confirm-dialog-header">
              <AlertTriangle size={20} className="confirm-warn-icon" />
              <h3>
                {lockDialog.mode === 'lock'
                  ? 'Xác nhận khóa tài khoản'
                  : 'Xác nhận mở khóa tài khoản'}
              </h3>
            </div>
            <p className="confirm-dialog-body">
              {lockDialog.mode === 'lock' ? (
                <>
                  Bạn có chắc chắn muốn khóa tài khoản{' '}
                  <strong>{lockDialog.target.username}</strong>? Tài khoản sẽ bị đăng xuất ngay và
                  không thể truy cập các chức năng cần xác thực.
                </>
              ) : (
                <>
                  Bạn có chắc chắn muốn mở khóa tài khoản{' '}
                  <strong>{lockDialog.target.username}</strong>?
                </>
              )}
            </p>
            <div className="export-modal-footer">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setLockDialog(null)}
                disabled={lockBusyId === lockDialog.target.id}
              >
                Không
              </button>
              <button
                type="button"
                className={lockDialog.mode === 'lock' ? 'btn btn-danger' : 'btn btn-primary'}
                onClick={() => void handleConfirmLockUnlock()}
                disabled={lockBusyId === lockDialog.target.id}
              >
                {lockBusyId === lockDialog.target.id
                  ? 'Đang xử lý...'
                  : lockDialog.mode === 'lock'
                    ? 'Đồng ý khóa'
                    : 'Đồng ý mở khóa'}
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
