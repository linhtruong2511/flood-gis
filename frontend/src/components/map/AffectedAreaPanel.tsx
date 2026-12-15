import axios from 'axios';
import type { Geometry } from 'geojson';
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  Download,
  Landmark,
  Layers,
  Loader2,
  MapPin,
  Radar,
  RefreshCw,
  Route,
  Search,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { MAX_BUFFER_METERS } from '../../config/flood';
import { fetchFloodZoneImpact } from '../../services/floodService';
import type {
  FloodImpactOverlayData,
  FloodImpactOverlayVisibility,
  FloodZoneImpact,
  FocusedImpactFeature,
  ZoneDetailExportScope,
} from '../../types/gis';
import ExportDataModal from './ExportDataModal';
import { useZoneDetailExport } from './useZoneDetailExport';
import { extractErrorMessage } from '../../utils/error';
import {
  formatBuildingClassLabel,
  formatFclassLabel,
  formatNumber,
  formatPoiSource,
} from '../../utils/format';

export interface AffectedAreaPanelProps {
  zoneId: number | null;
  zoneCode?: string;
  initialBufferM?: number;
  autoOpenExportSignal?: number;
  initialExportScope?: ZoneDetailExportScope;
  onBackToDetail: () => void;
  onClose: () => void;
  onImpactOverlayChange: (overlay: FloodImpactOverlayData | null) => void;
  onFocusFeature?: (target: FocusedImpactFeature) => void;
  onBeforeExportRequest?: (scope: ZoneDetailExportScope, bufferM: number) => void;
  onRequireAuthForExport?: (scope: ZoneDetailExportScope, bufferM: number) => void;
}

type PanelTabKey = 'admin_units' | 'roads' | 'buildings' | 'pois' | 'nearby';

export default function AffectedAreaPanel({
  zoneId,
  zoneCode,
  initialBufferM = 0,
  autoOpenExportSignal = 0,
  initialExportScope = 'all',
  onBackToDetail,
  onClose,
  onImpactOverlayChange,
  onFocusFeature,
  onBeforeExportRequest,
  onRequireAuthForExport,
}: AffectedAreaPanelProps) {
  const [bufferInput, setBufferInput] = useState(
    initialBufferM > 0 ? String(initialBufferM) : ''
  );
  const [bufferError, setBufferError] = useState<string | null>(null);
  const [appliedBufferM, setAppliedBufferM] = useState(initialBufferM);

  const [impact, setImpact] = useState<FloodZoneImpact | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [overlayVisible, setOverlayVisible] = useState<FloodImpactOverlayVisibility>({
    adminUnits: true,
    roads: true,
    buildings: true,
    pois: false,
    nearby: false,
  });
  const [activeTab, setActiveTab] = useState<PanelTabKey>('roads');
  const [selectedFeatureKey, setSelectedFeatureKey] = useState<string | null>(null);

  const controllerRef = useRef<AbortController | null>(null);
  const onImpactOverlayChangeRef = useRef(onImpactOverlayChange);
  onImpactOverlayChangeRef.current = onImpactOverlayChange;
  const onFocusFeatureRef = useRef(onFocusFeature);
  onFocusFeatureRef.current = onFocusFeature;

  const loadAffectedArea = useCallback(async (targetZoneId: number, bufferM: number) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    setLoading(true);
    setError(null);

    try {
      const data = await fetchFloodZoneImpact(
        targetZoneId,
        { includeGeom: true, bufferM },
        controller.signal
      );
      if (controller.signal.aborted) return;
      setImpact(data);
      setAppliedBufferM(bufferM);
    } catch (err) {
      if (controller.signal.aborted || axios.isCancel(err)) return;
      setError(extractErrorMessage(err, 'Không thể xác định khu vực bị ảnh hưởng', 'buffer_m'));
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (zoneId === null) {
      controllerRef.current?.abort();
      setImpact(null);
      setError(null);
      setLoading(false);
      setBufferInput('');
      setBufferError(null);
      setAppliedBufferM(0);
      setOverlayVisible({
        adminUnits: true,
        roads: true,
        buildings: true,
        pois: false,
        nearby: false,
      });
      setActiveTab('roads');
      setSelectedFeatureKey(null);
      onImpactOverlayChangeRef.current(null);
      return;
    }

    const initialBuf = initialBufferM > 0 ? initialBufferM : 0;
    setBufferInput(initialBuf > 0 ? String(initialBuf) : '');
    setBufferError(null);
    setAppliedBufferM(initialBuf);
    setOverlayVisible({
      adminUnits: true,
      roads: true,
      buildings: true,
      pois: false,
      nearby: initialBuf > 0,
    });
    setActiveTab(initialBuf > 0 ? 'nearby' : 'roads');
    setSelectedFeatureKey(null);
    void loadAffectedArea(zoneId, initialBuf);

    return () => {
      controllerRef.current?.abort();
      onImpactOverlayChangeRef.current(null);
    };
  }, [zoneId, initialBufferM, loadAffectedArea]);

  useEffect(() => {
    const hasAnyOverlay =
      overlayVisible.adminUnits ||
      overlayVisible.roads ||
      overlayVisible.buildings ||
      overlayVisible.pois ||
      overlayVisible.nearby;

    if (zoneId === null || !impact || !hasAnyOverlay) {
      onImpactOverlayChangeRef.current(null);
      return;
    }

    onImpactOverlayChangeRef.current({
      zoneId,
      zoneCode,
      adminUnits: impact.affected_admin_units ?? [],
      roads: impact.affected_roads,
      buildings: impact.affected_buildings,
      pois: impact.affected_pois,
      nearbyBuildings: impact.nearby_buildings ?? [],
      nearbyPois: impact.nearby_pois ?? [],
      bufferGeoJson: impact.buffer_geojson ?? null,
      bufferM: appliedBufferM,
      visible: overlayVisible,
    });
  }, [zoneId, zoneCode, impact, overlayVisible, appliedBufferM]);

  const handleToggleLayer = useCallback((layerKey: keyof FloodImpactOverlayVisibility) => {
    setOverlayVisible((prev) => ({
      ...prev,
      [layerKey]: !prev[layerKey],
    }));
  }, []);

  const handleSelectFeatureRow = useCallback(
    (
      rowKey: string,
      layerKey: keyof FloodImpactOverlayVisibility,
      geometry: Geometry | null | undefined
    ) => {
      if (!geometry) return;
      setSelectedFeatureKey(rowKey);
      setOverlayVisible((prev) => (prev[layerKey] ? prev : { ...prev, [layerKey]: true }));
      onFocusFeatureRef.current?.({
        key: rowKey,
        geometry,
        ts: Date.now(),
      });
    },
    []
  );

  const handleSubmitDetermine = useCallback(
    (event: FormEvent) => {
      event.preventDefault();
      if (zoneId === null) return;

      const trimmed = bufferInput.trim();
      if (trimmed === '') {
        setBufferError(null);
        setOverlayVisible((prev) => ({ ...prev, nearby: false }));
        if (activeTab === 'nearby') {
          setActiveTab('roads');
        }
        void loadAffectedArea(zoneId, 0);
        return;
      }

      const normalized = trimmed.replace(',', '.');
      const parsed = Number(normalized);
      if (!Number.isFinite(parsed) || parsed < 0) {
        setBufferError('Khoảng lân cận phải là số lớn hơn hoặc bằng 0.');
        return;
      }
      if (parsed > MAX_BUFFER_METERS) {
        setBufferError(`Khoảng lân cận tối đa là ${formatNumber(MAX_BUFFER_METERS, 0)} m.`);
        return;
      }

      setBufferError(null);
      const roundedBuffer = Math.round(parsed * 100) / 100;
      if (roundedBuffer > 0) {
        setOverlayVisible((prev) => ({ ...prev, nearby: true }));
        setActiveTab('nearby');
      } else {
        setOverlayVisible((prev) => ({ ...prev, nearby: false }));
      }
      void loadAffectedArea(zoneId, roundedBuffer);
    },
    [zoneId, bufferInput, activeTab, loadAffectedArea]
  );

  const nearbyCount = useMemo(() => {
    const bCount = impact?.nearby_buildings?.length ?? 0;
    const pCount = impact?.nearby_pois?.length ?? 0;
    return bCount + pCount;
  }, [impact]);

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
    bufferM: appliedBufferM,
    includeNearby: true,
    isActiveView: zoneId !== null,
    autoOpenSignal: autoOpenExportSignal,
    initialScope: initialExportScope,
    onBeforeExportRequest,
    onRequireAuth: onRequireAuthForExport,
  });

  if (zoneId === null) {
    return null;
  }

  const adminUnits = impact?.affected_admin_units ?? [];
  const roads = impact?.affected_roads ?? [];
  const buildings = impact?.affected_buildings ?? [];
  const pois = impact?.affected_pois ?? [];
  const nearbyBuildings = impact?.nearby_buildings ?? [];
  const nearbyPois = impact?.nearby_pois ?? [];

  return (
    <aside className="affected-panel" aria-label="Xác định khu vực bị ảnh hưởng">
      <div className="affected-panel-header">
        <div className="affected-panel-title-wrap">
          <Radar size={18} className="brand-icon" />
          <div>
            <h2>Khu vực bị ảnh hưởng</h2>
            <p className="affected-panel-subtitle">
              Vùng lũ {zoneCode || `#${zoneId}`}
            </p>
          </div>
        </div>

        <div className="affected-panel-header-actions">
          <button
            type="button"
            className="btn btn-outline btn-sm"
            disabled={loading}
            onClick={() => openExportModal('all')}
            title="Xuất dữ liệu khu vực bị ảnh hưởng"
          >
            <Download size={14} />
            <span>Xuất</span>
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={onBackToDetail}
            title="Quay lại cửa sổ chi tiết vùng lũ"
          >
            <ArrowLeft size={14} />
            <span>Chi tiết</span>
          </button>
          <button
            type="button"
            className="icon-btn icon-btn-sm"
            onClick={onClose}
            aria-label="Đóng bảng khu vực bị ảnh hưởng"
            title="Đóng và xóa lớp tác động"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="affected-panel-body">
        <form className="affected-buffer-form" onSubmit={handleSubmitDetermine} noValidate>
          <label htmlFor="affected-buffer-input" className="affected-form-label">
            Khoảng lân cận (mét, không bắt buộc)
          </label>
          <div className="affected-buffer-row">
            <input
              id="affected-buffer-input"
              type="text"
              inputMode="decimal"
              className={`affected-buffer-input ${bufferError ? 'has-error' : ''}`}
              value={bufferInput}
              onChange={(e) => {
                setBufferInput(e.target.value);
                if (bufferError) setBufferError(null);
              }}
              placeholder="Ví dụ: 100 (để trống nếu chỉ xét ngập)"
            />
            <button type="submit" className="btn btn-primary btn-sm" disabled={loading}>
              {loading ? <Loader2 size={14} className="spin" /> : <Search size={14} />}
              <span>Xác định</span>
            </button>
          </div>
          {bufferError && (
            <div className="affected-input-error" role="alert">
              <AlertCircle size={13} />
              <span>{bufferError}</span>
            </div>
          )}
        </form>

        {/* Bộ checkbox chọn các đối tượng bị tác động hiển thị trên bản đồ */}
        <div className="flood-impact-map-controls">
          <div className="flood-impact-map-label">
            <Layers size={15} />
            <span>Đối tượng bị tác động hiển thị trên bản đồ:</span>
          </div>

          <div className="affected-checkbox-grid">
            <label
              className={`flood-impact-toggle ${adminUnits.length === 0 ? 'disabled' : ''}`}
            >
              <input
                type="checkbox"
                checked={overlayVisible.adminUnits}
                disabled={adminUnits.length === 0}
                onChange={() => handleToggleLayer('adminUnits')}
              />
              <span className="impact-swatch admin-unit" aria-hidden="true" />
              <span>Đơn vị hành chính ({formatNumber(adminUnits.length, 0)})</span>
            </label>

            <label
              className={`flood-impact-toggle ${roads.length === 0 ? 'disabled' : ''}`}
            >
              <input
                type="checkbox"
                checked={overlayVisible.roads}
                disabled={roads.length === 0}
                onChange={() => handleToggleLayer('roads')}
              />
              <span className="impact-swatch road" aria-hidden="true" />
              <span>Đường ngập ({formatNumber(roads.length, 0)})</span>
            </label>

            <label
              className={`flood-impact-toggle ${buildings.length === 0 ? 'disabled' : ''}`}
            >
              <input
                type="checkbox"
                checked={overlayVisible.buildings}
                disabled={buildings.length === 0}
                onChange={() => handleToggleLayer('buildings')}
              />
              <span className="impact-swatch building" aria-hidden="true" />
              <span>Công trình ngập ({formatNumber(buildings.length, 0)})</span>
            </label>

            <label
              className={`flood-impact-toggle ${pois.length === 0 ? 'disabled' : ''}`}
            >
              <input
                type="checkbox"
                checked={overlayVisible.pois}
                disabled={pois.length === 0}
                onChange={() => handleToggleLayer('pois')}
              />
              <span className="impact-swatch poi" aria-hidden="true" />
              <span>Địa điểm tiện ích ({formatNumber(pois.length, 0)})</span>
            </label>

            <label
              className={`flood-impact-toggle ${
                appliedBufferM <= 0 || nearbyCount === 0 ? 'disabled' : ''
              }`}
              title={
                appliedBufferM <= 0
                  ? 'Nhập khoảng lân cận > 0 và bấm Xác định để xem đối tượng gần vùng ngập'
                  : undefined
              }
            >
              <input
                type="checkbox"
                checked={overlayVisible.nearby}
                disabled={appliedBufferM <= 0 || nearbyCount === 0}
                onChange={() => handleToggleLayer('nearby')}
              />
              <span className="impact-swatch nearby" aria-hidden="true" />
              <span>
                Lân cận {appliedBufferM > 0 ? `(${formatNumber(appliedBufferM, 0)}m)` : ''} (
                {formatNumber(nearbyCount, 0)})
              </span>
            </label>
          </div>
        </div>

        {loading && (
          <div className="flood-modal-loading">
            <Loader2 size={16} className="spin" />
            <span>Đang xác định các đối tượng bị tác động...</span>
          </div>
        )}

        {!loading && error && (
          <div className="alert alert-error flood-modal-error">
            <div className="flood-modal-error-row">
              <AlertCircle size={15} />
              <span>{error}</span>
            </div>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => void loadAffectedArea(zoneId, appliedBufferM)}
            >
              <RefreshCw size={13} />
              <span>Thử lại</span>
            </button>
          </div>
        )}

        {!loading && !error && impact && (
          <>
            <div className="affected-tabs" role="tablist" aria-label="Kết quả khu vực ảnh hưởng">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'admin_units'}
                className={`flood-impact-tab ${activeTab === 'admin_units' ? 'active' : ''}`}
                onClick={() => setActiveTab('admin_units')}
              >
                <Landmark size={13} />
                <span>Hành chính</span>
                <span className="feature-badge">{adminUnits.length}</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'roads'}
                className={`flood-impact-tab ${activeTab === 'roads' ? 'active' : ''}`}
                onClick={() => setActiveTab('roads')}
              >
                <Route size={13} />
                <span>Đường</span>
                <span className="feature-badge">{roads.length}</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'buildings'}
                className={`flood-impact-tab ${activeTab === 'buildings' ? 'active' : ''}`}
                onClick={() => setActiveTab('buildings')}
              >
                <Building2 size={13} />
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
                <MapPin size={13} />
                <span>Tiện ích</span>
                <span className="feature-badge">{pois.length}</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'nearby'}
                className={`flood-impact-tab ${activeTab === 'nearby' ? 'active' : ''}`}
                onClick={() => setActiveTab('nearby')}
              >
                <Radar size={13} />
                <span>Gần vùng ngập</span>
                <span className="feature-badge">{nearbyCount}</span>
              </button>
            </div>

            <div className="affected-list-wrap" role="tabpanel">
              {activeTab === 'admin_units' && (
                <>
                  {adminUnits.length === 0 ? (
                    <p className="text-muted flood-empty-text">Không có.</p>
                  ) : (
                    <ul className="affected-item-list">
                      {adminUnits.map((unit, idx) => {
                        const rowKey = `admin-${unit.id}-${idx}`;
                        const geom = unit.flooded_part_geojson;
                        return (
                          <li key={rowKey}>
                            <button
                              type="button"
                              className={`affected-item-card affected-item-btn ${
                                selectedFeatureKey === rowKey ? 'active' : ''
                              }`}
                              disabled={!geom}
                              onClick={() => handleSelectFeatureRow(rowKey, 'adminUnits', geom)}
                              title={
                                geom ? 'Nhấn để phóng to tới phần bị ngập của đơn vị này' : undefined
                              }
                            >
                              <div className="affected-item-title">
                                {unit.commune_name?.trim() || 'Không rõ tên'}
                                {unit.province_name ? ` — ${unit.province_name}` : ''}
                              </div>
                              <div className="affected-item-meta">
                                <span>
                                  Ngập {formatNumber(unit.flooded_area_ha, 2)} ha (
                                  {formatNumber(unit.flooded_ratio_pct, 2)}%)
                                </span>
                                <span>Tổng {formatNumber(unit.commune_area_ha, 2)} ha</span>
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </>
              )}

              {activeTab === 'roads' && (
                <>
                  {roads.length === 0 ? (
                    <p className="text-muted flood-empty-text">Không có.</p>
                  ) : (
                    <ul className="affected-item-list">
                      {roads.map((road, idx) => {
                        const rowKey = `road-${road.id ?? 'x'}-${idx}`;
                        const geom = road.flooded_segment_geojson;
                        const roadTypeLabel = formatFclassLabel(road.fclass, { category: 'road' });
                        return (
                          <li key={rowKey}>
                            <button
                              type="button"
                              className={`affected-item-card affected-item-btn ${
                                selectedFeatureKey === rowKey ? 'active' : ''
                              }`}
                              disabled={!geom}
                              onClick={() => handleSelectFeatureRow(rowKey, 'roads', geom)}
                              title={geom ? 'Nhấn để phóng to tới đoạn đường này' : undefined}
                            >
                              <div className="affected-item-title">
                                {road.name?.trim() || 'Không rõ tên'}
                              </div>
                              <div className="affected-item-meta">
                                <span title={road.fclass ? roadTypeLabel : undefined}>
                                  {roadTypeLabel}
                                </span>
                                <span>{formatNumber(road.flooded_length_m)} m</span>
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </>
              )}

              {activeTab === 'buildings' && (
                <>
                  {buildings.length === 0 ? (
                    <p className="text-muted flood-empty-text">Không có.</p>
                  ) : (
                    <ul className="affected-item-list">
                      {buildings.map((building, idx) => {
                        const rowKey = `building-${building.id ?? 'x'}-${idx}`;
                        const geom = building.flooded_part_geojson;
                        const buildingLabel = formatBuildingClassLabel(
                          building.fclass,
                          building.type
                        );
                        const hasBuildingClass = Boolean(building.type || building.fclass);
                        return (
                          <li key={rowKey}>
                            <button
                              type="button"
                              className={`affected-item-card affected-item-btn ${
                                selectedFeatureKey === rowKey ? 'active' : ''
                              }`}
                              disabled={!geom}
                              onClick={() => handleSelectFeatureRow(rowKey, 'buildings', geom)}
                              title={geom ? 'Nhấn để phóng to tới công trình này' : undefined}
                            >
                              <div className="affected-item-title">
                                {building.name?.trim() || 'Không rõ tên'}
                              </div>
                              <div className="affected-item-meta">
                                <span title={hasBuildingClass ? buildingLabel : undefined}>
                                  {buildingLabel}
                                </span>
                                <span>{formatNumber(building.flooded_area_m2)} m²</span>
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </>
              )}

              {activeTab === 'pois' && (
                <>
                  {pois.length === 0 ? (
                    <p className="text-muted flood-empty-text">Không có.</p>
                  ) : (
                    <ul className="affected-item-list">
                      {pois.map((poi, idx) => {
                        const rowKey = `poi-${poi.source}-${poi.id ?? 'x'}-${idx}`;
                        const geom = poi.geom_geojson;
                        const poiLabel = formatFclassLabel(poi.fclass, { category: 'poi' });
                        return (
                          <li key={rowKey}>
                            <button
                              type="button"
                              className={`affected-item-card affected-item-btn ${
                                selectedFeatureKey === rowKey ? 'active' : ''
                              }`}
                              disabled={!geom}
                              onClick={() => handleSelectFeatureRow(rowKey, 'pois', geom)}
                              title={geom ? 'Nhấn để phóng to tới địa điểm này' : undefined}
                            >
                              <div className="affected-item-title">
                                {poi.name?.trim() || 'Không rõ tên'}
                              </div>
                              <div className="affected-item-meta">
                                <span title={poi.fclass ? poiLabel : undefined}>{poiLabel}</span>
                                <span>{formatPoiSource(poi.source)}</span>
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </>
              )}

              {activeTab === 'nearby' && (
                <>
                  {appliedBufferM <= 0 ? (
                    <p className="text-muted flood-empty-text">
                      Nhập khoảng lân cận (&gt; 0 m) và bấm <strong>Xác định</strong> để liệt kê
                      công trình và địa điểm tiện ích gần ranh giới vùng ngập.
                    </p>
                  ) : nearbyCount === 0 ? (
                    <p className="text-muted flood-empty-text">Không có.</p>
                  ) : (
                    <div className="affected-nearby-groups">
                      {nearbyBuildings.length > 0 && (
                        <div>
                          <div className="affected-nearby-heading">
                            Công trình gần vùng ngập ({nearbyBuildings.length})
                          </div>
                          <ul className="affected-item-list">
                            {nearbyBuildings.map((b, idx) => {
                              const rowKey = `nb-${b.id ?? 'x'}-${idx}`;
                              const geom = b.geom_geojson;
                              const buildingLabel = formatBuildingClassLabel(b.fclass, b.type);
                              const hasBuildingClass = Boolean(b.type || b.fclass);
                              return (
                                <li key={rowKey}>
                                  <button
                                    type="button"
                                    className={`affected-item-card affected-item-btn ${
                                      selectedFeatureKey === rowKey ? 'active' : ''
                                    }`}
                                    disabled={!geom}
                                    onClick={() => handleSelectFeatureRow(rowKey, 'nearby', geom)}
                                    title={
                                      geom ? 'Nhấn để phóng to tới công trình lân cận này' : undefined
                                    }
                                  >
                                    <div className="affected-item-title">
                                      {b.name?.trim() || 'Không rõ tên'}
                                    </div>
                                    <div className="affected-item-meta">
                                      <span title={hasBuildingClass ? buildingLabel : undefined}>
                                        {buildingLabel}
                                      </span>
                                      <span className="affected-distance-badge">
                                        Cách {formatNumber(b.distance_m)} m
                                      </span>
                                    </div>
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      )}

                      {nearbyPois.length > 0 && (
                        <div>
                          <div className="affected-nearby-heading">
                            Địa điểm tiện ích gần vùng ngập ({nearbyPois.length})
                          </div>
                          <ul className="affected-item-list">
                            {nearbyPois.map((p, idx) => {
                              const rowKey = `np-${p.source}-${p.id ?? 'x'}-${idx}`;
                              const geom = p.geom_geojson;
                              const poiLabel = formatFclassLabel(p.fclass, { category: 'poi' });
                              return (
                                <li key={rowKey}>
                                  <button
                                    type="button"
                                    className={`affected-item-card affected-item-btn ${
                                      selectedFeatureKey === rowKey ? 'active' : ''
                                    }`}
                                    disabled={!geom}
                                    onClick={() => handleSelectFeatureRow(rowKey, 'nearby', geom)}
                                    title={
                                      geom ? 'Nhấn để phóng to tới địa điểm lân cận này' : undefined
                                    }
                                  >
                                    <div className="affected-item-title">
                                      {p.name?.trim() || 'Không rõ tên'}
                                    </div>
                                    <div className="affected-item-meta">
                                      <span title={p.fclass ? poiLabel : undefined}>{poiLabel}</span>
                                      <span className="affected-distance-badge">
                                        Cách {formatNumber(p.distance_m)} m
                                      </span>
                                    </div>
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </div>

      <ExportDataModal
        open={exportModalOpen}
        title={`Xuất khu vực ảnh hưởng ${zoneCode || `#${zoneId}`}`}
        subtitle={
          appliedBufferM > 0
            ? `Giữ nguyên vùng đệm lân cận ${formatNumber(appliedBufferM, 0)} m đang áp dụng.`
            : 'Xuất ranh giới vùng ngập và các đối tượng hạ tầng bị tác động.'
        }
        isEmpty={!impact}
        scopeOptions={scopeOptions}
        selectedScope={selectedScope}
        onScopeChange={setSelectedScope}
        exporting={exporting}
        error={exportError}
        onClose={closeExportModal}
        onExport={handleExport}
      />
    </aside>
  );
}
