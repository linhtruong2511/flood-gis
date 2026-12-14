import type { Feature, GeoJsonProperties, Geometry } from 'geojson';
import L, { type LatLng, type Layer } from 'leaflet';
import { useMemo } from 'react';
import { GeoJSON } from 'react-leaflet';
import type { BasemapLayerConfig, GeoJsonData } from '../../types/gis';
import { escapeHtml, formatFclassLabel, type FclassCategory } from '../../utils/format';

const LAYER_KEY_TO_FCLASS_CATEGORY: Record<string, FclassCategory | undefined> = {
  water: 'water',
  roads: 'road',
  buildings: 'building',
  points: 'poi',
  'points-polygon': 'poi',
};

interface GeoJsonLayerProps {
  layerConfig: BasemapLayerConfig;
  data: GeoJsonData;
  version: number;
}

function buildPopupHtml(
  layerConfig: BasemapLayerConfig,
  properties: GeoJsonProperties | null | undefined
): string {
  const props = properties ?? {};
  const category = LAYER_KEY_TO_FCLASS_CATEGORY[layerConfig.key];
  const rows = layerConfig.popupFields
    .map(({ key, label }) => {
      const val = props[key];
      if (val === null || val === undefined || val === '') return null;
      const shouldFormatFclass =
        key === 'fclass' || (layerConfig.key === 'buildings' && key === 'type');
      const displayVal = shouldFormatFclass
        ? formatFclassLabel(String(val), { category })
        : String(val);
      return `<tr><th>${escapeHtml(label)}</th><td title="${escapeHtml(displayVal)}">${escapeHtml(displayVal)}</td></tr>`;
    })
    .filter((row): row is string => row !== null);

  const body =
    rows.length > 0
      ? `<table class="gis-popup-table"><tbody>${rows.join('')}</tbody></table>`
      : '<p class="gis-popup-empty">Không có thông tin thuộc tính</p>';

  return `
    <div class="gis-popup">
      <div class="gis-popup-title">${escapeHtml(layerConfig.name)}</div>
      ${body}
    </div>
  `;
}

export default function GeoJsonLayer({ layerConfig, data, version }: GeoJsonLayerProps) {
  const geoJsonKey = useMemo(
    () => `${layerConfig.key}-${version}-${data.features.length}`,
    [layerConfig.key, version, data.features.length]
  );

  if (!Array.isArray(data.features) || data.features.length === 0) {
    return null;
  }

  return (
    <GeoJSON
      key={geoJsonKey}
      data={data}
      style={() => layerConfig.style ?? {}}
      pointToLayer={
        layerConfig.geometryType === 'point'
          ? (_feature: Feature<Geometry, GeoJsonProperties>, latlng: LatLng) =>
              L.circleMarker(latlng, layerConfig.pointStyle)
          : undefined
      }
      onEachFeature={(feature: Feature<Geometry, GeoJsonProperties>, layer: Layer) => {
        layer.bindPopup(buildPopupHtml(layerConfig, feature.properties));
      }}
    />
  );
}
