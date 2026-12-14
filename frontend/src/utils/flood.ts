import type { Feature, GeoJsonProperties, Geometry } from 'geojson';
import type { PathOptions } from 'leaflet';
import {
  DEFAULT_SEVERITY_STYLE,
  FLOOD_SEVERITY_STYLES,
  type FloodSeverityStyleConfig,
} from '../config/flood';
import type {
  AffectedRoad,
  FloodEventLookup,
  FloodZoneCollection,
  FloodZoneFeature,
  FloodZoneProperties,
  FloodZoneSeverity,
} from '../types/gis';

/**
 * Lấy cấu hình màu và nhãn cho mức độ ngập; trả về cấu hình mặc định nếu không khớp.
 */
export function getSeverityConfig(
  severity: FloodZoneSeverity | string | undefined,
  fallbackLabel?: string
): FloodSeverityStyleConfig {
  if (severity && severity in FLOOD_SEVERITY_STYLES) {
    return FLOOD_SEVERITY_STYLES[severity as FloodZoneSeverity];
  }
  if (fallbackLabel) {
    return { ...DEFAULT_SEVERITY_STYLE, label: fallbackLabel };
  }
  return DEFAULT_SEVERITY_STYLE;
}

/**
 * Tra cứu tên đợt lũ từ ID và bảng ánh xạ eventsById.
 */
export function resolveEventName(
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

/**
 * Trích xuất ID số của một GeoJSON Feature vùng lũ.
 */
export function resolveZoneId(feature?: Feature<Geometry, GeoJsonProperties> | null): number | null {
  if (!feature || feature.id === undefined || feature.id === null) return null;
  const numericId = typeof feature.id === 'number' ? feature.id : Number(feature.id);
  return Number.isFinite(numericId) ? numericId : null;
}

/**
 * Xác định vùng lũ còn đang ngập hay đã rút dựa trên cờ is_active hoặc ended_at.
 */
export function isFloodZoneActive(
  props: { is_active?: boolean; ended_at?: string | null } | null | undefined
): boolean {
  if (!props) return false;
  return typeof props.is_active === 'boolean' ? props.is_active : props.ended_at === null;
}

/**
 * Kiểm tra đoạn đường có cảnh báo đường trên cao / đường dẫn (layer > 0).
 */
export function isElevatedRoadWarning(
  road: Pick<AffectedRoad, 'is_elevated_warning' | 'layer'>
): boolean {
  if (typeof road.is_elevated_warning === 'boolean') {
    return road.is_elevated_warning;
  }
  return typeof road.layer === 'number' && road.layer > 0;
}

/**
 * Chuẩn hóa dữ liệu vùng lũ dạng mảng Feature hoặc FeatureCollection thành FeatureCollection.
 */
export function normalizeFloodZoneCollection(
  data: FloodZoneCollection | FloodZoneFeature[] | null | undefined
): FloodZoneCollection | null {
  if (!data) return null;
  if (Array.isArray(data)) {
    return {
      type: 'FeatureCollection',
      features: data,
    };
  }
  return data;
}

/**
 * Tính PathOptions hiển thị cho polygon vùng lũ theo mức độ ngập, đợt lũ đang chọn và vùng đang focus.
 */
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
  const isEstimated = props.boundary_type === 'ESTIMATED';
  const isActive = isFloodZoneActive(props);
  const dashArray = isEstimated ? '7 5' : isActive ? undefined : '3 3';

  if (isFocused) {
    return {
      color: '#0f172a',
      weight: 4,
      opacity: 1,
      dashArray,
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
        dashArray,
        fillColor: severity.fillColor,
        fillOpacity: 0.65,
      };
    }

    return {
      color: severity.color,
      weight: 1,
      opacity: 0.3,
      dashArray,
      fillColor: severity.fillColor,
      fillOpacity: 0.12,
    };
  }

  return {
    color: severity.color,
    weight: 2,
    opacity: 0.9,
    dashArray,
    fillColor: severity.fillColor,
    fillOpacity: 0.45,
  };
}
