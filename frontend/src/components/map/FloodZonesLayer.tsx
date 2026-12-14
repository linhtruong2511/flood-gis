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
  FloodEventLookup,
  FloodZoneCollection,
  FloodZoneFeature,
  FloodZoneProperties,
} from '../../types/gis';
import {
  getFloodZoneStyle,
  getSeverityConfig,
  isFloodZoneActive,
  normalizeFloodZoneCollection,
  resolveEventName,
  resolveZoneId,
} from '../../utils/flood';
import { formatAreaHa } from '../../utils/format';
import { appendPopupRow } from '../../utils/leaflet';

export interface FloodZonesLayerProps {
  data: FloodZoneCollection | FloodZoneFeature[] | null | undefined;
  selectedEventId?: number | null;
  focusedZoneId?: number | null;
  focusedZone?: FloodZoneFeature | null;
  eventsById?: FloodEventLookup;
  disableInteractions?: boolean;
  onOpenZoneDetail: (zoneId: number) => void;
}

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

function buildFloodZonePopupElement(
  feature: Feature<Geometry, GeoJsonProperties>,
  eventsById: FloodEventLookup | undefined,
  onOpenDetail: (zoneId: number) => void,
  targetLayer: Layer
): HTMLElement {
  const props = (feature.properties ?? {}) as Partial<FloodZoneProperties>;
  const zoneId = resolveZoneId(feature);
  const severity = getSeverityConfig(props.severity_level);
  const isActive = isFloodZoneActive(props);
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
  disableInteractions = false,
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

  const collection = useMemo<FloodZoneCollection | null>(
    () => normalizeFloodZoneCollection(data),
    [data]
  );

  const geoJsonKey = useMemo(() => {
    if (!data || !collection) return 'flood-zones-empty';
    const singleId = collection.features.length === 1 ? collection.features[0]?.id ?? 'one' : 'many';
    const modeTag = disableInteractions ? 'draw' : 'interactive';
    return `flood-zones-${getDataObjectKey(data)}-${collection.features.length}-${singleId}-${modeTag}`;
  }, [data, collection, disableInteractions]);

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
      interactive={!disableInteractions}
      style={styleFeature}
      onEachFeature={(feature: Feature<Geometry, GeoJsonProperties>, layer: Layer) => {
        if (disableInteractions) return;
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
