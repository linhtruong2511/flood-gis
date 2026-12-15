import type { Feature, FeatureCollection, GeoJsonProperties, Geometry } from 'geojson';
import L, { type GeoJSON as LeafletGeoJSON, type LatLng, type Layer, type Path } from 'leaflet';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Circle,
  CircleMarker,
  GeoJSON,
  LayersControl,
  MapContainer,
  Marker,
  Pane,
  Polygon,
  Polyline,
  ScaleControl,
  TileLayer,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import {
  DEFAULT_SEARCH_RADIUS_METERS,
  LEGEND_SEVERITY_ITEMS,
  MAX_ESTIMATED_RADIUS_METERS,
  MAX_SEARCH_RADIUS_METERS,
} from '../../config/flood';
import {
  BASE_TILE_LAYERS,
  DEFAULT_MAP_CENTER,
  DEFAULT_MAP_ZOOM,
} from '../../config/layers';
import {
  ADMIN_FLOODED_STYLE,
  ADMIN_UNFLOODED_STYLE,
  ASSIGNED_SCOPE_EDITOR_STYLE,
  ASSIGNED_SCOPE_OUTSIDE_MASK_STYLE,
  ASSIGNED_SCOPE_STYLE,
  EDITOR_COMPARE_OLD_STYLE,
  FLASH_DIM_STYLE,
  FLASH_PEAK_STYLE,
  FLOODED_BUILDING_POINT_STYLE,
  FLOODED_BUILDING_STYLE,
  FLOODED_POI_POINT_STYLE,
  FLOODED_POI_STYLE,
  FLOODED_ROAD_POINT_STYLE,
  FLOODED_ROAD_STYLE,
  HISTORY_COMPARE_CURRENT_STYLE,
  NEARBY_BUFFER_STYLE,
  NEARBY_OBJECT_POINT_STYLE,
  NEARBY_OBJECT_STYLE,
  SEARCH_AREA_STYLE,
  SEARCH_DRAWING_LINE_STYLE,
} from '../../config/mapStyles';
import { FLOOD_SEVERITY_STYLES } from '../../config/flood';
import type {
  AdminUnitOption,
  AffectedAdminUnit,
  AffectedBuilding,
  AffectedPoi,
  AffectedRoad,
  FloodEventLookup,
  FloodImpactOverlayData,
  FloodSearchSpatialMode,
  FloodZoneCollection,
  FloodZoneFeature,
  FloodZoneHistoryOverlayData,
  FocusedImpactFeature,
  LatLngPoint,
  MapFitBboxTarget,
  NearbyBuilding,
  NearbyPoi,
} from '../../types/gis';
import type { ZoneEditorDraftState } from './FloodZoneEditorDrawer';
import { normalizeFloodZoneCollection } from '../../utils/flood';
import { buildOutsideMaskPositions } from '../../utils/geometry';
import {
  formatBuildingClassLabel,
  formatFclassLabel,
  formatMetric,
  formatPoiSource,
  formatRoadMeta,
} from '../../utils/format';
import {
  buildImpactPopupElement,
  fitMapToBbox,
  fitMapToGeoJson,
  fitMapToImpactGeometry,
} from '../../utils/leaflet';
import FloodZonesLayer from './FloodZonesLayer';

const noopOpenZoneDetail = () => {};

function buildAdminFloodedTooltipElement(
  communeName: string,
  floodedAreaHa: number | null,
  ratioPct: number | null
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'admin-flooded-label-inner';

  const nameEl = document.createElement('strong');
  nameEl.textContent = communeName;
  wrap.appendChild(nameEl);

  const areaStr =
    floodedAreaHa !== null && Number.isFinite(floodedAreaHa)
      ? `${floodedAreaHa.toLocaleString('vi-VN', { maximumFractionDigits: 2 })} ha`
      : '—';
  const ratioStr =
    ratioPct !== null && Number.isFinite(ratioPct)
      ? ` (${ratioPct.toLocaleString('vi-VN', { maximumFractionDigits: 2 })}%)`
      : '';

  const metricEl = document.createElement('span');
  metricEl.textContent = `Ngập ${areaStr}${ratioStr}`;
  wrap.appendChild(metricEl);

  return wrap;
}

interface FloodImpactOverlayLayerProps {
  impactOverlay: FloodImpactOverlayData | null | undefined;
}

function FloodImpactOverlayLayer({ impactOverlay }: FloodImpactOverlayLayerProps) {
  const adminUnfloodedCollection = useMemo<FeatureCollection<Geometry, GeoJsonProperties> | null>(
    () => {
      if (!impactOverlay?.visible.adminUnits || !impactOverlay.adminUnits?.length) return null;
      const features: Feature<Geometry, GeoJsonProperties>[] = [];
      impactOverlay.adminUnits.forEach((unit: AffectedAdminUnit, index: number) => {
        if (!unit.unflooded_part_geojson) return;
        features.push({
          type: 'Feature',
          id: `admin-unflooded-${unit.id ?? index}`,
          geometry: unit.unflooded_part_geojson,
          properties: {
            commune_name: unit.commune_name,
            province_name: unit.province_name,
            commune_code: unit.commune_code,
            commune_area_ha: unit.commune_area_ha,
            flooded_area_ha: unit.flooded_area_ha,
            flooded_ratio_pct: unit.flooded_ratio_pct,
            zoneCode: impactOverlay.zoneCode ?? `#${impactOverlay.zoneId}`,
          },
        });
      });
      return features.length > 0 ? { type: 'FeatureCollection', features } : null;
    },
    [impactOverlay]
  );

  const adminFloodedCollection = useMemo<FeatureCollection<Geometry, GeoJsonProperties> | null>(
    () => {
      if (!impactOverlay?.visible.adminUnits || !impactOverlay.adminUnits?.length) return null;
      const features: Feature<Geometry, GeoJsonProperties>[] = [];
      impactOverlay.adminUnits.forEach((unit: AffectedAdminUnit, index: number) => {
        if (!unit.flooded_part_geojson) return;
        features.push({
          type: 'Feature',
          id: `admin-flooded-${unit.id ?? index}`,
          geometry: unit.flooded_part_geojson,
          properties: {
            commune_name: unit.commune_name,
            province_name: unit.province_name,
            commune_code: unit.commune_code,
            population: unit.population,
            commune_area_ha: unit.commune_area_ha,
            flooded_area_m2: unit.flooded_area_m2,
            flooded_area_ha: unit.flooded_area_ha,
            flooded_ratio_pct: unit.flooded_ratio_pct,
            zoneCode: impactOverlay.zoneCode ?? `#${impactOverlay.zoneId}`,
          },
        });
      });
      return features.length > 0 ? { type: 'FeatureCollection', features } : null;
    },
    [impactOverlay]
  );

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

  const poisCollection = useMemo<FeatureCollection<Geometry, GeoJsonProperties> | null>(() => {
    if (!impactOverlay?.visible.pois || !impactOverlay.pois?.length) return null;
    const features: Feature<Geometry, GeoJsonProperties>[] = [];
    impactOverlay.pois.forEach((poi: AffectedPoi, index: number) => {
      if (!poi.geom_geojson) return;
      features.push({
        type: 'Feature',
        id: `${poi.source}-${poi.id ?? index}`,
        geometry: poi.geom_geojson,
        properties: {
          name: poi.name,
          fclass: poi.fclass,
          source: poi.source,
          zoneCode: impactOverlay.zoneCode ?? `#${impactOverlay.zoneId}`,
        },
      });
    });
    return features.length > 0 ? { type: 'FeatureCollection', features } : null;
  }, [impactOverlay]);

  const bufferCollection = useMemo<FeatureCollection<Geometry, GeoJsonProperties> | null>(() => {
    if (!impactOverlay?.visible.nearby || !impactOverlay.bufferGeoJson) return null;
    return {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: `buffer-${impactOverlay.zoneId}-${impactOverlay.bufferM ?? 0}`,
          geometry: impactOverlay.bufferGeoJson,
          properties: {
            bufferM: impactOverlay.bufferM ?? 0,
            zoneCode: impactOverlay.zoneCode ?? `#${impactOverlay.zoneId}`,
          },
        },
      ],
    };
  }, [impactOverlay]);

  const nearbyCollection = useMemo<FeatureCollection<Geometry, GeoJsonProperties> | null>(() => {
    if (!impactOverlay?.visible.nearby) return null;
    const features: Feature<Geometry, GeoJsonProperties>[] = [];
    (impactOverlay.nearbyBuildings ?? []).forEach((b: NearbyBuilding, index: number) => {
      if (!b.geom_geojson) return;
      features.push({
        type: 'Feature',
        id: `nearby-bldg-${b.id ?? index}`,
        geometry: b.geom_geojson,
        properties: {
          kind: 'building',
          name: b.name,
          fclass: b.fclass,
          bType: b.type,
          distance_m: b.distance_m,
          zoneCode: impactOverlay.zoneCode ?? `#${impactOverlay.zoneId}`,
        },
      });
    });
    (impactOverlay.nearbyPois ?? []).forEach((p: NearbyPoi, index: number) => {
      if (!p.geom_geojson) return;
      features.push({
        type: 'Feature',
        id: `nearby-poi-${p.source}-${p.id ?? index}`,
        geometry: p.geom_geojson,
        properties: {
          kind: 'poi',
          name: p.name,
          fclass: p.fclass,
          source: p.source,
          distance_m: p.distance_m,
          zoneCode: impactOverlay.zoneCode ?? `#${impactOverlay.zoneId}`,
        },
      });
    });
    return features.length > 0 ? { type: 'FeatureCollection', features } : null;
  }, [impactOverlay]);

  if (
    !impactOverlay ||
    (!adminUnfloodedCollection &&
      !adminFloodedCollection &&
      !roadsCollection &&
      !buildingsCollection &&
      !poisCollection &&
      !bufferCollection &&
      !nearbyCollection)
  ) {
    return null;
  }

  return (
    <Pane name="flood-impact-overlay" style={{ zIndex: 450 }}>
      {adminUnfloodedCollection && (
        <GeoJSON
          key={`impact-admin-unflooded-${impactOverlay.zoneId}-${adminUnfloodedCollection.features.length}`}
          data={adminUnfloodedCollection}
          style={() => ADMIN_UNFLOODED_STYLE}
          onEachFeature={(feature: Feature<Geometry, GeoJsonProperties>, layer: Layer) => {
            const p = (feature.properties ?? {}) as Record<string, unknown>;
            const communeName =
              typeof p.commune_name === 'string' && p.commune_name.trim()
                ? p.commune_name.trim()
                : 'Không rõ';
            const provinceName =
              typeof p.province_name === 'string' && p.province_name.trim()
                ? p.province_name.trim()
                : '—';
            const totalHa = formatMetric(
              typeof p.commune_area_ha === 'number' ? p.commune_area_ha : null,
              'ha'
            );
            const floodedHa = formatMetric(
              typeof p.flooded_area_ha === 'number' ? p.flooded_area_ha : null,
              'ha'
            );
            const ratioPct = formatMetric(
              typeof p.flooded_ratio_pct === 'number' ? p.flooded_ratio_pct : null,
              '%'
            );
            const zoneCode = typeof p.zoneCode === 'string' ? p.zoneCode : '—';

            layer.bindPopup(
              () =>
                buildImpactPopupElement(`ĐVHC (phần không ngập): ${communeName}`, [
                  ['Vùng lũ', zoneCode],
                  ['Tỉnh / TP', provinceName],
                  ['Tổng diện tích đơn vị', totalHa],
                  ['Phần bị ngập', `${floodedHa} (${ratioPct})`],
                ]),
              { minWidth: 220, maxWidth: 310 }
            );
          }}
        />
      )}

      {adminFloodedCollection && (
        <GeoJSON
          key={`impact-admin-flooded-${impactOverlay.zoneId}-${adminFloodedCollection.features.length}`}
          data={adminFloodedCollection}
          style={() => ADMIN_FLOODED_STYLE}
          onEachFeature={(feature: Feature<Geometry, GeoJsonProperties>, layer: Layer) => {
            const p = (feature.properties ?? {}) as Record<string, unknown>;
            const communeName =
              typeof p.commune_name === 'string' && p.commune_name.trim()
                ? p.commune_name.trim()
                : 'Không rõ';
            const provinceName =
              typeof p.province_name === 'string' && p.province_name.trim()
                ? p.province_name.trim()
                : '—';
            const floodedAreaHaNum =
              typeof p.flooded_area_ha === 'number' ? p.flooded_area_ha : null;
            const ratioPctNum =
              typeof p.flooded_ratio_pct === 'number' ? p.flooded_ratio_pct : null;
            const floodedHa = formatMetric(floodedAreaHaNum, 'ha');
            const floodedM2 = formatMetric(
              typeof p.flooded_area_m2 === 'number' ? p.flooded_area_m2 : null,
              'm²'
            );
            const totalHa = formatMetric(
              typeof p.commune_area_ha === 'number' ? p.commune_area_ha : null,
              'ha'
            );
            const ratioPct = formatMetric(ratioPctNum, '%');
            const population =
              typeof p.population === 'string' && p.population.trim()
                ? p.population.trim()
                : '—';
            const zoneCode = typeof p.zoneCode === 'string' ? p.zoneCode : '—';

            layer.bindTooltip(
              () =>
                buildAdminFloodedTooltipElement(
                  communeName,
                  floodedAreaHaNum,
                  ratioPctNum
                ),
              {
                permanent: true,
                direction: 'center',
                className: 'admin-flooded-label',
              }
            );

            layer.bindPopup(
              () =>
                buildImpactPopupElement(`ĐVHC bị ngập: ${communeName}`, [
                  ['Vùng lũ', zoneCode],
                  ['Tỉnh / TP', provinceName],
                  ['Diện tích bị ngập', `${floodedHa} (${floodedM2})`],
                  ['Tỷ lệ ngập', `${ratioPct} / ${totalHa}`],
                  ['Dân số (tham khảo)', population],
                ]),
              { minWidth: 230, maxWidth: 320 }
            );
          }}
        />
      )}

      {bufferCollection && (
        <GeoJSON
          key={`impact-buffer-${impactOverlay.zoneId}-${impactOverlay.bufferM ?? 0}`}
          data={bufferCollection}
          style={() => NEARBY_BUFFER_STYLE}
          interactive={false}
        />
      )}

      {buildingsCollection && (
        <GeoJSON
          key={`impact-buildings-${impactOverlay.zoneId}-${buildingsCollection.features.length}`}
          data={buildingsCollection}
          style={() => FLOODED_BUILDING_STYLE}
          pointToLayer={(_feature: Feature<Geometry, GeoJsonProperties>, latlng: LatLng) =>
            L.circleMarker(latlng, FLOODED_BUILDING_POINT_STYLE)
          }
          onEachFeature={(feature: Feature<Geometry, GeoJsonProperties>, layer: Layer) => {
            const p = (feature.properties ?? {}) as Record<string, unknown>;
            const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : 'Không rõ tên';
            const fclassLabel = formatFclassLabel(typeof p.fclass === 'string' ? p.fclass : null, {
              category: 'building',
            });
            const bTypeLabel = formatFclassLabel(typeof p.type === 'string' ? p.type : null, {
              category: 'building',
            });
            const area = formatMetric(
              typeof p.flooded_area_m2 === 'number' ? p.flooded_area_m2 : null,
              'm²'
            );
            const zoneCode = typeof p.zoneCode === 'string' ? p.zoneCode : '—';

            layer.bindPopup(
              () =>
                buildImpactPopupElement(`Công trình ngập: ${name}`, [
                  ['Vùng lũ', zoneCode],
                  ['Phân loại', fclassLabel],
                  ['Loại công trình', bTypeLabel],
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
            L.circleMarker(latlng, FLOODED_ROAD_POINT_STYLE)
          }
          onEachFeature={(feature: Feature<Geometry, GeoJsonProperties>, layer: Layer) => {
            const p = (feature.properties ?? {}) as Record<string, unknown>;
            const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : 'Không rõ tên';
            const fclassLabel = formatFclassLabel(typeof p.fclass === 'string' ? p.fclass : null, {
              category: 'road',
            });
            const length = formatMetric(
              typeof p.flooded_length_m === 'number' ? p.flooded_length_m : null,
              'm'
            );
            const meta = typeof p.meta === 'string' && p.meta ? p.meta : '—';
            const zoneCode = typeof p.zoneCode === 'string' ? p.zoneCode : '—';

            layer.bindPopup(
              () =>
                buildImpactPopupElement(`Đường ngập: ${name}`, [
                  ['Vùng lũ', zoneCode],
                  ['Loại đường', fclassLabel],
                  ['Chiều dài ngập', length],
                  ['Thông tin', meta],
                ]),
              { minWidth: 210, maxWidth: 300 }
            );
          }}
        />
      )}

      {poisCollection && (
        <GeoJSON
          key={`impact-pois-${impactOverlay.zoneId}-${poisCollection.features.length}`}
          data={poisCollection}
          style={() => FLOODED_POI_STYLE}
          pointToLayer={(_feature: Feature<Geometry, GeoJsonProperties>, latlng: LatLng) =>
            L.circleMarker(latlng, FLOODED_POI_POINT_STYLE)
          }
          onEachFeature={(feature: Feature<Geometry, GeoJsonProperties>, layer: Layer) => {
            const p = (feature.properties ?? {}) as Record<string, unknown>;
            const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : 'Không rõ tên';
            const fclassLabel = formatFclassLabel(typeof p.fclass === 'string' ? p.fclass : null, {
              category: 'poi',
            });
            const zoneCode = typeof p.zoneCode === 'string' ? p.zoneCode : '—';

            layer.bindPopup(
              () =>
                buildImpactPopupElement(`Địa điểm ngập: ${name}`, [
                  ['Vùng lũ', zoneCode],
                  ['Phân loại', fclassLabel],
                  ['Nguồn', formatPoiSource(p.source)],
                ]),
              { minWidth: 210, maxWidth: 300 }
            );
          }}
        />
      )}

      {nearbyCollection && (
        <GeoJSON
          key={`impact-nearby-${impactOverlay.zoneId}-${impactOverlay.bufferM ?? 0}-${nearbyCollection.features.length}`}
          data={nearbyCollection}
          style={() => NEARBY_OBJECT_STYLE}
          pointToLayer={(_feature: Feature<Geometry, GeoJsonProperties>, latlng: LatLng) =>
            L.circleMarker(latlng, NEARBY_OBJECT_POINT_STYLE)
          }
          onEachFeature={(feature: Feature<Geometry, GeoJsonProperties>, layer: Layer) => {
            const p = (feature.properties ?? {}) as Record<string, unknown>;
            const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : 'Không rõ tên';
            const rawFclass = typeof p.fclass === 'string' ? p.fclass : null;
            const rawBType = typeof p.bType === 'string' ? p.bType : null;
            const fclassLabel =
              p.kind === 'building'
                ? formatBuildingClassLabel(rawFclass, rawBType)
                : formatFclassLabel(rawFclass, { category: 'poi' });
            const dist = formatMetric(
              typeof p.distance_m === 'number' ? p.distance_m : null,
              'm'
            );
            const zoneCode = typeof p.zoneCode === 'string' ? p.zoneCode : '—';
            const titlePrefix = p.kind === 'poi' ? 'Địa điểm lân cận' : 'Công trình lân cận';

            layer.bindPopup(
              () =>
                buildImpactPopupElement(`${titlePrefix}: ${name}`, [
                  ['Vùng lũ', zoneCode],
                  ['Phân loại', fclassLabel],
                  ['Cách ranh giới ngập', dist],
                ]),
              { minWidth: 210, maxWidth: 300 }
            );
          }}
        />
      )}
    </Pane>
  );
}

function FloodZoneHistoryOverlayLayer({
  historyOverlay,
}: {
  historyOverlay: FloodZoneHistoryOverlayData | null | undefined;
}) {
  const versionCollection = useMemo<FeatureCollection<Geometry, GeoJsonProperties> | null>(() => {
    const geom = historyOverlay?.selectedVersion?.geometry;
    if (!historyOverlay || !geom) return null;
    return {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: `history-ver-${historyOverlay.selectedVersion.id}`,
          geometry: geom,
          properties: {
            label: historyOverlay.selectedVersion.label,
            area_ha: historyOverlay.selectedVersion.area_ha,
            max_depth_cm: historyOverlay.selectedVersion.max_depth_cm,
          },
        },
      ],
    };
  }, [historyOverlay]);

  const currentCompareCollection = useMemo<FeatureCollection<Geometry, GeoJsonProperties> | null>(
    () => {
      if (
        !historyOverlay?.showCurrentComparison ||
        !historyOverlay.currentGeometry
      ) {
        return null;
      }
      return {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            id: `history-curr-${historyOverlay.zoneId}`,
            geometry: historyOverlay.currentGeometry,
            properties: {},
          },
        ],
      };
    },
    [historyOverlay]
  );

  if (!historyOverlay || !versionCollection) {
    return null;
  }

  const sevStyle =
    FLOOD_SEVERITY_STYLES[historyOverlay.selectedVersion.severity_level] ??
    FLOOD_SEVERITY_STYLES.LIGHT;

  return (
    <Pane name="flood-zone-history-pane" style={{ zIndex: 448 }}>
      {currentCompareCollection && (
        <GeoJSON
          key={`history-current-outline-${historyOverlay.zoneId}`}
          data={currentCompareCollection}
          style={() => HISTORY_COMPARE_CURRENT_STYLE}
          interactive={false}
        />
      )}
      <GeoJSON
        key={`history-version-${historyOverlay.zoneId}-${historyOverlay.selectedVersion.id}`}
        data={versionCollection}
        style={() => ({
          color: sevStyle.color,
          weight: 2.5,
          fillColor: sevStyle.fillColor,
          fillOpacity: 0.45,
        })}
        interactive={false}
      />
    </Pane>
  );
}

function ZoneEditorCompareLayer({
  compareVersion,
}: {
  compareVersion: { geometry: Geometry; label: string } | null | undefined;
}) {
  const collection = useMemo<FeatureCollection<Geometry, GeoJsonProperties> | null>(() => {
    if (!compareVersion?.geometry) return null;
    return {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: `editor-compare-${compareVersion.label}`,
          geometry: compareVersion.geometry,
          properties: { label: compareVersion.label },
        },
      ],
    };
  }, [compareVersion]);

  if (!collection) return null;

  return (
    <Pane name="flood-zone-editor-compare-pane" style={{ zIndex: 452, pointerEvents: 'none' }}>
      <GeoJSON
        key={`editor-compare-${compareVersion?.label}`}
        data={collection}
        style={() => EDITOR_COMPARE_OLD_STYLE}
        interactive={false}
      />
    </Pane>
  );
}

function MapResizeObserver({ layoutSignal }: { layoutSignal: unknown }) {
  const map = useMap();
  useEffect(() => {
    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 50);
    return () => window.clearTimeout(timer);
  }, [map, layoutSignal]);
  return null;
}

function FocusedFeatureFlashLayer({
  focusedImpactFeature,
}: {
  focusedImpactFeature: FocusedImpactFeature | null | undefined;
}) {
  const [flashPhase, setFlashPhase] = useState<'hidden' | 'peak' | 'dim'>('hidden');
  const geoJsonRef = useRef<LeafletGeoJSON | null>(null);

  useEffect(() => {
    if (!focusedImpactFeature?.geometry) {
      setFlashPhase('hidden');
      return;
    }

    setFlashPhase('peak');
    const dimTimer = window.setTimeout(() => setFlashPhase('dim'), 170);
    const secondPeakTimer = window.setTimeout(() => setFlashPhase('peak'), 320);
    const hideTimer = window.setTimeout(() => setFlashPhase('hidden'), 560);

    return () => {
      window.clearTimeout(dimTimer);
      window.clearTimeout(secondPeakTimer);
      window.clearTimeout(hideTimer);
    };
  }, [focusedImpactFeature]);

  useEffect(() => {
    const layerGroup = geoJsonRef.current;
    if (!layerGroup || flashPhase === 'hidden') return;

    const nextStyle = flashPhase === 'peak' ? FLASH_PEAK_STYLE : FLASH_DIM_STYLE;
    const nextRadius = flashPhase === 'peak' ? 12 : 8;

    layerGroup.eachLayer((layer) => {
      if (typeof (layer as L.CircleMarker).setRadius === 'function') {
        (layer as L.CircleMarker).setRadius(nextRadius);
      }
      if (typeof (layer as Path).setStyle === 'function') {
        (layer as Path).setStyle(nextStyle);
      }
    });
  }, [flashPhase]);

  const flashCollection = useMemo<FeatureCollection<Geometry, GeoJsonProperties> | null>(() => {
    if (!focusedImpactFeature?.geometry || flashPhase === 'hidden') return null;
    return {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: `flash-${focusedImpactFeature.key}-${focusedImpactFeature.ts}`,
          geometry: focusedImpactFeature.geometry,
          properties: {},
        },
      ],
    };
  }, [focusedImpactFeature, flashPhase]);

  if (!flashCollection || !focusedImpactFeature) {
    return null;
  }

  return (
    <Pane name="focused-feature-flash" style={{ zIndex: 470, pointerEvents: 'none' }}>
      <GeoJSON
        ref={geoJsonRef}
        key={`flash-${focusedImpactFeature.key}-${focusedImpactFeature.ts}`}
        data={flashCollection}
        interactive={false}
        style={() => FLASH_PEAK_STYLE}
        pointToLayer={(_feature: Feature<Geometry, GeoJsonProperties>, latlng: LatLng) =>
          L.circleMarker(latlng, {
            radius: 12,
            ...FLASH_PEAK_STYLE,
          })
        }
      />
    </Pane>
  );
}

interface SearchSpatialLayerProps {
  searchAreaGeoJson?: Geometry | null;
  spatialMode?: FloodSearchSpatialMode;
  drawnVertices?: LatLngPoint[];
  isPolygonClosed?: boolean;
  selectedPoint?: LatLngPoint | null;
  radiusM?: string;
}

function SearchSpatialLayer({
  searchAreaGeoJson = null,
  spatialMode = 'NONE',
  drawnVertices = [],
  isPolygonClosed = false,
  selectedPoint = null,
  radiusM = '',
}: SearchSpatialLayerProps) {
  const searchAreaCollection = useMemo<FeatureCollection<Geometry, GeoJsonProperties> | null>(() => {
    if (!searchAreaGeoJson) return null;
    return {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 'uc006-search-area',
          geometry: searchAreaGeoJson,
          properties: {},
        },
      ],
    };
  }, [searchAreaGeoJson]);

  const parsedRadius = useMemo(() => {
    const trimmed = radiusM.trim();
    if (!trimmed) return DEFAULT_SEARCH_RADIUS_METERS;
    const val = Number(trimmed);
    if (!Number.isFinite(val) || val <= 0) return DEFAULT_SEARCH_RADIUS_METERS;
    return Math.min(val, MAX_SEARCH_RADIUS_METERS);
  }, [radiusM]);

  const vertexPositions = useMemo<[number, number][]>(
    () => drawnVertices.map((pt) => [pt.lat, pt.lng]),
    [drawnVertices]
  );

  return (
    <Pane name="uc006-search-area" style={{ zIndex: 430, pointerEvents: 'none' }}>
      {searchAreaCollection && (
        <GeoJSON
          key={`search-area-${JSON.stringify(searchAreaGeoJson).length}-${drawnVertices.length}`}
          data={searchAreaCollection}
          style={() => SEARCH_AREA_STYLE}
          interactive={false}
        />
      )}

      {spatialMode === 'POLYGON' && vertexPositions.length > 0 && (
        <>
          {isPolygonClosed && vertexPositions.length >= 3 ? (
            <Polygon positions={vertexPositions} pathOptions={SEARCH_AREA_STYLE} interactive={false} />
          ) : (
            <Polyline
              positions={vertexPositions}
              pathOptions={SEARCH_DRAWING_LINE_STYLE}
              interactive={false}
            />
          )}
          {vertexPositions.map((pos, idx) => (
            <CircleMarker
              key={`draw-vertex-${idx}-${pos[0]}-${pos[1]}`}
              center={pos}
              radius={idx === 0 ? 6 : 4}
              pathOptions={{
                color: '#0369a1',
                weight: 2,
                fillColor: idx === 0 ? '#bae6fd' : '#38bdf8',
                fillOpacity: 1,
              }}
              interactive={false}
            />
          ))}
        </>
      )}

      {spatialMode === 'POINT_RADIUS' && selectedPoint && (
        <>
          <Circle
            center={[selectedPoint.lat, selectedPoint.lng]}
            radius={parsedRadius}
            pathOptions={SEARCH_AREA_STYLE}
            interactive={false}
          />
          <CircleMarker
            center={[selectedPoint.lat, selectedPoint.lng]}
            radius={6}
            pathOptions={{
              color: '#0369a1',
              weight: 2,
              fillColor: '#0284c7',
              fillOpacity: 1,
            }}
            interactive={false}
          />
        </>
      )}
    </Pane>
  );
}

const VERTEX_HANDLE_ICON = L.divIcon({
  className: 'zone-vertex-handle',
  iconSize: [12, 12],
  iconAnchor: [6, 6],
});

const VERTEX_FIRST_HANDLE_ICON = L.divIcon({
  className: 'zone-vertex-handle zone-vertex-handle-first',
  iconSize: [14, 14],
  iconAnchor: [7, 7],
});

const MIDPOINT_HANDLE_ICON = L.divIcon({
  className: 'zone-midpoint-handle',
  iconSize: [10, 10],
  iconAnchor: [5, 5],
});

const CENTER_HANDLE_ICON = L.divIcon({
  className: 'zone-center-handle',
  iconSize: [16, 16],
  iconAnchor: [8, 8],
});

interface ZoneEditorMapLayerProps {
  draft: ZoneEditorDraftState;
  onMoveVertex?: (index: number, point: LatLngPoint) => void;
  onRemoveVertex?: (index: number) => void;
  onInsertVertex?: (index: number, point: LatLngPoint) => void;
  onMoveCenter?: (point: LatLngPoint) => void;
}

function ZoneEditorMapLayer({
  draft,
  onMoveVertex,
  onRemoveVertex,
  onInsertVertex,
  onMoveCenter,
}: ZoneEditorMapLayerProps) {
  const positions = useMemo<[number, number][]>(
    () => draft.vertices.map((pt) => [pt.lat, pt.lng]),
    [draft.vertices]
  );

  const midpoints = useMemo(() => {
    if (!draft.isPolygonClosed || draft.vertices.length < 3) return [];
    return draft.vertices.map((pt, idx) => {
      const next = draft.vertices[(idx + 1) % draft.vertices.length];
      return {
        insertIndex: idx + 1,
        point: {
          lat: Number(((pt.lat + next.lat) / 2).toFixed(6)),
          lng: Number(((pt.lng + next.lng) / 2).toFixed(6)),
        },
      };
    });
  }, [draft.isPolygonClosed, draft.vertices]);

  const parsedRadius = useMemo(() => {
    const num = Number(draft.radiusM);
    if (!Number.isFinite(num) || num <= 0) return 100;
    return Math.min(num, MAX_ESTIMATED_RADIUS_METERS);
  }, [draft.radiusM]);

  return (
    <Pane name="flood-zone-editor-pane" style={{ zIndex: 455 }}>
      {draft.boundaryType === 'SURVEYED' && positions.length > 0 && (
        <>
          {draft.isPolygonClosed && positions.length >= 3 ? (
            <Polygon
              positions={positions}
              pathOptions={{
                color: '#0f766e',
                weight: 2.5,
                dashArray: '6 4',
                fillColor: '#14b8a6',
                fillOpacity: 0.25,
              }}
              interactive={false}
            />
          ) : (
            <Polyline
              positions={positions}
              pathOptions={{
                color: '#0f766e',
                weight: 2.5,
                dashArray: '5 5',
              }}
              interactive={false}
            />
          )}

          {midpoints.map((mid) => (
            <Marker
              key={`mid-${mid.insertIndex}-${mid.point.lat}-${mid.point.lng}`}
              position={[mid.point.lat, mid.point.lng]}
              icon={MIDPOINT_HANDLE_ICON}
              eventHandlers={{
                click: (e) => {
                  L.DomEvent.stopPropagation(e);
                  onInsertVertex?.(mid.insertIndex, mid.point);
                },
              }}
            />
          ))}

          {draft.vertices.map((pt, idx) => (
            <Marker
              key={`edit-vertex-${idx}`}
              position={[pt.lat, pt.lng]}
              icon={idx === 0 ? VERTEX_FIRST_HANDLE_ICON : VERTEX_HANDLE_ICON}
              draggable
              eventHandlers={{
                dragend: (e) => {
                  const latlng = e.target.getLatLng();
                  onMoveVertex?.(idx, {
                    lat: Number(latlng.lat.toFixed(6)),
                    lng: Number(latlng.lng.toFixed(6)),
                  });
                },
                contextmenu: (e) => {
                  L.DomEvent.stop(e);
                  onRemoveVertex?.(idx);
                },
              }}
            />
          ))}
        </>
      )}

      {draft.boundaryType === 'ESTIMATED' && draft.centerPoint && (
        <>
          <Circle
            center={[draft.centerPoint.lat, draft.centerPoint.lng]}
            radius={parsedRadius}
            pathOptions={{
              color: '#0f766e',
              weight: 2.5,
              dashArray: '7 5',
              fillColor: '#14b8a6',
              fillOpacity: 0.22,
            }}
            interactive={false}
          />
          <Marker
            position={[draft.centerPoint.lat, draft.centerPoint.lng]}
            icon={CENTER_HANDLE_ICON}
            draggable
            eventHandlers={{
              dragend: (e) => {
                const latlng = e.target.getLatLng();
                onMoveCenter?.({
                  lat: Number(latlng.lat.toFixed(6)),
                  lng: Number(latlng.lng.toFixed(6)),
                });
              },
            }}
          />
        </>
      )}
    </Pane>
  );
}

interface MapSpatialInteractionHandlerProps {
  activeDrawMode: 'NONE' | 'POLYGON' | 'POINT';
  onAddPolygonVertex?: (point: LatLngPoint) => void;
  onFinishPolygon?: () => void;
  onPickPoint?: (point: LatLngPoint) => void;
}

function MapSpatialInteractionHandler({
  activeDrawMode,
  onAddPolygonVertex,
  onFinishPolygon,
  onPickPoint,
}: MapSpatialInteractionHandlerProps) {
  const map = useMap();

  useEffect(() => {
    const container = map.getContainer();
    if (activeDrawMode === 'NONE') {
      container.classList.remove('map-cursor-crosshair');
      map.doubleClickZoom.enable();
      return;
    }

    container.classList.add('map-cursor-crosshair');
    if (activeDrawMode === 'POLYGON') {
      map.doubleClickZoom.disable();
    } else {
      map.doubleClickZoom.enable();
    }

    return () => {
      container.classList.remove('map-cursor-crosshair');
      map.doubleClickZoom.enable();
    };
  }, [activeDrawMode, map]);

  useMapEvents({
    click(e) {
      const point: LatLngPoint = {
        lat: Number(e.latlng.lat.toFixed(6)),
        lng: Number(e.latlng.lng.toFixed(6)),
      };
      if (activeDrawMode === 'POLYGON') {
        onAddPolygonVertex?.(point);
      } else if (activeDrawMode === 'POINT') {
        onPickPoint?.(point);
      }
    },
    dblclick(e) {
      if (activeDrawMode === 'POLYGON') {
        L.DomEvent.stop(e);
        onFinishPolygon?.();
      }
    },
  });

  return null;
}

interface AssignedScopeLayerProps {
  assignedScopeCollection: FeatureCollection<Geometry, GeoJsonProperties> | null;
  isEditorActive: boolean;
}

function AssignedScopeLayer({
  assignedScopeCollection,
  isEditorActive,
}: AssignedScopeLayerProps) {
  const outsideMaskPositions = useMemo<[number, number][][]>(() => {
    if (!isEditorActive || !assignedScopeCollection?.features?.length) return [];
    const geometries = assignedScopeCollection.features
      .map((feature) => feature.geometry)
      .filter((geom): geom is Geometry => Boolean(geom));
    return buildOutsideMaskPositions(geometries);
  }, [assignedScopeCollection, isEditorActive]);

  if (!assignedScopeCollection?.features?.length) {
    return null;
  }

  const featureKey = assignedScopeCollection.features.map((f) => f.id).join('-');

  return (
    <Pane name="assigned-scope-pane" style={{ zIndex: 390, pointerEvents: 'none' }}>
      {isEditorActive && outsideMaskPositions.length > 0 && (
        <Polygon
          positions={outsideMaskPositions}
          pathOptions={ASSIGNED_SCOPE_OUTSIDE_MASK_STYLE}
          interactive={false}
        />
      )}
      <GeoJSON
        key={`assigned-scope-${featureKey}-${isEditorActive ? 'edit' : 'view'}`}
        data={assignedScopeCollection}
        style={() => (isEditorActive ? ASSIGNED_SCOPE_EDITOR_STYLE : ASSIGNED_SCOPE_STYLE)}
        interactive={false}
      />
    </Pane>
  );
}

interface BoundsControllerProps {
  floodZones: FloodZoneCollection | null;
  searchAreaGeoJson?: Geometry | null;
  assignedScopeCollection?: FeatureCollection<Geometry, GeoJsonProperties> | null;
  fitCollectionSignal?: number;
  fitAssignedScopeSignal?: number;
  ensureAssignedScopeVisibleSignal?: number;
  fitBboxTarget?: MapFitBboxTarget | null;
  selectedEventId?: number | null;
  focusedZone?: FloodZoneFeature | null;
  focusedImpactFeature?: FocusedImpactFeature | null;
}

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

function BoundsController({
  floodZones,
  searchAreaGeoJson = null,
  assignedScopeCollection = null,
  fitCollectionSignal = 0,
  fitAssignedScopeSignal = 0,
  ensureAssignedScopeVisibleSignal = 0,
  fitBboxTarget = null,
  selectedEventId = null,
  focusedZone = null,
  focusedImpactFeature = null,
}: BoundsControllerProps) {
  const map = useMap();

  useEffect(() => {
    if (fitAssignedScopeSignal <= 0 || !assignedScopeCollection?.features?.length) return;
    fitMapToGeoJson(map, assignedScopeCollection, { padding: [36, 36], maxZoom: 15 });
  }, [fitAssignedScopeSignal, assignedScopeCollection, map]);

  useEffect(() => {
    if (ensureAssignedScopeVisibleSignal <= 0 || !assignedScopeCollection?.features?.length) {
      return;
    }
    try {
      const scopeBounds = L.geoJSON(assignedScopeCollection).getBounds();
      if (!scopeBounds.isValid()) return;
      const currentBounds = map.getBounds();
      const isTooZoomedOut = map.getZoom() < 12;
      const isCenterOutside = !scopeBounds.contains(map.getCenter());
      if (isTooZoomedOut || isCenterOutside || !currentBounds.intersects(scopeBounds)) {
        map.fitBounds(scopeBounds, { padding: [36, 36], maxZoom: 15 });
      }
    } catch {
      // Bỏ qua nếu geometry không hợp lệ
    }
  }, [ensureAssignedScopeVisibleSignal, assignedScopeCollection, map]);

  useEffect(() => {
    if (!focusedImpactFeature?.geometry) return;
    fitMapToImpactGeometry(map, focusedImpactFeature.geometry);
  }, [focusedImpactFeature, map]);

  useEffect(() => {
    if (!fitBboxTarget?.bbox) return;
    fitMapToBbox(map, fitBboxTarget.bbox);
  }, [fitBboxTarget, map]);

  useEffect(() => {
    if (!focusedZone?.geometry) return;
    fitMapToGeoJson(map, focusedZone);
  }, [focusedZone, map]);

  useEffect(() => {
    if (fitCollectionSignal <= 0) return;
    if (floodZones?.features?.length) {
      fitMapToGeoJson(map, floodZones);
      return;
    }
    if (searchAreaGeoJson) {
      fitMapToGeoJson(map, searchAreaGeoJson);
    }
  }, [fitCollectionSignal, floodZones, searchAreaGeoJson, map]);

  useEffect(() => {
    if (fitCollectionSignal > 0 || selectedEventId === null || focusedZone) return;
    const eventFeatures = (floodZones?.features ?? []).filter(
      (feature) =>
        feature.properties?.flood_event === selectedEventId && Boolean(feature.geometry)
    );
    if (eventFeatures.length === 0) return;
    const eventCollection: FloodZoneCollection = {
      type: 'FeatureCollection',
      features: eventFeatures,
    };
    fitMapToGeoJson(map, eventCollection);
  }, [fitCollectionSignal, selectedEventId, floodZones, focusedZone, map]);

  return null;
}

export interface MapViewProps {
  floodZones?: FloodZoneCollection | FloodZoneFeature[] | null;
  selectedEventId?: number | null;
  focusedZone?: FloodZoneFeature | null;
  focusedZoneId?: number | null;
  isolatedZoneId?: number | null;
  focusedImpactFeature?: FocusedImpactFeature | null;
  eventsById?: FloodEventLookup;
  impactOverlay?: FloodImpactOverlayData | null;
  historyOverlay?: FloodZoneHistoryOverlayData | null;
  editorCompareVersion?: { geometry: Geometry; label: string } | null;
  assignedAdminUnits?: AdminUnitOption[] | null;
  assignedScopeLabel?: string | null;
  fitAssignedScopeSignal?: number;
  ensureAssignedScopeVisibleSignal?: number;
  onFocusAssignedScope?: () => void;
  searchAreaGeoJson?: Geometry | null;
  spatialMode?: FloodSearchSpatialMode;
  drawnVertices?: LatLngPoint[];
  isPolygonClosed?: boolean;
  selectedPoint?: LatLngPoint | null;
  radiusM?: string;
  activeDrawMode?: 'NONE' | 'POLYGON' | 'POINT';
  fitCollectionSignal?: number;
  fitBboxTarget?: MapFitBboxTarget | null;
  layoutSignal?: unknown;
  onAddPolygonVertex?: (point: LatLngPoint) => void;
  onFinishPolygon?: () => void;
  onPickPoint?: (point: LatLngPoint) => void;
  onOpenZoneDetail?: (zoneId: number) => void;
  zoneEditorDraft?: ZoneEditorDraftState | null;
  onMoveEditorVertex?: (index: number, point: LatLngPoint) => void;
  onRemoveEditorVertex?: (index: number) => void;
  onInsertEditorVertex?: (index: number, point: LatLngPoint) => void;
  onMoveEditorCenter?: (point: LatLngPoint) => void;
}

export default function MapView({
  floodZones = null,
  selectedEventId = null,
  focusedZone = null,
  focusedZoneId = null,
  isolatedZoneId = null,
  focusedImpactFeature = null,
  eventsById,
  impactOverlay = null,
  historyOverlay = null,
  editorCompareVersion = null,
  assignedAdminUnits = null,
  fitAssignedScopeSignal = 0,
  ensureAssignedScopeVisibleSignal = 0,
  searchAreaGeoJson = null,
  spatialMode = 'NONE',
  drawnVertices = [],
  isPolygonClosed = false,
  selectedPoint = null,
  radiusM = '',
  activeDrawMode = 'NONE',
  fitCollectionSignal = 0,
  fitBboxTarget = null,
  layoutSignal,
  onAddPolygonVertex,
  onFinishPolygon,
  onPickPoint,
  onOpenZoneDetail,
  zoneEditorDraft = null,
  onMoveEditorVertex,
  onRemoveEditorVertex,
  onInsertEditorVertex,
  onMoveEditorCenter,
}: MapViewProps) {
  const floodZoneCollection = useMemo<FloodZoneCollection | null>(
    () => normalizeFloodZoneCollection(floodZones),
    [floodZones]
  );

  const assignedScopeCollection = useMemo<FeatureCollection<Geometry, GeoJsonProperties> | null>(
    () => {
      if (!assignedAdminUnits?.length) return null;
      const features: Feature<Geometry, GeoJsonProperties>[] = [];
      for (const unit of assignedAdminUnits) {
        if (!unit.geom_geojson) continue;
        features.push({
          type: 'Feature',
          id: `assigned-unit-${unit.id}`,
          geometry: unit.geom_geojson,
          properties: {
            id: unit.id,
            commune_name: unit.commune_name,
            province_name: unit.province_name,
          },
        });
      }
      return features.length > 0 ? { type: 'FeatureCollection', features } : null;
    },
    [assignedAdminUnits]
  );

  const visibleFloodZoneCollection = useMemo<FloodZoneCollection | null>(() => {
    if (!floodZoneCollection) return null;
    if (historyOverlay?.selectedVersion?.geometry) {
      return {
        type: 'FeatureCollection',
        features: floodZoneCollection.features.filter(
          (feature) => feature.id !== historyOverlay.zoneId
        ),
      };
    }
    if (isolatedZoneId === null || isolatedZoneId === undefined) {
      return floodZoneCollection;
    }
    return {
      type: 'FeatureCollection',
      features: floodZoneCollection.features.filter((feature) => feature.id === isolatedZoneId),
    };
  }, [floodZoneCollection, isolatedZoneId, historyOverlay]);

  const showEmptyHint =
    (!visibleFloodZoneCollection || visibleFloodZoneCollection.features.length === 0) &&
    !historyOverlay?.selectedVersion?.geometry &&
    !searchAreaGeoJson &&
    drawnVertices.length === 0 &&
    !selectedPoint &&
    !zoneEditorDraft;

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
          searchAreaGeoJson={searchAreaGeoJson}
          assignedScopeCollection={assignedScopeCollection}
          fitCollectionSignal={fitCollectionSignal}
          fitAssignedScopeSignal={fitAssignedScopeSignal}
          ensureAssignedScopeVisibleSignal={ensureAssignedScopeVisibleSignal}
          fitBboxTarget={fitBboxTarget}
          selectedEventId={selectedEventId}
          focusedZone={focusedZone}
          focusedImpactFeature={focusedImpactFeature}
        />

        <AssignedScopeLayer
          assignedScopeCollection={assignedScopeCollection}
          isEditorActive={Boolean(zoneEditorDraft)}
        />

        <SearchSpatialLayer
          searchAreaGeoJson={searchAreaGeoJson}
          spatialMode={spatialMode}
          drawnVertices={drawnVertices}
          isPolygonClosed={isPolygonClosed}
          selectedPoint={selectedPoint}
          radiusM={radiusM}
        />

        <FloodZonesLayer
          data={visibleFloodZoneCollection}
          selectedEventId={selectedEventId}
          focusedZoneId={focusedZoneId ?? focusedZone?.id ?? null}
          focusedZone={focusedZone}
          eventsById={eventsById}
          disableInteractions={activeDrawMode !== 'NONE'}
          onOpenZoneDetail={onOpenZoneDetail ?? noopOpenZoneDetail}
        />

        <FloodImpactOverlayLayer impactOverlay={impactOverlay} />
        <FloodZoneHistoryOverlayLayer historyOverlay={historyOverlay} />
        <ZoneEditorCompareLayer compareVersion={editorCompareVersion} />
        <FocusedFeatureFlashLayer focusedImpactFeature={focusedImpactFeature} />
        {zoneEditorDraft && (
          <ZoneEditorMapLayer
            draft={zoneEditorDraft}
            onMoveVertex={onMoveEditorVertex}
            onRemoveVertex={onRemoveEditorVertex}
            onInsertVertex={onInsertEditorVertex}
            onMoveCenter={onMoveEditorCenter}
          />
        )}
        <MapSpatialInteractionHandler
          activeDrawMode={activeDrawMode}
          onAddPolygonVertex={onAddPolygonVertex}
          onFinishPolygon={onFinishPolygon}
          onPickPoint={onPickPoint}
        />
        <MapResizeObserver layoutSignal={layoutSignal} />
      </MapContainer>

      {showEmptyHint && (
        <div className="map-empty-hint" role="status">
          Chọn một đợt lũ ở bảng <strong>Danh sách</strong> hoặc chuyển sang tab{' '}
          <strong>Tra cứu</strong> để xem vùng ngập.
        </div>
      )}

      <div className="map-bottom-left-stack">
        <FloodSeverityLegend />
      </div>
    </div>
  );
}
