import api from './api';
import type {
  AuditLogListParams,
  AuditLogListResponse,
  FinalizedReportDetailItem,
  FinalizedReportFinalizeResponse,
  FinalizedReportListParams,
  FinalizedReportListResponse,
  FloodEvent,
  FloodEventWritePayload,
  FloodNotificationItem,
  FloodNotificationListResponse,
  FloodReportPreviewResponse,
  FloodReportRequestPayload,
  FloodZoneCollection,
  FloodZoneDetail,
  FloodZoneDetailExportPayload,
  FloodZoneHistoryResponse,
  FloodZoneImpact,
  FloodZoneImpactOptions,
  FloodZoneManageListResponse,
  FloodZonePhotoUploadResult,
  FloodZoneSearchExportPayload,
  FloodZoneSearchPayload,
  FloodZoneSearchResponse,
  FloodZoneWritePayload,
  FloodZoneWriteResponse,
  ReportDocumentEditorResponse,
  ReportDocumentSavePayload,
  ReportDocumentSaveResponse,
  ReportExportWordPayload,
  ReportMapRenderPayload,
  ReportMapRenderResponse,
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
  signal?: AbortSignal,
  includeCancelled = false
): Promise<FloodZoneDetail> {
  const params = includeCancelled ? { include_cancelled: true } : undefined;
  const { data } = await api.get<FloodZoneDetail>(`/flood/zone/${zoneId}/`, {
    params,
    signal,
  });
  return data;
}

/**
 * Tải lịch sử các phiên bản ranh giới của một vùng ngập theo thời gian.
 */
export async function fetchFloodZoneHistory(
  zoneId: number,
  signal?: AbortSignal
): Promise<FloodZoneHistoryResponse> {
  const { data } = await api.get<FloodZoneHistoryResponse>(`/flood/zone/${zoneId}/history/`, {
    signal,
  });
  return data;
}

/**
 * Thêm mới vùng ngập (FR-02).
 */
export async function createFloodZone(
  payload: FloodZoneWritePayload
): Promise<FloodZoneWriteResponse> {
  const { data } = await api.post<FloodZoneWriteResponse>('/flood/zone/', payload);
  return data;
}

/**
 * Cập nhật thông tin & ranh giới vùng ngập (FR-02).
 */
export async function updateFloodZone(
  zoneId: number,
  payload: FloodZoneWritePayload
): Promise<FloodZoneWriteResponse> {
  const { data } = await api.put<FloodZoneWriteResponse>(`/flood/zone/${zoneId}/`, payload);
  return data;
}

/**
 * Hủy mềm vùng ngập (BR-08).
 */
export async function cancelFloodZone(
  zoneId: number
): Promise<{ detail: string; zone: FloodZoneDetail }> {
  const { data } = await api.post<{ detail: string; zone: FloodZoneDetail }>(
    `/flood/zone/${zoneId}/cancel/`
  );
  return data;
}

/**
 * Khôi phục vùng ngập đã hủy (chỉ Admin theo BR-08).
 */
export async function restoreFloodZone(
  zoneId: number
): Promise<{ detail: string; zone: FloodZoneDetail }> {
  const { data } = await api.post<{ detail: string; zone: FloodZoneDetail }>(
    `/flood/zone/${zoneId}/restore/`
  );
  return data;
}

/**
 * Upload ảnh hiện trường cho vùng ngập (FR-02).
 */
export async function uploadFloodZonePhoto(file: File): Promise<FloodZonePhotoUploadResult> {
  const formData = new FormData();
  formData.append('file', file);
  const { data } = await api.post<FloodZonePhotoUploadResult>(
    '/flood/zone/upload-photo/',
    formData,
    { headers: { 'Content-Type': 'multipart/form-data' } }
  );
  return data;
}

/**
 * Danh sách quản lý vùng ngập (bao gồm cả vùng đã hủy).
 */
export async function fetchManageFloodZones(
  params: {
    q?: string;
    status?: string;
    severity?: string;
    flood_event?: number | string;
    page?: number;
    page_size?: number;
  },
  signal?: AbortSignal
): Promise<FloodZoneManageListResponse> {
  const cleanParams: Record<string, string | number> = {};
  if (params.q?.trim()) cleanParams.q = params.q.trim();
  if (params.status && params.status !== 'ALL') cleanParams.status = params.status;
  if (params.severity) cleanParams.severity = params.severity;
  if (params.flood_event) cleanParams.flood_event = params.flood_event;
  if (params.page) cleanParams.page = params.page;
  if (params.page_size) cleanParams.page_size = params.page_size;
  const { data } = await api.get<FloodZoneManageListResponse>('/flood/zone/manage-list/', {
    params: cleanParams,
    signal,
  });
  return data;
}

/**
 * Danh sách thông báo lấn đơn vị hành chính (BR-10, UC025).
 */
export async function fetchNotifications(
  params?: { unread_only?: boolean; page?: number; page_size?: number },
  signal?: AbortSignal
): Promise<FloodNotificationListResponse> {
  const cleanParams: Record<string, string | number | boolean> = {};
  if (params?.unread_only) cleanParams.unread_only = true;
  if (params?.page) cleanParams.page = params.page;
  if (params?.page_size) cleanParams.page_size = params.page_size;
  const { data } = await api.get<FloodNotificationListResponse>('/flood/notifications/', {
    params: cleanParams,
    signal,
  });
  return data;
}

/**
 * Đánh dấu 1 thông báo đã đọc (UC025).
 */
export async function markNotificationRead(
  notificationId: number
): Promise<FloodNotificationItem> {
  const { data } = await api.post<FloodNotificationItem>(
    `/flood/notifications/${notificationId}/read/`
  );
  return data;
}

/**
 * Đánh dấu tất cả thông báo đã đọc (UC025).
 */
export async function markAllNotificationsRead(): Promise<{ marked_count: number }> {
  const { data } = await api.post<{ marked_count: number }>('/flood/notifications/read-all/');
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

/**
 * Tính toán xem trước báo cáo thống kê thiệt hại (UC008, không lưu DB).
 */
export async function previewFloodReport(
  payload: FloodReportRequestPayload,
  signal?: AbortSignal
): Promise<FloodReportPreviewResponse> {
  const { data } = await api.post<FloodReportPreviewResponse>('/flood/reports/preview/', payload, {
    signal,
  });
  return data;
}

/**
 * Chốt báo cáo thành phiên bản bất biến và ghi nhật ký (BR-11, UC008 bước 5).
 */
export async function finalizeFloodReport(
  payload: FloodReportRequestPayload
): Promise<FinalizedReportFinalizeResponse> {
  const { data } = await api.post<FinalizedReportFinalizeResponse>(
    '/flood/reports/finalize/',
    payload
  );
  return data;
}

/**
 * Xuất CSV bảng thống kê báo cáo đang xem (UC008 Luồng 4a -> UC007).
 */
export async function exportLiveFloodReport(
  payload: FloodReportRequestPayload,
  signal?: AbortSignal
): Promise<ExportFileResult> {
  const response = await api.post<Blob>(
    '/flood/reports/export/',
    { ...payload, format: 'csv' },
    { responseType: 'blob', signal }
  );
  const contentDisposition = response.headers['content-disposition'] as string | undefined;
  return {
    blob: response.data,
    filename: parseContentDispositionFilename(
      contentDisposition,
      `flood_report_${payload.report_type.toLowerCase()}.csv`
    ),
  };
}

/**
 * Lấy danh sách phiên bản báo cáo đã chốt (UC008 Luồng 1a).
 */
export async function fetchFinalizedReports(
  params: FinalizedReportListParams,
  signal?: AbortSignal
): Promise<FinalizedReportListResponse> {
  const cleanParams: Record<string, string | number> = {};
  if (params.report_type) cleanParams.report_type = params.report_type;
  if (params.parameters_hash) cleanParams.parameters_hash = params.parameters_hash;
  if (params.q?.trim()) cleanParams.q = params.q.trim();
  if (params.date_from) cleanParams.date_from = params.date_from;
  if (params.date_to) cleanParams.date_to = params.date_to;
  if (params.page) cleanParams.page = params.page;
  if (params.page_size) cleanParams.page_size = params.page_size;

  const { data } = await api.get<FinalizedReportListResponse>('/flood/reports/finalized/', {
    params: cleanParams,
    signal,
  });
  return data;
}

/**
 * Xem lại chi tiết một phiên bản báo cáo đã chốt (không tính lại, BR-11).
 */
export async function fetchFinalizedReportDetail(
  reportId: number,
  signal?: AbortSignal
): Promise<FinalizedReportDetailItem> {
  const { data } = await api.get<FinalizedReportDetailItem>(
    `/flood/reports/finalized/${reportId}/`,
    { signal }
  );
  return data;
}

/**
 * Xuất CSV từ đúng snapshot của một phiên bản báo cáo đã chốt (UC007, BR-11).
 */
export async function exportFinalizedReportCsv(
  reportId: number,
  signal?: AbortSignal
): Promise<ExportFileResult> {
  const response = await api.post<Blob>(
    `/flood/reports/finalized/${reportId}/export/`,
    { format: 'csv' },
    { responseType: 'blob', signal }
  );
  const contentDisposition = response.headers['content-disposition'] as string | undefined;
  return {
    blob: response.data,
    filename: parseContentDispositionFilename(
      contentDisposition,
      `finalized_report_${reportId}.csv`
    ),
  };
}

/**
 * Tải dữ liệu trình soạn thảo văn bản hành chính của phiên bản báo cáo đã chốt.
 */
export async function fetchFinalizedReportDocumentEditor(
  reportId: number,
  signal?: AbortSignal
): Promise<ReportDocumentEditorResponse> {
  const { data } = await api.get<ReportDocumentEditorResponse>(
    `/flood/reports/finalized/${reportId}/document-editor/`,
    { signal }
  );
  return data;
}

/**
 * Lưu nháp văn bản hành chính và tùy chọn ghi nhớ thông tin đơn vị/người ký.
 */
export async function saveFinalizedReportDocumentEditor(
  reportId: number,
  payload: ReportDocumentSavePayload
): Promise<ReportDocumentSaveResponse> {
  const { data } = await api.put<ReportDocumentSaveResponse>(
    `/flood/reports/finalized/${reportId}/document-editor/`,
    payload
  );
  return data;
}

/**
 * Kết xuất ảnh bản đồ hiện trạng vùng ngập (PNG 300 DPI) cho báo cáo đã chốt.
 */
export async function renderFinalizedReportMap(
  reportId: number,
  payload: ReportMapRenderPayload,
  signal?: AbortSignal
): Promise<ReportMapRenderResponse> {
  const { data } = await api.post<ReportMapRenderResponse>(
    `/flood/reports/finalized/${reportId}/render-map/`,
    payload,
    { signal }
  );
  return data;
}

/**
 * Xuất file Word (.docx) chuẩn Nghị định 30/2020/NĐ-CP từ phiên bản báo cáo đã chốt.
 */
export async function exportFinalizedReportWord(
  reportId: number,
  payload: ReportExportWordPayload,
  signal?: AbortSignal
): Promise<ExportFileResult> {
  const response = await api.post<Blob>(
    `/flood/reports/finalized/${reportId}/export-word/`,
    payload,
    { responseType: 'blob', signal }
  );
  const contentDisposition = response.headers['content-disposition'] as string | undefined;
  return {
    blob: response.data,
    filename: parseContentDispositionFilename(
      contentDisposition,
      `bao_cao_${reportId}.docx`
    ),
  };
}

