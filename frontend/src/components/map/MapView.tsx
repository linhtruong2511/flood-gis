import type { Feature, FeatureCollection, GeoJsonProperties, Geometry } from 'geojson';
import L, { type LatLng, type Layer, type PathOptions } from 'leaflet';
import { useEffect, useMemo, useRef } from 'react';
import {
  GeoJSON,
  LayersControl,
  MapContainer,
  Pane,
  ScaleControl,
  TileLayer,
  useMap,
} from 'react-leaflet';
import {
  BASE_TILE_LAYERS,
  DEFAULT_MAP_CENTER,
  DEFAULT_MAP_ZOOM,
} from '../../config/layers';
import type {
  AffectedBuilding,
  AffectedRoad,
  FloodImpactOverlayData,
  FloodZoneCollection,
  FloodZoneFeature,
} from '../../types/gis';
import FloodZonesLayer, {
  FLOOD_SEVERITY_STYLES,
  type FloodEventLookup,
} from './FloodZonesLayer';

const noopOpenZoneDetail = () => {};

const FLOODED_ROAD_STYLE: PathOptions = {
  color: '#9333ea',
  weight: 4.5,
  opacity: 0.95,
};

const FLOODED_BUILDING_STYLE: PathOptions = {
  color: '#0f766e',
  weight: 2,
  opacity: 0.95,
  fillColor: '#14b8a6',
  fillOpacity: 0.6,
};

function formatImpactMetric(value: number | null | undefined, unit: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${value.toLocaleString('vi-VN', { maximumFractionDigits: 2 })} ${unit}`;
}

function buildImpactPopupElement(
  titleText: string,
  rows: Array<[string, string]>
): HTMLElement {
  const container = document.createElement('div');
  container.className = 'gis-popup flood-impact-popup';

  const title = document.createElement('div');
  title.className = 'gis-popup-title';
  title.textContent = titleText;
  container.appendChild(title);

  const table = document.createElement('table');
  table.className = 'gis-popup-table';
  const tbody = document.createElement('tbody');

  for (const [label, value] of rows) {
    const row = document.createElement('tr');
    const th = document.createElement('th');
    th.textContent = label;
    const td = document.createElement('td');
    td.textContent = value;
    row.appendChild(th);
    row.appendChild(td);
    tbody.appendChild(row);
  }

  table.appendChild(tbody);
  container.appendChild(table);
  return container;
}

function formatRoadMeta(road: AffectedRoad): string {
  return (
    [
      road.maxspeed ? `${road.maxspeed} km/h` : null,
      road.oneway === 'F' ? 'Một chiều' : null,
      road.bridge === 'T' ? 'Cầu' : null,
      road.tunnel === 'T' ? 'Hầm' : null,
    ]
      .filter(Boolean)
      .join(' · ') || '—'
  );
}

interface FloodImpactOverlayLayerProps {
  impactOverlay: FloodImpactOverlayData | null | undefined;
}

function FloodImpactOverlayLayer({ impactOverlay }: FloodImpactOverlayLayerProps) {
  const roadsCollection = useMemo<FeatureCollection<Geometry, GeoJsonProperties> | null>(() => {
    if (!impactOverlay?.visible.roads) return null;
    const features: Feature<Geometry, GeoJsonProperties>[] = [];
    impactOverlay.roads.forEach((road: AffectedRoad, index: number) => {
      if (!road.flooded_segment_geojson) return;
      features.push({
        type: 'Feature',
        id: road.id ?? `road-${index}`,
        geometry: road.flooded_segment_geojson,
        properties: {
          name: road.name,
          fclass: road.fclass,
          flooded_length_m: road.flooded_length_m,
          meta: formatRoadMeta(road),
          zoneCode: impactOverlay.zoneCode ?? `#${impactOverlay.zoneId}`,
        },
      });
    });
    return features.length > 0 ? { type: 'FeatureCollection', features } : null;
  }, [impactOverlay]);

  const buildingsCollection = useMemo<FeatureCollection<Geometry, GeoJsonProperties> | null>(() => {
    if (!impactOverlay?.visible.buildings) return null;
    const features: Feature<Geometry, GeoJsonProperties>[] = [];
    impactOverlay.buildings.forEach((building: AffectedBuilding, index: number) => {
      if (!building.flooded_part_geojson) return;
      features.push({
        type: 'Feature',
        id: building.id ?? `building-${index}`,
        geometry: building.flooded_part_geojson,
        properties: {
          name: building.name,
          fclass: building.fclass,
          type: building.type,
          flooded_area_m2: building.flooded_area_m2,
          zoneCode: impactOverlay.zoneCode ?? `#${impactOverlay.zoneId}`,
        },
      });
    });
    return features.length > 0 ? { type: 'FeatureCollection', features } : null;
  }, [impactOverlay]);

  if (!impactOverlay || (!roadsCollection && !buildingsCollection)) {
    return null;
  }

  return (
    <Pane name="flood-impact-overlay" style={{ zIndex: 450 }}>
      {buildingsCollection && (
        <GeoJSON
          key={`impact-buildings-${impactOverlay.zoneId}-${buildingsCollection.features.length}`}
          data={buildingsCollection}
          style={() => FLOODED_BUILDING_STYLE}
          pointToLayer={(_feature: Feature<Geometry, GeoJsonProperties>, latlng: LatLng) =>
            L.circleMarker(latlng, {
              radius: 5,
              color: '#0f766e',
              weight: 1.5,
              fillColor: '#14b8a6',
              fillOpacity: 0.75,
            })
          }
          onEachFeature={(feature: Feature<Geometry, GeoJsonProperties>, layer: Layer) => {
            const p = (feature.properties ?? {}) as Record<string, unknown>;
            const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : 'Không rõ tên';
            const fclass = typeof p.fclass === 'string' && p.fclass ? p.fclass : '—';
            const bType = typeof p.type === 'string' && p.type ? p.type : '—';
            const area = formatImpactMetric(
              typeof p.flooded_area_m2 === 'number' ? p.flooded_area_m2 : null,
              'm²'
            );
            const zoneCode = typeof p.zoneCode === 'string' ? p.zoneCode : '—';

            layer.bindPopup(
              () =>
                buildImpactPopupElement(`Công trình ngập: ${name}`, [
                  ['Vùng lũ', zoneCode],
                  ['Phân loại (fclass)', fclass],
                  ['Loại (type)', bType],
                  ['Diện tích ngập', area],
                ]),
              { minWidth: 210, maxWidth: 300 }
            );
          }}
        />
      )}

      {roadsCollection && (
        <GeoJSON
          key={`impact-roads-${impactOverlay.zoneId}-${roadsCollection.features.length}`}
          data={roadsCollection}
          style={() => FLOODED_ROAD_STYLE}
          pointToLayer={(_feature: Feature<Geometry, GeoJsonProperties>, latlng: LatLng) =>
            L.circleMarker(latlng, {
              radius: 4,
              color: '#9333ea',
              weight: 1.5,
              fillColor: '#c084fc',
              fillOpacity: 0.85,
            })
          }
          onEachFeature={(feature: Feature<Geometry, GeoJsonProperties>, layer: Layer) => {
            const p = (feature.properties ?? {}) as Record<string, unknown>;
            const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : 'Không rõ tên';
            const fclass = typeof p.fclass === 'string' && p.fclass ? p.fclass : '—';
            const length = formatImpactMetric(
              typeof p.flooded_length_m === 'number' ? p.flooded_length_m : null,
              'm'
            );
            const meta = typeof p.meta === 'string' && p.meta ? p.meta : '—';
            const zoneCode = typeof p.zoneCode === 'string' ? p.zoneCode : '—';

            layer.bindPopup(
              () =>
                buildImpactPopupElement(`Đường ngập: ${name}`, [
                  ['Vùng lũ', zoneCode],
                  ['Loại (fclass)', fclass],
                  ['Chiều dài ngập', length],
                  ['Thông tin', meta],
                ]),
              { minWidth: 210, maxWidth: 300 }
            );
          }}
        />
      )}
    </Pane>
  );
}

interface BoundsControllerProps {
  floodZones: FloodZoneCollection | null;
  selectedEventId?: number | null;
  focusedZone?: FloodZoneFeature | null;
}

const LEGEND_SEVERITY_ITEMS = [
  {
    key: 'LIGHT',
    label: 'Nhẹ',
    color: FLOOD_SEVERITY_STYLES.LIGHT.color,
    fillColor: FLOOD_SEVERITY_STYLES.LIGHT.fillColor,
  },
  {
    key: 'MODERATE',
    label: 'Trung bình',
    color: FLOOD_SEVERITY_STYLES.MODERATE.color,
    fillColor: FLOOD_SEVERITY_STYLES.MODERATE.fillColor,
  },
  {
    key: 'SEVERE',
    label: 'Nặng',
    color: FLOOD_SEVERITY_STYLES.SEVERE.color,
    fillColor: FLOOD_SEVERITY_STYLES.SEVERE.fillColor,
  },
  {
    key: 'EXTREME',
    label: 'Đặc biệt nghiêm trọng',
    color: FLOOD_SEVERITY_STYLES.EXTREME.color,
    fillColor: FLOOD_SEVERITY_STYLES.EXTREME.fillColor,
  },
] as const;

function FloodSeverityLegend() {
  return (
    <div className="map-legend" role="region" aria-label="Chú giải mức độ ngập">
      <div className="map-legend-title">Mức độ ngập</div>
      <ul className="map-legend-list">
        {LEGEND_SEVERITY_ITEMS.map((item) => (
          <li key={item.key} className="map-legend-item">
            <span
              className="map-legend-swatch"
              style={{
                backgroundColor: item.fillColor,
                borderColor: item.color,
              }}
              aria-hidden="true"
            />
            <span className="map-legend-label">{item.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function fitMapToGeoJson(map: L.Map, geoJson: GeoJSON.GeoJsonObject): void {
  try {
    const bounds = L.geoJSON(geoJson).getBounds();
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [32, 32], maxZoom: 16 });
    }
  } catch {
    // Bỏ qua nếu geometry không hợp lệ
  }
}

function BoundsController({
  floodZones,
  selectedEventId = null,
  focusedZone = null,
}: BoundsControllerProps) {
  const map = useMap();
  const hasAutoFittedRef = useRef(false);

  useEffect(() => {
    if (!focusedZone?.geometry) return;
    hasAutoFittedRef.current = true;
    fitMapToGeoJson(map, focusedZone);
  }, [focusedZone, map]);

  useEffect(() => {
    if (selectedEventId === null || focusedZone) return;
    const eventFeatures = (floodZones?.features ?? []).filter(
      (feature) =>
        feature.properties?.flood_event === selectedEventId && Boolean(feature.geometry)
    );
    if (eventFeatures.length === 0) return;
    hasAutoFittedRef.current = true;
    const eventCollection: FloodZoneCollection = {
      type: 'FeatureCollection',
      features: eventFeatures,
    };
    fitMapToGeoJson(map, eventCollection);
  }, [selectedEventId, floodZones, focusedZone, map]);

  useEffect(() => {
    if (hasAutoFittedRef.current || focusedZone || selectedEventId !== null) return;
    if (!floodZones?.features?.length) return;
    hasAutoFittedRef.current = true;
    fitMapToGeoJson(map, floodZones);
  }, [floodZones, selectedEventId, focusedZone, map]);

  return null;
}

export interface MapViewProps {
  floodZones?: FloodZoneCollection | FloodZoneFeature[] | null;
  selectedEventId?: number | null;
  focusedZone?: FloodZoneFeature | null;
  focusedZoneId?: number | null;
  eventsById?: FloodEventLookup;
  impactOverlay?: FloodImpactOverlayData | null;
  onOpenZoneDetail?: (zoneId: number) => void;
}

export default function MapView({
  floodZones = null,
  selectedEventId = null,
  focusedZone = null,
  focusedZoneId = null,
  eventsById,
  impactOverlay = null,
  onOpenZoneDetail,
}: MapViewProps) {
  const floodZoneCollection = useMemo<FloodZoneCollection | null>(() => {
    if (!floodZones) return null;
    if (Array.isArray(floodZones)) {
      return {
        type: 'FeatureCollection',
        features: floodZones,
      };
    }
    return floodZones;
  }, [floodZones]);

  return (
    <div className="map-wrapper">
      <MapContainer
        center={DEFAULT_MAP_CENTER}
        zoom={DEFAULT_MAP_ZOOM}
        className="leaflet-root"
        preferCanvas
      >
        <LayersControl position="topright">
          {BASE_TILE_LAYERS.map((tile, index) => (
            <LayersControl.BaseLayer
              key={tile.id}
              name={tile.name}
              checked={index === 0}
            >
              <TileLayer url={tile.url} attribution={tile.attribution} />
            </LayersControl.BaseLayer>
          ))}
        </LayersControl>

        <ScaleControl position="bottomright" imperial={false} />
        <BoundsController
          floodZones={floodZoneCollection}
          selectedEventId={selectedEventId}
          focusedZone={focusedZone}
        />

        <FloodZonesLayer
          data={floodZoneCollection}
          selectedEventId={selectedEventId}
          focusedZoneId={focusedZoneId ?? focusedZone?.id ?? null}
          focusedZone={focusedZone}
          eventsById={eventsById}
          onOpenZoneDetail={onOpenZoneDetail ?? noopOpenZoneDetail}
        />

        <FloodImpactOverlayLayer impactOverlay={impactOverlay} />
      </MapContainer>

      <FloodSeverityLegend />
    </div>
  );
}
