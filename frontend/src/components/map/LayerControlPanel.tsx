import {
  AlertCircle,
  ArrowDownWideNarrow,
  Calendar,
  Check,
  Compass,
  Layers,
  Loader2,
  MapPin,
  Pentagon,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  Waves,
  X,
} from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import {
  DEFAULT_SEARCH_RADIUS_METERS,
  EVENT_TYPE_LABELS,
  MAX_SEARCH_RADIUS_METERS,
  SEARCH_QUICK_PRESETS,
  SEVERITY_FILTER_OPTIONS,
  type SearchQuickPreset,
} from '../../config/flood';
import type {
  AdminUnitOption,
  EventListSortBy,
  FloodEvent,
  FloodSearchFormState,
  FloodSearchSpatialMode,
  FloodSearchStatus,
  FloodZoneSeverity,
  LatLngPoint,
  SidebarPanelTab,
} from '../../types/gis';
import { formatAreaHa, formatDateTime } from '../../utils/format';
import { hasPolygonSelfIntersection } from '../../utils/geometry';

export interface LayerControlPanelProps {
  activeTab: SidebarPanelTab;
  onActiveTabChange: (tab: SidebarPanelTab) => void;
  // Tab Danh sách (Đợt lũ)
  floodEvents: FloodEvent[];
  standaloneZoneCount: number;
  selectedEventId: number | null;
  selectedStandalone: boolean;
  eventSortBy: EventListSortBy;
  onEventSortByChange: (sortBy: EventListSortBy) => void;
  onSelectEvent: (eventId: number | null) => void;
  onSelectStandalone: () => void;
  loading: boolean;
  error: string | null;
  onReload: () => void;
  // Tab Tra cứu (UC006)
  adminUnits: AdminUnitOption[];
  searchForm: FloodSearchFormState;
  onSearchFormChange: (updater: (prev: FloodSearchFormState) => FloodSearchFormState) => void;
  onSubmitSearch: () => void;
  onResetSearch: () => void;
  searching: boolean;
  searchError: string | null;
  onUseCurrentLocation: (point: LatLngPoint) => void;
  pickingPointOnMap: boolean;
  onTogglePickingPointOnMap: (active: boolean) => void;
}

function getNumericArea(value: string | number | undefined): number {
  if (value === undefined || value === null) return 0;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : 0;
}

export default function LayerControlPanel({
  activeTab,
  onActiveTabChange,
  floodEvents,
  standaloneZoneCount,
  selectedEventId,
  selectedStandalone,
  eventSortBy,
  onEventSortByChange,
  onSelectEvent,
  onSelectStandalone,
  loading,
  error,
  onReload,
  adminUnits,
  searchForm,
  onSearchFormChange,
  onSubmitSearch,
  onResetSearch,
  searching,
  searchError,
  onUseCurrentLocation,
  pickingPointOnMap,
  onTogglePickingPointOnMap,
}: LayerControlPanelProps) {
  const [eventFilterText, setEventFilterText] = useState('');
  const [clientValidationError, setClientValidationError] = useState<string | null>(null);
  const [locatingGps, setLocatingGps] = useState(false);

  const sortedAndFilteredEvents = useMemo(() => {
    const query = eventFilterText.trim().toLowerCase();
    const list = floodEvents.filter((ev) => {
      if (!query) return true;
      return (
        ev.name.toLowerCase().includes(query) ||
        ev.code.toLowerCase().includes(query)
      );
    });

    return [...list].sort((a, b) => {
      if (eventSortBy === 'largest_area') {
        const diff = getNumericArea(b.total_area_ha) - getNumericArea(a.total_area_ha);
        if (Math.abs(diff) > 1e-6) return diff;
      }
      return new Date(b.started_at).getTime() - new Date(a.started_at).getTime();
    });
  }, [floodEvents, eventFilterText, eventSortBy]);

  const handleApplyQuickPreset = (preset: SearchQuickPreset) => {
    setClientValidationError(null);
    onSearchFormChange((prev) => ({
      ...prev,
      ...(preset.patch.q !== undefined ? { q: preset.patch.q } : {}),
      ...(preset.patch.severities !== undefined ? { severities: [...preset.patch.severities] } : {}),
      ...(preset.patch.status !== undefined ? { status: preset.patch.status } : {}),
      ...(preset.patch.depthMin !== undefined ? { depthMin: preset.patch.depthMin } : {}),
      ...(preset.patch.depthMax !== undefined ? { depthMax: preset.patch.depthMax } : {}),
      ...(preset.patch.dateFrom !== undefined ? { dateFrom: preset.patch.dateFrom } : {}),
      ...(preset.patch.dateTo !== undefined ? { dateTo: preset.patch.dateTo } : {}),
      ...(preset.patch.radiusM !== undefined ? { radiusM: preset.patch.radiusM } : {}),
      ...(preset.patch.spatialMode !== undefined ? { spatialMode: preset.patch.spatialMode } : {}),
    }));
  };

  const handleToggleSeverity = (severity: FloodZoneSeverity) => {
    setClientValidationError(null);
    onSearchFormChange((prev) => {
      const exists = prev.severities.includes(severity);
      return {
        ...prev,
        severities: exists
          ? prev.severities.filter((item) => item !== severity)
          : [...prev.severities, severity],
      };
    });
  };

  const handleSpatialModeChange = (mode: FloodSearchSpatialMode) => {
    setClientValidationError(null);
    onTogglePickingPointOnMap(mode === 'POINT_RADIUS');
    onSearchFormChange((prev) => ({
      ...prev,
      spatialMode: mode,
      ...(mode !== 'POLYGON' ? { drawnVertices: [], isPolygonClosed: false } : {}),
      ...(mode !== 'POINT_RADIUS' ? { selectedPoint: null } : {}),
    }));
  };

  const handleClosePolygon = () => {
    setClientValidationError(null);
    if (searchForm.drawnVertices.length < 3) {
      setClientValidationError('Vùng vẽ cần ít nhất 3 đỉnh để tạo thành đa giác khép kín.');
      return;
    }
    if (hasPolygonSelfIntersection(searchForm.drawnVertices)) {
      setClientValidationError('Vùng vẽ không hợp lệ (các cạnh tự cắt nhau). Vui lòng vẽ lại.');
      return;
    }
    onSearchFormChange((prev) => ({ ...prev, isPolygonClosed: true }));
  };

  const handleUndoVertex = () => {
    setClientValidationError(null);
    onSearchFormChange((prev) => ({
      ...prev,
      drawnVertices: prev.drawnVertices.slice(0, -1),
      isPolygonClosed: false,
    }));
  };

  const handleClearPolygon = () => {
    setClientValidationError(null);
    onSearchFormChange((prev) => ({
      ...prev,
      drawnVertices: [],
      isPolygonClosed: false,
    }));
  };

  const handleGetCurrentLocation = () => {
    setClientValidationError(null);
    if (!navigator.geolocation) {
      setClientValidationError('Trình duyệt không hỗ trợ định vị GPS.');
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocatingGps(false);
        const point: LatLngPoint = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        };
        onTogglePickingPointOnMap(false);
        onUseCurrentLocation(point);
      },
      () => {
        setLocatingGps(false);
        setClientValidationError('Không thể lấy vị trí hiện tại. Bạn có thể chọn trực tiếp một điểm trên bản đồ.');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const validateAndSubmit = (e: FormEvent) => {
    e.preventDefault();
    setClientValidationError(null);

    if (searchForm.dateFrom && searchForm.dateTo && searchForm.dateFrom > searchForm.dateTo) {
      setClientValidationError('Thời gian bắt đầu không được lớn hơn thời gian kết thúc.');
      return;
    }

    const dMin = searchForm.depthMin.trim() === '' ? null : Number(searchForm.depthMin);
    const dMax = searchForm.depthMax.trim() === '' ? null : Number(searchForm.depthMax);
    if (dMin !== null && (!Number.isFinite(dMin) || dMin < 0)) {
      setClientValidationError('Độ sâu tối thiểu phải là số không âm.');
      return;
    }
    if (dMax !== null && (!Number.isFinite(dMax) || dMax < 0)) {
      setClientValidationError('Độ sâu tối đa phải là số không âm.');
      return;
    }
    if (dMin !== null && dMax !== null && dMin > dMax) {
      setClientValidationError('Độ sâu tối thiểu không được lớn hơn độ sâu tối đa.');
      return;
    }

    if (searchForm.spatialMode === 'POLYGON') {
      if (searchForm.drawnVertices.length < 3 || !searchForm.isPolygonClosed) {
        setClientValidationError('Vùng vẽ chưa khép kín hoặc chưa đủ 3 đỉnh. Vui lòng vẽ hoàn chỉnh hoặc vẽ lại.');
        return;
      }
      if (hasPolygonSelfIntersection(searchForm.drawnVertices)) {
        setClientValidationError('Vùng vẽ không hợp lệ (tự cắt). Vui lòng vẽ lại.');
        return;
      }
    }

    if (searchForm.spatialMode === 'POINT_RADIUS') {
      if (!searchForm.selectedPoint) {
        setClientValidationError('Vui lòng chọn một điểm trên bản đồ hoặc dùng vị trí hiện tại.');
        return;
      }
      const rawRadius = searchForm.radiusM.trim();
      if (rawRadius !== '') {
        const radiusVal = Number(rawRadius);
        if (!Number.isFinite(radiusVal) || radiusVal <= 0) {
          setClientValidationError('Bán kính tìm kiếm phải lớn hơn 0 m.');
          return;
        }
        if (radiusVal > MAX_SEARCH_RADIUS_METERS) {
          setClientValidationError('Bán kính tối đa là 5 km.');
          return;
        }
      }
    }

    onSubmitSearch();
  };

  const displayedSearchError = clientValidationError || searchError;

  return (
    <aside className="sidebar">
      <div className="sidebar-section sidebar-layers">
        <div className="sidebar-section-header between">
          <div className="header-title-group">
            <Waves size={16} className="brand-icon" />
            <h2>Đợt lũ &amp; Tra cứu</h2>
          </div>
          <button
            type="button"
            className="icon-btn icon-btn-sm"
            onClick={onReload}
            disabled={loading}
            title="Tải lại dữ liệu đợt lũ"
            aria-label="Tải lại dữ liệu đợt lũ"
          >
            <RefreshCw size={14} className={loading ? 'spin' : undefined} />
          </button>
        </div>

        <div className="sidebar-mode-tabs" role="tablist" aria-label="Chế độ bảng điều khiển">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'list'}
            className={`sidebar-mode-tab ${activeTab === 'list' ? 'active' : ''}`}
            onClick={() => onActiveTabChange('list')}
          >
            <Layers size={14} />
            <span>Danh sách ({floodEvents.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'search'}
            className={`sidebar-mode-tab ${activeTab === 'search' ? 'active' : ''}`}
            onClick={() => onActiveTabChange('search')}
          >
            <SlidersHorizontal size={14} />
            <span>Tra cứu</span>
          </button>
        </div>

        {activeTab === 'list' ? (
          <div className="sidebar-tab-body">
            <div className="flood-sidebar-filters">
              <div className="flood-search-box">
                <Search size={14} className="flood-search-icon" aria-hidden="true" />
                <input
                  type="text"
                  className="flood-search-input"
                  value={eventFilterText}
                  onChange={(e) => setEventFilterText(e.target.value)}
                  placeholder="Lọc nhanh tên/mã đợt lũ..."
                  aria-label="Lọc nhanh tên hoặc mã đợt lũ"
                />
                {eventFilterText && (
                  <button
                    type="button"
                    className="flood-search-clear"
                    onClick={() => setEventFilterText('')}
                    title="Xóa từ khóa lọc"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>

              <div className="event-sort-row" role="group" aria-label="Sắp xếp đợt lũ">
                <span className="event-sort-label">
                  <ArrowDownWideNarrow size={13} />
                  <span>Sắp xếp:</span>
                </span>
                <button
                  type="button"
                  className={`event-sort-chip ${eventSortBy === 'newest' ? 'active' : ''}`}
                  onClick={() => onEventSortByChange('newest')}
                >
                  Mới nhất
                </button>
                <button
                  type="button"
                  className={`event-sort-chip ${eventSortBy === 'largest_area' ? 'active' : ''}`}
                  onClick={() => onEventSortByChange('largest_area')}
                >
                  Diện tích lớn nhất
                </button>
              </div>
            </div>

            {selectedEventId !== null || selectedStandalone ? (
              <div className="flood-filter-banner">
                <span>
                  {selectedStandalone
                    ? 'Đang xem vùng lũ độc lập'
                    : 'Đang hiển thị vùng ngập của 1 đợt lũ'}
                </span>
                <button
                  type="button"
                  className="flood-filter-clear"
                  onClick={() => onSelectEvent(null)}
                >
                  Bỏ chọn
                </button>
              </div>
            ) : (
              <div className="sidebar-hint-box">
                Chọn một đợt lũ bên dưới để hiển thị vùng ngập lên bản đồ và mở bảng chi tiết ở đáy.
              </div>
            )}

            {error && (
              <div className="alert alert-error flood-sidebar-error" role="alert">
                <div className="flood-sidebar-error-row">
                  <AlertCircle size={15} />
                  <span>{error}</span>
                </div>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={onReload}
                  disabled={loading}
                >
                  <RefreshCw size={13} />
                  <span>Thử lại</span>
                </button>
              </div>
            )}

            {loading && floodEvents.length === 0 ? (
              <div className="flood-sidebar-state">
                <Loader2 size={18} className="spin text-muted" />
                <span>Đang tải danh sách đợt lũ...</span>
              </div>
            ) : sortedAndFilteredEvents.length === 0 && standaloneZoneCount === 0 ? (
              <div className="flood-sidebar-state">
                <span>Không có đợt lũ nào phù hợp.</span>
              </div>
            ) : (
              <div className="flood-event-list">
                {sortedAndFilteredEvents.map((event) => {
                  const isSelected = selectedEventId === event.id && !selectedStandalone;
                  return (
                    <section
                      key={event.id}
                      className={`flood-event-card ${isSelected ? 'selected' : ''}`}
                    >
                      <button
                        type="button"
                        className="flood-event-header"
                        aria-pressed={isSelected}
                        onClick={() => onSelectEvent(isSelected ? null : event.id)}
                      >
                        <div className="flood-event-info">
                          <div className="flood-event-title-row">
                            <span className="flood-event-name">{event.name}</span>
                            <span className="feature-badge" title={`${event.zone_count} vùng lũ`}>
                              {event.zone_count} vùng
                            </span>
                          </div>

                          <div className="flood-event-meta-row">
                            <span className="flood-event-code">{event.code}</span>
                            <span className="flood-event-type">
                              {EVENT_TYPE_LABELS[event.event_type] || event.event_type}
                            </span>
                            <span className="flood-event-area-pill">
                              {formatAreaHa(event.total_area_ha)}
                            </span>
                          </div>

                          <div className="flood-event-time">
                            <Calendar size={12} />
                            <span>
                              {formatDateTime(event.started_at)} –{' '}
                              {event.ended_at ? formatDateTime(event.ended_at) : 'Đang diễn ra'}
                            </span>
                          </div>
                        </div>
                      </button>
                    </section>
                  );
                })}

                {standaloneZoneCount > 0 && (
                  <section
                    className={`flood-event-card flood-independent-group ${
                      selectedStandalone ? 'selected' : ''
                    }`}
                  >
                    <button
                      type="button"
                      className="flood-event-header"
                      aria-pressed={selectedStandalone}
                      onClick={onSelectStandalone}
                    >
                      <div className="flood-event-info">
                        <div className="flood-event-title-row">
                          <span className="flood-event-name">Vùng lũ độc lập</span>
                          <span className="feature-badge">{standaloneZoneCount} vùng</span>
                        </div>
                        <div className="flood-event-meta-row">
                          <span className="text-muted">Không thuộc đợt lũ cụ thể</span>
                        </div>
                      </div>
                    </button>
                  </section>
                )}
              </div>
            )}
          </div>
        ) : (
          <form className="uc006-search-form" onSubmit={validateAndSubmit}>
            <div className="uc006-quick-section">
              <div className="uc006-section-label">
                <Sparkles size={13} />
                <span>Truy vấn nhanh (điền vào bộ lọc)</span>
              </div>
              <div className="uc006-quick-chips">
                {SEARCH_QUICK_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="uc006-quick-chip"
                    onClick={() => handleApplyQuickPreset(preset)}
                    title={preset.description}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="uc006-field">
              <label htmlFor="uc006-q">Từ khóa</label>
              <div className="flood-search-box">
                <Search size={14} className="flood-search-icon" aria-hidden="true" />
                <input
                  id="uc006-q"
                  type="text"
                  className="flood-search-input"
                  value={searchForm.q}
                  onChange={(e) => {
                    const value = e.target.value;
                    onSearchFormChange((prev) => ({ ...prev, q: value }));
                  }}
                  placeholder="Mã vùng, tên đợt lũ, tên xã..."
                />
                {searchForm.q && (
                  <button
                    type="button"
                    className="flood-search-clear"
                    onClick={() => onSearchFormChange((prev) => ({ ...prev, q: '' }))}
                    title="Xóa từ khóa"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            </div>

            <div className="uc006-field">
              <label htmlFor="uc006-event">Đợt lũ</label>
              <select
                id="uc006-event"
                className="uc006-select"
                value={searchForm.floodEventId}
                onChange={(e) => {
                  const value = e.target.value;
                  onSearchFormChange((prev) => ({ ...prev, floodEventId: value }));
                }}
              >
                <option value="">Tất cả đợt lũ</option>
                {floodEvents.map((ev) => (
                  <option key={ev.id} value={String(ev.id)}>
                    {ev.name} ({ev.code})
                  </option>
                ))}
              </select>
            </div>

            <div className="uc006-field">
              <label htmlFor="uc006-admin">Đơn vị hành chính (Xã/Phường)</label>
              <select
                id="uc006-admin"
                className="uc006-select"
                value={searchForm.adminUnitId}
                onChange={(e) => {
                  const value = e.target.value;
                  onSearchFormChange((prev) => ({ ...prev, adminUnitId: value }));
                }}
              >
                <option value="">Tất cả xã/phường ({adminUnits.length})</option>
                {adminUnits.map((unit) => (
                  <option key={unit.id} value={String(unit.id)}>
                    {unit.commune_name || unit.commune_code || `#${unit.id}`}
                  </option>
                ))}
              </select>
            </div>

            <div className="uc006-field">
              <span className="uc006-label-text">Mức độ ngập</span>
              <div className="flood-severity-filter-row">
                {SEVERITY_FILTER_OPTIONS.map((opt) => {
                  const isActive = searchForm.severities.includes(opt.value);
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      className={`flood-severity-chip ${isActive ? 'active' : ''}`}
                      style={
                        isActive
                          ? {
                              borderColor: opt.color,
                              backgroundColor: `${opt.fillColor}28`,
                              color: opt.color,
                            }
                          : undefined
                      }
                      onClick={() => handleToggleSeverity(opt.value)}
                    >
                      <span
                        className="flood-severity-dot"
                        style={{
                          backgroundColor: opt.fillColor,
                          borderColor: opt.color,
                        }}
                      />
                      <span>{opt.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="uc006-field">
              <span className="uc006-label-text">Trạng thái</span>
              <div className="uc006-segmented">
                {(
                  [
                    { value: 'ALL', label: 'Tất cả' },
                    { value: 'ACTIVE', label: 'Đang ngập' },
                    { value: 'RECEDED', label: 'Đã rút' },
                  ] as Array<{ value: FloodSearchStatus; label: string }>
                ).map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    className={`uc006-seg-btn ${searchForm.status === item.value ? 'active' : ''}`}
                    onClick={() =>
                      onSearchFormChange((prev) => ({ ...prev, status: item.value }))
                    }
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="uc006-field-grid">
              <div className="uc006-field">
                <label htmlFor="uc006-depth-min">Độ sâu từ (cm)</label>
                <input
                  id="uc006-depth-min"
                  type="number"
                  min={0}
                  max={300}
                  className="uc006-input"
                  value={searchForm.depthMin}
                  onChange={(e) => {
                    const value = e.target.value;
                    onSearchFormChange((prev) => ({ ...prev, depthMin: value }));
                  }}
                  placeholder="0"
                />
              </div>
              <div className="uc006-field">
                <label htmlFor="uc006-depth-max">Đến (cm)</label>
                <input
                  id="uc006-depth-max"
                  type="number"
                  min={0}
                  max={300}
                  className="uc006-input"
                  value={searchForm.depthMax}
                  onChange={(e) => {
                    const value = e.target.value;
                    onSearchFormChange((prev) => ({ ...prev, depthMax: value }));
                  }}
                  placeholder="300"
                />
              </div>
            </div>

            <div className="uc006-field-grid">
              <div className="uc006-field">
                <label htmlFor="uc006-date-from">Từ ngày</label>
                <input
                  id="uc006-date-from"
                  type="date"
                  className="uc006-input"
                  value={searchForm.dateFrom}
                  onChange={(e) => {
                    const value = e.target.value;
                    onSearchFormChange((prev) => ({ ...prev, dateFrom: value }));
                  }}
                />
              </div>
              <div className="uc006-field">
                <label htmlFor="uc006-date-to">Đến ngày</label>
                <input
                  id="uc006-date-to"
                  type="date"
                  className="uc006-input"
                  value={searchForm.dateTo}
                  onChange={(e) => {
                    const value = e.target.value;
                    onSearchFormChange((prev) => ({ ...prev, dateTo: value }));
                  }}
                />
              </div>
            </div>

            <div className="uc006-field">
              <span className="uc006-label-text">Vùng không gian (tùy chọn)</span>
              <div className="uc006-segmented">
                <button
                  type="button"
                  className={`uc006-seg-btn ${searchForm.spatialMode === 'NONE' ? 'active' : ''}`}
                  onClick={() => handleSpatialModeChange('NONE')}
                >
                  Không
                </button>
                <button
                  type="button"
                  className={`uc006-seg-btn ${searchForm.spatialMode === 'POLYGON' ? 'active' : ''}`}
                  onClick={() => handleSpatialModeChange('POLYGON')}
                >
                  <Pentagon size={12} />
                  <span>Vẽ vùng</span>
                </button>
                <button
                  type="button"
                  className={`uc006-seg-btn ${
                    searchForm.spatialMode === 'POINT_RADIUS' ? 'active' : ''
                  }`}
                  onClick={() => handleSpatialModeChange('POINT_RADIUS')}
                >
                  <MapPin size={12} />
                  <span>Điểm + R</span>
                </button>
              </div>

              {searchForm.spatialMode === 'POLYGON' && (
                <div className="uc006-spatial-box">
                  <p className="uc006-spatial-hint">
                    {searchForm.isPolygonClosed
                      ? `Đã khép kín vùng vẽ (${searchForm.drawnVertices.length} đỉnh).`
                      : `Click trực tiếp lên bản đồ để thêm đỉnh (hiện có ${searchForm.drawnVertices.length} đỉnh, tối thiểu 3).`}
                  </p>
                  <div className="uc006-spatial-actions">
                    {!searchForm.isPolygonClosed && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={handleClosePolygon}
                        disabled={searchForm.drawnVertices.length < 3}
                      >
                        <Check size={13} />
                        <span>Khép kín</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={handleUndoVertex}
                      disabled={searchForm.drawnVertices.length === 0}
                    >
                      <Undo2 size={13} />
                      <span>Hoàn tác</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={handleClearPolygon}
                      disabled={searchForm.drawnVertices.length === 0}
                    >
                      <Trash2 size={13} />
                      <span>Xóa</span>
                    </button>
                  </div>
                </div>
              )}

              {searchForm.spatialMode === 'POINT_RADIUS' && (
                <div className="uc006-spatial-box">
                  <div className="uc006-spatial-actions">
                    <button
                      type="button"
                      className={`btn btn-sm ${pickingPointOnMap ? 'btn-primary' : 'btn-outline'}`}
                      onClick={() => onTogglePickingPointOnMap(!pickingPointOnMap)}
                    >
                      <MapPin size={13} />
                      <span>{pickingPointOnMap ? 'Đang chọn trên bản đồ...' : 'Chọn điểm'}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={handleGetCurrentLocation}
                      disabled={locatingGps}
                    >
                      {locatingGps ? (
                        <Loader2 size={13} className="spin" />
                      ) : (
                        <Compass size={13} />
                      )}
                      <span>Vị trí tôi</span>
                    </button>
                  </div>

                  {searchForm.selectedPoint && (
                    <div className="uc006-coord-pill">
                      Tâm: {searchForm.selectedPoint.lat.toFixed(5)},{' '}
                      {searchForm.selectedPoint.lng.toFixed(5)}
                    </div>
                  )}

                  <div className="uc006-field uc006-radius-field">
                    <label htmlFor="uc006-radius">
                      Bán kính (m) — mặc định {DEFAULT_SEARCH_RADIUS_METERS} m, tối đa 5 km
                    </label>
                    <input
                      id="uc006-radius"
                      type="number"
                      min={1}
                      max={MAX_SEARCH_RADIUS_METERS}
                      step={50}
                      className="uc006-input"
                      value={searchForm.radiusM}
                      onChange={(e) => {
                        const value = e.target.value;
                        onSearchFormChange((prev) => ({ ...prev, radiusM: value }));
                      }}
                      placeholder={`${DEFAULT_SEARCH_RADIUS_METERS}`}
                    />
                  </div>
                </div>
              )}
            </div>

            {displayedSearchError && (
              <div className="alert alert-error uc006-error" role="alert">
                <AlertCircle size={15} />
                <span>{displayedSearchError}</span>
              </div>
            )}

            <div className="uc006-submit-row">
              <button
                type="submit"
                className="btn btn-primary btn-sm uc006-submit-btn"
                disabled={searching}
              >
                {searching ? <Loader2 size={14} className="spin" /> : <Search size={14} />}
                <span>{searching ? 'Đang tra cứu...' : 'Tra cứu'}</span>
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => {
                  setClientValidationError(null);
                  onResetSearch();
                }}
                disabled={searching}
                title="Đặt lại toàn bộ tiêu chí"
              >
                <RotateCcw size={14} />
                <span>Đặt lại</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </aside>
  );
}
