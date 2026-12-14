import { Code2, History, X } from 'lucide-react';
import { useState } from 'react';
import {
  AUDIT_ACTION_LABELS,
  AUDIT_ENTITY_TYPE_LABELS,
  AUDIT_FIELD_LABELS,
  EVENT_TYPE_LABELS,
} from '../../config/flood';
import type { AuditLogItem, FloodEventType } from '../../types/gis';
import { formatDateTime } from '../../utils/format';

interface AuditLogDetailModalProps {
  log: AuditLogItem | null;
  onClose: () => void;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

function formatAuditFieldValue(key: string, value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'Có' : 'Không';
  if (typeof value === 'string') {
    if (key === 'event_type' && value in EVENT_TYPE_LABELS) {
      return `${EVENT_TYPE_LABELS[value as FloodEventType]} (${value})`;
    }
    if (key === 'status') {
      if (value === 'VISIBLE') return 'Hiển thị (VISIBLE)';
      if (value === 'HIDDEN') return 'Đã ẩn (HIDDEN)';
    }
    if (ISO_DATE_RE.test(value)) {
      return formatDateTime(value);
    }
    return value === '' ? '—' : value;
  }
  if (typeof value === 'number') return String(value);
  return JSON.stringify(value, null, 2);
}

export default function AuditLogDetailModal({ log, onClose }: AuditLogDetailModalProps) {
  const [showRawJson, setShowRawJson] = useState(false);

  if (!log) return null;

  const oldDict = log.old_values ?? {};
  const newDict = log.new_values ?? {};
  const allKeys = Array.from(
    new Set([...Object.keys(oldDict), ...Object.keys(newDict)])
  );
  const changedSet = new Set(log.changed_fields);

  return (
    <div className="flood-modal-overlay event-modal-overlay" role="dialog" aria-modal="true">
      <div className="audit-detail-modal">
        <div className="export-modal-header">
          <div className="export-modal-title-wrap">
            <History size={20} className="brand-icon" />
            <div>
              <h2>
                Chi tiết nhật ký #{log.id} —{' '}
                {AUDIT_ACTION_LABELS[log.action] || log.action}
              </h2>
              <p className="export-modal-subtitle">
                {AUDIT_ENTITY_TYPE_LABELS[log.entity_type] || log.entity_type}:{' '}
                <strong>{log.entity_label}</strong> · Thực hiện bởi{' '}
                <strong>{log.performed_by_username}</strong> ({log.performed_by_role}) lúc{' '}
                {formatDateTime(log.performed_at)}
              </p>
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Đóng">
            <X size={18} />
          </button>
        </div>

        <div className="audit-detail-body">
          <div className="audit-detail-toolbar">
            <span className="audit-diff-hint">
              {log.changed_fields.length > 0
                ? `${log.changed_fields.length} trường thay đổi được tô nổi bật bên dưới`
                : 'Không có sự thay đổi trường dữ liệu'}
            </span>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => setShowRawJson((prev) => !prev)}
            >
              <Code2 size={14} />
              <span>{showRawJson ? 'Ẩn JSON gốc' : 'Xem JSON gốc'}</span>
            </button>
          </div>

          <div className="admin-table-card">
            <div className="admin-table-wrap">
              <table className="admin-table audit-diff-table">
                <thead>
                  <tr>
                    <th>Trường dữ liệu</th>
                    <th>Giá trị cũ</th>
                    <th>Giá trị mới</th>
                  </tr>
                </thead>
                <tbody>
                  {allKeys.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="text-muted">
                        Không có dữ liệu snapshot.
                      </td>
                    </tr>
                  ) : (
                    allKeys.map((key) => {
                      const isChanged = changedSet.has(key);
                      const oldVal = log.old_values ? oldDict[key] : undefined;
                      const newVal = log.new_values ? newDict[key] : undefined;
                      return (
                        <tr key={key} className={isChanged ? 'audit-row-changed' : ''}>
                          <td>
                            <div className="audit-field-name">
                              <strong>{AUDIT_FIELD_LABELS[key] || key}</strong>
                              <span className="event-code-sub">{key}</span>
                            </div>
                          </td>
                          <td className="audit-val-cell">
                            {log.old_values === null
                              ? '—'
                              : formatAuditFieldValue(key, oldVal)}
                          </td>
                          <td className="audit-val-cell">
                            {log.new_values === null
                              ? '—'
                              : formatAuditFieldValue(key, newVal)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {showRawJson && (
            <div className="audit-raw-json-grid">
              <div className="audit-raw-card">
                <div className="audit-raw-title">old_values</div>
                <pre>{JSON.stringify(log.old_values, null, 2)}</pre>
              </div>
              <div className="audit-raw-card">
                <div className="audit-raw-title">new_values</div>
                <pre>{JSON.stringify(log.new_values, null, 2)}</pre>
              </div>
            </div>
          )}

          <div className="export-modal-footer">
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Đóng
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
