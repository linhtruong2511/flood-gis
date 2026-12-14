import axios from 'axios';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Layers,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Navbar from '../components/Navbar';
import AdminLayout from '../components/admin/AdminLayout';
import {
  BOUNDARY_TYPE_LABELS,
  FLOOD_SEVERITY_STYLES,
  SEVERITY_FILTER_OPTIONS,
} from '../config/flood';
import { useAuth } from '../context/AuthContext';
import {
  cancelFloodZone,
  fetchManageFloodZones,
  restoreFloodZone,
} from '../services/floodService';
import type { FloodZoneManageItem } from '../types/gis';
import { extractErrorMessage } from '../utils/error';
import { formatDateTime, formatNumber } from '../utils/format';

type ZoneManageStatusFilter = 'ALL' | 'ACTIVE' | 'RECEDED' | 'CANCELLED';

interface ConfirmZoneDialog {
  mode: 'cancel' | 'restore';
  zone: FloodZoneManageItem;
}

export default function FloodZonesManagePage() {
  const { isAdmin, canManageZones, user } = useAuth();
  const navigate = useNavigate();

  const [items, setItems] = useState<FloodZoneManageItem[]>([]);
  const [count, setCount] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState<ZoneManageStatusFilter>('ALL');
  const [severityFilter, setSeverityFilter] = useState('');

  const [confirmDialog, setConfirmDialog] = useState<ConfirmZoneDialog | null>(null);
  const [actionBusyId, setActionBusyId] = useState<number | null>(null);

  const loadZones = useCallback(
    async (targetPage: number, signal?: AbortSignal) => {
      if (!canManageZones) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const res = await fetchManageFloodZones(
          {
            q: searchText,
            status: statusFilter,
            severity: severityFilter,
            page: targetPage,
            page_size: 20,
          },
          signal
        );
        if (signal?.aborted) return;
        setItems(res.results);
        setCount(res.count);
        setPage(res.page);
        setTotalPages(res.total_pages);
      } catch (err) {
        if (signal?.aborted || axios.isCancel(err)) return;
        setError(extractErrorMessage(err, 'Không thể tải danh sách vùng ngập.'));
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [canManageZones, searchText, severityFilter, statusFilter]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadZones(1, controller.signal);
    return () => controller.abort();
  }, [loadZones]);

  const handleConfirmAction = async () => {
    if (!confirmDialog) return;
    const { mode, zone } = confirmDialog;
    setActionBusyId(zone.id);
    setError(null);
    setNotice(null);
    try {
      if (mode === 'cancel') {
        await cancelFloodZone(zone.id);
        setNotice(`Đã hủy mềm vùng ngập ${zone.code}.`);
      } else {
        await restoreFloodZone(zone.id);
        setNotice(`Đã khôi phục vùng ngập ${zone.code}.`);
      }
      setConfirmDialog(null);
      await loadZones(page);
    } catch (err) {
      setError(
        extractErrorMessage(
          err,
          mode === 'cancel' ? 'Không thể hủy vùng ngập.' : 'Không thể khôi phục vùng ngập.'
        )
      );
      setConfirmDialog(null);
    } finally {
      setActionBusyId(null);
    }
  };

  const content = (
    <div className="admin-container">
      <div className="admin-page-header">
        <div>
          <h1>Quản lý vùng ngập</h1>
          <p className="admin-page-subtitle">
            Theo dõi, chỉnh sửa ranh giới trên bản đồ, hủy mềm và khôi phục các vùng ngập (FR-02).
          </p>
        </div>
        <div className="admin-header-actions">
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => void loadZones(page)}
            disabled={loading}
          >
            <RefreshCw size={15} className={loading ? 'spin' : ''} />
            <span>Làm mới</span>
          </button>
          <Link to="/" className="btn btn-primary">
            <Plus size={16} />
            <span>Mở bản đồ để thêm vùng</span>
          </Link>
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
            placeholder="Tìm theo mã vùng, ghi chú, tên đợt ngập..."
          />
        </div>

        <select
          className="admin-select"
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value)}
          aria-label="Lọc theo mức độ ngập"
        >
          <option value="">Tất cả mức ngập</option>
          {SEVERITY_FILTER_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <div className="admin-filter-chips">
          {(
            [
              { key: 'ALL', label: 'Tất cả' },
              { key: 'ACTIVE', label: 'Đang ngập' },
              { key: 'RECEDED', label: 'Đã rút' },
              { key: 'CANCELLED', label: 'Đã hủy' },
            ] as const
          ).map((chip) => (
            <button
              key={chip.key}
              type="button"
              className={`chip-btn ${statusFilter === chip.key ? 'active' : ''}`}
              onClick={() => setStatusFilter(chip.key)}
            >
              {chip.label}
            </button>
          ))}
        </div>
      </div>

      <div className="admin-table-card">
        {loading ? (
          <div className="admin-empty-state">
            <Loader2 size={22} className="spin" />
            <span>Đang tải danh sách vùng ngập...</span>
          </div>
        ) : items.length === 0 ? (
          <div className="admin-empty-state">
            <Layers size={28} />
            <strong>Không có vùng ngập phù hợp</strong>
            <p>
              {canManageZones
                ? 'Thử thay đổi bộ lọc hoặc quay lại bản đồ để thêm vùng ngập mới.'
                : 'Tài khoản chưa được cấp quyền quản lý vùng ngập.'}
            </p>
          </div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Mã vùng / Đợt ngập</th>
                  <th>Đơn vị hành chính</th>
                  <th className="text-right">Diện tích</th>
                  <th className="text-right">Độ sâu / Mức</th>
                  <th>Thời gian</th>
                  <th>Trạng thái</th>
                  <th className="text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {items.map((zone) => {
                  const severity = FLOOD_SEVERITY_STYLES[zone.severity_level];
                  const isBusy = actionBusyId === zone.id;
                  const canEditZone =
                    !zone.is_cancelled &&
                    (zone.can_edit ?? (user?.id !== undefined && zone.created_by.id === user.id));
                  return (
                    <tr key={zone.id} className={zone.is_cancelled ? 'row-hidden' : ''}>
                      <td>
                        <div className="event-name-cell">
                          <strong>{zone.code}</strong>
                          <span className="event-code-sub">
                            {zone.flood_event ? zone.flood_event.name : 'Vùng độc lập'} •{' '}
                            {BOUNDARY_TYPE_LABELS[zone.boundary_type]} • Tạo bởi{' '}
                            {zone.created_by.username}
                          </span>
                        </div>
                      </td>
                      <td>
                        {zone.communes.length > 0 ? (
                          <span className="zone-communes-cell">
                            {zone.communes.map((c) => c.commune_name).join(', ')}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="text-right">{formatNumber(zone.area_ha, 2)} ha</td>
                      <td className="text-right">
                        <div>{zone.max_depth_cm} cm</div>
                        <span
                          className="severity-pill severity-pill-sm"
                          style={{
                            borderColor: severity.color,
                            color: severity.color,
                            backgroundColor: `${severity.fillColor}20`,
                          }}
                        >
                          {severity.label}
                        </span>
                      </td>
                      <td>
                        <div className="zone-time-cell">
                          <span>{formatDateTime(zone.started_at)}</span>
                          <span className="event-code-sub">
                            → {zone.ended_at ? formatDateTime(zone.ended_at) : 'Đang ngập'}
                          </span>
                        </div>
                      </td>
                      <td>
                        {zone.is_cancelled ? (
                          <span className="status-badge status-hidden">Đã hủy</span>
                        ) : zone.is_active ? (
                          <span className="status-badge status-ongoing">Đang ngập</span>
                        ) : (
                          <span className="status-badge status-visible">Đã rút</span>
                        )}
                      </td>
                      <td>
                        <div className="admin-row-actions">
                          {!zone.is_cancelled && (
                            <>
                              <button
                                type="button"
                                className="btn btn-outline btn-sm"
                                onClick={() => navigate(`/?zoneId=${zone.id}`)}
                                title="Xem trên bản đồ"
                              >
                                <MapPin size={13} />
                                <span>Xem</span>
                              </button>
                              {canEditZone && (
                                <>
                                  <button
                                    type="button"
                                    className="btn btn-outline btn-sm"
                                    onClick={() => navigate(`/?editZone=${zone.id}`)}
                                    disabled={isBusy}
                                  >
                                    <Pencil size={13} />
                                    <span>Sửa</span>
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-outline btn-sm btn-danger-outline"
                                    onClick={() => setConfirmDialog({ mode: 'cancel', zone })}
                                    disabled={isBusy}
                                  >
                                    <Trash2 size={13} />
                                    <span>Hủy</span>
                                  </button>
                                </>
                              )}
                            </>
                          )}
                          {zone.is_cancelled && isAdmin && (
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              onClick={() => setConfirmDialog({ mode: 'restore', zone })}
                              disabled={isBusy}
                            >
                              <RotateCcw size={13} />
                              <span>Khôi phục</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 && (
          <div className="admin-pagination">
            <span>
              Tổng {count} vùng • Trang {page}/{totalPages}
            </span>
            <div className="admin-pagination-actions">
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={page <= 1 || loading}
                onClick={() => void loadZones(page - 1)}
              >
                Trang trước
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={page >= totalPages || loading}
                onClick={() => void loadZones(page + 1)}
              >
                Trang sau
              </button>
            </div>
          </div>
        )}
      </div>

      {confirmDialog && (
        <div className="flood-modal-overlay event-modal-overlay" role="dialog" aria-modal="true">
          <div className="confirm-dialog">
            <div className="confirm-dialog-header">
              <AlertTriangle size={20} className="confirm-warn-icon" />
              <h3>
                {confirmDialog.mode === 'cancel'
                  ? 'Xác nhận hủy vùng ngập (BR-08)'
                  : 'Xác nhận khôi phục vùng ngập (BR-08)'}
              </h3>
            </div>
            <p className="confirm-dialog-body">
              {confirmDialog.mode === 'cancel' ? (
                <>
                  Bạn có chắc chắn muốn hủy mềm vùng ngập{' '}
                  <strong>{confirmDialog.zone.code}</strong>? Vùng sẽ ẩn khỏi bản đồ và thống kê,
                  nhưng vẫn lưu lịch sử.
                </>
              ) : (
                <>
                  Bạn có chắc chắn muốn khôi phục vùng ngập{' '}
                  <strong>{confirmDialog.zone.code}</strong> để hiển thị lại trên bản đồ và thống
                  kê?
                </>
              )}
            </p>
            <div className="export-modal-footer">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setConfirmDialog(null)}
                disabled={actionBusyId === confirmDialog.zone.id}
              >
                Không
              </button>
              <button
                type="button"
                className={confirmDialog.mode === 'cancel' ? 'btn btn-danger' : 'btn btn-primary'}
                onClick={() => void handleConfirmAction()}
                disabled={actionBusyId === confirmDialog.zone.id}
              >
                {actionBusyId === confirmDialog.zone.id
                  ? 'Đang xử lý...'
                  : confirmDialog.mode === 'cancel'
                    ? 'Đồng ý hủy'
                    : 'Đồng ý khôi phục'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  if (isAdmin) {
    return <AdminLayout>{content}</AdminLayout>;
  }

  return (
    <div className="app-shell">
      <Navbar showSidebarToggle={false} />
      <main className="officer-manage-shell">
        {!canManageZones ? (
          <div className="admin-access-denied">
            <AlertTriangle size={28} />
            <h2>Không có quyền truy cập</h2>
            <p>
              Chức năng quản lý vùng ngập chỉ dành cho Cán bộ hoặc Quản trị viên. Tài khoản{' '}
              <strong>{user?.username || 'hiện tại'}</strong> không có quyền này.
            </p>
            <Link to="/" className="btn btn-primary">
              <ArrowLeft size={16} />
              <span>Quay lại bản đồ</span>
            </Link>
          </div>
        ) : (
          content
        )}
      </main>
    </div>
  );
}
