import axios from 'axios';
import {
  AlertTriangle,
  Database,
  History,
  Loader2,
  Map as MapIcon,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { fetchBasemapDatasetDetail } from '../../services/basemapService';
import type {
  BasemapDatasetDetail,
  BasemapDatasetItem,
  BasemapFileFormat,
  BasemapImportMode,
} from '../../types/gis';
import { extractErrorMessage } from '../../utils/error';
import { formatDateTime, formatNumber } from '../../utils/format';

interface BasemapDatasetDetailModalProps {
  dataset: BasemapDatasetItem | null;
  onClose: () => void;
  onOpenMap: (dataset: BasemapDatasetItem) => void;
  onOpenImport: (dataset: BasemapDatasetItem) => void;
}

const FILE_FORMAT_LABELS: Record<BasemapFileFormat, string> = {
  SHP_ZIP: 'Shapefile (.zip)',
  SHP_MULTI: 'Shapefile (bộ tệp)',
  SHP_SINGLE: 'Shapefile (.shp đơn lẻ)',
  KML: 'KML',
  GEOJSON: 'GeoJSON',
  CSV: 'CSV',
};

const IMPORT_MODE_LABELS: Record<BasemapImportMode, string> = {
  REPLACE: 'Thay thế toàn bộ',
  APPEND: 'Bổ sung thêm',
};

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function BasemapDatasetDetailModal({
  dataset,
  onClose,
  onOpenMap,
  onOpenImport,
}: BasemapDatasetDetailModalProps) {
  const [detail, setDetail] = useState<BasemapDatasetDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!dataset) {
      setDetail(null);
      setError(null);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetchBasemapDatasetDetail(dataset.layer_key, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setDetail(res);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted && !axios.isCancel(err)) {
          setError(extractErrorMessage(err, 'Không thể tải chi tiết bộ dữ liệu nền.'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [dataset]);

  if (!dataset) return null;

  const current = detail ?? dataset;

  return (
    <div className="flood-modal-overlay event-modal-overlay" role="dialog" aria-modal="true">
      <div className="basemap-detail-modal">
        <div className="export-modal-header">
          <div className="export-modal-title-wrap">
            <Database size={20} className="brand-icon" />
            <div>
              <h2>Chi tiết bộ dữ liệu: {current.name}</h2>
              <p className="export-modal-subtitle">
                Bảng DB: <code>{current.db_table}</code> · Hình học:{' '}
                <strong>{current.geometry_type}</strong> · Số đối tượng:{' '}
                <strong>{formatNumber(current.feature_count)}</strong>
              </p>
            </div>
          </div>
          <div className="basemap-modal-header-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onOpenMap(current)}
            >
              <MapIcon size={15} />
              <span>Mở bản đồ dữ liệu</span>
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => onOpenImport(current)}
            >
              <Upload size={15} />
              <span>Cập nhật dữ liệu</span>
            </button>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Đóng">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="basemap-detail-body">
          {error && (
            <div className="alert alert-error admin-alert-row">
              <AlertTriangle size={16} />
              <span>{error}</span>
            </div>
          )}

          <div className="basemap-detail-meta-grid">
            <div className="basemap-meta-card">
              <span className="basemap-meta-label">Nguồn dữ liệu</span>
              <strong>{current.data_source || 'Chưa khai báo'}</strong>
            </div>
            <div className="basemap-meta-card">
              <span className="basemap-meta-label">Tổng đối tượng</span>
              <strong>{formatNumber(current.feature_count)}</strong>
            </div>
            <div className="basemap-meta-card">
              <span className="basemap-meta-label">Cập nhật lần cuối</span>
              <strong>
                {current.updated_at ? formatDateTime(current.updated_at) : 'Dữ liệu khởi tạo'}
              </strong>
              {current.updated_by_username && (
                <small className="text-muted">Bởi {current.updated_by_username}</small>
              )}
            </div>
            <div className="basemap-meta-card">
              <span className="basemap-meta-label">Phạm vi tọa độ (BBox EPSG:4326)</span>
              <strong>
                {current.bbox
                  ? current.bbox.map((v) => v.toFixed(4)).join(', ')
                  : 'Chưa có dữ liệu'}
              </strong>
            </div>
          </div>

          <p className="basemap-detail-desc">{current.description}</p>

          {loading ? (
            <div className="admin-loading-state">
              <Loader2 size={22} className="spin-icon" />
              <span>Đang tải cấu trúc thuộc tính và lịch sử cập nhật...</span>
            </div>
          ) : (
            detail && (
              <>
                <div className="basemap-detail-two-col">
                  <section className="basemap-section-card">
                    <h3>Cấu trúc trường thuộc tính ({detail.columns.length})</h3>
                    <div className="admin-table-wrap">
                      <table className="admin-table basemap-compact-table">
                        <thead>
                          <tr>
                            <th>Tên cột</th>
                            <th>Mô tả</th>
                            <th>Kiểu</th>
                          </tr>
                        </thead>
                        <tbody>
                          {detail.columns.map((col) => (
                            <tr key={col.name}>
                              <td>
                                <code>{col.name}</code>
                              </td>
                              <td>{col.label}</td>
                              <td>
                                {col.data_type}
                                {col.max_length ? ` (${col.max_length})` : ''}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>

                  <section className="basemap-section-card">
                    <h3>Phân bố theo {detail.breakdown_label}</h3>
                    {detail.breakdown.length === 0 ? (
                      <p className="text-muted">Chưa có đối tượng nào.</p>
                    ) : (
                      <div className="admin-table-wrap">
                        <table className="admin-table basemap-compact-table">
                          <thead>
                            <tr>
                              <th>{detail.breakdown_label}</th>
                              <th className="text-right">Số lượng</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detail.breakdown.map((row) => (
                              <tr key={row.label}>
                                <td>{row.label}</td>
                                <td className="text-right">{formatNumber(row.count)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                </div>

                <section className="basemap-section-card">
                  <div className="basemap-section-title-row">
                    <History size={16} />
                    <h3>Lịch sử nạp / cập nhật dữ liệu gần đây</h3>
                  </div>
                  {detail.import_logs.length === 0 ? (
                    <p className="text-muted">Chưa có lượt nạp dữ liệu nào qua giao diện quản trị.</p>
                  ) : (
                    <div className="admin-table-wrap">
                      <table className="admin-table basemap-compact-table">
                        <thead>
                          <tr>
                            <th>Thời điểm</th>
                            <th>Chế độ</th>
                            <th>Định dạng</th>
                            <th>Tệp nguồn</th>
                            <th>Kết quả</th>
                            <th>Người thực hiện</th>
                          </tr>
                        </thead>
                        <tbody>
                          {detail.import_logs.map((log) => (
                            <tr key={log.id}>
                              <td>{formatDateTime(log.imported_at)}</td>
                              <td>
                                <span
                                  className={`status-pill ${
                                    log.import_mode === 'REPLACE'
                                      ? 'status-pill-warn'
                                      : 'status-pill-info'
                                  }`}
                                >
                                  {IMPORT_MODE_LABELS[log.import_mode] || log.import_mode}
                                </span>
                              </td>
                              <td>{FILE_FORMAT_LABELS[log.file_format] || log.file_format}</td>
                              <td>
                                <div>{log.file_name}</div>
                                <small className="text-muted">
                                  {formatFileSize(log.file_size_bytes)} · {log.source_crs || 'EPSG:4326'}
                                </small>
                              </td>
                              <td>
                                <strong>{formatNumber(log.imported_feature_count)}</strong> nạp
                                {log.skipped_feature_count > 0 && (
                                  <span className="text-muted">
                                    {' '}
                                    ({log.skipped_feature_count} bỏ qua)
                                  </span>
                                )}
                              </td>
                              <td>{log.imported_by_username || '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </>
            )
          )}
        </div>

        <div className="export-modal-footer">
          <button type="button" className="btn btn-outline" onClick={onClose}>
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
