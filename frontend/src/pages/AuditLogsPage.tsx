import axios from 'axios';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  Filter,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import AdminLayout from '../components/admin/AdminLayout';
import AuditLogDetailModal from '../components/admin/AuditLogDetailModal';
import { AUDIT_ACTION_LABELS, AUDIT_ENTITY_TYPE_LABELS } from '../config/flood';
import { useAuth } from '../context/AuthContext';
import { exportAuditLogsCsv, fetchAuditLogs } from '../services/floodService';
import type {
  AuditAction,
  AuditEntityType,
  AuditLogItem,
  AuditLogListParams,
} from '../types/gis';
import { extractBlobErrorMessage, extractErrorMessage } from '../utils/error';
import { triggerBlobDownload } from '../utils/export';
import { formatDateTime } from '../utils/format';

const PAGE_SIZE = 20;

const ENTITY_OPTIONS = Object.entries(AUDIT_ENTITY_TYPE_LABELS) as Array<
  [AuditEntityType, string]
>;
const ACTION_OPTIONS = Object.entries(AUDIT_ACTION_LABELS) as Array<
  [AuditAction, string]
>;

interface FilterFormState {
  q: string;
  entity_type: AuditEntityType | '';
  action: AuditAction | '';
  date_from: string;
  date_to: string;
}

const INITIAL_FILTERS: FilterFormState = {
  q: '',
  entity_type: '',
  action: '',
  date_from: '',
  date_to: '',
};

function getActionBadgeClass(action: AuditAction): string {
  switch (action) {
    case 'CREATE':
    case 'UNHIDE':
    case 'RESTORE':
    case 'UNLOCK':
      return 'audit-badge-create';
    case 'UPDATE':
    case 'FINALIZE':
      return 'audit-badge-update';
    case 'HIDE':
    case 'LOCK':
      return 'audit-badge-hide';
    case 'DELETE':
    case 'CANCEL':
      return 'audit-badge-delete';
    default:
      return '';
  }
}

export default function AuditLogsPage() {
  const { isAdmin } = useAuth();

  const [formFilters, setFormFilters] = useState<FilterFormState>(INITIAL_FILTERS);
  const [appliedFilters, setAppliedFilters] = useState<FilterFormState>(INITIAL_FILTERS);
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<AuditLogItem[]>([]);
  const [count, setCount] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [exporting, setExporting] = useState(false);
  const [selectedLog, setSelectedLog] = useState<AuditLogItem | null>(null);

  const loadLogs = useCallback(
    async (filters: FilterFormState, targetPage: number, signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const params: AuditLogListParams = {
          ...filters,
          page: targetPage,
          page_size: PAGE_SIZE,
        };
        const res = await fetchAuditLogs(params, signal);
        if (signal?.aborted) return;
        setItems(res.results);
        setCount(res.count);
        setTotalPages(res.total_pages);
        setPage(res.page);
      } catch (err) {
        if (signal?.aborted || axios.isCancel(err)) return;
        setError(extractErrorMessage(err, 'Không thể tải nhật ký thao tác.'));
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    void loadLogs(appliedFilters, page, controller.signal);
    return () => controller.abort();
  }, [isAdmin, appliedFilters, page, loadLogs]);

  const handleApplyFilters = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (
      formFilters.date_from &&
      formFilters.date_to &&
      formFilters.date_from > formFilters.date_to
    ) {
      setError('Từ ngày không được lớn hơn đến ngày.');
      return;
    }
    setPage(1);
    setAppliedFilters({ ...formFilters });
  };

  const handleResetFilters = () => {
    setFormFilters(INITIAL_FILTERS);
    setAppliedFilters(INITIAL_FILTERS);
    setPage(1);
    setError(null);
  };

  const handleExportCsv = async () => {
    setError(null);
    setExporting(true);
    try {
      const { blob, filename } = await exportAuditLogsCsv(appliedFilters);
      triggerBlobDownload(blob, filename);
    } catch (err) {
      const msg = await extractBlobErrorMessage(
        err,
        'Không thể xuất file CSV nhật ký thao tác.'
      );
      setError(msg);
    } finally {
      setExporting(false);
    }
  };

  return (
    <AdminLayout>
      <div className="admin-container">
        <div className="admin-page-header">
          <div>
            <h1>Nhật ký thao tác hệ thống</h1>
            <p className="admin-page-subtitle">
              Theo dõi lịch sử thêm, sửa, ẩn, hiện và xóa dữ liệu kèm giá trị trước và sau khi thay đổi.
            </p>
          </div>
          <div className="admin-header-actions">
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => void loadLogs(appliedFilters, page)}
              disabled={loading}
            >
              <RefreshCw size={15} className={loading ? 'spin' : ''} />
              <span>Làm mới</span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleExportCsv()}
              disabled={exporting || loading}
            >
              {exporting ? (
                <Loader2 size={15} className="spin" />
              ) : (
                <Download size={15} />
              )}
              <span>{exporting ? 'Đang xuất...' : 'Xuất CSV'}</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="alert alert-error admin-alert-row" role="alert">
            <AlertTriangle size={16} />
            <span>{error}</span>
          </div>
        )}

        <form className="audit-filter-card" onSubmit={handleApplyFilters}>
          <div className="audit-filter-grid">
            <div className="form-group">
              <label htmlFor="audit-q">Từ khóa</label>
              <div className="admin-search-box audit-search-input">
                <Search size={15} />
                <input
                  id="audit-q"
                  type="text"
                  value={formFilters.q}
                  onChange={(e) =>
                    setFormFilters((prev) => ({ ...prev, q: e.target.value }))
                  }
                  placeholder="Tên/mã đối tượng, tài khoản..."
                />
              </div>
            </div>

            <div className="form-group">
              <label htmlFor="audit-entity-type">Loại đối tượng</label>
              <select
                id="audit-entity-type"
                className="export-scope-select"
                value={formFilters.entity_type}
                onChange={(e) =>
                  setFormFilters((prev) => ({
                    ...prev,
                    entity_type: e.target.value as AuditEntityType | '',
                  }))
                }
              >
                <option value="">Tất cả loại</option>
                {ENTITY_OPTIONS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label htmlFor="audit-action">Hành động</label>
              <select
                id="audit-action"
                className="export-scope-select"
                value={formFilters.action}
                onChange={(e) =>
                  setFormFilters((prev) => ({
                    ...prev,
                    action: e.target.value as AuditAction | '',
                  }))
                }
              >
                <option value="">Tất cả hành động</option>
                {ACTION_OPTIONS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label htmlFor="audit-date-from">Từ ngày</label>
              <input
                id="audit-date-from"
                type="date"
                value={formFilters.date_from}
                onChange={(e) =>
                  setFormFilters((prev) => ({ ...prev, date_from: e.target.value }))
                }
              />
            </div>

            <div className="form-group">
              <label htmlFor="audit-date-to">Đến ngày</label>
              <input
                id="audit-date-to"
                type="date"
                value={formFilters.date_to}
                onChange={(e) =>
                  setFormFilters((prev) => ({ ...prev, date_to: e.target.value }))
                }
              />
            </div>
          </div>

          <div className="audit-filter-actions">
            <button type="button" className="btn btn-outline btn-sm" onClick={handleResetFilters}>
              <RotateCcw size={14} />
              <span>Đặt lại</span>
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={loading}>
              <Filter size={14} />
              <span>Áp dụng lọc</span>
            </button>
          </div>
        </form>

        <div className="admin-table-card">
          {loading ? (
            <div className="admin-empty-state">
              <Loader2 size={22} className="spin" />
              <span>Đang tải nhật ký thao tác...</span>
            </div>
          ) : items.length === 0 ? (
            <div className="admin-empty-state">
              <History size={28} />
              <strong>Chưa có nhật ký thao tác</strong>
              <p>Không có bản ghi nào khớp với bộ lọc hiện tại.</p>
            </div>
          ) : (
            <>
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Thời điểm</th>
                      <th>Người thực hiện</th>
                      <th>Loại đối tượng</th>
                      <th>Đối tượng</th>
                      <th>Hành động</th>
                      <th>Trường thay đổi</th>
                      <th className="text-right">Chi tiết</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((log) => (
                      <tr key={log.id}>
                        <td className="audit-nowrap">{formatDateTime(log.performed_at)}</td>
                        <td>
                          <div className="event-name-cell">
                            <strong>{log.performed_by_username}</strong>
                            <span className="event-code-sub">{log.performed_by_role}</span>
                          </div>
                        </td>
                        <td>
                          {AUDIT_ENTITY_TYPE_LABELS[log.entity_type] || log.entity_type}
                        </td>
                        <td>
                          <div className="event-name-cell">
                            <strong>{log.entity_label}</strong>
                            <span className="event-code-sub">Mã #{log.entity_id}</span>
                          </div>
                        </td>
                        <td>
                          <span
                            className={`status-badge ${getActionBadgeClass(log.action)}`}
                          >
                            {AUDIT_ACTION_LABELS[log.action] || log.action}
                          </span>
                        </td>
                        <td>
                          {log.changed_fields.length > 0 ? (
                            <span className="audit-changed-summary">
                              {log.changed_fields.join(', ')}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="text-right">
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={() => setSelectedLog(log)}
                          >
                            <Eye size={13} />
                            <span>Xem</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="audit-pagination">
                <span className="audit-pagination-info">
                  Trang {page} / {Math.max(totalPages, 1)} · Tổng {count} bản ghi
                </span>
                <div className="audit-pagination-buttons">
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={page <= 1 || loading}
                  >
                    <ChevronLeft size={14} />
                    <span>Trước</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setPage((p) => (totalPages ? Math.min(totalPages, p + 1) : p))}
                    disabled={totalPages === 0 || page >= totalPages || loading}
                  >
                    <span>Sau</span>
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      <AuditLogDetailModal log={selectedLog} onClose={() => setSelectedLog(null)} />
    </AdminLayout>
  );
}
