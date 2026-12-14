import api from './api';
import type {
  AuditLogListParams,
  AuditLogListResponse,
  FloodEvent,
  FloodEventWritePayload,
  FloodZoneCollection,
  FloodZoneDetail,
  FloodZoneDetailExportPayload,
  FloodZoneImpact,
  FloodZoneImpactOptions,
  FloodZoneSearchExportPayload,
  FloodZoneSearchPayload,
  FloodZoneSearchResponse,
} from '../types/gis';
import { parseContentDispositionFilename } from '../utils/export';

export type { FloodZoneImpactOptions };

/**
 * Tải danh sách đợt lũ đang hiển thị (VISIBLE).
 */
export async function fetchFloodEvents(signal?: AbortSignal): Promise<FloodEvent[]> {
  const { data } = await api.get<FloodEvent[]>('/flood/event/', { signal });
  return data;
}

/**
 * Tải toàn bộ danh sách đợt ngập (bao gồm đã ẩn) cho trang Quản lý đợt ngập (UC009).
 */
export async function fetchAdminFloodEvents(signal?: AbortSignal): Promise<FloodEvent[]> {
  const { data } = await api.get<FloodEvent[]>('/flood/event/', {
    params: { include_hidden: true },
    signal,
  });
  return data;
}

/**
 * Thêm mới đợt ngập (UC010).
 */
export async function createFloodEvent(payload: FloodEventWritePayload): Promise<FloodEvent> {
  const { data } = await api.post<FloodEvent>('/flood/event/', payload);
  return data;
}

/**
 * Cập nhật thông tin đợt ngập (UC011).
 */
export async function updateFloodEvent(
  eventId: number,
  payload: FloodEventWritePayload
): Promise<FloodEvent> {
  const { data } = await api.put<FloodEvent>(`/flood/event/${eventId}/`, payload);
  return data;
}

/**
 * Xóa đợt ngập chưa có vùng ngập (UC012).
 */
export async function deleteFloodEvent(eventId: number): Promise<{ detail?: string }> {
  const { data } = await api.delete<{ detail?: string }>(`/flood/event/${eventId}/`);
  return data;
}

/**
 * Ẩn đợt ngập đã có vùng ngập (UC012).
 */
export async function hideFloodEvent(eventId: number): Promise<FloodEvent> {
  const { data } = await api.post<FloodEvent>(`/flood/event/${eventId}/hide/`);
  return data;
}

/**
 * Hiện lại đợt ngập đã ẩn (UC012).
 */
export async function unhideFloodEvent(eventId: number): Promise<FloodEvent> {
  const { data } = await api.post<FloodEvent>(`/flood/event/${eventId}/unhide/`);
  return data;
}

/**
 * Tải danh sách nhật ký thao tác hệ thống (chỉ Admin).
 */
export async function fetchAuditLogs(
  params: AuditLogListParams,
  signal?: AbortSignal
): Promise<AuditLogListResponse> {
  const cleanParams: Record<string, string | number> = {};
  if (params.entity_type) cleanParams.entity_type = params.entity_type;
  if (params.action) cleanParams.action = params.action;
  if (params.q?.trim()) cleanParams.q = params.q.trim();
  if (params.date_from) cleanParams.date_from = params.date_from;
  if (params.date_to) cleanParams.date_to = params.date_to;
  if (params.page) cleanParams.page = params.page;
  if (params.page_size) cleanParams.page_size = params.page_size;

  const { data } = await api.get<AuditLogListResponse>('/flood/audit-logs/', {
    params: cleanParams,
    signal,
  });
  return data;
}

/**
 * Xuất file CSV nhật ký thao tác theo bộ lọc hiện tại (chỉ Admin).
 */
export async function exportAuditLogsCsv(
  params: Omit<AuditLogListParams, 'page' | 'page_size'>,
  signal?: AbortSignal
): Promise<ExportFileResult> {
  const cleanParams: Record<string, string> = {};
  if (params.entity_type) cleanParams.entity_type = params.entity_type;
  if (params.action) cleanParams.action = params.action;
  if (params.q?.trim()) cleanParams.q = params.q.trim();
  if (params.date_from) cleanParams.date_from = params.date_from;
  if (params.date_to) cleanParams.date_to = params.date_to;

  const response = await api.get<Blob>('/flood/audit-logs/export/', {
    params: cleanParams,
    responseType: 'blob',
    signal,
  });
  const contentDisposition = response.headers['content-disposition'] as string | undefined;
  return {
    blob: response.data,
    filename: parseContentDispositionFilename(contentDisposition, 'audit_logs.csv'),
  };
}

/**
 * Tải GeoJSON FeatureCollection các vùng lũ hợp lệ, có thể lọc theo đợt lũ hoặc vùng độc lập.
 */
export async function fetchFloodZones(
  floodEventId?: number | null,
  signal?: AbortSignal,
  standaloneOnly?: boolean
): Promise<FloodZoneCollection> {
  const params: Record<string, number | boolean> = {};
  if (floodEventId !== undefined && floodEventId !== null) {
    params.flood_event = floodEventId;
  }
  if (standaloneOnly) {
    params.standalone = true;
  }
  const { data } = await api.get<FloodZoneCollection>('/flood/zone/', {
    params,
    signal,
  });
  return data;
}

/**
 * Tra cứu vùng ngập đa tiêu chí kết hợp không gian và thuộc tính (UC006).
 */
export async function searchFloodZones(
  payload: FloodZoneSearchPayload,
  signal?: AbortSignal
): Promise<FloodZoneSearchResponse> {
  const { data } = await api.post<FloodZoneSearchResponse>('/flood/zone/search/', payload, {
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

export interface ExportFileResult {
  blob: Blob;
  filename: string;
}

const EXPORT_FALLBACK_EXTENSIONS: Record<string, string> = {
  geojson: 'geojson',
  shapefile: 'zip',
  kml: 'kml',
  csv: 'csv',
};

/**
 * Xuất file kết quả tra cứu / danh sách vùng ngập theo UC007.
 */
export async function exportSearchResults(
  payload: FloodZoneSearchExportPayload,
  signal?: AbortSignal
): Promise<ExportFileResult> {
  const response = await api.post<Blob>('/flood/zone/export/', payload, {
    responseType: 'blob',
    signal,
  });
  const ext = EXPORT_FALLBACK_EXTENSIONS[payload.format] || 'dat';
  const fallback = `flood_export_${payload.target}.${ext}`;
  const contentDisposition = response.headers['content-disposition'] as string | undefined;
  return {
    blob: response.data,
    filename: parseContentDispositionFilename(contentDisposition, fallback),
  };
}

/**
 * Xuất file chi tiết & tác động của 1 vùng ngập theo UC007.
 */
export async function exportFloodZoneDetail(
  zoneId: number,
  payload: FloodZoneDetailExportPayload,
  signal?: AbortSignal
): Promise<ExportFileResult> {
  const response = await api.post<Blob>(`/flood/zone/${zoneId}/export/`, payload, {
    responseType: 'blob',
    signal,
  });
  const ext = EXPORT_FALLBACK_EXTENSIONS[payload.format] || 'dat';
  const fallback = `flood_zone_${zoneId}_${payload.scope}.${ext}`;
  const contentDisposition = response.headers['content-disposition'] as string | undefined;
  return {
    blob: response.data,
    filename: parseContentDispositionFilename(contentDisposition, fallback),
  };
}
