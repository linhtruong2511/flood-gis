import axios from 'axios';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  Calendar,
  Camera,
  CheckCircle2,
  Download,
  Droplets,
  History,
  Landmark,
  Loader2,
  MapPin,
  Pencil,
  Radar,
  RefreshCw,
  Route,
  User,
  Waves,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BOUNDARY_TYPE_LABELS,
  DATA_SOURCE_LABELS,
  EVENT_TYPE_LABELS,
  FLOOD_SEVERITY_STYLES,
} from '../../config/flood';
import { fetchFloodZoneDetail, fetchFloodZoneImpact } from '../../services/floodService';
import type {
  AffectedAdminUnit,
  AffectedBuilding,
  AffectedPoi,
  AffectedRoad,
  FloodZoneDetail,
  FloodZoneImpact,
  ZoneDetailExportScope,
} from '../../types/gis';
import ExportDataModal from './ExportDataModal';
import { useZoneDetailExport } from './useZoneDetailExport';
import { extractErrorMessage } from '../../utils/error';
import { isElevatedRoadWarning, isFloodZoneActive } from '../../utils/flood';
import {
  formatCenterPoint,
  formatDateTime,
  formatFclassLabel,
  formatNumber,
  formatPoiSource,
  formatPopulation,
  formatRoadMeta,
  type FclassCategory,
} from '../../utils/format';

export interface FloodZoneDetailModalProps {
  zoneId: number | null;
  isHidden?: boolean;
  onClose: () => void;
  onOpenAffectedArea?: (zoneId: number, zoneCode?: string) => void;
  onOpenHistory?: (zoneId: number, zoneCode?: string) => void;
  onEditZone?: (zoneDetail: FloodZoneDetail) => void;
  autoOpenExportSignal?: number;
  initialExportScope?: ZoneDetailExportScope;
  onBeforeExportRequest?: (scope: ZoneDetailExportScope, bufferM: number) => void;
  onRequireAuthForExport?: (scope: ZoneDetailExportScope, bufferM: number) => void;
}

type ImpactTabKey = 'admin_units' | 'roads' | 'buildings' | 'pois';

export default function FloodZoneDetailModal({
  zoneId,
  isHidden = false,
  onClose,
  onOpenAffectedArea,
  onOpenHistory,
  onEditZone,
  autoOpenExportSignal = 0,
  initialExportScope = 'all',
  onBeforeExportRequest,
  onRequireAuthForExport,
}: FloodZoneDetailModalProps) {
  const [detail, setDetail] = useState<FloodZoneDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [impact, setImpact] = useState<FloodZoneImpact | null>(null);
  const [impactLoading, setImpactLoading] = useState(false);
  const [impactError, setImpactError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ImpactTabKey>('roads');

  const {
    exportModalOpen,
    selectedScope,
    setSelectedScope,
    scopeOptions,
    exporting,
    exportError,
    openExportModal,
    closeExportModal,
    handleExport,
  } = useZoneDetailExport({
    zoneId,
    impact,
    bufferM: 0,
    includeNearby: false,
    isActiveView: zoneId !== null && !isHidden,
    autoOpenSignal: autoOpenExportSignal,
    initialScope: initialExportScope,
    onBeforeExportRequest,
    onRequireAuth: onRequireAuthForExport,
  });

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const detailControllerRef = useRef<AbortController | null>(null);
  const impactControllerRef = useRef<AbortController | null>(null);

  const loadDetail = useCallback(async (targetZoneId: number) => {
    detailControllerRef.current?.abort();
    const controller = new AbortController();
    detailControllerRef.current = controller;

    setDetailLoading(true);
    setDetailError(null);

    try {
      const data = await fetchFloodZoneDetail(targetZoneId, controller.signal);
      if (controller.signal.aborted) return;
      setDetail(data);
    } catch (err) {
      if (controller.signal.aborted || axios.isCancel(err)) return;
      setDetailError(extractErrorMessage(err, 'Không thể tải thông tin chi tiết vùng lũ'));
    } finally {
      if (!controller.signal.aborted) {
        setDetailLoading(false);
      }
    }
  }, []);

  const loadImpact = useCallback(async (targetZoneId: number) => {
    impactControllerRef.current?.abort();
    const controller = new AbortController();
    impactControllerRef.current = controller;

    setImpactLoading(true);
    setImpactError(null);

    try {
      const data = await fetchFloodZoneImpact(
        targetZoneId,
        { includeGeom: false },
        controller.signal
      );
      if (controller.signal.aborted) return;
      setImpact(data);
    } catch (err) {
      if (controller.signal.aborted || axios.isCancel(err)) return;
      setImpactError(extractErrorMessage(err, 'Không thể tải dữ liệu tác động hạ tầng'));
    } finally {
      if (!controller.signal.aborted) {
        setImpactLoading(false);
      }
    }
  }, []);

  // Gọi đồng thời nhưng độc lập API chi tiết và tác động nhẹ (include_geom=false)
  useEffect(() => {
    if (zoneId === null) {
      detailControllerRef.current?.abort();
      impactControllerRef.current?.abort();
      setDetail(null);
      setDetailError(null);
      setDetailLoading(false);
      setImpact(null);
      setImpactError(null);
      setImpactLoading(false);
      return;
    }

    detailControllerRef.current?.abort();
    impactControllerRef.current?.abort();

    setDetail(null);
    setImpact(null);
    setActiveTab('roads');

    void loadDetail(zoneId);
    void loadImpact(zoneId);

    return () => {
      detailControllerRef.current?.abort();
      impactControllerRef.current?.abort();
    };
  }, [zoneId, loadDetail, loadImpact]);

  // Hỗ trợ đóng modal bằng phím Escape khi modal đang hiển thị (nhường cho ExportDataModal nếu đang mở)
  useEffect(() => {
    if (zoneId === null || isHidden || exportModalOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [zoneId, isHidden, exportModalOpen]);

  if (zoneId === null || isHidden) {
    return null;
  }

  const props = detail?.properties;
  const severityStyle = props?.severity_level
    ? FLOOD_SEVERITY_STYLES[props.severity_level]
    : null;
  const isActive = isFloodZoneActive(props);
  const photos = Array.isArray(props?.photos) ? props.photos : [];

  const adminUnits: AffectedAdminUnit[] = impact?.affected_admin_units ?? [];
  const roads: AffectedRoad[] = impact?.affected_roads ?? [];
  const buildings: AffectedBuilding[] = impact?.affected_buildings ?? [];
  const pois: AffectedPoi[] = impact?.affected_pois ?? [];
  const totalAffectedProvinces =
    impact?.summary.total_affected_provinces ??
    new Set(
      adminUnits
        .map((u) => (u.province_code || u.province_name || '').trim())
        .filter(Boolean)
    ).size;
  const elevatedWarningRoadsCount =
    impact?.summary.elevated_warning_roads ?? roads.filter(isElevatedRoadWarning).length;

  const byFclass = impact?.summary.by_fclass;
  const fclassGroups = byFclass
    ? [
        {
          key: 'roads',
          category: 'road' as FclassCategory,
          title: 'Đường giao thông',
          icon: <Route size={14} />,
          rows: Object.entries(byFclass.roads).map(([fclassKey, stat]) => ({
            fclassKey,
            countText: `${formatNumber(stat.count, 0)} tuyến`,
            metricText: `${formatNumber(stat.total_length_m)} m`,
          })),
        },
        {
          key: 'buildings',
          category: 'building' as FclassCategory,
          title: 'Công trình',
          icon: <Building2 size={14} />,
          rows: Object.entries(byFclass.buildings).map(([fclassKey, stat]) => ({
            fclassKey,
            countText: `${formatNumber(stat.count, 0)} công trình`,
            metricText: `${formatNumber(stat.total_area_m2)} m²`,
          })),
        },
        {
          key: 'pois',
          category: 'poi' as FclassCategory,
          title: 'Địa điểm tiện ích',
          icon: <MapPin size={14} />,
          rows: Object.entries(byFclass.pois).map(([fclassKey, stat]) => ({
            fclassKey,
            countText: `${formatNumber(stat.count, 0)} địa điểm`,
            metricText: null as string | null,
          })),
        },
      ]
    : [];

  const zoneTitle = props ? `Chi tiết vùng lũ ${props.code}` : `Chi tiết vùng lũ #${zoneId}`;

  return (
    <div
      className="flood-modal-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="flood-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="flood-modal-title"
      >
        <header className="flood-modal-header">
          <div className="flood-modal-title-wrap">
            <Waves size={20} className="brand-icon" />
            <div>
              <h2 id="flood-modal-title">{zoneTitle}</h2>
              {props && (
                <div className="flood-modal-badges">
                  {severityStyle && (
                    <span
                      className={`severity-badge severity-${props.severity_level.toLowerCase()}`}
                      style={{
                        borderColor: severityStyle.color,
                        color: severityStyle.color,
                        backgroundColor: `${severityStyle.fillColor}24`,
                      }}
                    >
                      Mức độ: {severityStyle.label}
                    </span>
                  )}
                  <span className={`status-badge ${isActive ? 'active' : 'receded'}`}>
                    {isActive ? 'Đang ngập' : 'Đã rút'}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="flood-modal-header-actions">
            {onEditZone &&
              detail &&
              !detail.properties.is_cancelled &&
              Boolean(detail.properties.can_edit) && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => onEditZone(detail)}
                title="Chỉnh sửa thông tin và ranh giới vùng ngập"
              >
                <Pencil size={14} />
                <span>Chỉnh sửa</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={detailLoading}
              onClick={() => openExportModal('all')}
              title="Xuất dữ liệu chi tiết vùng ngập này"
            >
              <Download size={14} />
              <span>Xuất dữ liệu</span>
            </button>
            {onOpenHistory && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => onOpenHistory(zoneId, props?.code)}
                title="Ẩn hộp thoại và xem lịch sử thay đổi ranh giới theo thời gian"
              >
                <History size={14} />
                <span>Lịch sử ranh giới</span>
              </button>
            )}
            {onOpenAffectedArea && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => onOpenAffectedArea(zoneId, props?.code)}
                title="Ẩn hộp thoại và mở bảng xác định khu vực bị ảnh hưởng"
              >
                <Radar size={14} />
                <span>Khu vực bị ảnh hưởng</span>
              </button>
            )}
            <button
              type="button"
              className="icon-btn flood-modal-close"
              onClick={onClose}
              aria-label="Đóng cửa sổ chi tiết"
              title="Đóng (Esc)"
            >
              <X size={18} />
            </button>
          </div>
        </header>

        <div className="flood-modal-body">
          {/* Phần thông tin chi tiết vùng lũ (hiển thị ngay khi detail xong) */}
          <section className="flood-modal-section" aria-label="Thông tin vùng lũ">
            <div className="flood-modal-section-header">
              <h3>Thông tin vùng lũ</h3>
            </div>

            {detailLoading && (
              <div className="flood-modal-loading">
                <Loader2 size={18} className="spin" />
                <span>Đang tải thông tin vùng lũ...</span>
              </div>
            )}

            {!detailLoading && detailError && (
              <div className="alert alert-error flood-modal-error">
                <div className="flood-modal-error-row">
                  <AlertCircle size={16} />
                  <span>{detailError}</span>
                </div>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => void loadDetail(zoneId)}
                >
                  <RefreshCw size={14} />
                  <span>Thử lại</span>
                </button>
              </div>
            )}

            {!detailLoading && !detailError && props && (
              <>
                <div className="flood-detail-grid">
                  <div className="flood-detail-item">
                    <span className="flood-detail-label">Mã vùng lũ</span>
                    <strong className="flood-detail-value">{props.code}</strong>
                  </div>

                  <div className="flood-detail-item">
                    <span className="flood-detail-label">Đợt lũ</span>
                    <span className="flood-detail-value">
                      {props.flood_event
                        ? `${props.flood_event.name} (${props.flood_event.code}) — ${
                            EVENT_TYPE_LABELS[props.flood_event.event_type] ||
                            props.flood_event.event_type
                          }`
                        : 'Vùng lũ độc lập'}
                    </span>
                  </div>

                  <div className="flood-detail-item">
                    <span className="flood-detail-label">Loại ranh giới</span>
                    <span className="flood-detail-value">
                      {BOUNDARY_TYPE_LABELS[props.boundary_type] || props.boundary_type}
                    </span>
                  </div>

                  {props.boundary_type === 'ESTIMATED' && (
                    <>
                      <div className="flood-detail-item">
                        <span className="flood-detail-label">Tâm ước lượng (Lat, Lng)</span>
                        <span className="flood-detail-value">
                          {formatCenterPoint(props.center_point?.coordinates)}
                        </span>
                      </div>

                      <div className="flood-detail-item">
                        <span className="flood-detail-label">Bán kính ước lượng</span>
                        <span className="flood-detail-value">
                          {props.estimated_radius_m !== null &&
                          props.estimated_radius_m !== undefined
                            ? `${formatNumber(props.estimated_radius_m)} m`
                            : '—'}
                        </span>
                      </div>
                    </>
                  )}

                  <div className="flood-detail-item">
                    <span className="flood-detail-label">
                      <Droplets size={13} /> Độ sâu tối đa / TB
                    </span>
                    <span className="flood-detail-value">
                      {formatNumber(props.max_depth_cm, 0)} cm
                      {props.avg_depth_cm !== null && props.avg_depth_cm !== undefined
                        ? ` / ${formatNumber(props.avg_depth_cm, 0)} cm`
                        : ' / —'}
                    </span>
                  </div>

                  <div className="flood-detail-item">
                    <span className="flood-detail-label">Diện tích</span>
                    <span className="flood-detail-value">
                      {formatNumber(props.area_ha, 4)} ha
                    </span>
                  </div>

                  <div className="flood-detail-item">
                    <span className="flood-detail-label">Mức độ ngập</span>
                    <span className="flood-detail-value">
                      {severityStyle?.label ?? props.severity_level}
                    </span>
                  </div>

                  <div className="flood-detail-item">
                    <span className="flood-detail-label">
                      <CheckCircle2 size={13} /> Trạng thái
                    </span>
                    <span className="flood-detail-value">
                      {isActive ? 'Đang ngập' : 'Đã rút'}
                    </span>
                  </div>

                  <div className="flood-detail-item">
                    <span className="flood-detail-label">
                      <Calendar size={13} /> Thời gian bắt đầu
                    </span>
                    <span className="flood-detail-value">
                      {formatDateTime(props.started_at)}
                    </span>
                  </div>

                  <div className="flood-detail-item">
                    <span className="flood-detail-label">
                      <Calendar size={13} /> Thời gian kết thúc
                    </span>
                    <span className="flood-detail-value">
                      {props.ended_at
                        ? formatDateTime(props.ended_at)
                        : 'Chưa kết thúc (đang diễn ra)'}
                    </span>
                  </div>

                  <div className="flood-detail-item">
                    <span className="flood-detail-label">Nguồn dữ liệu</span>
                    <span className="flood-detail-value">
                      {props.data_source
                        ? DATA_SOURCE_LABELS[props.data_source] || props.data_source
                        : '—'}
                    </span>
                  </div>

                  <div className="flood-detail-item">
                    <span className="flood-detail-label">
                      <User size={13} /> Người tạo
                    </span>
                    <span className="flood-detail-value">
                      {props.created_by?.username || '—'}
                    </span>
                  </div>

                  <div className="flood-detail-item flood-detail-item-wide">
                    <span className="flood-detail-label">
                      <Landmark size={13} /> Đơn vị hành chính bị tác động
                    </span>
                    <span className="flood-detail-value">
                      {impactLoading
                        ? 'Đang xác định...'
                        : impactError
                          ? 'Không thể tải danh sách đơn vị hành chính'
                          : adminUnits.length === 0
                            ? 'Không có đơn vị hành chính giao cắt'
                            : adminUnits
                                .map((unit) => {
                                  const commune = unit.commune_name || unit.commune_code || 'Không rõ';
                                  const province = unit.province_name ? `, ${unit.province_name}` : '';
                                  return `${commune}${province} (${formatNumber(unit.flooded_area_ha, 2)} ha · ${formatNumber(unit.flooded_ratio_pct, 2)}%)`;
                                })
                                .join(' | ')}
                    </span>
                  </div>
                </div>

                <div className="flood-detail-note">
                  <span className="flood-detail-label">Ghi chú</span>
                  <p>{props.note?.trim() ? props.note : 'Không có ghi chú.'}</p>
                </div>

                <div className="flood-detail-photos">
                  <span className="flood-detail-label">
                    <Camera size={13} /> Hình ảnh ({photos.length})
                  </span>
                  {photos.length > 0 ? (
                    <div className="flood-photo-grid">
                      {photos.map((photoUrl, idx) => (
                        <a
                          key={`${photoUrl}-${idx}`}
                          href={photoUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="flood-photo-card"
                          title={`Xem ảnh ${idx + 1}`}
                        >
                          <img
                            src={photoUrl}
                            alt={`Hình ảnh vùng lũ ${props.code} #${idx + 1}`}
                            loading="lazy"
                          />
                        </a>
                      ))}
                    </div>
                  ) : (
                    <p className="text-muted flood-empty-text">Chưa có hình ảnh đính kèm.</p>
                  )}
                </div>
              </>
            )}
          </section>

          {/* Phần tác động không gian baseline (trạng thái loading/lỗi riêng biệt) */}
          <section className="flood-modal-section" aria-label="Tác động hạ tầng">
            <div className="flood-modal-section-header">
              <h3>Đánh giá tác động hạ tầng</h3>
            </div>

            {impactLoading && (
              <div className="flood-modal-loading">
                <Loader2 size={18} className="spin" />
                <span>Đang tính toán tác động giao thông, công trình và địa điểm...</span>
              </div>
            )}

            {!impactLoading && impactError && (
              <div className="alert alert-error flood-modal-error">
                <div className="flood-modal-error-row">
                  <AlertCircle size={16} />
                  <span>{impactError}</span>
                </div>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => void loadImpact(zoneId)}
                >
                  <RefreshCw size={14} />
                  <span>Tải lại tác động</span>
                </button>
              </div>
            )}

            {!impactLoading && !impactError && impact && (
              <>
                <div className="flood-impact-summary">
                  <div className="impact-stat-card">
                    <div className="impact-stat-icon">
                      <Landmark size={18} />
                    </div>
                    <div>
                      <div className="impact-stat-label">Đơn vị hành chính</div>
                      <div className="impact-stat-value">
                        {formatNumber(
                          impact.summary.total_affected_admin_units ?? adminUnits.length,
                          0
                        )}{' '}
                        xã/phường
                      </div>
                      <div className="impact-stat-sub">
                        Thuộc {formatNumber(totalAffectedProvinces, 0)} tỉnh/thành phố
                      </div>
                    </div>
                  </div>

                  <div className="impact-stat-card">
                    <div className="impact-stat-icon">
                      <Route size={18} />
                    </div>
                    <div>
                      <div className="impact-stat-label">Đường giao thông</div>
                      <div className="impact-stat-value">
                        {formatNumber(impact.summary.total_affected_roads, 0)} tuyến
                      </div>
                      <div className="impact-stat-sub">
                        Tổng dài ngập: {formatNumber(impact.summary.total_flooded_roads_length_m)} m
                      </div>
                    </div>
                  </div>

                  <div className="impact-stat-card">
                    <div className="impact-stat-icon">
                      <Building2 size={18} />
                    </div>
                    <div>
                      <div className="impact-stat-label">Công trình</div>
                      <div className="impact-stat-value">
                        {formatNumber(impact.summary.total_affected_buildings, 0)} công trình
                      </div>
                      <div className="impact-stat-sub">
                        Tổng diện tích ngập:{' '}
                        {formatNumber(impact.summary.total_flooded_buildings_area_m2)} m²
                      </div>
                    </div>
                  </div>

                  <div className="impact-stat-card">
                    <div className="impact-stat-icon">
                      <MapPin size={18} />
                    </div>
                    <div>
                      <div className="impact-stat-label">Địa điểm tiện ích</div>
                      <div className="impact-stat-value">
                        {formatNumber(impact.summary.total_affected_pois, 0)} địa điểm
                      </div>
                      <div className="impact-stat-sub">Điểm & khu vực công cộng</div>
                    </div>
                  </div>
                </div>

                {/* Thống kê phân nhóm theo fclass từ summary.by_fclass */}
                {fclassGroups.length > 0 && (
                  <div className="flood-fclass-section">
                    <div className="flood-fclass-heading">
                      Phân nhóm đối tượng theo loại
                    </div>
                    <div className="flood-fclass-grid">
                      {fclassGroups.map((group) => (
                        <div key={group.key} className="flood-fclass-card">
                          <div className="flood-fclass-card-header">
                            {group.icon}
                            <span>{group.title}</span>
                          </div>
                          {group.rows.length === 0 ? (
                            <p className="text-muted flood-fclass-empty">
                              Không có đối tượng bị ảnh hưởng.
                            </p>
                          ) : (
                            <ul className="flood-fclass-list">
                              {group.rows.map((row) => {
                                const label = formatFclassLabel(row.fclassKey, {
                                  category: group.category,
                                });
                                return (
                                  <li key={row.fclassKey} className="flood-fclass-row">
                                    <span className="flood-fclass-tag" title={label}>
                                      {label}
                                    </span>
                                    <span className="flood-fclass-metric">
                                      <strong>{row.countText}</strong>
                                      {row.metricText ? ` · ${row.metricText}` : ''}
                                    </span>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flood-impact-tabs" role="tablist" aria-label="Danh mục tác động">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'admin_units'}
                    className={`flood-impact-tab ${activeTab === 'admin_units' ? 'active' : ''}`}
                    onClick={() => setActiveTab('admin_units')}
                  >
                    <Landmark size={14} />
                    <span>Đơn vị hành chính</span>
                    <span className="feature-badge">{adminUnits.length}</span>
                  </button>

                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'roads'}
                    className={`flood-impact-tab ${activeTab === 'roads' ? 'active' : ''}`}
                    onClick={() => setActiveTab('roads')}
                  >
                    <Route size={14} />
                    <span>Đường giao thông</span>
                    <span className="feature-badge">{roads.length}</span>
                  </button>

                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'buildings'}
                    className={`flood-impact-tab ${activeTab === 'buildings' ? 'active' : ''}`}
                    onClick={() => setActiveTab('buildings')}
                  >
                    <Building2 size={14} />
                    <span>Công trình</span>
                    <span className="feature-badge">{buildings.length}</span>
                  </button>

                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'pois'}
                    className={`flood-impact-tab ${activeTab === 'pois' ? 'active' : ''}`}
                    onClick={() => setActiveTab('pois')}
                  >
                    <MapPin size={14} />
                    <span>Địa điểm tiện ích</span>
                    <span className="feature-badge">{pois.length}</span>
                  </button>
                </div>

                <div className="flood-impact-tabpanel" role="tabpanel">
                  {activeTab === 'admin_units' && (
                    <>
                      {adminUnits.length === 0 ? (
                        <p className="text-muted flood-empty-text">
                          Không có đơn vị hành chính nào bị ảnh hưởng.
                        </p>
                      ) : (
                        <div className="flood-impact-table-wrap">
                          <table className="flood-impact-table">
                            <thead>
                              <tr>
                                <th>Xã / Phường</th>
                                <th>Tỉnh / Thành phố</th>
                                <th>Diện tích ngập</th>
                                <th>Tỷ lệ ngập</th>
                                <th>Dân số</th>
                              </tr>
                            </thead>
                            <tbody>
                              {adminUnits.map((unit) => (
                                <tr key={unit.id}>
                                  <td>
                                    <div className="flood-road-name-cell">
                                      <span>{unit.commune_name?.trim() || 'Không rõ tên'}</span>
                                      {unit.commune_code && (
                                        <span className="text-muted" style={{ fontSize: '11px' }}>
                                          Mã: {unit.commune_code}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td>{unit.province_name?.trim() || '—'}</td>
                                  <td>
                                    {formatNumber(unit.flooded_area_ha, 2)} ha (
                                    {formatNumber(unit.flooded_area_m2, 0)} m²)
                                  </td>
                                  <td>
                                    {formatNumber(unit.flooded_ratio_pct, 2)}% /{' '}
                                    {formatNumber(unit.commune_area_ha, 2)} ha
                                  </td>
                                  <td>{formatPopulation(unit.population)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </>
                  )}

                  {activeTab === 'roads' && (
                    <>
                      {roads.length === 0 ? (
                        <p className="text-muted flood-empty-text">
                          Không có tuyến đường nào bị ảnh hưởng.
                        </p>
                      ) : (
                        <>
                          {elevatedWarningRoadsCount > 0 && (
                            <div className="flood-impact-warning-banner" role="status">
                              <AlertTriangle size={16} />
                              <span>
                                Cảnh báo: Có{' '}
                                <strong>{formatNumber(elevatedWarningRoadsCount, 0)}</strong> đoạn
                                đường có <code>layer &gt; 0</code> (trên cao / đường dẫn), chưa
                                chắc bị ngập thực tế — cần kiểm tra lại. (Các tuyến cầu đã được
                                tự động loại trừ.)
                              </span>
                            </div>
                          )}

                          <div className="flood-impact-table-wrap">
                            <table className="flood-impact-table">
                              <thead>
                                <tr>
                                  <th>Tên đường</th>
                                  <th>Loại đường</th>
                                  <th>Chiều dài ngập</th>
                                  <th>Thông tin khác</th>
                                </tr>
                              </thead>
                              <tbody>
                                {roads.map((road, idx) => {
                                  const elevatedWarning = isElevatedRoadWarning(road);
                                  const roadLabel = formatFclassLabel(road.fclass, {
                                    category: 'road',
                                  });
                                  return (
                                    <tr
                                      key={`${road.id ?? 'road'}-${idx}`}
                                      className={
                                        elevatedWarning ? 'flood-impact-row-warning' : undefined
                                      }
                                    >
                                      <td>
                                        <div className="flood-road-name-cell">
                                          <span>{road.name?.trim() || 'Không rõ tên'}</span>
                                          {elevatedWarning && (
                                            <span className="flood-road-warning-badge">
                                              <AlertTriangle size={12} />
                                              <span>
                                                Trên cao (layer {road.layer ?? '> 0'}) · Chưa chắc
                                                ngập
                                              </span>
                                            </span>
                                          )}
                                        </div>
                                      </td>
                                      <td title={road.fclass ? roadLabel : undefined}>
                                        {roadLabel}
                                      </td>
                                      <td>{formatNumber(road.flooded_length_m)} m</td>
                                      <td>{formatRoadMeta(road)}</td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </>
                      )}
                    </>
                  )}

                  {activeTab === 'buildings' && (
                    <>
                      {buildings.length === 0 ? (
                        <p className="text-muted flood-empty-text">
                          Không có công trình nào bị ảnh hưởng.
                        </p>
                      ) : (
                        <div className="flood-impact-table-wrap">
                          <table className="flood-impact-table">
                            <thead>
                              <tr>
                                <th>Tên công trình</th>
                                <th>Phân loại</th>
                                <th>Loại công trình</th>
                                <th>Diện tích ngập</th>
                              </tr>
                            </thead>
                            <tbody>
                              {buildings.map((building, idx) => {
                                const fclassLabel = formatFclassLabel(building.fclass, {
                                  category: 'building',
                                });
                                const typeLabel = formatFclassLabel(building.type, {
                                  category: 'building',
                                });
                                return (
                                  <tr key={`${building.id ?? 'bldg'}-${idx}`}>
                                    <td>{building.name?.trim() || 'Không rõ tên'}</td>
                                    <td title={building.fclass ? fclassLabel : undefined}>
                                      {fclassLabel}
                                    </td>
                                    <td title={building.type ? typeLabel : undefined}>
                                      {typeLabel}
                                    </td>
                                    <td>{formatNumber(building.flooded_area_m2)} m²</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </>
                  )}

                  {activeTab === 'pois' && (
                    <>
                      {pois.length === 0 ? (
                        <p className="text-muted flood-empty-text">
                          Không có địa điểm tiện ích nào bị ảnh hưởng.
                        </p>
                      ) : (
                        <div className="flood-impact-table-wrap">
                          <table className="flood-impact-table">
                            <thead>
                              <tr>
                                <th>Tên địa điểm</th>
                                <th>Phân loại</th>
                                <th>Nguồn dữ liệu</th>
                              </tr>
                            </thead>
                            <tbody>
                              {pois.map((poi, idx) => {
                                const poiLabel = formatFclassLabel(poi.fclass, {
                                  category: 'poi',
                                });
                                return (
                                  <tr key={`${poi.source}-${poi.id ?? 'poi'}-${idx}`}>
                                    <td>{poi.name?.trim() || 'Không rõ tên'}</td>
                                    <td title={poi.fclass ? poiLabel : undefined}>{poiLabel}</td>
                                    <td>{formatPoiSource(poi.source)}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      </div>

      <ExportDataModal
        open={exportModalOpen}
        title={`Xuất dữ liệu vùng ngập ${props?.code || `#${zoneId}`}`}
        subtitle="Giữ nguyên thông tin vùng ngập và kết quả phân tích tác động hiện tại."
        isEmpty={!detail}
        scopeOptions={scopeOptions}
        selectedScope={selectedScope}
        onScopeChange={setSelectedScope}
        exporting={exporting}
        error={exportError}
        onClose={closeExportModal}
        onExport={handleExport}
      />
    </div>
  );
}
