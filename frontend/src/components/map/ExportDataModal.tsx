import { AlertCircle, Download, FileSpreadsheet, Globe, Info, Loader2, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type {
  ExportFormat,
  ExportScopeOption,
  ZoneDetailExportScope,
} from '../../types/gis';

interface FormatOption {
  value: ExportFormat;
  label: string;
  extension: string;
  description: string;
  isSpatial: boolean;
}

const EXPORT_FORMAT_OPTIONS: ReadonlyArray<FormatOption> = [
  {
    value: 'geojson',
    label: 'GeoJSON',
    extension: '.geojson',
    description: 'Định dạng dữ liệu bản đồ dùng cho web và ứng dụng trực tuyến.',
    isSpatial: true,
  },
  {
    value: 'shapefile',
    label: 'Shapefile (.zip)',
    extension: '.zip',
    description: 'Định dạng dùng cho phần mềm bản đồ (QGIS, ArcGIS), đóng gói trong tệp .zip.',
    isSpatial: true,
  },
  {
    value: 'kml',
    label: 'KML',
    extension: '.kml',
    description: 'Định dạng Google Earth / bản đồ trực quan.',
    isSpatial: true,
  },
  {
    value: 'csv',
    label: 'CSV',
    extension: '.csv',
    description: 'Bảng dữ liệu mở bằng Excel, hiển thị chuẩn tiếng Việt.',
    isSpatial: false,
  },
];

export interface ExportDataModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  isEmpty?: boolean;
  emptyMessage?: string;
  allowSpatialFormats?: boolean;
  scopeOptions?: ExportScopeOption[];
  selectedScope?: ZoneDetailExportScope;
  onScopeChange?: (scope: ZoneDetailExportScope) => void;
  exporting?: boolean;
  error?: string | null;
  onClose: () => void;
  onExport: (format: ExportFormat, scope?: ZoneDetailExportScope) => Promise<void>;
}

export default function ExportDataModal({
  open,
  title,
  subtitle,
  isEmpty = false,
  emptyMessage = 'Không có dữ liệu để xuất.',
  allowSpatialFormats = true,
  scopeOptions,
  selectedScope,
  onScopeChange,
  exporting = false,
  error = null,
  onClose,
  onExport,
}: ExportDataModalProps) {
  const activeScopeOption = scopeOptions?.find((opt) => opt.value === selectedScope);
  const effectiveAllowSpatial =
    allowSpatialFormats && (activeScopeOption ? activeScopeOption.spatial : true);
  const effectiveIsEmpty =
    isEmpty || (activeScopeOption?.count !== undefined && activeScopeOption.count <= 0);

  const [selectedFormat, setSelectedFormat] = useState<ExportFormat>(
    effectiveAllowSpatial ? 'geojson' : 'csv'
  );

  useEffect(() => {
    if (!open) return;
    if (!effectiveAllowSpatial) {
      setSelectedFormat('csv');
    }
  }, [open, effectiveAllowSpatial]);

  useEffect(() => {
    if (!open) return;
    setSelectedFormat(effectiveAllowSpatial ? 'geojson' : 'csv');
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !exporting) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, exporting, onClose]);

  if (!open) return null;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (exporting || effectiveIsEmpty) return;
    const finalFormat = effectiveAllowSpatial ? selectedFormat : 'csv';
    void onExport(finalFormat, selectedScope);
  };

  return (
    <div
      className="flood-modal-overlay export-modal-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !exporting) {
          onClose();
        }
      }}
    >
      <div
        className="export-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-modal-title"
      >
        <header className="export-modal-header">
          <div className="export-modal-title-wrap">
            <Download size={18} className="brand-icon" />
            <div>
              <h2 id="export-modal-title">{title}</h2>
              {subtitle && <p className="export-modal-subtitle">{subtitle}</p>}
            </div>
          </div>
          <button
            type="button"
            className="icon-btn icon-btn-sm"
            onClick={onClose}
            disabled={exporting}
            aria-label="Đóng hộp thoại xuất dữ liệu"
            title="Đóng"
          >
            <X size={16} />
          </button>
        </header>

        <form className="export-modal-body" onSubmit={handleSubmit}>
          {scopeOptions && scopeOptions.length > 0 && (
            <div className="export-field-group">
              <label htmlFor="export-scope-select" className="export-section-label">
                Phạm vi dữ liệu xuất
              </label>
              <select
                id="export-scope-select"
                className="export-scope-select"
                value={selectedScope || scopeOptions[0].value}
                disabled={exporting}
                onChange={(e) => onScopeChange?.(e.target.value as ZoneDetailExportScope)}
              >
                {scopeOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                    {opt.count !== undefined ? ` (${opt.count})` : ''}
                  </option>
                ))}
              </select>
              {activeScopeOption?.description && (
                <p className="export-scope-desc">{activeScopeOption.description}</p>
              )}
            </div>
          )}

          {effectiveIsEmpty ? (
            <div className="alert alert-error export-alert-box" role="alert">
              <AlertCircle size={16} />
              <span>{emptyMessage}</span>
            </div>
          ) : (
            <>
              {!effectiveAllowSpatial && (
                <div className="export-info-banner" role="status">
                  <Info size={15} />
                  <span>
                    Kết quả hiện tại là bảng thống kê (không có dữ liệu không gian), chỉ cho phép
                    chọn định dạng <strong>CSV</strong>.
                  </span>
                </div>
              )}

              <fieldset className="export-field-group" disabled={exporting}>
                <legend className="export-section-label">Chọn định dạng file</legend>
                <div className="export-format-list" role="radiogroup" aria-label="Định dạng file">
                  {EXPORT_FORMAT_OPTIONS.map((opt) => {
                    const disabled = opt.isSpatial && !effectiveAllowSpatial;
                    const checked =
                      (effectiveAllowSpatial ? selectedFormat : 'csv') === opt.value;

                    return (
                      <label
                        key={opt.value}
                        className={`export-format-option ${checked ? 'selected' : ''} ${
                          disabled ? 'disabled' : ''
                        }`}
                      >
                        <input
                          type="radio"
                          name="export_format"
                          value={opt.value}
                          checked={checked}
                          disabled={disabled || exporting}
                          onChange={() => setSelectedFormat(opt.value)}
                        />
                        <div className="export-format-content">
                          <div className="export-format-top">
                            <span className="export-format-icon">
                              {opt.isSpatial ? <Globe size={14} /> : <FileSpreadsheet size={14} />}
                            </span>
                            <strong>{opt.label}</strong>
                            <code className="export-format-ext">{opt.extension}</code>
                          </div>
                          <span className="export-format-desc">{opt.description}</span>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            </>
          )}

          {error && (
            <div className="alert alert-error export-alert-box" role="alert">
              <AlertCircle size={16} />
              <span>{error}</span>
            </div>
          )}

          <footer className="export-modal-footer">
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={onClose}
              disabled={exporting}
            >
              Hủy
            </button>
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={exporting || effectiveIsEmpty}
            >
              {exporting ? (
                <>
                  <Loader2 size={14} className="spin" />
                  <span>Đang tạo file...</span>
                </>
              ) : (
                <>
                  <Download size={14} />
                  <span>Xuất</span>
                </>
              )}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}
