import axios from 'axios';
import type { GeoJsonObject } from 'geojson';
import L, { type Layer, type PathOptions } from 'leaflet';
import { AlertTriangle, Layers, Loader2, LocateFixed, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GeoJSON, LayersControl, MapContainer, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { BASE_TILE_LAYERS, DEFAULT_MAP_CENTER } from '../../config/layers';
import { fetchBasemapDatasetFeatures } from '../../services/basemapService';
import type {
  BasemapDatasetFeaturesMeta,
  BasemapDatasetItem,
  BasemapLayerKey,
  GeoJsonData,
} from '../../types/gis';
import { extractErrorMessage } from '../../utils/error';
import { formatNumber } from '../../utils/format';

interface BasemapDatasetMapModalProps {
  dataset: BasemapDatasetItem | null;
  onClose: () => void;
}

const LAYER_STYLES: Record<BasemapLayerKey, PathOptions> = {
  administrative_boundary: {
    color: '#4338ca',
    weight: 2,
    fillColor: '#6366f1',
    fillOpacity: 0.14,
  },
  roads: {
    color: '#ea580c',
    weight: 2.2,
    opacity: 0.9,
  },
  buildings: {
    color: '#475569',
    weight: 1,
    fillColor: '#94a3b8',
    fillOpacity: 0.45,
  },
  pois: {
    color: '#ffffff',
    weight: 1.5,
    fillColor: '#e11d48',
    fillOpacity: 0.9,
  },
  pois_a: {
    color: '#059669',
    weight: 1.5,
    fillColor: '#34d399',
    fillOpacity: 0.35,
  },
  water: {
    color: '#0284c7',
    weight: 1.2,
    fillColor: '#38bdf8',
    fillOpacity: 0.42,
  },
};

function escapeHtml(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildPopupHtml(properties: Record<string, unknown> | null | undefined): string {
  if (!properties) return '<div>Không có thuộc tính</div>';
  const rows = Object.entries(properties)
    .filter(([, value]) => value !== null && value !== undefined && String(value).trim() !== '')
    .slice(0, 10)
    .map(
      ([k, v]) =>
        `<tr><th style="text-align:left;padding:2px 8px 2px 0;color:#475569;">${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`
    )
    .join('');
  return rows
    ? `<table style="font-size:12px;border-collapse:collapse;">${rows}</table>`
    : '<div>Không có thuộc tính</div>';
}

interface ViewportControllerProps {
  dataset: BasemapDatasetItem;
  fitSignal: number;
  onViewportChange: (bbox: string, zoom: number) => void;
}

function ViewportController({
  dataset,
  fitSignal,
  onViewportChange,
}: ViewportControllerProps) {
  const map = useMap();
  const initializedKeyRef = useRef<string | null>(null);
  const debounceTimerRef = useRef<number | null>(null);

  const emitCurrentViewport = useCallback(() => {
    const bounds = map.getBounds();
    const bbox = [
      bounds.getWest().toFixed(6),
      bounds.getSouth().toFixed(6),
      bounds.getEast().toFixed(6),
      bounds.getNorth().toFixed(6),
    ].join(',');
    onViewportChange(bbox, map.getZoom());
  }, [map, onViewportChange]);

  const scheduleViewportFetch = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      emitCurrentViewport();
    }, 220);
  }, [emitCurrentViewport]);

  useMapEvents({
    moveend: scheduleViewportFetch,
    zoomend: scheduleViewportFetch,
  });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      map.invalidateSize();
      const bbox = dataset.bbox;
      if (initializedKeyRef.current !== dataset.layer_key || fitSignal > 0) {
        initializedKeyRef.current = dataset.layer_key;
        if (bbox && bbox.length === 4) {
          map.fitBounds(
            [
              [bbox[1], bbox[0]],
              [bbox[3], bbox[2]],
            ],
            { padding: [24, 24], maxZoom: 15 }
          );
        } else {
          map.setView(DEFAULT_MAP_CENTER, 11);
        }
      }
      emitCurrentViewport();
    }, 80);

    return () => {
      window.clearTimeout(timer);
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, [dataset.layer_key, dataset.bbox, fitSignal, map, emitCurrentViewport]);

  return null;
}

export default function BasemapDatasetMapModal({
  dataset,
  onClose,
}: BasemapDatasetMapModalProps) {
  const [geojson, setGeojson] = useState<GeoJsonData | null>(null);
  const [meta, setMeta] = useState<BasemapDatasetFeaturesMeta | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fitSignal, setFitSignal] = useState(0);
  const [renderVersion, setRenderVersion] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!dataset) {
      setGeojson(null);
      setMeta(null);
      setError(null);
    }
    return () => {
      abortRef.current?.abort();
    };
  }, [dataset]);

  const handleViewportChange = useCallback(
    (bbox: string, zoom: number) => {
      if (!dataset) return;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoading(true);
      setError(null);
      fetchBasemapDatasetFeatures(dataset.layer_key, { bbox, zoom }, controller.signal)
        .then((res) => {
          if (controller.signal.aborted) return;
          setGeojson({
            type: 'FeatureCollection',
            features: res.features,
          });
          setMeta(res.meta);
          setRenderVersion((v) => v + 1);
        })
        .catch((err) => {
          if (controller.signal.aborted || axios.isCancel(err)) return;
          setError(extractErrorMessage(err, 'Không thể tải dữ liệu bản đồ trong khung nhìn.'));
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setLoading(false);
          }
        });
    },
    [dataset]
  );

  const layerStyle = useMemo(
    () => (dataset ? LAYER_STYLES[dataset.layer_key] : LAYER_STYLES.administrative_boundary),
    [dataset]
  );

  if (!dataset) return null;

  return (
    <div className="flood-modal-overlay event-modal-overlay" role="dialog" aria-modal="true">
      <div className="basemap-map-modal">
        <div className="export-modal-header">
          <div className="export-modal-title-wrap">
            <Layers size={20} className="brand-icon" />
            <div>
              <h2>Bản đồ bộ dữ liệu: {dataset.name}</h2>
              <p className="export-modal-subtitle">
                Chỉ tải và hiển thị đối tượng trong khung nhìn (viewport) hiện tại · Tổng:{' '}
                <strong>{formatNumber(dataset.feature_count)}</strong> đối tượng
              </p>
            </div>
          </div>
          <div className="basemap-modal-header-actions">
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => setFitSignal((s) => s + 1)}
              title="Thu phóng vừa toàn bộ phạm vi dữ liệu"
            >
              <LocateFixed size={15} />
              <span>Toàn bộ phạm vi</span>
            </button>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Đóng">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="basemap-map-viewport-bar">
          <div className="basemap-map-stats">
            {loading ? (
              <span className="basemap-map-loading">
                <Loader2 size={14} className="spin-icon" />
                <span>Đang tải dữ liệu khung nhìn...</span>
              </span>
            ) : meta ? (
              <span>
                Khung nhìn hiện tại: <strong>{formatNumber(meta.returned_count)}</strong> /{' '}
                <strong>{formatNumber(meta.total_in_bbox)}</strong> đối tượng
                {meta.truncated && (
                  <span className="basemap-map-truncated-note">
                    {' '}
                    (đã giới hạn tối đa {formatNumber(meta.limit)} đối tượng — phóng to bản đồ để xem chi tiết hơn)
                  </span>
                )}
              </span>
            ) : (
              <span>Di chuyển hoặc thu phóng bản đồ để xem dữ liệu theo khung nhìn.</span>
            )}
          </div>
          {error && (
            <div className="basemap-map-error">
              <AlertTriangle size={14} />
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className="basemap-map-canvas-wrap">
          <MapContainer
            center={DEFAULT_MAP_CENTER}
            zoom={11}
            className="basemap-modal-leaflet-map"
            preferCanvas={true}
          >
            <LayersControl position="topright">
              {BASE_TILE_LAYERS.map((tile, idx) => (
                <LayersControl.BaseLayer
                  key={tile.id}
                  name={tile.name}
                  checked={idx === 0}
                >
                  <TileLayer url={tile.url} attribution={tile.attribution} />
                </LayersControl.BaseLayer>
              ))}
            </LayersControl>

            <ViewportController
              dataset={dataset}
              fitSignal={fitSignal}
              onViewportChange={handleViewportChange}
            />

            {geojson && geojson.features.length > 0 && (
              <GeoJSON
                key={`${dataset.layer_key}-${renderVersion}`}
                data={geojson as GeoJsonObject}
                style={() => layerStyle}
                pointToLayer={(_, latlng) =>
                  L.circleMarker(latlng, {
                    radius: 5,
                    color: '#ffffff',
                    weight: 1.5,
                    fillColor: '#e11d48',
                    fillOpacity: 0.9,
                  })
                }
                onEachFeature={(feature, layer: Layer) => {
                  layer.bindPopup(buildPopupHtml(feature.properties as Record<string, unknown>));
                }}
              />
            )}
          </MapContainer>
        </div>
      </div>
    </div>
  );
}
