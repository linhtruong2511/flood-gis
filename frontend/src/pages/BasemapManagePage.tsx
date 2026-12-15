import axios from 'axios';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Eye,
  Loader2,
  Map as MapIcon,
  RefreshCw,
  Search,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import AdminLayout from '../components/admin/AdminLayout';
import BasemapDatasetDetailModal from '../components/admin/BasemapDatasetDetailModal';
import BasemapDatasetMapModal from '../components/admin/BasemapDatasetMapModal';
import BasemapImportModal from '../components/admin/BasemapImportModal';
import { useAuth } from '../context/AuthContext';
import { fetchBasemapDatasets } from '../services/basemapService';
import type {
  BasemapDatasetItem,
  BasemapImportResponse,
  BasemapLayerKey,
} from '../types/gis';
import { extractErrorMessage } from '../utils/error';
import { formatDateTime, formatNumber } from '../utils/format';

const GEOMETRY_LABELS: Record<BasemapDatasetItem['geometry_type'], string> = {
  MultiPolygon: 'Đa giác (MultiPolygon)',
  MultiLineString: 'Đường (MultiLineString)',
  Point: 'Điểm (Point)',
};

export default function BasemapManagePage() {
  const { isAdmin } = useAuth();

  const [datasets, setDatasets] = useState<BasemapDatasetItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [searchText, setSearchText] = useState('');

  const [detailDataset, setDetailDataset] = useState<BasemapDatasetItem | null>(null);
  const [mapDataset, setMapDataset] = useState<BasemapDatasetItem | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importTargetKey, setImportTargetKey] = useState<BasemapLayerKey | null>(null);

  const loadDatasets = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchBasemapDatasets(signal);
      if (signal?.aborted) return;
      setDatasets(data);
    } catch (err) {
      if (signal?.aborted || axios.isCancel(err)) return;
      setError(extractErrorMessage(err, 'Không thể tải danh sách bộ dữ liệu nền.'));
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
    void loadDatasets(controller.signal);
    return () => controller.abort();
  }, [isAdmin, loadDatasets]);

  const filteredDatasets = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return datasets;
    return datasets.filter(
      (ds) =>
        ds.name.toLowerCase().includes(q) ||
        ds.layer_key.toLowerCase().includes(q) ||
        ds.db_table.toLowerCase().includes(q) ||
        (ds.data_source || '').toLowerCase().includes(q)
    );
  }, [datasets, searchText]);

  const handleOpenImport = (targetKey: BasemapLayerKey | null) => {
    setNotice(null);
    setImportTargetKey(targetKey);
    setImportModalOpen(true);
  };

  const handleImported = (result: BasemapImportResponse) => {
    setImportModalOpen(false);
    setDetailDataset((prev) =>
      prev && prev.layer_key === result.dataset.layer_key ? result.dataset : prev
    );
    const modeLabel = result.import_mode === 'REPLACE' ? 'thay thế toàn bộ' : 'bổ sung thêm';
    setNotice(
      `Đã ${modeLabel} cho bộ dữ liệu "${result.dataset.name}": nạp thành công ${formatNumber(
        result.imported_feature_count
      )} đối tượng${
        result.skipped_feature_count > 0
          ? ` (bỏ qua ${result.skipped_feature_count} đối tượng lỗi)`
          : ''
      }.`
    );
    void loadDatasets();
  };

  return (
    <AdminLayout>
      <div className="admin-page-main">
        <div className="admin-container">
          <div className="admin-page-header">
            <div>
              <h1>Quản lý dữ liệu nền</h1>
              <p className="admin-page-subtitle">
                Theo dõi các bộ dữ liệu nền GIS, xem chi tiết thuộc tính, mở bản đồ theo khung nhìn và nạp cập nhật từ Shapefile, KML, GeoJSON hoặc CSV.
              </p>
            </div>
            <div className="admin-header-actions">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => void loadDatasets()}
                disabled={loading}
              >
                <RefreshCw size={15} className={loading ? 'spin-icon' : ''} />
                <span>Làm mới</span>
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => handleOpenImport(null)}
                disabled={datasets.length === 0}
              >
                <Upload size={15} />
                <span>Nạp dữ liệu nền</span>
              </button>
            </div>
          </div>

          {error && (
            <div className="alert alert-error admin-alert-row">
              <AlertTriangle size={16} />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div className="alert alert-success admin-alert-row">
              <CheckCircle2 size={16} />
              <span>{notice}</span>
            </div>
          )}

          <div className="admin-toolbar">
            <div className="admin-search-box">
              <Search size={16} />
              <input
                type="text"
                placeholder="Tìm theo tên bộ dữ liệu, mã bảng hoặc nguồn dữ liệu..."
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
              />
            </div>
          </div>

          <div className="admin-table-card">
            {loading ? (
              <div className="admin-loading-state">
                <Loader2 size={24} className="spin-icon" />
                <span>Đang tải danh sách bộ dữ liệu nền...</span>
              </div>
            ) : filteredDatasets.length === 0 ? (
              <div className="admin-empty-state">
                <Database size={28} />
                <p>Không tìm thấy bộ dữ liệu nền phù hợp.</p>
              </div>
            ) : (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Bộ dữ liệu</th>
                      <th>Kiểu hình học</th>
                      <th className="text-right">Số đối tượng</th>
                      <th>Nguồn dữ liệu</th>
                      <th>Cập nhật lần cuối</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDatasets.map((ds) => (
                      <tr key={ds.layer_key}>
                        <td>
                          <div className="basemap-name-cell">
                            <strong>{ds.name}</strong>
                            <small className="text-muted">
                              <code>{ds.db_table}</code> · {ds.description}
                            </small>
                          </div>
                        </td>
                        <td>
                          <span className="status-pill status-pill-info">
                            {GEOMETRY_LABELS[ds.geometry_type] || ds.geometry_type}
                          </span>
                        </td>
                        <td className="text-right">
                          <strong>{formatNumber(ds.feature_count)}</strong>
                        </td>
                        <td>{ds.data_source || 'Chưa khai báo'}</td>
                        <td>
                          {ds.updated_at ? (
                            <div>
                              <div>{formatDateTime(ds.updated_at)}</div>
                              {ds.updated_by_username && (
                                <small className="text-muted">bởi {ds.updated_by_username}</small>
                              )}
                            </div>
                          ) : (
                            <span className="text-muted">Dữ liệu khởi tạo</span>
                          )}
                        </td>
                        <td>
                          <div className="table-actions">
                            <button
                              type="button"
                              className="btn btn-outline btn-xs"
                              onClick={() => setDetailDataset(ds)}
                            >
                              <Eye size={14} />
                              <span>Chi tiết</span>
                            </button>
                            <button
                              type="button"
                              className="btn btn-outline btn-xs"
                              onClick={() => setMapDataset(ds)}
                            >
                              <MapIcon size={14} />
                              <span>Bản đồ</span>
                            </button>
                            <button
                              type="button"
                              className="btn btn-primary btn-xs"
                              onClick={() => handleOpenImport(ds.layer_key)}
                            >
                              <Upload size={14} />
                              <span>Cập nhật</span>
                            </button>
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
      </div>

      <BasemapDatasetDetailModal
        dataset={detailDataset}
        onClose={() => setDetailDataset(null)}
        onOpenMap={(ds) => {
          setDetailDataset(null);
          setMapDataset(ds);
        }}
        onOpenImport={(ds) => {
          setDetailDataset(null);
          handleOpenImport(ds.layer_key);
        }}
      />

      <BasemapDatasetMapModal
        dataset={mapDataset}
        onClose={() => setMapDataset(null)}
      />

      <BasemapImportModal
        isOpen={importModalOpen}
        datasets={datasets}
        initialLayerKey={importTargetKey}
        onClose={() => setImportModalOpen(false)}
        onImported={handleImported}
      />
    </AdminLayout>
  );
}
