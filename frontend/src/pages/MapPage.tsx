import axios from 'axios';
import type { Geometry } from 'geojson';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Navbar from '../components/Navbar';
import AffectedAreaPanel from '../components/map/AffectedAreaPanel';
import FloodZoneDetailModal from '../components/map/FloodZoneDetailModal';
import LayerControlPanel from '../components/map/LayerControlPanel';
import MapView from '../components/map/MapView';
import SearchResultsBottomPanel from '../components/map/SearchResultsBottomPanel';
import { SEARCH_DEFAULT_PAGE_SIZE } from '../config/flood';
import { fetchAdminUnits } from '../services/basemapService';
import {
  fetchFloodEvents,
  fetchFloodZones,
  searchFloodZones,
} from '../services/floodService';
import type {
  AdminUnitOption,
  BottomPanelTabKey,
  EventListSortBy,
  FloodEvent,
  FloodImpactOverlayData,
  FloodSearchFormState,
  FloodSearchSortBy,
  FloodZoneCollection,
  FloodZoneFeature,
  FloodZoneSearchAdminSummary,
  FloodZoneSearchEventSummary,
  FloodZoneSearchItem,
  FloodZoneSearchPayload,
  FloodZoneSearchResponse,
  FocusedImpactFeature,
  LatLngPoint,
  MapFitBboxTarget,
  SidebarPanelTab,
  SortDirection,
} from '../types/gis';
import { extractErrorMessage } from '../utils/error';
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

export default function MapPage() {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarPanelTab>('list');
  const [eventSortBy, setEventSortBy] = useState<EventListSortBy>('newest');

  const [floodEvents, setFloodEvents] = useState<FloodEvent[]>([]);
  const [standaloneZoneCount, setStandaloneZoneCount] = useState(0);
  const [adminUnits, setAdminUnits] = useState<AdminUnitOption[]>([]);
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
  const [zoneWorkflowMode, setZoneWorkflowMode] = useState<'detail' | 'affected'>('detail');
  const [impactOverlay, setImpactOverlay] = useState<FloodImpactOverlayData | null>(null);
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

  const initControllerRef = useRef<AbortController | null>(null);
  const queryControllerRef = useRef<AbortController | null>(null);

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
    setFocusedImpactFeature(null);
  }, []);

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

  const handleAddPolygonVertex = useCallback((point: LatLngPoint) => {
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
  }, []);

  const handleFinishPolygon = useCallback(() => {
    setSearchForm((prev) => {
      if (prev.spatialMode !== 'POLYGON' || prev.drawnVertices.length < 3) return prev;
      if (hasPolygonSelfIntersection(prev.drawnVertices)) {
        setBottomPanelError('Vùng vẽ không hợp lệ (tự cắt). Vui lòng hoàn tác hoặc vẽ lại.');
        return prev;
      }
      setBottomPanelError(null);
      return { ...prev, isPolygonClosed: true };
    });
  }, []);

  const handlePickPoint = useCallback((point: LatLngPoint) => {
    setSearchForm((prev) => ({
      ...prev,
      spatialMode: 'POINT_RADIUS',
      selectedPoint: point,
    }));
    setPickingPointOnMap(false);
  }, []);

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
    setFocusedImpactFeature(null);
    setZoneWorkflowMode('affected');
    setBottomPanelCollapsed(true);
  }, []);

  const handleBackToZoneDetail = useCallback(() => {
    setZoneWorkflowMode('detail');
    setImpactOverlay(null);
    setFocusedImpactFeature(null);
  }, []);

  const handleCloseZoneDetail = useCallback(() => {
    resetZoneDetailWorkflow();
  }, [resetZoneDetailWorkflow]);

  const handleImpactOverlayChange = useCallback((overlay: FloodImpactOverlayData | null) => {
    setImpactOverlay(overlay);
  }, []);

  const affectedPanelZoneId = zoneWorkflowMode === 'affected' ? detailZoneId : null;

  const activeDrawMode: 'NONE' | 'POLYGON' | 'POINT' = useMemo(() => {
    if (sidebarTab !== 'search') return 'NONE';
    if (searchForm.spatialMode === 'POLYGON' && !searchForm.isPolygonClosed) {
      return 'POLYGON';
    }
    if (searchForm.spatialMode === 'POINT_RADIUS' && pickingPointOnMap) {
      return 'POINT';
    }
    return 'NONE';
  }, [pickingPointOnMap, searchForm.isPolygonClosed, searchForm.spatialMode, sidebarTab]);

  const bottomPanelTitle = useMemo(() => {
    if (bottomPanelSource === 'event') {
      if (selectedStandalone) return 'Vùng lũ độc lập';
      if (selectedEventId !== null) {
        const ev = eventsById[selectedEventId];
        return ev && typeof ev === 'object' ? `Đợt lũ: ${ev.name}` : `Đợt lũ #${selectedEventId}`;
      }
    }
    return 'Kết quả tra cứu vùng ngập (UC006)';
  }, [bottomPanelSource, eventsById, selectedEventId, selectedStandalone]);

  const mapHighlightedEventId =
    bottomPanelSource === 'search' ? highlightedEventId : selectedEventId;

  return (
    <div className="app-shell">
      <Navbar
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((prev) => !prev)}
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
              isolatedZoneId={affectedPanelZoneId}
              focusedImpactFeature={focusedImpactFeature}
              eventsById={eventsById}
              impactOverlay={impactOverlay}
              searchAreaGeoJson={searchAreaGeoJson}
              spatialMode={sidebarTab === 'search' ? searchForm.spatialMode : 'NONE'}
              drawnVertices={searchForm.drawnVertices}
              isPolygonClosed={searchForm.isPolygonClosed}
              selectedPoint={searchForm.selectedPoint}
              radiusM={searchForm.radiusM}
              activeDrawMode={activeDrawMode}
              fitCollectionSignal={fitCollectionSignal}
              fitBboxTarget={fitBboxTarget}
              layoutSignal={`${sidebarOpen}-${affectedPanelZoneId ?? 'closed'}-${bottomPanelOpen}-${bottomPanelCollapsed}`}
              onAddPolygonVertex={handleAddPolygonVertex}
              onFinishPolygon={handleFinishPolygon}
              onPickPoint={handlePickPoint}
              onOpenZoneDetail={handleOpenZoneDetail}
            />

            {affectedPanelZoneId !== null && (
              <AffectedAreaPanel
                zoneId={affectedPanelZoneId}
                zoneCode={detailZoneCode}
                onBackToDetail={handleBackToZoneDetail}
                onClose={handleCloseZoneDetail}
                onImpactOverlayChange={handleImpactOverlayChange}
                onFocusFeature={setFocusedImpactFeature}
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
          />
        </div>
      </main>

      <FloodZoneDetailModal
        zoneId={detailZoneId}
        isHidden={zoneWorkflowMode === 'affected'}
        onClose={handleCloseZoneDetail}
        onOpenAffectedArea={handleOpenAffectedArea}
      />
    </div>
  );
}
