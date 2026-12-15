import axios from 'axios';
import type { Geometry } from 'geojson';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import Navbar from '../components/Navbar';
import AffectedAreaPanel from '../components/map/AffectedAreaPanel';
import ExportDataModal from '../components/map/ExportDataModal';
import FloodZoneDetailModal from '../components/map/FloodZoneDetailModal';
import FloodZoneEditorDrawer, {
  type ZoneEditorDraftState,
} from '../components/map/FloodZoneEditorDrawer';
import FloodZoneHistoryPanel from '../components/map/FloodZoneHistoryPanel';
import LayerControlPanel from '../components/map/LayerControlPanel';
import MapView from '../components/map/MapView';
import SearchResultsBottomPanel from '../components/map/SearchResultsBottomPanel';
import { SEARCH_DEFAULT_PAGE_SIZE } from '../config/flood';
import { useAuth } from '../context/AuthContext';
import { fetchAdminUnits, fetchAssignedAdminUnits } from '../services/basemapService';
import {
  exportSearchResults,
  fetchFloodEvents,
  fetchFloodZoneDetail,
  fetchFloodZones,
  searchFloodZones,
} from '../services/floodService';
import type {
  AdminUnitOption,
  BottomPanelTabKey,
  EventListSortBy,
  ExportFormat,
  FloodEvent,
  FloodImpactOverlayData,
  FloodSearchFormState,
  FloodSearchSortBy,
  FloodZoneCollection,
  FloodZoneDetail,
  FloodZoneFeature,
  FloodZoneHistoryOverlayData,
  FloodZoneSearchAdminSummary,
  FloodZoneSearchEventSummary,
  FloodZoneSearchItem,
  FloodZoneSearchPayload,
  FloodZoneSearchResponse,
  FloodZoneWriteResponse,
  FocusedImpactFeature,
  LatLngPoint,
  MapFitBboxTarget,
  SidebarPanelTab,
  SortDirection,
  ZoneDetailExportScope,
} from '../types/gis';
import { extractBlobErrorMessage, extractErrorMessage } from '../utils/error';
import {
  clearPendingExportSnapshot,
  consumePendingExportSnapshot,
  savePendingExportSnapshot,
  triggerBlobDownload,
  type PendingExportSnapshot,
} from '../utils/export';
import { buildGeoJsonPolygonFromVertices, hasPolygonSelfIntersection } from '../utils/geometry';

const INITIAL_SEARCH_FORM: FloodSearchFormState = {
  q: '',
  floodEventId: '',
  severities: [],
  status: 'ALL',
  dateFrom: '',
  dateTo: '',
  depthMin: '',
  depthMax: '',
  adminUnitId: '',
  spatialMode: 'NONE',
  drawnVertices: [],
  isPolygonClosed: false,
  selectedPoint: null,
  radiusM: '',
};

const INITIAL_ZONE_EDITOR_DRAFT: ZoneEditorDraftState = {
  boundaryType: 'SURVEYED',
  vertices: [],
  isPolygonClosed: false,
  centerPoint: null,
  radiusM: '200',
  isPickingCenter: false,
};

export default function MapPage() {
  const { isAuthenticated, isOfficer, user, canManageZones } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarPanelTab>('list');
  const [eventSortBy, setEventSortBy] = useState<EventListSortBy>('newest');

  const [floodEvents, setFloodEvents] = useState<FloodEvent[]>([]);
  const [standaloneZoneCount, setStandaloneZoneCount] = useState(0);
  const [adminUnits, setAdminUnits] = useState<AdminUnitOption[]>([]);
  const [assignedBoundaries, setAssignedBoundaries] = useState<AdminUnitOption[]>([]);
  const [fitAssignedScopeSignal, setFitAssignedScopeSignal] = useState(0);
  const [ensureAssignedScopeVisibleSignal, setEnsureAssignedScopeVisibleSignal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedEventId, setSelectedEventId] = useState<number | null>(null);
  const [selectedStandalone, setSelectedStandalone] = useState(false);
  const [displayedFloodZones, setDisplayedFloodZones] = useState<FloodZoneCollection | null>(null);
  const [searchAreaGeoJson, setSearchAreaGeoJson] = useState<Geometry | null>(null);
  const [fitCollectionSignal, setFitCollectionSignal] = useState(0);
  const [fitBboxTarget, setFitBboxTarget] = useState<MapFitBboxTarget | null>(null);

  const [focusedZone, setFocusedZone] = useState<FloodZoneFeature | null>(null);
  const [highlightedEventId, setHighlightedEventId] = useState<number | null>(null);
  const [focusedAdminId, setFocusedAdminId] = useState<number | null>(null);

  const [detailZoneId, setDetailZoneId] = useState<number | null>(null);
  const [detailZoneCode, setDetailZoneCode] = useState<string | undefined>(undefined);
  const [zoneWorkflowMode, setZoneWorkflowMode] = useState<'detail' | 'affected' | 'history'>('detail');
  const [impactOverlay, setImpactOverlay] = useState<FloodImpactOverlayData | null>(null);
  const [historyOverlay, setHistoryOverlay] = useState<FloodZoneHistoryOverlayData | null>(null);
  const [editorCompareVersion, setEditorCompareVersion] = useState<{
    geometry: Geometry;
    label: string;
  } | null>(null);
  const [focusedImpactFeature, setFocusedImpactFeature] = useState<FocusedImpactFeature | null>(
    null
  );

  // UC006 Search state & Bottom Panel state
  const [searchForm, setSearchForm] = useState<FloodSearchFormState>(INITIAL_SEARCH_FORM);
  const [pickingPointOnMap, setPickingPointOnMap] = useState(false);
  const [bottomPanelOpen, setBottomPanelOpen] = useState(false);
  const [bottomPanelCollapsed, setBottomPanelCollapsed] = useState(false);
  const [bottomPanelSource, setBottomPanelSource] = useState<'event' | 'search'>('event');
  const [bottomPanelTab, setBottomPanelTab] = useState<BottomPanelTabKey>('zones');
  const [bottomPanelData, setBottomPanelData] = useState<FloodZoneSearchResponse | null>(null);
  const [bottomPanelLoading, setBottomPanelLoading] = useState(false);
  const [bottomPanelError, setBottomPanelError] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<FloodSearchSortBy>('started_at');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [lastQueryPayload, setLastQueryPayload] = useState<FloodZoneSearchPayload | null>(null);

  // UC007 Export state & state khôi phục sau đăng nhập (Luồng 1a)
  const [searchExportModalOpen, setSearchExportModalOpen] = useState(false);
  const [searchExporting, setSearchExporting] = useState(false);
  const [searchExportError, setSearchExportError] = useState<string | null>(null);
  const [restoredAffectedBufferM, setRestoredAffectedBufferM] = useState(0);
  const [restoredExportScope, setRestoredExportScope] = useState<ZoneDetailExportScope>('all');
  const [autoOpenZoneExportSignal, setAutoOpenZoneExportSignal] = useState(0);

  // FR-02 Quản lý vùng ngập trên bản đồ
  const [zoneEditorOpen, setZoneEditorOpen] = useState(false);
  const [editingZoneDetail, setEditingZoneDetail] = useState<FloodZoneDetail | null>(null);
  const [zoneEditorDraft, setZoneEditorDraft] = useState<ZoneEditorDraftState>(
    INITIAL_ZONE_EDITOR_DRAFT
  );

  const initControllerRef = useRef<AbortController | null>(null);
  const queryControllerRef = useRef<AbortController | null>(null);
  const hasAutoFocusedScopeRef = useRef(false);

  const loadInitialMetadata = useCallback(async () => {
    initControllerRef.current?.abort();
    const controller = new AbortController();
    initControllerRef.current = controller;

    setLoading(true);
    setError(null);

    try {
      const [eventsResult, adminResult, standaloneResult] = await Promise.allSettled([
        fetchFloodEvents(controller.signal),
        fetchAdminUnits(false, controller.signal),
        fetchFloodZones(undefined, controller.signal, true),
      ]);

      if (controller.signal.aborted) return;

      const errorMessages: string[] = [];

      if (eventsResult.status === 'fulfilled') {
        setFloodEvents(eventsResult.value);
      } else if (!axios.isCancel(eventsResult.reason)) {
        errorMessages.push(
          extractErrorMessage(eventsResult.reason, 'Không thể tải danh sách đợt lũ')
        );
      }

      if (adminResult.status === 'fulfilled') {
        setAdminUnits(adminResult.value);
      }

      if (standaloneResult.status === 'fulfilled') {
        setStandaloneZoneCount(standaloneResult.value.features?.length ?? 0);
      }

      if (errorMessages.length > 0) {
        setError(errorMessages.join(' · '));
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadInitialMetadata();

    return () => {
      initControllerRef.current?.abort();
      queryControllerRef.current?.abort();
    };
  }, [loadInitialMetadata]);

  useEffect(() => {
    if (!isAuthenticated || !isOfficer) {
      setAssignedBoundaries([]);
      hasAutoFocusedScopeRef.current = false;
      return;
    }

    const controller = new AbortController();
    fetchAssignedAdminUnits(controller.signal)
      .then((units) => {
        if (controller.signal.aborted) return;
        setAssignedBoundaries(units);
        if (
          units.some((unit) => Boolean(unit.geom_geojson)) &&
          !hasAutoFocusedScopeRef.current
        ) {
          hasAutoFocusedScopeRef.current = true;
          const params = new URLSearchParams(location.search);
          if (!params.get('zoneId') && !params.get('editZone')) {
            setFitAssignedScopeSignal((prev) => prev + 1);
          }
        }
      })
      .catch(() => {
        // Bỏ qua lỗi hủy request hoặc mạng tạm thời
      });

    return () => controller.abort();
  }, [isAuthenticated, isOfficer, user?.id, user?.assigned_admin_units, location.search]);

  const assignedScopeLabel = useMemo(() => {
    if (!isOfficer) return null;
    const names: string[] = [];
    const assigned = user?.assigned_admin_units ?? [];
    for (const item of assigned) {
      const label =
        item.scope_level === 'PROVINCE'
          ? item.province_name
            ? `${item.province_name} (toàn tỉnh)`
            : item.province_code
          : item.commune_name || item.commune_code;
      if (label && !names.includes(label)) {
        names.push(label);
      }
    }
    if (names.length === 0) {
      for (const unit of assignedBoundaries) {
        if (unit.commune_name && !names.includes(unit.commune_name)) {
          names.push(unit.commune_name);
        }
      }
    }
    if (names.length === 0) return 'Chưa phân công';
    if (names.length <= 2) return names.join(', ');
    return `${names.slice(0, 2).join(', ')} (+${names.length - 2} đơn vị)`;
  }, [isOfficer, user?.assigned_admin_units, assignedBoundaries]);

  const handleFocusAssignedScope = useCallback(() => {
    setFitAssignedScopeSignal((prev) => prev + 1);
  }, []);

  const eventsById = useMemo<Record<number, FloodEvent>>(() => {
    const map: Record<number, FloodEvent> = {};
    for (const event of floodEvents) {
      map[event.id] = event;
    }
    return map;
  }, [floodEvents]);

  const runSearchQuery = useCallback(
    async (
      payload: FloodZoneSearchPayload,
      options: { updateMapFeatures: boolean; source: 'event' | 'search' }
    ) => {
      queryControllerRef.current?.abort();
      const controller = new AbortController();
      queryControllerRef.current = controller;

      setBottomPanelLoading(true);
      setBottomPanelError(null);

      try {
        const res = await searchFloodZones(
          {
            ...payload,
            include_matched_geojson: options.updateMapFeatures,
          },
          controller.signal
        );
        if (controller.signal.aborted) return;

        setBottomPanelData(res);
        setLastQueryPayload(payload);

        if (options.updateMapFeatures) {
          setDisplayedFloodZones(res.matched_geojson);
          setSearchAreaGeoJson(options.source === 'search' ? res.search_area_geojson : null);
          setFitCollectionSignal((prev) => prev + 1);
        }
      } catch (err) {
        if (controller.signal.aborted || axios.isCancel(err)) return;
        setBottomPanelError(extractErrorMessage(err, 'Không thể tra cứu dữ liệu vùng ngập'));
      } finally {
        if (!controller.signal.aborted) {
          setBottomPanelLoading(false);
        }
      }
    },
    []
  );

  const resetZoneDetailWorkflow = useCallback(() => {
    setDetailZoneId(null);
    setDetailZoneCode(undefined);
    setZoneWorkflowMode('detail');
    setImpactOverlay(null);
    setHistoryOverlay(null);
    setFocusedImpactFeature(null);
    setRestoredAffectedBufferM(0);
    setRestoredExportScope('all');
  }, []);

  const buildPendingSnapshot = useCallback(
    (
      source: PendingExportSnapshot['source'],
      extra?: { selectedScope?: ZoneDetailExportScope; affectedBufferM?: number }
    ): PendingExportSnapshot => ({
      source,
      sidebarTab,
      eventSortBy,
      selectedEventId,
      selectedStandalone,
      searchForm,
      bottomPanelSource,
      bottomPanelTab,
      sortBy,
      sortDir,
      lastQueryPayload,
      detailZoneId,
      detailZoneCode,
      zoneWorkflowMode,
      affectedBufferM: extra?.affectedBufferM,
      selectedScope: extra?.selectedScope,
      createdAt: Date.now(),
    }),
    [
      bottomPanelSource,
      bottomPanelTab,
      detailZoneCode,
      detailZoneId,
      eventSortBy,
      lastQueryPayload,
      searchForm,
      selectedEventId,
      selectedStandalone,
      sidebarTab,
      sortBy,
      sortDir,
      zoneWorkflowMode,
    ]
  );

  const redirectToLoginForExport = useCallback(
    (
      source: PendingExportSnapshot['source'],
      extra?: { selectedScope?: ZoneDetailExportScope; affectedBufferM?: number }
    ) => {
      savePendingExportSnapshot(buildPendingSnapshot(source, extra));
      navigate('/login', {
        state: {
          from: location,
          message: 'Vui lòng đăng nhập để xuất dữ liệu.',
        },
      });
    },
    [buildPendingSnapshot, location, navigate]
  );

  // Khôi phục bộ lọc & tiếp tục mở hộp thoại xuất nếu vừa quay lại từ màn hình đăng nhập (UC007 1a)
  useEffect(() => {
    if (!isAuthenticated) return;
    const snapshot = consumePendingExportSnapshot();
    if (!snapshot) return;

    setSidebarTab(snapshot.sidebarTab);
    setEventSortBy(snapshot.eventSortBy);
    setSelectedEventId(snapshot.selectedEventId);
    setSelectedStandalone(snapshot.selectedStandalone);
    setSearchForm(snapshot.searchForm);
    setBottomPanelSource(snapshot.bottomPanelSource);
    setBottomPanelTab(snapshot.bottomPanelTab);
    setSortBy(snapshot.sortBy);
    setSortDir(snapshot.sortDir);

    if (snapshot.lastQueryPayload) {
      setBottomPanelOpen(true);
      setBottomPanelCollapsed(snapshot.source === 'affected_area');
      void runSearchQuery(snapshot.lastQueryPayload, {
        updateMapFeatures: true,
        source: snapshot.bottomPanelSource,
      });
    }

    if (snapshot.source === 'search') {
      setSearchExportError(null);
      setSearchExportModalOpen(true);
      return;
    }

    if (snapshot.detailZoneId !== null) {
      setDetailZoneId(snapshot.detailZoneId);
      setDetailZoneCode(snapshot.detailZoneCode);
      setZoneWorkflowMode(snapshot.zoneWorkflowMode);
      setRestoredAffectedBufferM(snapshot.affectedBufferM ?? 0);
      setRestoredExportScope(snapshot.selectedScope ?? 'all');
      setAutoOpenZoneExportSignal((prev) => prev + 1);
    }
  }, [isAuthenticated, runSearchQuery]);

  const handleSelectEvent = useCallback(
    (eventId: number | null) => {
      setFocusedZone(null);
      setFocusedAdminId(null);
      setHighlightedEventId(null);
      setSelectedStandalone(false);
      resetZoneDetailWorkflow();

      if (eventId === null) {
        queryControllerRef.current?.abort();
        setSelectedEventId(null);
        setDisplayedFloodZones(null);
        setSearchAreaGeoJson(null);
        setBottomPanelOpen(false);
        setBottomPanelData(null);
        setBottomPanelError(null);
        return;
      }

      setSelectedEventId(eventId);
      setBottomPanelSource('event');
      setBottomPanelOpen(true);
      setBottomPanelCollapsed(false);
      setBottomPanelTab('zones');
      setSortBy('started_at');
      setSortDir('desc');

      const payload: FloodZoneSearchPayload = {
        flood_event_ids: [eventId],
        sort_by: 'started_at',
        sort_dir: 'desc',
        page: 1,
        page_size: SEARCH_DEFAULT_PAGE_SIZE,
      };
      void runSearchQuery(payload, { updateMapFeatures: true, source: 'event' });
    },
    [resetZoneDetailWorkflow, runSearchQuery]
  );

  const handleSelectStandalone = useCallback(() => {
    setFocusedZone(null);
    setFocusedAdminId(null);
    setHighlightedEventId(null);
    setSelectedEventId(null);
    resetZoneDetailWorkflow();

    if (selectedStandalone) {
      queryControllerRef.current?.abort();
      setSelectedStandalone(false);
      setDisplayedFloodZones(null);
      setSearchAreaGeoJson(null);
      setBottomPanelOpen(false);
      setBottomPanelData(null);
      return;
    }

    setSelectedStandalone(true);
    setBottomPanelSource('event');
    setBottomPanelOpen(true);
    setBottomPanelCollapsed(false);
    setBottomPanelTab('zones');
    setSortBy('started_at');
    setSortDir('desc');

    const payload: FloodZoneSearchPayload = {
      include_standalone: true,
      sort_by: 'started_at',
      sort_dir: 'desc',
      page: 1,
      page_size: SEARCH_DEFAULT_PAGE_SIZE,
    };
    void runSearchQuery(payload, { updateMapFeatures: true, source: 'event' });
  }, [resetZoneDetailWorkflow, runSearchQuery, selectedStandalone]);

  const buildSearchPayloadFromForm = useCallback(
    (form: FloodSearchFormState): FloodZoneSearchPayload => {
      const payload: FloodZoneSearchPayload = {
        sort_by: 'started_at',
        sort_dir: 'desc',
        page: 1,
        page_size: SEARCH_DEFAULT_PAGE_SIZE,
      };

      if (form.q.trim()) {
        payload.q = form.q.trim();
      }
      if (form.floodEventId) {
        payload.flood_event_ids = [Number(form.floodEventId)];
      }
      if (form.severities.length > 0) {
        payload.severities = form.severities;
      }
      if (form.status !== 'ALL') {
        payload.status = form.status;
      }
      if (form.dateFrom) {
        payload.date_from = form.dateFrom;
      }
      if (form.dateTo) {
        payload.date_to = form.dateTo;
      }
      if (form.depthMin.trim() !== '') {
        payload.depth_min = Number(form.depthMin);
      }
      if (form.depthMax.trim() !== '') {
        payload.depth_max = Number(form.depthMax);
      }
      if (form.adminUnitId) {
        payload.admin_unit_ids = [Number(form.adminUnitId)];
      }

      payload.spatial_mode = form.spatialMode;
      if (form.spatialMode === 'POLYGON' && form.drawnVertices.length >= 3) {
        payload.polygon = buildGeoJsonPolygonFromVertices(form.drawnVertices, true);
      } else if (form.spatialMode === 'POINT_RADIUS' && form.selectedPoint) {
        payload.point = form.selectedPoint;
        if (form.radiusM.trim() !== '') {
          payload.radius_m = Number(form.radiusM);
        }
      }

      return payload;
    },
    []
  );

  const handleSubmitSearch = useCallback(() => {
    setSelectedEventId(null);
    setSelectedStandalone(false);
    setFocusedZone(null);
    setHighlightedEventId(null);
    setFocusedAdminId(null);
    setPickingPointOnMap(false);
    resetZoneDetailWorkflow();

    setBottomPanelSource('search');
    setBottomPanelOpen(true);
    setBottomPanelCollapsed(false);
    setBottomPanelTab('zones');
    setSortBy('started_at');
    setSortDir('desc');

    const payload = buildSearchPayloadFromForm(searchForm);
    void runSearchQuery(payload, { updateMapFeatures: true, source: 'search' });
  }, [buildSearchPayloadFromForm, resetZoneDetailWorkflow, runSearchQuery, searchForm]);

  const handleResetSearch = useCallback(() => {
    queryControllerRef.current?.abort();
    setSearchForm(INITIAL_SEARCH_FORM);
    setPickingPointOnMap(false);
    setSearchAreaGeoJson(null);
    setFocusedZone(null);
    setHighlightedEventId(null);
    setFocusedAdminId(null);
    setBottomPanelError(null);
    if (bottomPanelSource === 'search') {
      setDisplayedFloodZones(null);
      setBottomPanelOpen(false);
      setBottomPanelData(null);
    }
  }, [bottomPanelSource]);

  const handleSortChange = useCallback(
    (field: FloodSearchSortBy) => {
      if (!lastQueryPayload) return;
      const nextDir: SortDirection =
        sortBy === field ? (sortDir === 'asc' ? 'desc' : 'asc') : 'desc';
      setSortBy(field);
      setSortDir(nextDir);
      void runSearchQuery(
        {
          ...lastQueryPayload,
          sort_by: field,
          sort_dir: nextDir,
          page: 1,
        },
        { updateMapFeatures: false, source: bottomPanelSource }
      );
    },
    [bottomPanelSource, lastQueryPayload, runSearchQuery, sortBy, sortDir]
  );

  const handlePageChange = useCallback(
    (nextPage: number) => {
      if (!lastQueryPayload || nextPage < 1) return;
      void runSearchQuery(
        {
          ...lastQueryPayload,
          sort_by: sortBy,
          sort_dir: sortDir,
          page: nextPage,
        },
        { updateMapFeatures: false, source: bottomPanelSource }
      );
    },
    [bottomPanelSource, lastQueryPayload, runSearchQuery, sortBy, sortDir]
  );

  const handleClickZoneRow = useCallback(
    (item: FloodZoneSearchItem) => {
      const matchedFeature = displayedFloodZones?.features?.find((f) => f.id === item.id);
      if (matchedFeature) {
        setFocusedZone({ ...matchedFeature });
      } else if (item.bbox) {
        setFitBboxTarget({
          key: `zone-${item.id}`,
          bbox: item.bbox,
          ts: Date.now(),
        });
      }
      if (detailZoneId !== null && detailZoneId !== item.id) {
        resetZoneDetailWorkflow();
      }
    },
    [detailZoneId, displayedFloodZones, resetZoneDetailWorkflow]
  );

  const handleClickEventRow = useCallback((ev: FloodZoneSearchEventSummary) => {
    setFocusedZone(null);
    setFocusedAdminId(null);
    setHighlightedEventId((prev) => (prev === ev.id ? null : ev.id));
    if (ev.bbox) {
      setFitBboxTarget({
        key: `event-${ev.id ?? 'standalone'}`,
        bbox: ev.bbox,
        ts: Date.now(),
      });
    }
  }, []);

  const handleClickAdminRow = useCallback((admin: FloodZoneSearchAdminSummary) => {
    setFocusedZone(null);
    setFocusedAdminId(admin.id);
    if (admin.bbox) {
      setFitBboxTarget({
        key: `admin-${admin.id}`,
        bbox: admin.bbox,
        ts: Date.now(),
      });
    }
  }, []);

  const handleAddPolygonVertex = useCallback(
    (point: LatLngPoint) => {
      if (zoneEditorOpen) {
        setZoneEditorDraft((prev) => {
          if (prev.boundaryType !== 'SURVEYED' || prev.isPolygonClosed) return prev;
          if (prev.vertices.length > 0) {
            const last = prev.vertices[prev.vertices.length - 1];
            if (Math.abs(last.lat - point.lat) < 1e-6 && Math.abs(last.lng - point.lng) < 1e-6) {
              return prev;
            }
          }
          return {
            ...prev,
            vertices: [...prev.vertices, point],
          };
        });
        return;
      }

      setSearchForm((prev) => {
        if (prev.spatialMode !== 'POLYGON') return prev;
        if (!prev.isPolygonClosed && prev.drawnVertices.length > 0) {
          const last = prev.drawnVertices[prev.drawnVertices.length - 1];
          if (Math.abs(last.lat - point.lat) < 1e-6 && Math.abs(last.lng - point.lng) < 1e-6) {
            return prev;
          }
        }
        const nextVertices = prev.isPolygonClosed ? [point] : [...prev.drawnVertices, point];
        return {
          ...prev,
          drawnVertices: nextVertices,
          isPolygonClosed: false,
        };
      });
    },
    [zoneEditorOpen]
  );

  const handleFinishPolygon = useCallback(() => {
    if (zoneEditorOpen) {
      setZoneEditorDraft((prev) => {
        if (prev.boundaryType !== 'SURVEYED' || prev.vertices.length < 3) return prev;
        return { ...prev, isPolygonClosed: true };
      });
      return;
    }

    setSearchForm((prev) => {
      if (prev.spatialMode !== 'POLYGON' || prev.drawnVertices.length < 3) return prev;
      if (hasPolygonSelfIntersection(prev.drawnVertices)) {
        setBottomPanelError('Vùng vẽ không hợp lệ (tự cắt). Vui lòng hoàn tác hoặc vẽ lại.');
        return prev;
      }
      setBottomPanelError(null);
      return { ...prev, isPolygonClosed: true };
    });
  }, [zoneEditorOpen]);

  const handlePickPoint = useCallback(
    (point: LatLngPoint) => {
      if (zoneEditorOpen) {
        setZoneEditorDraft((prev) => ({
          ...prev,
          centerPoint: point,
          isPickingCenter: false,
        }));
        return;
      }

      setSearchForm((prev) => ({
        ...prev,
        spatialMode: 'POINT_RADIUS',
        selectedPoint: point,
      }));
      setPickingPointOnMap(false);
    },
    [zoneEditorOpen]
  );

  const handleMoveEditorVertex = useCallback((index: number, point: LatLngPoint) => {
    setZoneEditorDraft((prev) => ({
      ...prev,
      vertices: prev.vertices.map((v, idx) => (idx === index ? point : v)),
    }));
  }, []);

  const handleRemoveEditorVertex = useCallback((index: number) => {
    setZoneEditorDraft((prev) => {
      if (prev.vertices.length <= 3 && prev.isPolygonClosed) return prev;
      const next = prev.vertices.filter((_, idx) => idx !== index);
      return {
        ...prev,
        vertices: next,
        isPolygonClosed: next.length >= 3 ? prev.isPolygonClosed : false,
      };
    });
  }, []);

  const handleInsertEditorVertex = useCallback((index: number, point: LatLngPoint) => {
    setZoneEditorDraft((prev) => {
      const next = [...prev.vertices];
      next.splice(index, 0, point);
      return { ...prev, vertices: next };
    });
  }, []);

  const handleMoveEditorCenter = useCallback((point: LatLngPoint) => {
    setZoneEditorDraft((prev) => ({
      ...prev,
      centerPoint: point,
      isPickingCenter: false,
    }));
  }, []);

  const handleStartCreateZone = useCallback(() => {
    setDetailZoneId(null);
    setZoneWorkflowMode('detail');
    setImpactOverlay(null);
    setHistoryOverlay(null);
    setEditorCompareVersion(null);
    setFocusedImpactFeature(null);
    setEditingZoneDetail(null);
    setZoneEditorDraft(INITIAL_ZONE_EDITOR_DRAFT);
    setZoneEditorOpen(true);
    if (isOfficer) {
      setEnsureAssignedScopeVisibleSignal((prev) => prev + 1);
    }
  }, [isOfficer]);

  const handleOpenEditZone = useCallback((zoneDetail: FloodZoneDetail) => {
    setDetailZoneId(null);
    setZoneWorkflowMode('detail');
    setImpactOverlay(null);
    setHistoryOverlay(null);
    setEditorCompareVersion(null);
    setFocusedImpactFeature(null);
    setEditingZoneDetail(zoneDetail);
    setZoneEditorOpen(true);
  }, []);

  const handleOpenZoneByIdOnMap = useCallback(
    async (zoneId: number, mode: 'detail' | 'edit' = 'detail') => {
      try {
        const detail = await fetchFloodZoneDetail(zoneId);
        const feature: FloodZoneFeature = {
          type: 'Feature',
          id: detail.id,
          geometry: detail.geometry,
          properties: {
            code: detail.properties.code,
            flood_event: detail.properties.flood_event?.id ?? null,
            boundary_type: detail.properties.boundary_type,
            severity_level: detail.properties.severity_level,
            max_depth_cm: detail.properties.max_depth_cm,
            avg_depth_cm: detail.properties.avg_depth_cm,
            area_ha: detail.properties.area_ha,
            started_at: detail.properties.started_at,
            ended_at: detail.properties.ended_at,
            is_active: detail.properties.is_active,
          },
        };
        setDisplayedFloodZones((prev) => {
          const existing = prev?.features ?? [];
          const hasFeature = existing.some((f) => f.id === feature.id);
          return {
            type: 'FeatureCollection',
            features: hasFeature
              ? existing.map((f) => (f.id === feature.id ? feature : f))
              : [feature, ...existing],
          };
        });
        setFocusedZone(feature);
        if (mode === 'edit' && canManageZones) {
          if (detail.properties.can_edit) {
            handleOpenEditZone(detail);
          } else {
            setError('Chỉ người tạo vùng ngập mới có quyền chỉnh sửa vùng ngập này.');
            setDetailZoneCode(detail.properties.code);
            setDetailZoneId(detail.id);
            setZoneWorkflowMode('detail');
          }
        } else {
          setDetailZoneCode(detail.properties.code);
          setDetailZoneId(detail.id);
          setZoneWorkflowMode('detail');
        }
      } catch (err) {
        setError(extractErrorMessage(err, 'Không thể tải thông tin vùng ngập.'));
      }
    },
    [canManageZones, handleOpenEditZone]
  );

  useEffect(() => {
    const searchParams = new URLSearchParams(location.search);
    const editIdRaw = searchParams.get('editZone');
    const zoneIdRaw = searchParams.get('zoneId');
    if (editIdRaw) {
      const parsed = Number(editIdRaw);
      if (Number.isInteger(parsed) && parsed > 0) {
        void handleOpenZoneByIdOnMap(parsed, 'edit');
        navigate('/', { replace: true });
      }
    } else if (zoneIdRaw) {
      const parsed = Number(zoneIdRaw);
      if (Number.isInteger(parsed) && parsed > 0) {
        void handleOpenZoneByIdOnMap(parsed, 'detail');
        navigate('/', { replace: true });
      }
    }
  }, [handleOpenZoneByIdOnMap, location.search, navigate]);

  const handleZoneEditorSaved = useCallback(
    (result: FloodZoneWriteResponse) => {
      const saved = result.zone;
      const savedFeature: FloodZoneFeature = {
        type: 'Feature',
        id: saved.id,
        geometry: saved.geometry,
        properties: {
          code: saved.properties.code,
          flood_event: saved.properties.flood_event?.id ?? null,
          boundary_type: saved.properties.boundary_type,
          severity_level: saved.properties.severity_level,
          max_depth_cm: saved.properties.max_depth_cm,
          avg_depth_cm: saved.properties.avg_depth_cm,
          area_ha: saved.properties.area_ha,
          started_at: saved.properties.started_at,
          ended_at: saved.properties.ended_at,
          is_active: saved.properties.is_active,
        },
      };
      setEditingZoneDetail(saved);
      setDisplayedFloodZones((prev) => {
        const existing = prev?.features ?? [];
        const hasFeature = existing.some((f) => f.id === savedFeature.id);
        return {
          type: 'FeatureCollection',
          features: hasFeature
            ? existing.map((f) => (f.id === savedFeature.id ? savedFeature : f))
            : [savedFeature, ...existing],
        };
      });
      setFocusedZone(savedFeature);
      void loadInitialMetadata();
    },
    [loadInitialMetadata]
  );

  const handleZoneEditorCancelled = useCallback(
    (cancelledZoneId: number) => {
      setZoneEditorOpen(false);
      setEditingZoneDetail(null);
      setZoneEditorDraft(INITIAL_ZONE_EDITOR_DRAFT);
      setFocusedZone((prev) => (prev?.id === cancelledZoneId ? null : prev));
      setDisplayedFloodZones((prev) =>
        prev
          ? {
              ...prev,
              features: prev.features.filter((f) => f.id !== cancelledZoneId),
            }
          : prev
      );
      void loadInitialMetadata();
    },
    [loadInitialMetadata]
  );

  const handleUseCurrentLocation = useCallback((point: LatLngPoint) => {
    setSearchForm((prev) => ({
      ...prev,
      spatialMode: 'POINT_RADIUS',
      selectedPoint: point,
    }));
    const delta = 0.015;
    setFitBboxTarget({
      key: `gps-${Date.now()}`,
      bbox: [point.lng - delta, point.lat - delta, point.lng + delta, point.lat + delta],
      ts: Date.now(),
    });
  }, []);

  const handleOpenZoneDetail = useCallback(
    (zoneId: number) => {
      if (detailZoneId !== zoneId) {
        setImpactOverlay(null);
        setHistoryOverlay(null);
        setFocusedImpactFeature(null);
        const matchedZone = displayedFloodZones?.features?.find((f) => f.id === zoneId);
        setDetailZoneCode(matchedZone?.properties?.code);
      }
      setDetailZoneId(zoneId);
      setZoneWorkflowMode('detail');
    },
    [detailZoneId, displayedFloodZones]
  );

  const handleOpenAffectedArea = useCallback((zoneId: number, zoneCode?: string) => {
    setDetailZoneId(zoneId);
    if (zoneCode) {
      setDetailZoneCode(zoneCode);
    }
    setHistoryOverlay(null);
    setFocusedImpactFeature(null);
    setZoneWorkflowMode('affected');
    setBottomPanelCollapsed(true);
  }, []);

  const handleOpenZoneHistory = useCallback((zoneId: number, zoneCode?: string) => {
    setDetailZoneId(zoneId);
    if (zoneCode) {
      setDetailZoneCode(zoneCode);
    }
    setImpactOverlay(null);
    setFocusedImpactFeature(null);
    setZoneWorkflowMode('history');
    setBottomPanelCollapsed(true);
  }, []);

  const handleBackToZoneDetail = useCallback(() => {
    setZoneWorkflowMode('detail');
    setImpactOverlay(null);
    setHistoryOverlay(null);
    setFocusedImpactFeature(null);
  }, []);

  const handleCloseZoneDetail = useCallback(() => {
    resetZoneDetailWorkflow();
  }, [resetZoneDetailWorkflow]);

  const handleImpactOverlayChange = useCallback((overlay: FloodImpactOverlayData | null) => {
    setImpactOverlay(overlay);
  }, []);

  const handleHistoryOverlayChange = useCallback((overlay: FloodZoneHistoryOverlayData | null) => {
    setHistoryOverlay(overlay);
  }, []);

  const handleOpenSearchExport = useCallback(() => {
    if (!isAuthenticated) {
      redirectToLoginForExport('search');
      return;
    }
    setSearchExportError(null);
    setSearchExportModalOpen(true);
  }, [isAuthenticated, redirectToLoginForExport]);

  const handleSubmitSearchExport = useCallback(
    async (format: ExportFormat) => {
      if (!isAuthenticated) {
        redirectToLoginForExport('search');
        return;
      }

      setSearchExporting(true);
      setSearchExportError(null);
      savePendingExportSnapshot(buildPendingSnapshot('search'));

      try {
        const payload = {
          ...(lastQueryPayload ?? {}),
          sort_by: sortBy,
          sort_dir: sortDir,
          target: bottomPanelTab,
          format,
        };
        const { blob, filename } = await exportSearchResults(payload);
        clearPendingExportSnapshot();
        triggerBlobDownload(blob, filename);
        setSearchExportModalOpen(false);
      } catch (err) {
        const statusCode = axios.isAxiosError(err) ? err.response?.status : undefined;
        if (statusCode !== 401) {
          clearPendingExportSnapshot();
          setSearchExportError(
            await extractBlobErrorMessage(err, 'Không thể xuất dữ liệu kết quả tra cứu.')
          );
        }
      } finally {
        setSearchExporting(false);
      }
    },
    [
      bottomPanelTab,
      buildPendingSnapshot,
      isAuthenticated,
      lastQueryPayload,
      redirectToLoginForExport,
      sortBy,
      sortDir,
    ]
  );

  const searchExportMeta = useMemo(() => {
    if (bottomPanelTab === 'events') {
      return {
        title: 'Xuất thống kê theo đợt lũ',
        subtitle: 'Xuất toàn bộ bảng thống kê đợt lũ khớp với bộ lọc đang áp dụng.',
        allowSpatial: false,
        isEmpty: !bottomPanelData || bottomPanelData.events_summary.length === 0,
      };
    }
    if (bottomPanelTab === 'admin_units') {
      return {
        title: 'Xuất thống kê theo đơn vị hành chính',
        subtitle: 'Xuất toàn bộ bảng thống kê xã/phường bị ảnh hưởng theo bộ lọc hiện tại.',
        allowSpatial: false,
        isEmpty: !bottomPanelData || bottomPanelData.admin_units_summary.length === 0,
      };
    }
    return {
      title: 'Xuất danh sách vùng ngập',
      subtitle: 'Xuất toàn bộ các vùng ngập khớp điều kiện lọc (không giới hạn trang hiện tại).',
      allowSpatial: true,
      isEmpty: !bottomPanelData || bottomPanelData.count === 0,
    };
  }, [bottomPanelData, bottomPanelTab]);

  const affectedPanelZoneId = zoneWorkflowMode === 'affected' ? detailZoneId : null;
  const historyPanelZoneId = zoneWorkflowMode === 'history' ? detailZoneId : null;
  const activeIsolatedZoneId = affectedPanelZoneId ?? historyPanelZoneId;

  const activeDrawMode: 'NONE' | 'POLYGON' | 'POINT' = useMemo(() => {
    if (zoneEditorOpen) {
      if (zoneEditorDraft.boundaryType === 'SURVEYED' && !zoneEditorDraft.isPolygonClosed) {
        return 'POLYGON';
      }
      if (zoneEditorDraft.boundaryType === 'ESTIMATED' && zoneEditorDraft.isPickingCenter) {
        return 'POINT';
      }
      return 'NONE';
    }
    if (sidebarTab !== 'search') return 'NONE';
    if (searchForm.spatialMode === 'POLYGON' && !searchForm.isPolygonClosed) {
      return 'POLYGON';
    }
    if (searchForm.spatialMode === 'POINT_RADIUS' && pickingPointOnMap) {
      return 'POINT';
    }
    return 'NONE';
  }, [
    pickingPointOnMap,
    searchForm.isPolygonClosed,
    searchForm.spatialMode,
    sidebarTab,
    zoneEditorDraft.boundaryType,
    zoneEditorDraft.isPickingCenter,
    zoneEditorDraft.isPolygonClosed,
    zoneEditorOpen,
  ]);

  const bottomPanelTitle = useMemo(() => {
    if (bottomPanelSource === 'event') {
      if (selectedStandalone) return 'Vùng lũ độc lập';
      if (selectedEventId !== null) {
        const ev = eventsById[selectedEventId];
        return ev && typeof ev === 'object' ? `Đợt lũ: ${ev.name}` : `Đợt lũ #${selectedEventId}`;
      }
    }
    return 'Kết quả tra cứu vùng ngập';
  }, [bottomPanelSource, eventsById, selectedEventId, selectedStandalone]);

  const mapHighlightedEventId =
    bottomPanelSource === 'search' ? highlightedEventId : selectedEventId;

  return (
    <div className="app-shell">
      <Navbar
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((prev) => !prev)}
        onStartCreateZone={canManageZones ? handleStartCreateZone : undefined}
        onSelectNotificationZone={(zoneId) => void handleOpenZoneByIdOnMap(zoneId, 'detail')}
      />

      <main className="map-layout">
        {sidebarOpen && (
          <LayerControlPanel
            activeTab={sidebarTab}
            onActiveTabChange={(tab) => {
              setSidebarTab(tab);
              if (tab !== 'search') {
                setPickingPointOnMap(false);
              }
            }}
            floodEvents={floodEvents}
            standaloneZoneCount={standaloneZoneCount}
            selectedEventId={selectedEventId}
            selectedStandalone={selectedStandalone}
            eventSortBy={eventSortBy}
            onEventSortByChange={setEventSortBy}
            onSelectEvent={handleSelectEvent}
            onSelectStandalone={handleSelectStandalone}
            loading={loading}
            error={error}
            onReload={loadInitialMetadata}
            adminUnits={adminUnits}
            searchForm={searchForm}
            onSearchFormChange={setSearchForm}
            onSubmitSearch={handleSubmitSearch}
            onResetSearch={handleResetSearch}
            searching={bottomPanelLoading && bottomPanelSource === 'search'}
            searchError={bottomPanelSource === 'search' ? bottomPanelError : null}
            onUseCurrentLocation={handleUseCurrentLocation}
            pickingPointOnMap={pickingPointOnMap}
            onTogglePickingPointOnMap={setPickingPointOnMap}
          />
        )}

        <div className="map-stage-column">
          <div className="map-top-row">
            <MapView
              floodZones={displayedFloodZones}
              selectedEventId={mapHighlightedEventId}
              focusedZone={focusedZone}
              isolatedZoneId={activeIsolatedZoneId}
              focusedImpactFeature={focusedImpactFeature}
              eventsById={eventsById}
              impactOverlay={impactOverlay}
              historyOverlay={historyOverlay}
              editorCompareVersion={zoneEditorOpen ? editorCompareVersion : null}
              assignedAdminUnits={isOfficer ? assignedBoundaries : null}
              assignedScopeLabel={isOfficer ? assignedScopeLabel : null}
              fitAssignedScopeSignal={fitAssignedScopeSignal}
              ensureAssignedScopeVisibleSignal={ensureAssignedScopeVisibleSignal}
              onFocusAssignedScope={handleFocusAssignedScope}
              searchAreaGeoJson={searchAreaGeoJson}
              spatialMode={sidebarTab === 'search' ? searchForm.spatialMode : 'NONE'}
              drawnVertices={searchForm.drawnVertices}
              isPolygonClosed={searchForm.isPolygonClosed}
              selectedPoint={searchForm.selectedPoint}
              radiusM={searchForm.radiusM}
              activeDrawMode={activeDrawMode}
              fitCollectionSignal={fitCollectionSignal}
              fitBboxTarget={fitBboxTarget}
              layoutSignal={`${sidebarOpen}-${activeIsolatedZoneId ?? 'closed'}-${zoneEditorOpen}-${bottomPanelOpen}-${bottomPanelCollapsed}`}
              onAddPolygonVertex={handleAddPolygonVertex}
              onFinishPolygon={handleFinishPolygon}
              onPickPoint={handlePickPoint}
              onOpenZoneDetail={handleOpenZoneDetail}
              zoneEditorDraft={zoneEditorOpen ? zoneEditorDraft : null}
              onMoveEditorVertex={handleMoveEditorVertex}
              onRemoveEditorVertex={handleRemoveEditorVertex}
              onInsertEditorVertex={handleInsertEditorVertex}
              onMoveEditorCenter={handleMoveEditorCenter}
            />

            {zoneEditorOpen && (
              <FloodZoneEditorDrawer
                open={zoneEditorOpen}
                editingZone={editingZoneDetail}
                floodEvents={floodEvents}
                draft={zoneEditorDraft}
                isOfficer={isOfficer}
                assignedBoundaries={assignedBoundaries}
                assignedScopeLabel={assignedScopeLabel}
                onFocusAssignedScope={handleFocusAssignedScope}
                onChangeDraft={setZoneEditorDraft}
                onCompareVersionChange={setEditorCompareVersion}
                onClose={() => {
                  setZoneEditorOpen(false);
                  setEditingZoneDetail(null);
                  setEditorCompareVersion(null);
                  setZoneEditorDraft(INITIAL_ZONE_EDITOR_DRAFT);
                }}
                onSaved={handleZoneEditorSaved}
                onCancelled={handleZoneEditorCancelled}
              />
            )}

            {affectedPanelZoneId !== null && !zoneEditorOpen && (
              <AffectedAreaPanel
                zoneId={affectedPanelZoneId}
                zoneCode={detailZoneCode}
                initialBufferM={restoredAffectedBufferM}
                autoOpenExportSignal={autoOpenZoneExportSignal}
                initialExportScope={restoredExportScope}
                onBackToDetail={handleBackToZoneDetail}
                onClose={handleCloseZoneDetail}
                onImpactOverlayChange={handleImpactOverlayChange}
                onFocusFeature={setFocusedImpactFeature}
                onBeforeExportRequest={(scope, bufferM) =>
                  savePendingExportSnapshot(
                    buildPendingSnapshot('affected_area', {
                      selectedScope: scope,
                      affectedBufferM: bufferM,
                    })
                  )
                }
                onRequireAuthForExport={(scope, bufferM) =>
                  redirectToLoginForExport('affected_area', {
                    selectedScope: scope,
                    affectedBufferM: bufferM,
                  })
                }
              />
            )}

            {historyPanelZoneId !== null && !zoneEditorOpen && (
              <FloodZoneHistoryPanel
                zoneId={historyPanelZoneId}
                zoneCode={detailZoneCode}
                onBackToDetail={handleBackToZoneDetail}
                onClose={handleCloseZoneDetail}
                onHistoryOverlayChange={handleHistoryOverlayChange}
              />
            )}
          </div>

          <SearchResultsBottomPanel
            open={bottomPanelOpen}
            collapsed={bottomPanelCollapsed}
            onToggleCollapse={() => setBottomPanelCollapsed((prev) => !prev)}
            onClose={() => setBottomPanelOpen(false)}
            title={bottomPanelTitle}
            activeTab={bottomPanelTab}
            onActiveTabChange={setBottomPanelTab}
            data={bottomPanelData}
            loading={bottomPanelLoading}
            error={bottomPanelError}
            sortBy={sortBy}
            sortDir={sortDir}
            onSortChange={handleSortChange}
            onPageChange={handlePageChange}
            focusedZoneId={focusedZone?.id ?? null}
            highlightedEventId={highlightedEventId}
            focusedAdminId={focusedAdminId}
            onClickZoneRow={handleClickZoneRow}
            onOpenZoneDetail={handleOpenZoneDetail}
            onClickEventRow={handleClickEventRow}
            onClickAdminRow={handleClickAdminRow}
            onOpenExport={handleOpenSearchExport}
          />
        </div>
      </main>

      <FloodZoneDetailModal
        zoneId={detailZoneId}
        isHidden={zoneWorkflowMode === 'affected' || zoneWorkflowMode === 'history'}
        onClose={handleCloseZoneDetail}
        onOpenAffectedArea={handleOpenAffectedArea}
        onOpenHistory={handleOpenZoneHistory}
        onEditZone={canManageZones ? handleOpenEditZone : undefined}
        autoOpenExportSignal={autoOpenZoneExportSignal}
        initialExportScope={restoredExportScope}
        onBeforeExportRequest={(scope) =>
          savePendingExportSnapshot(
            buildPendingSnapshot('zone_detail', { selectedScope: scope })
          )
        }
        onRequireAuthForExport={(scope) =>
          redirectToLoginForExport('zone_detail', { selectedScope: scope })
        }
      />

      <ExportDataModal
        open={searchExportModalOpen}
        title={searchExportMeta.title}
        subtitle={searchExportMeta.subtitle}
        isEmpty={searchExportMeta.isEmpty}
        allowSpatialFormats={searchExportMeta.allowSpatial}
        exporting={searchExporting}
        error={searchExportError}
        onClose={() => {
          if (!searchExporting) {
            setSearchExportModalOpen(false);
            setSearchExportError(null);
          }
        }}
        onExport={handleSubmitSearchExport}
      />
    </div>
  );
}
