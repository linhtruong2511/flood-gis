import api from './api';
import type {
  AdminUnitOption,
  BasemapDatasetDetail,
  BasemapDatasetFeaturesResponse,
  BasemapDatasetItem,
  BasemapImportResponse,
  BasemapInspectResponse,
  BasemapLayerKey,
  GeoJsonData,
} from '../types/gis';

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

/**
 * Tải danh sách đơn vị hành chính kèm GeoJSON ranh giới mà cán bộ hiện tại được phân công.
 */
export async function fetchAssignedAdminUnits(
  signal?: AbortSignal
): Promise<AdminUnitOption[]> {
  const { data } = await api.get<AdminUnitOption[]>('/basemap/admin-units/', {
    params: {
      include_geom: true,
      assigned_only: true,
    },
    signal,
  });
  return data;
}

export async function fetchBasemapDatasets(
  signal?: AbortSignal
): Promise<BasemapDatasetItem[]> {
  const { data } = await api.get<BasemapDatasetItem[]>('/basemap/datasets/', { signal });
  return data;
}

export async function fetchBasemapDatasetDetail(
  layerKey: BasemapLayerKey,
  signal?: AbortSignal
): Promise<BasemapDatasetDetail> {
  const { data } = await api.get<BasemapDatasetDetail>(`/basemap/datasets/${layerKey}/`, {
    signal,
  });
  return data;
}

export async function fetchBasemapDatasetFeatures(
  layerKey: BasemapLayerKey,
  params: { bbox?: string; zoom?: number; limit?: number },
  signal?: AbortSignal
): Promise<BasemapDatasetFeaturesResponse> {
  const { data } = await api.get<BasemapDatasetFeaturesResponse>(
    `/basemap/datasets/${layerKey}/features/`,
    { params, signal }
  );
  return data;
}

export async function inspectBasemapUpload(
  layerKey: BasemapLayerKey,
  formData: FormData,
  signal?: AbortSignal
): Promise<BasemapInspectResponse> {
  const { data } = await api.post<BasemapInspectResponse>(
    `/basemap/datasets/${layerKey}/inspect/`,
    formData,
    {
      headers: { 'Content-Type': 'multipart/form-data' },
      signal,
    }
  );
  return data;
}

export async function importBasemapUpload(
  layerKey: BasemapLayerKey,
  formData: FormData
): Promise<BasemapImportResponse> {
  const { data } = await api.post<BasemapImportResponse>(
    `/basemap/datasets/${layerKey}/import/`,
    formData,
    {
      headers: { 'Content-Type': 'multipart/form-data' },
    }
  );
  return data;
}
