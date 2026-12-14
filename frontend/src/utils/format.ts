import type { AffectedRoad } from '../types/gis';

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

/**
 * Chuẩn hóa nhãn hiển thị cho phân loại OSM (fclass).
 */
export function formatFclassLabel(fclassKey: string): string {
  if (!fclassKey || fclassKey === 'unknown') {
    return 'Không rõ (unknown)';
  }
  return fclassKey;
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
