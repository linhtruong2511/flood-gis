import {
  AlertTriangle,
  CheckCircle2,
  FileUp,
  Info,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { importBasemapUpload, inspectBasemapUpload } from '../../services/basemapService';
import type {
  BasemapDatasetItem,
  BasemapFileFormat,
  BasemapImportMode,
  BasemapImportResponse,
  BasemapInspectResponse,
  BasemapLayerKey,
} from '../../types/gis';
import { extractErrorMessage } from '../../utils/error';
import { formatNumber } from '../../utils/format';

interface BasemapImportModalProps {
  isOpen: boolean;
  datasets: BasemapDatasetItem[];
  initialLayerKey: BasemapLayerKey | null;
  onClose: () => void;
  onImported: (result: BasemapImportResponse) => void;
}

const FORMAT_LABELS: Record<BasemapFileFormat, string> = {
  SHP_ZIP: 'Shapefile nén (.zip)',
  SHP_MULTI: 'Shapefile (bộ nhiều tệp)',
  SHP_SINGLE: 'Shapefile (.shp đơn lẻ)',
  KML: 'KML (.kml)',
  GEOJSON: 'GeoJSON (.geojson/.json)',
  CSV: 'CSV (.csv)',
};

const SRID_OPTIONS = [
  { value: '4326', label: 'EPSG:4326 (WGS 84 - Kinh/Vĩ độ)' },
  { value: '3405', label: 'EPSG:3405 (VN-2000 / TM-3 105°)' },
  { value: '32648', label: 'EPSG:32648 (WGS 84 / UTM Zone 48N)' },
  { value: '4756', label: 'EPSG:4756 (VN-2000 địa lý)' },
];

export default function BasemapImportModal({
  isOpen,
  datasets,
  initialLayerKey,
  onClose,
  onImported,
}: BasemapImportModalProps) {
  const [selectedLayerKey, setSelectedLayerKey] = useState<BasemapLayerKey>('administrative_boundary');
  const [importMode, setImportMode] = useState<BasemapImportMode>('REPLACE');
  const [files, setFiles] = useState<File[]>([]);
  const [dataSource, setDataSource] = useState('');
  const [sourceSrid, setSourceSrid] = useState('4326');
  const [columnMapping, setColumnMapping] = useState<Record<string, string>>({});

  const [inspecting, setInspecting] = useState(false);
  const [inspectResult, setInspectResult] = useState<BasemapInspectResponse | null>(null);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedDataset = useMemo(
    () => datasets.find((d) => d.layer_key === selectedLayerKey) ?? datasets[0] ?? null,
    [datasets, selectedLayerKey]
  );

  useEffect(() => {
    if (!isOpen) return;
    const defaultKey = initialLayerKey ?? datasets[0]?.layer_key ?? 'administrative_boundary';
    setSelectedLayerKey(defaultKey);
    const ds = datasets.find((d) => d.layer_key === defaultKey);
    setDataSource(ds?.data_source || '');
    setImportMode('REPLACE');
    setFiles([]);
    setInspectResult(null);
    setColumnMapping({});
    setSourceSrid('4326');
    setError(null);
  }, [isOpen, initialLayerKey, datasets]);

  const runInspect = async (
    targetLayer: BasemapLayerKey,
    targetFiles: File[],
    mode: BasemapImportMode,
    sridOverride?: string
  ) => {
    if (targetFiles.length === 0) return;
    setInspecting(true);
    setError(null);
    setInspectResult(null);

    try {
      const formData = new FormData();
      targetFiles.forEach((file) => formData.append('files', file));
      formData.append('import_mode', mode);
      if (sridOverride) {
        formData.append('source_srid', sridOverride);
      }

      const res = await inspectBasemapUpload(targetLayer, formData);
      setInspectResult(res);
      setSourceSrid(String(res.effective_srid || 4326));
      const initialMap: Record<string, string> = {};
      Object.entries(res.suggested_mapping).forEach(([targetCol, sourceCol]) => {
        if (sourceCol) {
          initialMap[targetCol] = sourceCol;
        }
      });
      setColumnMapping(initialMap);
    } catch (err) {
      setError(extractErrorMessage(err, 'Không thể phân tích tệp dữ liệu đã chọn.'));
    } finally {
      setInspecting(false);
    }
  };

  const handleLayerChange = (newKey: BasemapLayerKey) => {
    setSelectedLayerKey(newKey);
    const ds = datasets.find((d) => d.layer_key === newKey);
    setDataSource(ds?.data_source || '');
    setInspectResult(null);
    setColumnMapping({});
    setError(null);
    if (files.length > 0) {
      void runInspect(newKey, files, importMode);
    }
  };

  const handleFilesChange = (fileList: FileList | null) => {
    const chosen = fileList ? Array.from(fileList) : [];
    setFiles(chosen);
    setInspectResult(null);
    setError(null);
    if (chosen.length > 0) {
      void runInspect(selectedLayerKey, chosen, importMode);
    }
  };

  const handleModeChange = (mode: BasemapImportMode) => {
    setImportMode(mode);
    if (files.length > 0) {
      void runInspect(selectedLayerKey, files, mode, sourceSrid);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (files.length === 0) {
      setError('Vui lòng chọn tệp dữ liệu nền trước khi nạp.');
      return;
    }
    if (!inspectResult) {
      setError('Vui lòng chờ hệ thống phân tích tệp hợp lệ trước khi nạp.');
      return;
    }

    setImporting(true);
    setError(null);
    try {
      const formData = new FormData();
      files.forEach((file) => formData.append('files', file));
      formData.append('import_mode', importMode);
      formData.append('data_source', dataSource.trim());
      formData.append('source_srid', sourceSrid);
      formData.append('column_mapping', JSON.stringify(columnMapping));

      const result = await importBasemapUpload(selectedLayerKey, formData);
      onImported(result);
    } catch (err) {
      setError(extractErrorMessage(err, 'Nạp dữ liệu nền thất bại.'));
    } finally {
      setImporting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="flood-modal-overlay event-modal-overlay" role="dialog" aria-modal="true">
      <div className="basemap-import-modal">
        <div className="export-modal-header">
          <div className="export-modal-title-wrap">
            <Upload size={20} className="brand-icon" />
            <div>
              <h2>Nạp / Cập nhật dữ liệu nền</h2>
              <p className="export-modal-subtitle">
                Hỗ trợ tự động nhận diện Shapefile (.zip, bộ tệp hoặc .shp đơn lẻ), KML, GeoJSON và CSV.
              </p>
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Đóng">
            <X size={18} />
          </button>
        </div>

        <form className="basemap-import-form" onSubmit={handleSubmit}>
          <div className="basemap-import-body">
            {error && (
              <div className="alert alert-error admin-alert-row">
                <AlertTriangle size={16} />
                <span>{error}</span>
              </div>
            )}

            <div className="basemap-import-grid">
              <div className="form-group">
                <label htmlFor="basemap-target-select">Bộ dữ liệu đích *</label>
                <select
                  id="basemap-target-select"
                  value={selectedLayerKey}
                  onChange={(e) => handleLayerChange(e.target.value as BasemapLayerKey)}
                  disabled={importing || inspecting}
                >
                  {datasets.map((ds) => (
                    <option key={ds.layer_key} value={ds.layer_key}>
                      {ds.name} ({ds.geometry_type}) — {formatNumber(ds.feature_count)} đối tượng
                    </option>
                  ))}
                </select>
                {selectedDataset && (
                  <small className="text-muted">{selectedDataset.description}</small>
                )}
              </div>

              <div className="form-group">
                <label>Hình thức cập nhật *</label>
                <div className="basemap-mode-radio-row">
                  <label className={`basemap-mode-option ${importMode === 'REPLACE' ? 'active' : ''}`}>
                    <input
                      type="radio"
                      name="import_mode"
                      value="REPLACE"
                      checked={importMode === 'REPLACE'}
                      onChange={() => handleModeChange('REPLACE')}
                      disabled={importing}
                    />
                    <div>
                      <strong>Thay thế toàn bộ (Replace)</strong>
                      <small>Cập nhật mới toàn bộ dữ liệu của bộ này</small>
                    </div>
                  </label>
                  <label className={`basemap-mode-option ${importMode === 'APPEND' ? 'active' : ''}`}>
                    <input
                      type="radio"
                      name="import_mode"
                      value="APPEND"
                      checked={importMode === 'APPEND'}
                      onChange={() => handleModeChange('APPEND')}
                      disabled={importing}
                    />
                    <div>
                      <strong>Bổ sung thêm (Append)</strong>
                      <small>Giữ dữ liệu cũ và nạp thêm đối tượng mới</small>
                    </div>
                  </label>
                </div>
              </div>
            </div>

            <div className="form-group">
              <label htmlFor="basemap-file-input">
                Tệp dữ liệu không gian (.zip, .shp/.shx/.dbf/.prj/.cpg, .kml, .geojson, .csv) *
              </label>
              <label htmlFor="basemap-file-input" className="basemap-file-dropzone">
                <FileUp size={22} />
                <div>
                  <strong>
                    {files.length > 0
                      ? `Đã chọn ${files.length} tệp: ${files.map((f) => f.name).join(', ')}`
                      : 'Nhấn để chọn tệp dữ liệu nền (có thể chọn nhiều tệp thành phần Shapefile cùng lúc)'}
                  </strong>
                  <small className="text-muted">
                    Hệ thống tự động nhận dạng định dạng tệp từ nội dung (tối đa 100 MB).
                  </small>
                </div>
                <input
                  id="basemap-file-input"
                  type="file"
                  multiple
                  accept=".zip,.shp,.shx,.dbf,.prj,.cpg,.qpj,.kml,.geojson,.json,.csv"
                  onChange={(e) => handleFilesChange(e.target.files)}
                  disabled={importing}
                  style={{ display: 'none' }}
                />
              </label>
            </div>

            {inspecting && (
              <div className="admin-loading-state">
                <Loader2 size={20} className="spin-icon" />
                <span>Đang tự động nhận dạng định dạng và phân tích cấu trúc tệp...</span>
              </div>
            )}

            {inspectResult && (
              <div className="basemap-inspect-box">
                <div className="basemap-inspect-summary">
                  <div className="basemap-inspect-badge-row">
                    <span className="status-pill status-pill-ok">
                      <CheckCircle2 size={13} />
                      <span>Nhận dạng: {FORMAT_LABELS[inspectResult.detected_format]}</span>
                    </span>
                    <span className="status-pill status-pill-info">
                      Hình học nguồn: {inspectResult.source_geometry_types.join(', ')}
                    </span>
                    <span className="status-pill status-pill-info">
                      Số đối tượng: <strong>{formatNumber(inspectResult.source_feature_count)}</strong>
                    </span>
                    <span className="status-pill status-pill-info">
                      CRS: {inspectResult.source_crs_name || `EPSG:${inspectResult.effective_srid}`}
                    </span>
                  </div>
                </div>

                {inspectResult.warnings.length > 0 && (
                  <div className="alert alert-warning basemap-warnings-box">
                    <AlertTriangle size={16} />
                    <ul>
                      {inspectResult.warnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {inspectResult.admin_impact && (
                  <div className="basemap-admin-impact-box">
                    <Info size={16} />
                    <div>
                      <strong>Lưu ý bảo toàn lịch sử ranh giới hành chính:</strong>
                      <p>{inspectResult.admin_impact.note}</p>
                      <small>
                        Hiện có {inspectResult.admin_impact.total_officer_assignments} bản ghi phân công cán bộ
                        ({inspectResult.admin_impact.matched_commune_assignments}/
                        {inspectResult.admin_impact.commune_assignments} xã/phường khớp mã với dữ liệu mới).
                      </small>
                    </div>
                  </div>
                )}

                <div className="basemap-import-grid">
                  <div className="form-group">
                    <label htmlFor="basemap-data-source">Nguồn dữ liệu</label>
                    <input
                      id="basemap-data-source"
                      type="text"
                      value={dataSource}
                      onChange={(e) => setDataSource(e.target.value)}
                      placeholder="VD: Cục Đo đạc / OpenStreetMap 2026..."
                      maxLength={255}
                      disabled={importing}
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="basemap-source-srid">
                      Hệ tọa độ nguồn {!inspectResult.has_explicit_crs && '(tệp thiếu .prj)'}
                    </label>
                    <select
                      id="basemap-source-srid"
                      value={sourceSrid}
                      onChange={(e) => setSourceSrid(e.target.value)}
                      disabled={importing}
                    >
                      {SRID_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                      {!SRID_OPTIONS.some((o) => o.value === sourceSrid) && (
                        <option value={sourceSrid}>EPSG:{sourceSrid}</option>
                      )}
                    </select>
                  </div>
                </div>

                <div className="basemap-mapping-section">
                  <h4>Ánh xạ cột thuộc tính (Tệp tải lên → Bảng {selectedDataset?.db_table})</h4>
                  <div className="basemap-mapping-grid">
                    {inspectResult.target_columns.map((col) => (
                      <div key={col.name} className="basemap-mapping-row">
                        <span className="basemap-mapping-target">
                          <strong>{col.label}</strong>
                          <code>{col.name}</code>
                        </span>
                        <select
                          value={columnMapping[col.name] || ''}
                          onChange={(e) =>
                            setColumnMapping((prev) => ({
                              ...prev,
                              [col.name]: e.target.value,
                            }))
                          }
                          disabled={importing}
                        >
                          <option value="">— Bỏ qua (NULL) —</option>
                          {inspectResult.source_fields.map((fld) => (
                            <option key={fld.name} value={fld.name}>
                              {fld.name} ({fld.type})
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>

                {inspectResult.sample_rows.length > 0 && inspectResult.source_fields.length > 0 && (
                  <div className="basemap-sample-section">
                    <h4>Xem trước dữ liệu mẫu ({inspectResult.sample_rows.length} dòng đầu)</h4>
                    <div className="admin-table-wrap">
                      <table className="admin-table basemap-compact-table">
                        <thead>
                          <tr>
                            {inspectResult.source_fields.slice(0, 6).map((fld) => (
                              <th key={fld.name}>{fld.name}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {inspectResult.sample_rows.map((row, idx) => (
                            <tr key={idx}>
                              {inspectResult.source_fields.slice(0, 6).map((fld) => (
                                <td key={fld.name}>
                                  {row[fld.name] !== null && row[fld.name] !== undefined
                                    ? String(row[fld.name])
                                    : '—'}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="export-modal-footer">
            <button
              type="button"
              className="btn btn-outline"
              onClick={onClose}
              disabled={importing}
            >
              Hủy
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={importing || inspecting || !inspectResult}
            >
              {importing ? (
                <>
                  <Loader2 size={15} className="spin-icon" />
                  <span>Đang nạp dữ liệu...</span>
                </>
              ) : (
                <>
                  <Upload size={15} />
                  <span>
                    {importMode === 'REPLACE' ? 'Xác nhận thay thế dữ liệu' : 'Xác nhận bổ sung dữ liệu'}
                  </span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
