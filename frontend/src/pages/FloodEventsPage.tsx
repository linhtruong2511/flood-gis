import axios from 'axios';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import Navbar from '../components/Navbar';
import FloodEventFormModal from '../components/flood/FloodEventFormModal';
import { EVENT_TYPE_LABELS } from '../config/flood';
import { useAuth } from '../context/AuthContext';
import {
  deleteFloodEvent,
  fetchAdminFloodEvents,
  hideFloodEvent,
  unhideFloodEvent,
} from '../services/floodService';
import type {
  FloodEvent,
  FloodEventDeleteBlockedError,
  FloodEventStatus,
} from '../types/gis';
import { extractErrorMessage } from '../utils/error';
import { formatDateTime } from '../utils/format';

type StatusFilter = 'ALL' | FloodEventStatus;

interface ConfirmDialogState {
  mode: 'delete' | 'hide';
  event: FloodEvent;
}

export default function FloodEventsPage() {
  const { isAdmin, user } = useAuth();

  const [events, setEvents] = useState<FloodEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');

  const [formModalOpen, setFormModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<FloodEvent | null>(null);

  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);
  const [actionLoadingId, setActionLoadingId] = useState<number | null>(null);

  const loadEvents = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchAdminFloodEvents(signal);
      if (signal?.aborted) return;
      setEvents(data);
    } catch (err) {
      if (signal?.aborted || axios.isCancel(err)) return;
      setError(extractErrorMessage(err, 'Không thể tải danh sách đợt ngập.'));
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
    void loadEvents(controller.signal);
    return () => controller.abort();
  }, [isAdmin, loadEvents]);

  const filteredEvents = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    return events.filter((ev) => {
      if (statusFilter !== 'ALL' && ev.status !== statusFilter) return false;
      if (!query) return true;
      return (
        ev.name.toLowerCase().includes(query) ||
        ev.code.toLowerCase().includes(query) ||
        (ev.description ?? '').toLowerCase().includes(query)
      );
    });
  }, [events, searchText, statusFilter]);

  const handleOpenCreate = () => {
    setNotice(null);
    setEditingEvent(null);
    setFormModalOpen(true);
  };

  const handleOpenEdit = (event: FloodEvent) => {
    setNotice(null);
    setEditingEvent(event);
    setFormModalOpen(true);
  };

  const handleSaved = (_savedEvent: FloodEvent, mode: 'create' | 'edit') => {
    setFormModalOpen(false);
    setEditingEvent(null);
    setNotice(
      mode === 'create'
        ? 'Thêm đợt ngập thành công.'
        : 'Cập nhật đợt ngập thành công.'
    );
    void loadEvents();
  };

  const handleClickDelete = (event: FloodEvent) => {
    setNotice(null);
    setError(null);
    const hasAnyZones = Boolean(event.has_zones || event.zone_count > 0);
    setConfirmDialog({
      mode: hasAnyZones ? 'hide' : 'delete',
      event,
    });
  };

  const handleConfirmDialog = async () => {
    if (!confirmDialog) return;
    const { mode, event } = confirmDialog;
    setActionLoadingId(event.id);
    setError(null);
    try {
      if (mode === 'delete') {
        await deleteFloodEvent(event.id);
        setConfirmDialog(null);
        setNotice(`Đã xóa đợt ngập "${event.name}".`);
        await loadEvents();
      } else {
        await hideFloodEvent(event.id);
        setConfirmDialog(null);
        setNotice(`Đã ẩn đợt ngập "${event.name}". Các vùng ngập thuộc đợt vẫn được giữ nguyên.`);
        await loadEvents();
      }
    } catch (err) {
      if (
        mode === 'delete' &&
        axios.isAxiosError<FloodEventDeleteBlockedError>(err) &&
        err.response?.status === 409 &&
        err.response.data?.can_hide
      ) {
        setConfirmDialog({ mode: 'hide', event });
        return;
      }
      setError(
        extractErrorMessage(
          err,
          mode === 'delete' ? 'Không thể xóa đợt ngập.' : 'Không thể ẩn đợt ngập.'
        )
      );
      setConfirmDialog(null);
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleUnhide = async (event: FloodEvent) => {
    setNotice(null);
    setError(null);
    setActionLoadingId(event.id);
    try {
      await unhideFloodEvent(event.id);
      setNotice(`Đã hiển thị lại đợt ngập "${event.name}".`);
      await loadEvents();
    } catch (err) {
      setError(extractErrorMessage(err, 'Không thể hiển thị lại đợt ngập.'));
    } finally {
      setActionLoadingId(null);
    }
  };

  return (
    <div className="app-shell">
      <Navbar showSidebarToggle={false} />

      <main className="admin-page-main">
        {!isAdmin ? (
          <div className="admin-access-denied">
            <AlertTriangle size={28} />
            <h2>Không có quyền truy cập</h2>
            <p>
              Chức năng Quản lý đợt ngập chỉ dành cho Quản trị viên. Tài khoản hiện tại (
              <strong>{user?.username || 'Chưa xác định'}</strong>) không có quyền thực hiện thao
              tác này.
            </p>
            <Link to="/" className="btn btn-primary">
              <ArrowLeft size={16} />
              <span>Quay lại bản đồ</span>
            </Link>
          </div>
        ) : (
          <div className="admin-container">
            <div className="admin-page-header">
              <div>
                <div className="admin-breadcrumb">
                  <Link to="/" className="admin-back-link">
                    <ArrowLeft size={15} />
                    <span>Quay lại bản đồ</span>
                  </Link>
                </div>
                <h1>Quản lý đợt ngập</h1>
                <p className="admin-page-subtitle">
                  Thêm, sửa, ẩn hoặc xóa đợt ngập để gom nhóm và thống kê các vùng ngập theo nguyên
                  nhân (UC009 – UC012).
                </p>
              </div>
              <div className="admin-header-actions">
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => void loadEvents()}
                  disabled={loading}
                >
                  <RefreshCw size={15} className={loading ? 'spin' : ''} />
                  <span>Làm mới</span>
                </button>
                <button type="button" className="btn btn-primary" onClick={handleOpenCreate}>
                  <Plus size={16} />
                  <span>Thêm đợt ngập</span>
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
                  placeholder="Tìm theo tên, mã đợt hoặc mô tả..."
                />
              </div>

              <div className="admin-filter-chips">
                {(
                  [
                    { key: 'ALL', label: `Tất cả (${events.length})` },
                    {
                      key: 'VISIBLE',
                      label: `Hiển thị (${events.filter((e) => e.status === 'VISIBLE').length})`,
                    },
                    {
                      key: 'HIDDEN',
                      label: `Đã ẩn (${events.filter((e) => e.status === 'HIDDEN').length})`,
                    },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className={`chip-btn ${statusFilter === item.key ? 'active' : ''}`}
                    onClick={() => setStatusFilter(item.key)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="admin-table-card">
              {loading ? (
                <div className="admin-empty-state">
                  <Loader2 size={22} className="spin" />
                  <span>Đang tải danh sách đợt ngập...</span>
                </div>
              ) : events.length === 0 ? (
                <div className="admin-empty-state">
                  <Calendar size={28} />
                  <strong>Chưa có đợt ngập</strong>
                  <p>Nhấn nút “Thêm đợt ngập” để tạo đợt ngập đầu tiên.</p>
                </div>
              ) : filteredEvents.length === 0 ? (
                <div className="admin-empty-state">
                  <Search size={24} />
                  <strong>Không tìm thấy đợt ngập phù hợp</strong>
                  <p>Thử thay đổi từ khóa hoặc bộ lọc trạng thái.</p>
                </div>
              ) : (
                <div className="admin-table-wrap">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>Tên đợt</th>
                        <th>Loại</th>
                        <th>Thời điểm bắt đầu</th>
                        <th>Thời điểm kết thúc</th>
                        <th className="text-right">Số vùng ngập</th>
                        <th>Trạng thái</th>
                        <th className="text-right">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredEvents.map((ev) => {
                        const isHidden = ev.status === 'HIDDEN';
                        const isBusy = actionLoadingId === ev.id;
                        return (
                          <tr key={ev.id} className={isHidden ? 'row-hidden' : ''}>
                            <td>
                              <div className="event-name-cell">
                                <strong>{ev.name}</strong>
                                <span className="event-code-sub">{ev.code}</span>
                                {ev.description && (
                                  <span className="event-desc-sub">{ev.description}</span>
                                )}
                              </div>
                            </td>
                            <td>{EVENT_TYPE_LABELS[ev.event_type] || ev.event_type}</td>
                            <td>{formatDateTime(ev.started_at)}</td>
                            <td>
                              {ev.ended_at ? (
                                formatDateTime(ev.ended_at)
                              ) : (
                                <span className="status-badge status-ongoing">Đang diễn ra</span>
                              )}
                            </td>
                            <td className="text-right">{ev.zone_count}</td>
                            <td>
                              {isHidden ? (
                                <span className="status-badge status-hidden">
                                  <EyeOff size={12} />
                                  <span>Đã ẩn</span>
                                </span>
                              ) : (
                                <span className="status-badge status-visible">
                                  <Eye size={12} />
                                  <span>Hiển thị</span>
                                </span>
                              )}
                            </td>
                            <td>
                              <div className="admin-row-actions">
                                <button
                                  type="button"
                                  className="btn btn-outline btn-sm"
                                  onClick={() => handleOpenEdit(ev)}
                                  disabled={isBusy}
                                >
                                  <Pencil size={13} />
                                  <span>Sửa</span>
                                </button>
                                {isHidden ? (
                                  <button
                                    type="button"
                                    className="btn btn-outline btn-sm"
                                    onClick={() => void handleUnhide(ev)}
                                    disabled={isBusy}
                                  >
                                    <Eye size={13} />
                                    <span>Hiện lại</span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    className="btn btn-outline btn-sm btn-danger-outline"
                                    onClick={() => handleClickDelete(ev)}
                                    disabled={isBusy}
                                  >
                                    <Trash2 size={13} />
                                    <span>Xóa</span>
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
            </div>
          </div>
        )}
      </main>

      <FloodEventFormModal
        open={formModalOpen}
        editingEvent={editingEvent}
        onClose={() => {
          setFormModalOpen(false);
          setEditingEvent(null);
        }}
        onSaved={handleSaved}
      />

      {confirmDialog && (
        <div className="flood-modal-overlay event-modal-overlay" role="dialog" aria-modal="true">
          <div className="confirm-dialog">
            <div className="confirm-dialog-header">
              <AlertTriangle size={20} className="confirm-warn-icon" />
              <h3>
                {confirmDialog.mode === 'delete'
                  ? 'Xác nhận xóa đợt ngập'
                  : 'Đợt ngập đã có vùng ngập, chỉ có thể ẩn'}
              </h3>
            </div>
            <p className="confirm-dialog-body">
              {confirmDialog.mode === 'delete' ? (
                <>
                  Bạn có chắc chắn muốn xóa vĩnh viễn đợt ngập{' '}
                  <strong>{confirmDialog.event.name}</strong> ({confirmDialog.event.code})?
                </>
              ) : (
                <>
                  Đợt ngập <strong>{confirmDialog.event.name}</strong> đã có vùng ngập gắn kèm nên
                  không thể xóa theo BR-08. Bạn có muốn <strong>ẩn</strong> đợt ngập này không?
                  (Các vùng ngập thuộc đợt vẫn được giữ nguyên).
                </>
              )}
            </p>
            <div className="export-modal-footer">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setConfirmDialog(null)}
                disabled={actionLoadingId === confirmDialog.event.id}
              >
                Không
              </button>
              <button
                type="button"
                className={confirmDialog.mode === 'delete' ? 'btn btn-danger' : 'btn btn-primary'}
                onClick={() => void handleConfirmDialog()}
                disabled={actionLoadingId === confirmDialog.event.id}
              >
                {actionLoadingId === confirmDialog.event.id
                  ? 'Đang xử lý...'
                  : confirmDialog.mode === 'delete'
                    ? 'Đồng ý xóa'
                    : 'Đồng ý ẩn'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
