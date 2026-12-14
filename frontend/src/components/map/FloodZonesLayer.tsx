import type { Feature, GeoJsonProperties, Geometry } from 'geojson';
import L, {
  type GeoJSON as LeafletGeoJSON,
  type Layer,
  type Path,
  type PathOptions,
} from 'leaflet';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { GeoJSON } from 'react-leaflet';
import type {
  FloodEvent,
  FloodEventSummary,
  FloodZoneCollection,
  FloodZoneFeature,
  FloodZoneProperties,
  FloodZoneSeverity,
} from '../../types/gis';

export type FloodEventLookupValue =
  | string
  | Pick<FloodEvent | FloodEventSummary, 'name'>;

export type FloodEventLookup =
  | Record<number, FloodEventLookupValue>
  | Map<number, FloodEventLookupValue>;

export interface FloodZonesLayerProps {
  data: FloodZoneCollection | FloodZoneFeature[] | null | undefined;
  selectedEventId?: number | null;
  focusedZoneId?: number | null;
  focusedZone?: FloodZoneFeature | null;
  eventsById?: FloodEventLookup;
  onOpenZoneDetail: (zoneId: number) => void;
}

export interface FloodSeverityStyleConfig {
  label: string;
  color: string;
  fillColor: string;
}

export const FLOOD_SEVERITY_STYLES: Record<FloodZoneSeverity, FloodSeverityStyleConfig> = {
  LIGHT: {
    label: 'Nhẹ',
    color: '#0284c7',
    fillColor: '#38bdf8',
  },
  MODERATE: {
    label: 'Trung bình',
    color: '#ca8a04',
    fillColor: '#facc15',
  },
  SEVERE: {
    label: 'Nặng',
    color: '#ea580c',
    fillColor: '#f97316',
  },
  EXTREME: {
    label: 'Rất nặng',
    color: '#b91c1c',
    fillColor: '#ef4444',
  },
};

const DEFAULT_SEVERITY_STYLE: FloodSeverityStyleConfig = {
  label: 'Không xác định',
  color: '#0369a1',
  fillColor: '#0ea5e9',
};

let nextDataKey = 0;
const dataObjectKeys = new WeakMap<object, number>();

function getDataObjectKey(dataObj: object): number {
  let key = dataObjectKeys.get(dataObj);
  if (key === undefined) {
    nextDataKey += 1;
    key = nextDataKey;
    dataObjectKeys.set(dataObj, key);
  }
  return key;
}

function getSeverityConfig(severity: FloodZoneSeverity | string | undefined): FloodSeverityStyleConfig {
  if (severity && severity in FLOOD_SEVERITY_STYLES) {
    return FLOOD_SEVERITY_STYLES[severity as FloodZoneSeverity];
  }
  return DEFAULT_SEVERITY_STYLE;
}

function resolveEventName(
  floodEventId: number | null | undefined,
  eventsById?: FloodEventLookup
): string {
  if (floodEventId === null || floodEventId === undefined) {
    return 'Độc lập';
  }
  const matched =
    eventsById instanceof Map ? eventsById.get(floodEventId) : eventsById?.[floodEventId];
  if (typeof matched === 'string' && matched.trim()) return matched;
  if (matched && typeof matched === 'object' && matched.name) return matched.name;
  return `Đợt lũ #${floodEventId}`;
}

function formatAreaHa(areaHa: string | number | null | undefined): string {
  if (areaHa === null || areaHa === undefined || areaHa === '') {
    return '—';
  }
  const numeric = typeof areaHa === 'number' ? areaHa : Number(areaHa);
  if (Number.isFinite(numeric)) {
    return `${numeric.toLocaleString('vi-VN', { maximumFractionDigits: 2 })} ha`;
  }
  return `${String(areaHa)} ha`;
}

function resolveZoneId(feature?: Feature<Geometry, GeoJsonProperties> | null): number | null {
  if (!feature || feature.id === undefined || feature.id === null) return null;
  const numericId = typeof feature.id === 'number' ? feature.id : Number(feature.id);
  return Number.isFinite(numericId) ? numericId : null;
}

export function getFloodZoneStyle(
  feature: Feature<Geometry, GeoJsonProperties> | undefined,
  selectedEventId: number | null,
  focusedZoneId: number | null
): PathOptions {
  const props = (feature?.properties ?? {}) as Partial<FloodZoneProperties>;
  const severity = getSeverityConfig(props.severity_level);
  const zoneId = resolveZoneId(feature);
  const isFocused = focusedZoneId !== null && zoneId === focusedZoneId;
  const hasSelectedEvent = selectedEventId !== null;
  const belongsToSelectedEvent = hasSelectedEvent && props.flood_event === selectedEventId;

  if (isFocused) {
    return {
      color: '#0f172a',
      weight: 4,
      opacity: 1,
      fillColor: severity.fillColor,
      fillOpacity: 0.72,
    };
  }

  if (hasSelectedEvent) {
    if (belongsToSelectedEvent) {
      return {
        color: severity.color,
        weight: 3.2,
        opacity: 1,
        fillColor: severity.fillColor,
        fillOpacity: 0.65,
      };
    }

    return {
      color: severity.color,
      weight: 1,
      opacity: 0.3,
      fillColor: severity.fillColor,
      fillOpacity: 0.12,
    };
  }

  return {
    color: severity.color,
    weight: 2,
    opacity: 0.9,
    fillColor: severity.fillColor,
    fillOpacity: 0.45,
  };
}

function appendPopupRow(
  tbody: HTMLTableSectionElement,
  label: string,
  valueNode: string | HTMLElement
): void {
  const row = document.createElement('tr');
  const th = document.createElement('th');
  th.textContent = label;
  const td = document.createElement('td');

  if (typeof valueNode === 'string') {
    td.textContent = valueNode;
  } else {
    td.appendChild(valueNode);
  }

  row.appendChild(th);
  row.appendChild(td);
  tbody.appendChild(row);
}

function buildFloodZonePopupElement(
  feature: Feature<Geometry, GeoJsonProperties>,
  eventsById: FloodEventLookup | undefined,
  onOpenDetail: (zoneId: number) => void,
  targetLayer: Layer
): HTMLElement {
  const props = (feature.properties ?? {}) as Partial<FloodZoneProperties>;
  const zoneId = resolveZoneId(feature);
  const severity = getSeverityConfig(props.severity_level);
  const isActive =
    typeof props.is_active === 'boolean' ? props.is_active : props.ended_at === null;
  const codeText = props.code || (zoneId !== null ? `#${zoneId}` : 'Vùng lũ');

  const container = document.createElement('div');
  container.className = 'gis-popup flood-zone-popup';
  L.DomEvent.disableClickPropagation(container);

  const title = document.createElement('div');
  title.className = 'gis-popup-title';
  title.textContent = `Vùng lũ ${codeText}`;
  container.appendChild(title);

  const table = document.createElement('table');
  table.className = 'gis-popup-table';
  const tbody = document.createElement('tbody');

  appendPopupRow(tbody, 'Mã vùng', codeText);
  appendPopupRow(tbody, 'Đợt lũ', resolveEventName(props.flood_event, eventsById));

  const severityWrap = document.createElement('span');
  severityWrap.className = 'flood-popup-severity';
  severityWrap.style.display = 'inline-flex';
  severityWrap.style.alignItems = 'center';
  severityWrap.style.gap = '6px';

  const severityDot = document.createElement('span');
  severityDot.style.display = 'inline-block';
  severityDot.style.width = '10px';
  severityDot.style.height = '10px';
  severityDot.style.borderRadius = '50%';
  severityDot.style.backgroundColor = severity.fillColor;
  severityDot.style.border = `1px solid ${severity.color}`;

  const severityText = document.createElement('span');
  severityText.textContent = severity.label;

  severityWrap.appendChild(severityDot);
  severityWrap.appendChild(severityText);
  appendPopupRow(tbody, 'Mức độ ngập', severityWrap);

  const maxDepthText =
    props.max_depth_cm !== null && props.max_depth_cm !== undefined
      ? `${props.max_depth_cm} cm`
      : '—';
  appendPopupRow(tbody, 'Độ sâu tối đa', maxDepthText);
  appendPopupRow(tbody, 'Diện tích', formatAreaHa(props.area_ha));

  const statusSpan = document.createElement('span');
  statusSpan.className = `flood-popup-status ${isActive ? 'active' : 'receded'}`;
  statusSpan.textContent = isActive ? 'Đang ngập' : 'Đã rút';
  appendPopupRow(tbody, 'Trạng thái', statusSpan);

  table.appendChild(tbody);
  container.appendChild(table);

  if (zoneId !== null) {
    const actions = document.createElement('div');
    actions.className = 'flood-popup-actions';
    actions.style.marginTop = '10px';

    const detailBtn = document.createElement('button');
    detailBtn.type = 'button';
    detailBtn.className = 'btn btn-primary btn-sm btn-block flood-popup-detail-btn';
    detailBtn.textContent = 'Xem chi tiết';
    detailBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      targetLayer.closePopup();
      onOpenDetail(zoneId);
    });

    actions.appendChild(detailBtn);
    container.appendChild(actions);
  }

  return container;
}

export default function FloodZonesLayer({
  data,
  selectedEventId = null,
  focusedZoneId = null,
  focusedZone = null,
  eventsById,
  onOpenZoneDetail,
}: FloodZonesLayerProps) {
  const geoJsonRef = useRef<LeafletGeoJSON | null>(null);

  const activeFocusedZoneId = focusedZoneId ?? focusedZone?.id ?? null;

  const selectedEventIdRef = useRef<number | null>(selectedEventId ?? null);
  const focusedZoneIdRef = useRef<number | null>(activeFocusedZoneId);
  const eventsByIdRef = useRef<FloodEventLookup | undefined>(eventsById);
  const onOpenZoneDetailRef = useRef(onOpenZoneDetail);

  selectedEventIdRef.current = selectedEventId ?? null;
  focusedZoneIdRef.current = activeFocusedZoneId;
  eventsByIdRef.current = eventsById;
  onOpenZoneDetailRef.current = onOpenZoneDetail;

  const collection = useMemo<FloodZoneCollection | null>(() => {
    if (!data) return null;
    if (Array.isArray(data)) {
      return {
        type: 'FeatureCollection',
        features: data,
      };
    }
    return data;
  }, [data]);

  const geoJsonKey = useMemo(() => {
    if (!data || !collection) return 'flood-zones-empty';
    const singleId = collection.features.length === 1 ? collection.features[0]?.id ?? 'one' : 'many';
    return `flood-zones-${getDataObjectKey(data)}-${collection.features.length}-${singleId}`;
  }, [data, collection]);

  const styleFeature = useCallback(
    (feature?: Feature<Geometry, GeoJsonProperties>): PathOptions =>
      getFloodZoneStyle(feature, selectedEventIdRef.current, focusedZoneIdRef.current),
    []
  );

  // Cập nhật style và thứ tự hiển thị khi selectedEventId hoặc focusedZoneId thay đổi mà không remount layer
  useEffect(() => {
    const geoJsonLayer = geoJsonRef.current;
    if (!geoJsonLayer) return;

    geoJsonLayer.setStyle((feature) =>
      getFloodZoneStyle(feature, selectedEventId ?? null, activeFocusedZoneId)
    );

    const focusedLayers: Path[] = [];
    geoJsonLayer.eachLayer((layer) => {
      const feature = (layer as Layer & { feature?: Feature<Geometry, GeoJsonProperties> })
        .feature;
      if (!feature || typeof (layer as Path).bringToFront !== 'function') return;

      const props = (feature.properties ?? {}) as Partial<FloodZoneProperties>;
      const zoneId = resolveZoneId(feature);
      const isFocused = activeFocusedZoneId !== null && zoneId === activeFocusedZoneId;
      const isSelectedEvent =
        selectedEventId !== null &&
        selectedEventId !== undefined &&
        props.flood_event === selectedEventId;

      if (isFocused) {
        focusedLayers.push(layer as Path);
      } else if (isSelectedEvent) {
        (layer as Path).bringToFront();
      }
    });

    focusedLayers.forEach((layer) => layer.bringToFront());
  }, [selectedEventId, activeFocusedZoneId, collection]);

  if (!collection || !Array.isArray(collection.features) || collection.features.length === 0) {
    return null;
  }

  return (
    <GeoJSON
      ref={geoJsonRef}
      key={geoJsonKey}
      data={collection}
      style={styleFeature}
      onEachFeature={(feature: Feature<Geometry, GeoJsonProperties>, layer: Layer) => {
        layer.bindPopup(
          (targetLayer) =>
            buildFloodZonePopupElement(
              feature,
              eventsByIdRef.current,
              (zoneId) => onOpenZoneDetailRef.current(zoneId),
              targetLayer
            ),
          { minWidth: 230, maxWidth: 320 }
        );

        layer.on({
          mouseover: () => {
            if (typeof (layer as Path).setStyle !== 'function') return;
            const currentStyle = getFloodZoneStyle(
              feature,
              selectedEventIdRef.current,
              focusedZoneIdRef.current
            );
            (layer as Path).setStyle({
              weight: (currentStyle.weight ?? 2) + 1,
              fillOpacity: Math.min((currentStyle.fillOpacity ?? 0.45) + 0.14, 0.85),
            });
          },
          mouseout: () => {
            if (typeof (layer as Path).setStyle !== 'function') return;
            (layer as Path).setStyle(
              getFloodZoneStyle(feature, selectedEventIdRef.current, focusedZoneIdRef.current)
            );
          },
        });
      }}
    />
  );
}
