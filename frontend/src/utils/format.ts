import type { AffectedRoad } from '../types/gis';
import {
  lookupFclassVietnamese,
  resolveBuildingClassKey,
  type FclassCategory,
} from './fclass';

export type { FclassCategory };

/**
 * Định dạng số theo chuẩn vi-VN, trả về '—' nếu giá trị rỗng hoặc không hợp lệ.
 */
export function formatNumber(
  value: string | number | null | undefined,
  maxFractionDigits = 2
): string {
  if (value === null || value === undefined || value === '') return '—';
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) {
    return typeof value === 'string' ? value : '—';
  }
  return num.toLocaleString('vi-VN', { maximumFractionDigits: maxFractionDigits });
}

/**
 * Định dạng giá trị số kèm đơn vị đo (vd: ha, m², m, %).
 */
export function formatMetric(
  value: number | null | undefined,
  unit: string,
  maxFractionDigits = 2
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${formatNumber(value, maxFractionDigits)} ${unit}`;
}

/**
 * Định dạng diện tích tính bằng hecta (ha).
 */
export function formatAreaHa(areaHa: string | number | null | undefined): string {
  if (areaHa === null || areaHa === undefined || areaHa === '') {
    return '—';
  }
  const numeric = typeof areaHa === 'number' ? areaHa : Number(areaHa);
  if (Number.isFinite(numeric)) {
    return `${numeric.toLocaleString('vi-VN', { maximumFractionDigits: 2 })} ha`;
  }
  return typeof areaHa === 'string' ? `${areaHa} ha` : '—';
}

/**
 * Định dạng chuỗi thời gian ISO sang ngày giờ vi-VN.
 */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Chuyển chuỗi ISO sang giá trị `YYYY-MM-DDTHH:mm` theo múi giờ local cho input datetime-local.
 */
export function toLocalDateTimeInputValue(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

/**
 * Chuyển giá trị từ input datetime-local (`YYYY-MM-DDTHH:mm`) sang chuỗi ISO UTC.
 */
export function localDateTimeInputToIso(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toISOString();
}

/**
 * Định dạng tọa độ tâm GeoJSON [lng, lat] sang chuỗi "lat, lng".
 */
export function formatCenterPoint(coordinates: number[] | undefined): string {
  if (!coordinates || coordinates.length < 2) return '—';
  const [lng, lat] = coordinates;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return '—';
  return `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
}

/**
 * Định dạng chuỗi dân số tham khảo sang số nguyên vi-VN nếu hợp lệ.
 */
export function formatPopulation(value: string | null | undefined): string {
  if (!value || !value.trim()) return '—';
  const trimmed = value.trim();
  const parsed = Number(trimmed.replace(/,/g, ''));
  if (Number.isFinite(parsed) && /^\d+([.,]\d+)?$/.test(trimmed)) {
    return parsed.toLocaleString('vi-VN', { maximumFractionDigits: 0 });
  }
  return trimmed;
}

/**
 * Chuẩn hóa nhãn nguồn dữ liệu POI ('poins' | 'poins_a').
 */
export function formatPoiSource(source: unknown): string {
  if (source === 'poins') return 'Điểm (POI)';
  if (source === 'poins_a') return 'Vùng (POI)';
  return typeof source === 'string' && source ? source : '—';
}

/**
 * Ghép chuỗi thông tin bổ sung của tuyến đường (tốc độ, một chiều, cầu, hầm).
 */
export function formatRoadMeta(
  road: Pick<AffectedRoad, 'maxspeed' | 'oneway' | 'bridge' | 'tunnel'>
): string {
  return (
    [
      road.maxspeed ? `${road.maxspeed} km/h` : null,
      road.oneway === 'F' || road.oneway === 'T' ? 'Một chiều' : null,
      road.bridge === 'T' ? 'Cầu' : null,
      road.tunnel === 'T' ? 'Hầm' : null,
    ]
      .filter(Boolean)
      .join(' · ') || '—'
  );
}

export interface FormatFclassOptions {
  category?: FclassCategory;
  includeRaw?: boolean;
}

/**
 * Chuẩn hóa nhãn hiển thị tiếng Việt cho phân loại OSM (fclass hoặc building type).
 * Mặc định hiển thị dạng "Tiếng Việt (mã gốc)".
 */
export function formatFclassLabel(
  fclassKey: string | null | undefined,
  options: FormatFclassOptions = {}
): string {
  const raw = fclassKey?.trim();
  if (!raw) {
    return '—';
  }

  const normalized = raw.toLowerCase();
  const { category, includeRaw = true } = options;

  if (normalized === 'unknown') {
    return includeRaw ? 'Không rõ (unknown)' : 'Không rõ';
  }

  const viLabel = lookupFclassVietnamese(normalized, category);
  if (!viLabel) {
    return raw;
  }

  return includeRaw ? `${viLabel} (${normalized})` : viLabel;
}

/**
 * Chuẩn hóa nhãn hiển thị cho công trình: ưu tiên `type` chi tiết (nếu có và khác 'yes'),
 * fallback sang `fclass` với ngữ cảnh 'building'.
 */
export function formatBuildingClassLabel(
  fclass: string | null | undefined,
  buildingType?: string | null | undefined,
  options: Omit<FormatFclassOptions, 'category'> = {}
): string {
  const resolved = resolveBuildingClassKey(fclass, buildingType);
  return formatFclassLabel(resolved, { ...options, category: 'building' });
}

/**
 * Escape ký tự đặc biệt trước khi chèn vào chuỗi HTML.
 */
export function escapeHtml(value: unknown): string {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
