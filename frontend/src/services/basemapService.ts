import api from './api';
import type { AdminUnitOption, GeoJsonData } from '../types/gis';

/**
 * Tải GeoJSON FeatureCollection cho 1 lớp basemap.
 * @param endpoint Đường dẫn tương đối, vd: '/basemap/floods/'
 * @param bbox Chuỗi 'west,south,east,north' cho InBBoxFilter (tùy chọn)
 * @param signal AbortSignal để hủy request cũ khi đổi khung nhìn
 */
export async function fetchBasemapLayer(
  endpoint: string,
  bbox: string | null = null,
  signal?: AbortSignal
): Promise<GeoJsonData> {
  const params: Record<string, string> = {};
  if (bbox) {
    params.in_bbox = bbox;
  }
  const { data } = await api.get<GeoJsonData>(endpoint, { params, signal });
  return data;
}

/**
 * Tải danh mục đơn vị hành chính (xã/phường) từ lớp nền basemap.
 */
export async function fetchAdminUnits(
  includeGeom = false,
  signal?: AbortSignal
): Promise<AdminUnitOption[]> {
  const { data } = await api.get<AdminUnitOption[]>('/basemap/admin-units/', {
    params: includeGeom ? { include_geom: true } : undefined,
    signal,
  });
  return data;
}
