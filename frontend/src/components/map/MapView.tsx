import type { Feature, FeatureCollection, GeoJsonProperties, Geometry } from 'geojson';
import L, { type GeoJSON as LeafletGeoJSON, type LatLng, type Layer, type Path } from 'leaflet';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  GeoJSON,
  LayersControl,
  MapContainer,
  Pane,
  ScaleControl,
  TileLayer,
  useMap,
} from 'react-leaflet';
import { LEGEND_SEVERITY_ITEMS } from '../../config/flood';
import {
  BASE_TILE_LAYERS,
  DEFAULT_MAP_CENTER,
  DEFAULT_MAP_ZOOM,
} from '../../config/layers';
import {
  ADMIN_FLOODED_STYLE,
  ADMIN_UNFLOODED_STYLE,
  FLASH_DIM_STYLE,
  FLASH_PEAK_STYLE,
  FLOODED_BUILDING_POINT_STYLE,
  FLOODED_BUILDING_STYLE,
  FLOODED_POI_POINT_STYLE,
  FLOODED_POI_STYLE,
  FLOODED_ROAD_POINT_STYLE,
  FLOODED_ROAD_STYLE,
  NEARBY_BUFFER_STYLE,
  NEARBY_OBJECT_POINT_STYLE,
  NEARBY_OBJECT_STYLE,
} from '../../config/mapStyles';
import type {
  AffectedAdminUnit,
  AffectedBuilding,
  AffectedPoi,
  AffectedRoad,
  FloodEventLookup,
  FloodImpactOverlayData,
  FloodZoneCollection,
  FloodZoneFeature,
  FocusedImpactFeature,
  NearbyBuilding,
  NearbyPoi,
} from '../../types/gis';
import { normalizeFloodZoneCollection } from '../../utils/flood';
import {
  formatBuildingClassLabel,
  formatFclassLabel,
  formatMetric,
  formatPoiSource,
  formatRoadMeta,
} from '../../utils/format';
import {
  buildImpactPopupElement,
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

interface BoundsControllerProps {
  floodZones: FloodZoneCollection | null;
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
  selectedEventId = null,
  focusedZone = null,
  focusedImpactFeature = null,
}: BoundsControllerProps) {
  const map = useMap();
  const hasAutoFittedRef = useRef(false);

  useEffect(() => {
    if (!focusedImpactFeature?.geometry) return;
    hasAutoFittedRef.current = true;
    fitMapToImpactGeometry(map, focusedImpactFeature.geometry);
  }, [focusedImpactFeature, map]);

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
  isolatedZoneId?: number | null;
  focusedImpactFeature?: FocusedImpactFeature | null;
  eventsById?: FloodEventLookup;
  impactOverlay?: FloodImpactOverlayData | null;
  layoutSignal?: unknown;
  onOpenZoneDetail?: (zoneId: number) => void;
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
  layoutSignal,
  onOpenZoneDetail,
}: MapViewProps) {
  const floodZoneCollection = useMemo<FloodZoneCollection | null>(
    () => normalizeFloodZoneCollection(floodZones),
    [floodZones]
  );

  const visibleFloodZoneCollection = useMemo<FloodZoneCollection | null>(() => {
    if (!floodZoneCollection) return null;
    if (isolatedZoneId === null || isolatedZoneId === undefined) {
      return floodZoneCollection;
    }
    return {
      type: 'FeatureCollection',
      features: floodZoneCollection.features.filter((feature) => feature.id === isolatedZoneId),
    };
  }, [floodZoneCollection, isolatedZoneId]);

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
          focusedImpactFeature={focusedImpactFeature}
        />

        <FloodZonesLayer
          data={visibleFloodZoneCollection}
          selectedEventId={selectedEventId}
          focusedZoneId={focusedZoneId ?? focusedZone?.id ?? null}
          focusedZone={focusedZone}
          eventsById={eventsById}
          onOpenZoneDetail={onOpenZoneDetail ?? noopOpenZoneDetail}
        />

        <FloodImpactOverlayLayer impactOverlay={impactOverlay} />
        <FocusedFeatureFlashLayer focusedImpactFeature={focusedImpactFeature} />
        <MapResizeObserver layoutSignal={layoutSignal} />
      </MapContainer>

      <FloodSeverityLegend />
    </div>
  );
}
