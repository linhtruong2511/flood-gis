import api from './api';
import type {
  FloodEvent,
  FloodZoneCollection,
  FloodZoneDetail,
  FloodZoneImpact,
  FloodZoneImpactOptions,
} from '../types/gis';

export type { FloodZoneImpactOptions };

/**
 * Tải danh sách đợt lũ đang hiển thị (VISIBLE).
 */
export async function fetchFloodEvents(signal?: AbortSignal): Promise<FloodEvent[]> {
  const { data } = await api.get<FloodEvent[]>('/flood/event/', { signal });
  return data;
}

/**
 * Tải GeoJSON FeatureCollection các vùng lũ hợp lệ, có thể lọc theo đợt lũ.
 */
export async function fetchFloodZones(
  floodEventId?: number | null,
  signal?: AbortSignal
): Promise<FloodZoneCollection> {
  const params: Record<string, number> = {};
  if (floodEventId !== undefined && floodEventId !== null) {
    params.flood_event = floodEventId;
  }
  const { data } = await api.get<FloodZoneCollection>('/flood/zone/', {
    params,
    signal,
  });
  return data;
}

/**
 * Tải thông tin chi tiết GeoJSON Feature của một vùng lũ.
 */
export async function fetchFloodZoneDetail(
  zoneId: number,
  signal?: AbortSignal
): Promise<FloodZoneDetail> {
  const { data } = await api.get<FloodZoneDetail>(`/flood/zone/${zoneId}/`, {
    signal,
  });
  return data;
}

/**
 * Tải thống kê và danh sách đối tượng hạ tầng bị tác động bởi vùng lũ.
 */
export async function fetchFloodZoneImpact(
  zoneId: number,
  options?: FloodZoneImpactOptions,
  signal?: AbortSignal
): Promise<FloodZoneImpact> {
  const params: Record<string, boolean | number> = {};
  const includeGeom = options?.includeGeom ?? options?.include_geom;
  if (includeGeom !== undefined) {
    params.include_geom = includeGeom;
  }
  if (options?.limit !== undefined) {
    params.limit = options.limit;
  }
  if (options?.offset !== undefined) {
    params.offset = options.offset;
  }
  const bufferM = options?.bufferM ?? options?.buffer_m;
  if (bufferM !== undefined) {
    params.buffer_m = bufferM;
  }
  const { data } = await api.get<FloodZoneImpact>(`/flood/zone/${zoneId}/impact/`, {
    params,
    signal,
  });
  return data;
}
