import type {
  BottomPanelTabKey,
  EventListSortBy,
  ExportScopeOption,
  FloodSearchFormState,
  FloodSearchSortBy,
  FloodZoneImpact,
  FloodZoneSearchPayload,
  SidebarPanelTab,
  SortDirection,
  ZoneDetailExportScope,
} from '../types/gis';

const PENDING_EXPORT_SESSION_KEY = 'flood_pending_export_v1';

export interface PendingExportSnapshot {
  source: 'search' | 'zone_detail' | 'affected_area';
  sidebarTab: SidebarPanelTab;
  eventSortBy: EventListSortBy;
  selectedEventId: number | null;
  selectedStandalone: boolean;
  searchForm: FloodSearchFormState;
  bottomPanelSource: 'event' | 'search';
  bottomPanelTab: BottomPanelTabKey;
  sortBy: FloodSearchSortBy;
  sortDir: SortDirection;
  lastQueryPayload: FloodZoneSearchPayload | null;
  detailZoneId: number | null;
  detailZoneCode?: string;
  zoneWorkflowMode: 'detail' | 'affected' | 'history';
  affectedBufferM?: number;
  selectedScope?: ZoneDetailExportScope;
  createdAt: number;
}

/**
 * Tách tên file từ header Content-Disposition của server.
 */
export function parseContentDispositionFilename(
  headerValue: string | undefined,
  fallback: string
): string {
  if (!headerValue) return fallback;
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(headerValue);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim());
    } catch {
      return utf8Match[1].trim();
    }
  }
  const plainMatch = /filename="?([^";]+)"?/i.exec(headerValue);
  if (plainMatch?.[1]) {
    return plainMatch[1].trim();
  }
  return fallback;
}

/**
 * Kích hoạt trình duyệt tải file Blob về máy.
 */
export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

export function savePendingExportSnapshot(snapshot: PendingExportSnapshot): void {
  try {
    sessionStorage.setItem(PENDING_EXPORT_SESSION_KEY, JSON.stringify(snapshot));
  } catch {
    // Bỏ qua nếu sessionStorage bị vô hiệu hóa
  }
}

export function consumePendingExportSnapshot(): PendingExportSnapshot | null {
  try {
    const raw = sessionStorage.getItem(PENDING_EXPORT_SESSION_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(PENDING_EXPORT_SESSION_KEY);
    const parsed = JSON.parse(raw) as PendingExportSnapshot;
    if (!parsed || typeof parsed !== 'object') return null;
    // Bỏ qua snapshot quá cũ (> 30 phút)
    if (Date.now() - parsed.createdAt > 30 * 60 * 1000) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingExportSnapshot(): void {
  try {
    sessionStorage.removeItem(PENDING_EXPORT_SESSION_KEY);
  } catch {
    // Bỏ qua
  }
}

export function buildZoneDetailExportScopes(options: {
  impact: FloodZoneImpact | null;
  bufferM?: number;
  includeNearby?: boolean;
}): ExportScopeOption[] {
  const { impact, bufferM = 0, includeNearby = false } = options;
  const adminCount = impact?.affected_admin_units?.length ?? 0;
  const roadsCount = impact?.affected_roads?.length ?? 0;
  const buildingsCount = impact?.affected_buildings?.length ?? 0;
  const poisCount = impact?.affected_pois?.length ?? 0;
  const nearbyCount =
    (impact?.nearby_buildings?.length ?? 0) + (impact?.nearby_pois?.length ?? 0);

  const byFclass = impact?.summary.by_fclass;
  const fclassCount = byFclass
    ? Object.keys(byFclass.roads).length +
      Object.keys(byFclass.buildings).length +
      Object.keys(byFclass.pois).length
    : 0;

  const scopes: ExportScopeOption[] = [
    {
      value: 'all',
      label: 'Toàn bộ thông tin vùng ngập & tác động',
      description:
        'Bao gồm vùng ngập, đơn vị hành chính, đường, công trình và địa điểm tiện ích bị ngập (Shapefile tách nhiều lớp trong .zip; CSV xuất bảng tổng hợp).',
      spatial: true,
    },
    {
      value: 'zone',
      label: 'Chỉ thông tin vùng ngập',
      description: 'Xuất ranh giới và các thuộc tính chi tiết của vùng ngập hiện tại.',
      spatial: true,
    },
    {
      value: 'admin_units',
      label: 'Đơn vị hành chính bị ngập',
      description: 'Danh sách xã/phường giao cắt kèm phần diện tích và tỷ lệ ngập.',
      spatial: true,
      count: impact ? adminCount : undefined,
    },
    {
      value: 'roads',
      label: 'Đường giao thông bị ngập',
      description: 'Các đoạn đường bị ngập kèm chiều dài và cảnh báo tầng trên cao.',
      spatial: true,
      count: impact ? roadsCount : undefined,
    },
    {
      value: 'buildings',
      label: 'Công trình bị ngập',
      description: 'Các công trình bị ngập kèm diện tích phần ngập.',
      spatial: true,
      count: impact ? buildingsCount : undefined,
    },
    {
      value: 'pois',
      label: 'Địa điểm tiện ích bị ngập',
      description: 'Các điểm và vùng tiện ích/hạ tầng nằm trong vùng ngập.',
      spatial: true,
      count: impact ? poisCount : undefined,
    },
  ];

  if (includeNearby) {
    scopes.push({
      value: 'nearby',
      label:
        bufferM > 0
          ? `Đối tượng lân cận (vùng đệm ${bufferM.toLocaleString('vi-VN')} m)`
          : 'Đối tượng lân cận',
      description:
        bufferM > 0
          ? 'Công trình và địa điểm nằm ngoài vùng ngập nhưng trong khoảng lân cận đã xác định.'
          : 'Cần nhập khoảng lân cận > 0 m và bấm Xác định trước khi xuất.',
      spatial: true,
      count: impact ? (bufferM > 0 ? nearbyCount : 0) : undefined,
    });
  }

  scopes.push({
    value: 'summary_by_fclass',
    label: 'Bảng thống kê theo loại hình',
    description: 'Bảng tổng hợp số lượng và chiều dài/diện tích theo từng loại hạ tầng (chỉ CSV).',
    spatial: false,
    count: impact ? fclassCount : undefined,
  });

  return scopes;
}

