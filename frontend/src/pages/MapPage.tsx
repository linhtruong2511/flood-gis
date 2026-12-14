import axios from 'axios';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Navbar from '../components/Navbar';
import AffectedAreaPanel from '../components/map/AffectedAreaPanel';
import FloodZoneDetailModal from '../components/map/FloodZoneDetailModal';
import type { FloodEventLookup } from '../components/map/FloodZonesLayer';
import LayerControlPanel, { type FloodSeverityFilter } from '../components/map/LayerControlPanel';
import MapView from '../components/map/MapView';
import { fetchFloodEvents, fetchFloodZones } from '../services/floodService';
import type {
  FloodEvent,
  FloodImpactOverlayData,
  FloodZoneCollection,
  FloodZoneFeature,
  FocusedImpactFeature,
} from '../types/gis';

function extractErrorMessage(err: unknown, fallback: string): string {
  if (axios.isAxiosError<{ detail?: string }>(err)) {
    return err.response?.data?.detail || err.message || fallback;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}

export default function MapPage() {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [floodEvents, setFloodEvents] = useState<FloodEvent[]>([]);
  const [floodZones, setFloodZones] = useState<FloodZoneCollection | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<number | null>(null);
  const [focusedZone, setFocusedZone] = useState<FloodZoneFeature | null>(null);
  const [detailZoneId, setDetailZoneId] = useState<number | null>(null);
  const [detailZoneCode, setDetailZoneCode] = useState<string | undefined>(undefined);
  const [zoneWorkflowMode, setZoneWorkflowMode] = useState<'detail' | 'affected'>('detail');
  const [impactOverlay, setImpactOverlay] = useState<FloodImpactOverlayData | null>(null);
  const [focusedImpactFeature, setFocusedImpactFeature] = useState<FocusedImpactFeature | null>(
    null
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSeverity, setSelectedSeverity] = useState<FloodSeverityFilter>('ALL');

  const controllerRef = useRef<AbortController | null>(null);

  const loadFloodData = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    setLoading(true);
    setError(null);

    try {
      const [eventsResult, zonesResult] = await Promise.allSettled([
        fetchFloodEvents(controller.signal),
        fetchFloodZones(undefined, controller.signal),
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

      if (zonesResult.status === 'fulfilled') {
        setFloodZones(zonesResult.value);
      } else if (!axios.isCancel(zonesResult.reason)) {
        errorMessages.push(
          extractErrorMessage(zonesResult.reason, 'Không thể tải dữ liệu vùng lũ')
        );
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
    void loadFloodData();

    return () => {
      controllerRef.current?.abort();
    };
  }, [loadFloodData]);

  const eventsById = useMemo<FloodEventLookup>(() => {
    const map: Record<number, FloodEvent> = {};
    for (const event of floodEvents) {
      map[event.id] = event;
    }
    return map;
  }, [floodEvents]);

  const handleSelectEvent = useCallback((eventId: number | null) => {
    setSelectedEventId(eventId);
    setFocusedZone(null);
    setDetailZoneId(null);
    setDetailZoneCode(undefined);
    setZoneWorkflowMode('detail');
    setImpactOverlay(null);
    setFocusedImpactFeature(null);
  }, []);

  const handleFocusZone = useCallback(
    (zone: FloodZoneFeature) => {
      // Tạo tham chiếu mới để click lại cùng một vùng vẫn kích hoạt fitBounds trên bản đồ
      setFocusedZone({ ...zone });
      if (selectedEventId !== null && zone.properties?.flood_event !== selectedEventId) {
        setSelectedEventId(null);
      }
      if (detailZoneId !== null && detailZoneId !== zone.id) {
        setDetailZoneId(null);
        setDetailZoneCode(undefined);
        setZoneWorkflowMode('detail');
        setImpactOverlay(null);
        setFocusedImpactFeature(null);
      }
    },
    [selectedEventId, detailZoneId]
  );

  const handleOpenZoneDetail = useCallback(
    (zoneId: number) => {
      if (detailZoneId !== zoneId) {
        setImpactOverlay(null);
        setFocusedImpactFeature(null);
        const matchedZone = floodZones?.features?.find((f) => f.id === zoneId);
        setDetailZoneCode(matchedZone?.properties?.code);
      }
      setDetailZoneId(zoneId);
      setZoneWorkflowMode('detail');
    },
    [detailZoneId, floodZones]
  );

  const handleOpenAffectedArea = useCallback((zoneId: number, zoneCode?: string) => {
    setDetailZoneId(zoneId);
    if (zoneCode) {
      setDetailZoneCode(zoneCode);
    }
    setFocusedImpactFeature(null);
    setZoneWorkflowMode('affected');
  }, []);

  const handleBackToZoneDetail = useCallback(() => {
    setZoneWorkflowMode('detail');
    setImpactOverlay(null);
    setFocusedImpactFeature(null);
  }, []);

  const handleCloseZoneDetail = useCallback(() => {
    setDetailZoneId(null);
    setDetailZoneCode(undefined);
    setZoneWorkflowMode('detail');
    setImpactOverlay(null);
    setFocusedImpactFeature(null);
  }, []);

  const handleImpactOverlayChange = useCallback((overlay: FloodImpactOverlayData | null) => {
    setImpactOverlay(overlay);
  }, []);

  const affectedPanelZoneId = zoneWorkflowMode === 'affected' ? detailZoneId : null;

  return (
    <div className="app-shell">
      <Navbar
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((prev) => !prev)}
      />

      <main className="map-layout">
        {sidebarOpen && (
          <LayerControlPanel
            floodEvents={floodEvents}
            floodZones={floodZones}
            loading={loading}
            error={error}
            selectedEventId={selectedEventId}
            focusedZoneId={focusedZone?.id ?? null}
            searchQuery={searchQuery}
            selectedSeverity={selectedSeverity}
            onSearchQueryChange={setSearchQuery}
            onSelectedSeverityChange={setSelectedSeverity}
            onSelectEvent={handleSelectEvent}
            onFocusZone={handleFocusZone}
            onReload={loadFloodData}
          />
        )}

        <MapView
          floodZones={floodZones}
          selectedEventId={selectedEventId}
          focusedZone={focusedZone}
          isolatedZoneId={affectedPanelZoneId}
          focusedImpactFeature={focusedImpactFeature}
          eventsById={eventsById}
          impactOverlay={impactOverlay}
          layoutSignal={`${sidebarOpen}-${affectedPanelZoneId ?? 'closed'}`}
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
