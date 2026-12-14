import axios from 'axios';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  Calendar,
  Camera,
  CheckCircle2,
  Droplets,
  Layers,
  Loader2,
  MapPin,
  Maximize2,
  Minimize2,
  RefreshCw,
  Route,
  User,
  Waves,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchFloodZoneDetail, fetchFloodZoneImpact } from '../../services/floodService';
import type {
  AffectedBuilding,
  AffectedPoi,
  AffectedRoad,
  FloodEventType,
  FloodImpactOverlayData,
  FloodImpactOverlayVisibility,
  FloodZoneBoundaryType,
  FloodZoneDataSource,
  FloodZoneDetail,
  FloodZoneImpact,
} from '../../types/gis';
import { FLOOD_SEVERITY_STYLES } from './FloodZonesLayer';

export interface FloodZoneDetailModalProps {
  zoneId: number | null;
  onClose: () => void;
  onImpactOverlayChange?: (overlay: FloodImpactOverlayData | null) => void;
}

type ImpactTabKey = 'roads' | 'buildings' | 'pois';

const EVENT_TYPE_LABELS: Record<FloodEventType, string> = {
  RAIN: 'Mưa lớn',
  STORM: 'Bão',
  HIGH_TIDE: 'Triều cường',
  FLOOD: 'Lũ lụt',
};

const BOUNDARY_TYPE_LABELS: Record<FloodZoneBoundaryType, string> = {
  SURVEYED: 'Khảo sát thực địa',
  ESTIMATED: 'Ước lượng bán kính',
};

const DATA_SOURCE_LABELS: Record<FloodZoneDataSource, string> = {
  SURVEY: 'Khảo sát thực địa',
  CITIZEN_REPORT: 'Người dân phản ánh',
  PHOTO: 'Hình ảnh hiện trường',
  SENSOR: 'Cảm biến',
};

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatNumber(
  value: string | number | null | undefined,
  maxFractionDigits = 2
): string {
  if (value === null || value === undefined || value === '') return '—';
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return String(value);
  return num.toLocaleString('vi-VN', { maximumFractionDigits: maxFractionDigits });
}

function formatCenterPoint(coordinates: number[] | undefined): string {
  if (!coordinates || coordinates.length < 2) return '—';
  const [lng, lat] = coordinates;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return '—';
  return `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
}

function extractErrorMessage(err: unknown, fallback: string): string {
  if (axios.isAxiosError<{ detail?: string }>(err)) {
    return err.response?.data?.detail || err.message || fallback;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}

function formatPoiSource(source: string): string {
  if (source === 'poins') return 'Điểm (POI)';
  if (source === 'poins_a') return 'Vùng (POI)';
  return source || '—';
}

function formatFclassLabel(fclassKey: string): string {
  if (!fclassKey || fclassKey === 'unknown') {
    return 'Không rõ (unknown)';
  }
  return fclassKey;
}

function isElevatedRoadWarning(road: AffectedRoad): boolean {
  if (typeof road.is_elevated_warning === 'boolean') {
    return road.is_elevated_warning;
  }
  return typeof road.layer === 'number' && road.layer > 0;
}

export default function FloodZoneDetailModal({
  zoneId,
  onClose,
  onImpactOverlayChange,
}: FloodZoneDetailModalProps) {
  const [detail, setDetail] = useState<FloodZoneDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [impact, setImpact] = useState<FloodZoneImpact | null>(null);
  const [impactLoading, setImpactLoading] = useState(false);
  const [impactError, setImpactError] = useState<string | null>(null);

  const [geomImpact, setGeomImpact] = useState<FloodZoneImpact | null>(null);
  const [geomLoading, setGeomLoading] = useState(false);
  const [geomError, setGeomError] = useState<string | null>(null);
  const [overlayVisible, setOverlayVisible] = useState<FloodImpactOverlayVisibility>({
    roads: false,
    buildings: false,
  });
  const [isMinimized, setIsMinimized] = useState(false);

  const [activeTab, setActiveTab] = useState<ImpactTabKey>('roads');

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const onImpactOverlayChangeRef = useRef(onImpactOverlayChange);
  onImpactOverlayChangeRef.current = onImpactOverlayChange;

  const detailControllerRef = useRef<AbortController | null>(null);
  const impactControllerRef = useRef<AbortController | null>(null);
  const geomControllerRef = useRef<AbortController | null>(null);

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

  const loadImpactGeometries = useCallback(async (targetZoneId: number) => {
    geomControllerRef.current?.abort();
    const controller = new AbortController();
    geomControllerRef.current = controller;

    setGeomLoading(true);
    setGeomError(null);

    try {
      const data = await fetchFloodZoneImpact(
        targetZoneId,
        { includeGeom: true },
        controller.signal
      );
      if (controller.signal.aborted) return;
      setGeomImpact(data);
    } catch (err) {
      if (controller.signal.aborted || axios.isCancel(err)) return;
      setGeomError(
        extractErrorMessage(err, 'Không thể tải hình học đối tượng tác động lên bản đồ')
      );
    } finally {
      if (!controller.signal.aborted) {
        setGeomLoading(false);
      }
    }
  }, []);

  // Gọi đồng thời nhưng độc lập API chi tiết và tác động nhẹ (include_geom=false); dọn sạch overlay khi đổi vùng hoặc đóng modal
  useEffect(() => {
    if (zoneId === null) {
      detailControllerRef.current?.abort();
      impactControllerRef.current?.abort();
      geomControllerRef.current?.abort();
      setDetail(null);
      setDetailError(null);
      setDetailLoading(false);
      setImpact(null);
      setImpactError(null);
      setImpactLoading(false);
      setGeomImpact(null);
      setGeomError(null);
      setGeomLoading(false);
      setOverlayVisible({ roads: false, buildings: false });
      setIsMinimized(false);
      onImpactOverlayChangeRef.current?.(null);
      return;
    }

    detailControllerRef.current?.abort();
    impactControllerRef.current?.abort();
    geomControllerRef.current?.abort();

    setDetail(null);
    setImpact(null);
    setGeomImpact(null);
    setGeomError(null);
    setGeomLoading(false);
    setOverlayVisible({ roads: false, buildings: false });
    setIsMinimized(false);
    setActiveTab('roads');
    onImpactOverlayChangeRef.current?.(null);

    void loadDetail(zoneId);
    void loadImpact(zoneId);

    return () => {
      detailControllerRef.current?.abort();
      impactControllerRef.current?.abort();
      geomControllerRef.current?.abort();
      onImpactOverlayChangeRef.current?.(null);
    };
  }, [zoneId, loadDetail, loadImpact]);

  // Đồng bộ dữ liệu overlay tác động lên bản đồ khi người dùng bật/tắt lớp hoặc dữ liệu hình học sẵn sàng
  useEffect(() => {
    const hasActiveOverlay = overlayVisible.roads || overlayVisible.buildings;
    if (zoneId === null || !hasActiveOverlay || !geomImpact) {
      onImpactOverlayChangeRef.current?.(null);
      return;
    }

    onImpactOverlayChangeRef.current?.({
      zoneId,
      zoneCode: detail?.properties?.code,
      roads: geomImpact.affected_roads,
      buildings: geomImpact.affected_buildings,
      visible: overlayVisible,
    });
  }, [zoneId, geomImpact, overlayVisible, detail?.properties?.code]);

  const handleToggleOverlayLayer = useCallback(
    (layerKey: keyof FloodImpactOverlayVisibility) => {
      if (zoneId === null) return;

      const nextVisible: FloodImpactOverlayVisibility = {
        ...overlayVisible,
        [layerKey]: !overlayVisible[layerKey],
      };
      setOverlayVisible(nextVisible);

      const wantsAnyLayer = nextVisible.roads || nextVisible.buildings;
      if (wantsAnyLayer && !geomImpact && !geomLoading) {
        void loadImpactGeometries(zoneId);
      } else if (!wantsAnyLayer) {
        geomControllerRef.current?.abort();
        setGeomLoading(false);
        setGeomError(null);
        setIsMinimized(false);
      }
    },
    [zoneId, overlayVisible, geomImpact, geomLoading, loadImpactGeometries]
  );

  // Hỗ trợ đóng modal bằng phím Escape
  useEffect(() => {
    if (zoneId === null) return;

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
  }, [zoneId]);

  if (zoneId === null) {
    return null;
  }

  const props = detail?.properties;
  const severityStyle = props?.severity_level
    ? FLOOD_SEVERITY_STYLES[props.severity_level]
    : null;
  const isActive = props
    ? typeof props.is_active === 'boolean'
      ? props.is_active
      : props.ended_at === null
    : false;
  const photos = Array.isArray(props?.photos) ? props.photos : [];

  const roads: AffectedRoad[] = impact?.affected_roads ?? [];
  const buildings: AffectedBuilding[] = impact?.affected_buildings ?? [];
  const pois: AffectedPoi[] = impact?.affected_pois ?? [];
  const elevatedWarningRoadsCount =
    impact?.summary.elevated_warning_roads ?? roads.filter(isElevatedRoadWarning).length;

  const byFclass = impact?.summary.by_fclass;
  const fclassGroups = byFclass
    ? [
        {
          key: 'roads',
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
          title: 'Địa điểm (POI)',
          icon: <MapPin size={14} />,
          rows: Object.entries(byFclass.pois).map(([fclassKey, stat]) => ({
            fclassKey,
            countText: `${formatNumber(stat.count, 0)} địa điểm`,
            metricText: null as string | null,
          })),
        },
      ]
    : [];

  const hasAnyOverlayActive = overlayVisible.roads || overlayVisible.buildings;
  const zoneTitle = props ? `Chi tiết vùng lũ ${props.code}` : `Chi tiết vùng lũ #${zoneId}`;

  if (isMinimized) {
    return (
      <div className="flood-modal-overlay minimized" role="presentation">
        <div
          className="flood-modal-minimized-bar"
          role="dialog"
          aria-modal="false"
          aria-label={zoneTitle}
        >
          <div className="flood-modal-minimized-info">
            <Waves size={16} className="brand-icon" />
            <strong>{props ? props.code : `Vùng lũ #${zoneId}`}</strong>
            <span className="flood-modal-minimized-hint">
              {[
                overlayVisible.roads ? 'Đường ngập' : null,
                overlayVisible.buildings ? 'Công trình ngập' : null,
              ]
                .filter(Boolean)
                .join(' · ') || 'Đang xem bản đồ'}
            </span>
          </div>

          <div className="flood-modal-minimized-actions">
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => setIsMinimized(false)}
              title="Mở lại cửa sổ chi tiết"
            >
              <Maximize2 size={14} />
              <span>Chi tiết</span>
            </button>
            <button
              type="button"
              className="icon-btn icon-btn-sm"
              onClick={onClose}
              aria-label="Đóng cửa sổ chi tiết"
              title="Đóng và xóa lớp tác động (Esc)"
            >
              <X size={16} />
            </button>
          </div>
        </div>
      </div>
    );
  }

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
            {hasAnyOverlayActive && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setIsMinimized(true)}
                title="Thu gọn cửa sổ để quan sát lớp tác động trên bản đồ"
              >
                <Minimize2 size={14} />
                <span>Xem bản đồ</span>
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
                      <div className="impact-stat-label">Địa điểm (POI)</div>
                      <div className="impact-stat-value">
                        {formatNumber(impact.summary.total_affected_pois, 0)} địa điểm
                      </div>
                      <div className="impact-stat-sub">Điểm & khu vực công cộng</div>
                    </div>
                  </div>
                </div>

                {/* Bật/tắt lớp đối tượng bị tác động trên bản đồ (chỉ gọi include_geom=true khi bật) */}
                <div className="flood-impact-map-controls">
                  <div className="flood-impact-map-controls-main">
                    <span className="flood-impact-map-label">
                      <Layers size={15} />
                      <span>Hiển thị trên bản đồ:</span>
                    </span>

                    <label
                      className={`flood-impact-toggle ${
                        impact.summary.total_affected_roads === 0 ? 'disabled' : ''
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={overlayVisible.roads}
                        disabled={impact.summary.total_affected_roads === 0}
                        onChange={() => handleToggleOverlayLayer('roads')}
                      />
                      <span className="impact-swatch road" aria-hidden="true" />
                      <span>
                        Đường ngập ({formatNumber(impact.summary.total_affected_roads, 0)})
                      </span>
                    </label>

                    <label
                      className={`flood-impact-toggle ${
                        impact.summary.total_affected_buildings === 0 ? 'disabled' : ''
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={overlayVisible.buildings}
                        disabled={impact.summary.total_affected_buildings === 0}
                        onChange={() => handleToggleOverlayLayer('buildings')}
                      />
                      <span className="impact-swatch building" aria-hidden="true" />
                      <span>
                        Công trình ngập ({formatNumber(impact.summary.total_affected_buildings, 0)})
                      </span>
                    </label>

                    {hasAnyOverlayActive && geomImpact && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm flood-impact-peek-btn"
                        onClick={() => setIsMinimized(true)}
                      >
                        <Minimize2 size={13} />
                        <span>Thu gọn để xem bản đồ</span>
                      </button>
                    )}
                  </div>

                  {geomLoading && (
                    <div className="flood-impact-map-status">
                      <Loader2 size={14} className="spin" />
                      <span>Đang tải hình học đối tượng tác động...</span>
                    </div>
                  )}

                  {!geomLoading && geomError && (
                    <div className="flood-impact-map-error">
                      <AlertCircle size={14} />
                      <span>{geomError}</span>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => void loadImpactGeometries(zoneId)}
                      >
                        <RefreshCw size={13} />
                        <span>Thử lại</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Thống kê phân nhóm theo fclass từ summary.by_fclass */}
                {fclassGroups.length > 0 && (
                  <div className="flood-fclass-section">
                    <div className="flood-fclass-heading">
                      Phân nhóm đối tượng theo loại (fclass)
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
                              {group.rows.map((row) => (
                                <li key={row.fclassKey} className="flood-fclass-row">
                                  <span
                                    className="flood-fclass-tag"
                                    title={row.fclassKey}
                                  >
                                    {formatFclassLabel(row.fclassKey)}
                                  </span>
                                  <span className="flood-fclass-metric">
                                    <strong>{row.countText}</strong>
                                    {row.metricText ? ` · ${row.metricText}` : ''}
                                  </span>
                                </li>
                              ))}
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
                    <span>Địa điểm POI</span>
                    <span className="feature-badge">{pois.length}</span>
                  </button>
                </div>

                <div className="flood-impact-tabpanel" role="tabpanel">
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
                                  <th>Loại (fclass)</th>
                                  <th>Chiều dài ngập</th>
                                  <th>Thông tin khác</th>
                                </tr>
                              </thead>
                              <tbody>
                                {roads.map((road, idx) => {
                                  const elevatedWarning = isElevatedRoadWarning(road);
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
                                      <td>{road.fclass || '—'}</td>
                                      <td>{formatNumber(road.flooded_length_m)} m</td>
                                      <td>
                                        {[
                                          road.maxspeed ? `${road.maxspeed} km/h` : null,
                                          road.oneway === 'F' || road.oneway === 'T'
                                            ? 'Một chiều'
                                            : null,
                                          road.bridge === 'T' ? 'Cầu' : null,
                                          road.tunnel === 'T' ? 'Hầm' : null,
                                        ]
                                          .filter(Boolean)
                                          .join(' · ') || '—'}
                                      </td>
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
                                <th>Phân loại (fclass)</th>
                                <th>Loại (type)</th>
                                <th>Diện tích ngập</th>
                              </tr>
                            </thead>
                            <tbody>
                              {buildings.map((building, idx) => (
                                <tr key={`${building.id ?? 'bldg'}-${idx}`}>
                                  <td>{building.name?.trim() || 'Không rõ tên'}</td>
                                  <td>{building.fclass || '—'}</td>
                                  <td>{building.type || '—'}</td>
                                  <td>{formatNumber(building.flooded_area_m2)} m²</td>
                                </tr>
                              ))}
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
                          Không có địa điểm (POI) nào bị ảnh hưởng.
                        </p>
                      ) : (
                        <div className="flood-impact-table-wrap">
                          <table className="flood-impact-table">
                            <thead>
                              <tr>
                                <th>Tên địa điểm</th>
                                <th>Phân loại (fclass)</th>
                                <th>Nguồn dữ liệu</th>
                              </tr>
                            </thead>
                            <tbody>
                              {pois.map((poi, idx) => (
                                <tr key={`${poi.source}-${poi.id ?? 'poi'}-${idx}`}>
                                  <td>{poi.name?.trim() || 'Không rõ tên'}</td>
                                  <td>{poi.fclass || '—'}</td>
                                  <td>{formatPoiSource(poi.source)}</td>
                                </tr>
                              ))}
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
    </div>
  );
}
