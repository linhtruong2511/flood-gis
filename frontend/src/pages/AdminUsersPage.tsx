import axios from 'axios';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  MapPin,
  RefreshCw,
  Save,
  Search,
  Shield,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import AdminLayout from '../components/admin/AdminLayout';
import { useAuth } from '../context/AuthContext';
import { fetchAdminUsers, updateUserAdminUnits } from '../services/authService';
import { fetchAdminUnits } from '../services/basemapService';
import type { AdminUnitOption, AdminUserItem } from '../types/gis';
import { extractErrorMessage } from '../utils/error';

export default function AdminUsersPage() {
  const { isAdmin } = useAuth();

  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [adminUnits, setAdminUnits] = useState<AdminUnitOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [roleFilter, setRoleFilter] = useState<'ALL' | 'OFFICER'>('OFFICER');
  const [searchText, setSearchText] = useState('');

  const [editingUser, setEditingUser] = useState<AdminUserItem | null>(null);
  const [selectedProvinces, setSelectedProvinces] = useState<string[]>([]);
  const [selectedCommunes, setSelectedCommunes] = useState<number[]>([]);
  const [unitSearch, setUnitSearch] = useState('');
  const [saving, setSaving] = useState(false);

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
      setError(extractErrorMessage(err, 'Không thể tải danh sách tài khoản và đơn vị hành chính.'));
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
      if (roleFilter === 'OFFICER' && u.role !== 'OFFICER') return false;
      if (!q) return true;
      return (
        u.username.toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q)
      );
    });
  }, [users, roleFilter, searchText]);

  const filteredCommunes = useMemo(() => {
    const q = unitSearch.trim().toLowerCase();
    if (!q) return adminUnits;
    return adminUnits.filter(
      (u) =>
        (u.commune_name || '').toLowerCase().includes(q) ||
        (u.province_name || '').toLowerCase().includes(q) ||
        (u.commune_code || '').toLowerCase().includes(q)
    );
  }, [adminUnits, unitSearch]);

  const openAssignModal = (target: AdminUserItem) => {
    setError(null);
    setNotice(null);
    setUnitSearch('');
    setEditingUser(target);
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

  const handleSaveAssignment = async () => {
    if (!editingUser) return;
    setSaving(true);
    setError(null);
    try {
      const res = await updateUserAdminUnits(editingUser.id, {
        province_codes: selectedProvinces,
        commune_ids: selectedCommunes,
      });
      setUsers((prev) =>
        prev.map((u) =>
          u.id === editingUser.id
            ? { ...u, assigned_admin_units: res.assigned_admin_units }
            : u
        )
      );
      setNotice(`Đã cập nhật đơn vị hành chính cho tài khoản "${editingUser.username}".`);
      setEditingUser(null);
    } catch (err) {
      setError(extractErrorMessage(err, 'Không thể cập nhật phân quyền đơn vị hành chính.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminLayout>
      <div className="admin-container">
        <div className="admin-page-header">
          <div>
            <h1>Phân quyền đơn vị hành chính</h1>
            <p className="admin-page-subtitle">
              Gán một hoặc nhiều đơn vị hành chính (cấp tỉnh hoặc xã) cho Cán bộ để thực thi BR-09
              và nhận thông báo lấn đơn vị (BR-10).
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
              placeholder="Tìm theo username hoặc email..."
            />
          </div>

          <div className="admin-filter-chips">
            <button
              type="button"
              className={`chip-btn ${roleFilter === 'OFFICER' ? 'active' : ''}`}
              onClick={() => setRoleFilter('OFFICER')}
            >
              Cán bộ ({users.filter((u) => u.role === 'OFFICER').length})
            </button>
            <button
              type="button"
              className={`chip-btn ${roleFilter === 'ALL' ? 'active' : ''}`}
              onClick={() => setRoleFilter('ALL')}
            >
              Tất cả ({users.length})
            </button>
          </div>
        </div>

        <div className="admin-table-card">
          {loading ? (
            <div className="admin-empty-state">
              <Loader2 size={22} className="spin" />
              <span>Đang tải danh sách tài khoản...</span>
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="admin-empty-state">
              <Users size={28} />
              <strong>Không tìm thấy tài khoản</strong>
            </div>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Tài khoản</th>
                    <th>Vai trò</th>
                    <th>Đơn vị hành chính được giao</th>
                    <th className="text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredUsers.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <div className="event-name-cell">
                          <strong>{u.username}</strong>
                          <span className="event-code-sub">{u.email || '—'}</span>
                        </div>
                      </td>
                      <td>
                        <span className="status-badge status-visible">
                          <Shield size={12} />
                          <span>{u.role}</span>
                        </span>
                      </td>
                      <td>
                        {u.role === 'ADMIN' ? (
                          <span className="text-muted">Toàn khu vực quản lý (Mặc định Admin)</span>
                        ) : u.assigned_admin_units.length === 0 ? (
                          <span className="text-muted">Chưa được giao đơn vị nào</span>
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
                        <div className="admin-row-actions">
                          {u.role === 'OFFICER' && (
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              onClick={() => openAssignModal(u)}
                            >
                              <MapPin size={13} />
                              <span>Gán đơn vị</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {editingUser && (
        <div className="flood-modal-overlay event-modal-overlay" role="dialog" aria-modal="true">
          <div className="confirm-dialog confirm-dialog-wide">
            <div className="flood-modal-header">
              <div className="flood-modal-title-wrap">
                <MapPin size={18} className="brand-icon" />
                <h3>Gán đơn vị hành chính cho {editingUser.username}</h3>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setEditingUser(null)}
                disabled={saving}
              >
                <X size={18} />
              </button>
            </div>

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
                          onChange={() =>
                            setSelectedProvinces((prev) =>
                              checked
                                ? prev.filter((c) => c !== prov.code)
                                : [...prev, prov.code]
                            )
                          }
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
                  onChange={(e) => setUnitSearch(e.target.value)}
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
                          onChange={() =>
                            setSelectedCommunes((prev) =>
                              checked ? prev.filter((id) => id !== unit.id) : [...prev, unit.id]
                            )
                          }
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

            <div className="export-modal-footer">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setEditingUser(null)}
                disabled={saving}
              >
                Hủy
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleSaveAssignment()}
                disabled={saving}
              >
                {saving ? <Loader2 size={14} className="spin" /> : <Save size={14} />}
                <span>{saving ? 'Đang lưu...' : 'Lưu phân quyền'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
