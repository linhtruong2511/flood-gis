import axios from 'axios';
import { useCallback, useEffect, useRef, useState } from 'react';
import Navbar from '../components/Navbar';
import LayerControlPanel from '../components/map/LayerControlPanel';
import MapView from '../components/map/MapView';
import { BASEMAP_LAYERS } from '../config/layers';
import { fetchBasemapLayer } from '../services/basemapService';
import type { BasemapLayerConfig, FocusGeoJsonTarget, LayerState } from '../types/gis';

const INITIAL_VISIBLE: Record<string, boolean> = BASEMAP_LAYERS.reduce<Record<string, boolean>>(
  (acc, layer) => {
    acc[layer.key] = layer.defaultVisible;
    return acc;
  },
  {}
);

export default function MapPage() {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [activeBaseTile, setActiveBaseTile] = useState('osm');
  const [visibleLayers, setVisibleLayers] = useState<Record<string, boolean>>(INITIAL_VISIBLE);
  const [layerStates, setLayerStates] = useState<Record<string, LayerState>>({});
  const [useBboxFilter, setUseBboxFilter] = useState(false);
  const [bbox, setBbox] = useState<string | null>(null);
  const [focusGeoJson, setFocusGeoJson] = useState<FocusGeoJsonTarget | null>(null);

  const hasAutoFittedRef = useRef(false);
  const controllersRef = useRef<Record<string, AbortController>>({});

  const loadLayer = useCallback(
    async (layerConfig: BasemapLayerConfig, bboxParam: string | null = null) => {
      if (controllersRef.current[layerConfig.key]) {
        controllersRef.current[layerConfig.key].abort();
      }
      const controller = new AbortController();
      controllersRef.current[layerConfig.key] = controller;

      setLayerStates((prev) => ({
        ...prev,
        [layerConfig.key]: {
          ...(prev[layerConfig.key] ?? {}),
          loading: true,
          error: null,
        },
      }));

      try {
        const geojson = await fetchBasemapLayer(layerConfig.endpoint, bboxParam, controller.signal);
        setLayerStates((prev) => ({
          ...prev,
          [layerConfig.key]: {
            loading: false,
            error: null,
            data: geojson,
            version: (prev[layerConfig.key]?.version ?? 0) + 1,
          },
        }));

        // Tự động zoom tới lớp đầu tiên có dữ liệu khi mới mở bản đồ
        if (!hasAutoFittedRef.current && geojson?.features?.length > 0) {
          hasAutoFittedRef.current = true;
          setFocusGeoJson({ key: layerConfig.key, data: geojson, ts: Date.now() });
        }
      } catch (err) {
        if (axios.isCancel(err)) return;
        const detail = axios.isAxiosError<{ detail?: string }>(err)
          ? err.response?.data?.detail
          : undefined;

        setLayerStates((prev) => ({
          ...prev,
          [layerConfig.key]: {
            ...(prev[layerConfig.key] ?? {}),
            loading: false,
            error: detail || 'Không thể tải lớp dữ liệu',
          },
        }));
      }
    },
    []
  );

  // Tải các lớp mặc định khi vào trang
  useEffect(() => {
    BASEMAP_LAYERS.forEach((layer) => {
      if (INITIAL_VISIBLE[layer.key]) {
        void loadLayer(layer, null);
      }
    });

    return () => {
      Object.values(controllersRef.current).forEach((c) => c.abort());
    };
  }, [loadLayer]);

  // Tải lại các lớp đang bật khi thay đổi khung nhìn (nếu bật lọc in_bbox)
  useEffect(() => {
    if (!useBboxFilter || !bbox) return;
    BASEMAP_LAYERS.forEach((layer) => {
      if (visibleLayers[layer.key]) {
        void loadLayer(layer, bbox);
      }
    });
  }, [useBboxFilter, bbox, visibleLayers, loadLayer]);

  const handleToggleLayer = useCallback(
    (layerKey: string) => {
      const nextVisible = !visibleLayers[layerKey];
      setVisibleLayers((prev) => ({ ...prev, [layerKey]: nextVisible }));

      if (nextVisible) {
        const layerConfig = BASEMAP_LAYERS.find((l) => l.key === layerKey);
        const existing = layerStates[layerKey];
        if (layerConfig && (!existing?.data || useBboxFilter)) {
          void loadLayer(layerConfig, useBboxFilter ? bbox : null);
        }
      }
    },
    [visibleLayers, layerStates, useBboxFilter, bbox, loadLayer]
  );

  const handleToggleBboxFilter = useCallback(
    (checked: boolean) => {
      setUseBboxFilter(checked);
      if (!checked) {
        BASEMAP_LAYERS.forEach((layer) => {
          if (visibleLayers[layer.key]) {
            void loadLayer(layer, null);
          }
        });
      }
    },
    [visibleLayers, loadLayer]
  );

  const handleReloadVisible = useCallback(() => {
    BASEMAP_LAYERS.forEach((layer) => {
      if (visibleLayers[layer.key]) {
        void loadLayer(layer, useBboxFilter ? bbox : null);
      }
    });
  }, [visibleLayers, useBboxFilter, bbox, loadLayer]);

  const handleFocusLayer = useCallback(
    (layerKey: string) => {
      const data = layerStates[layerKey]?.data;
      if (data?.features?.length) {
        setFocusGeoJson({ key: layerKey, data, ts: Date.now() });
      }
    },
    [layerStates]
  );

  return (
    <div className="app-shell">
      <Navbar
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((prev) => !prev)}
      />

      <main className="map-layout">
        {sidebarOpen && (
          <LayerControlPanel
            activeBaseTile={activeBaseTile}
            onSelectBaseTile={setActiveBaseTile}
            visibleLayers={visibleLayers}
            layerStates={layerStates}
            onToggleLayer={handleToggleLayer}
            onFocusLayer={handleFocusLayer}
            useBboxFilter={useBboxFilter}
            onToggleBboxFilter={handleToggleBboxFilter}
            onReloadVisible={handleReloadVisible}
          />
        )}

        <MapView
          activeBaseTile={activeBaseTile}
          visibleLayers={visibleLayers}
          layerStates={layerStates}
          useBboxFilter={useBboxFilter}
          onBoundsChange={setBbox}
          focusGeoJson={focusGeoJson}
        />
      </main>
    </div>
  );
}
