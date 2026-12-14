import type { Geometry } from 'geojson';
import L from 'leaflet';

/**
 * Phóng/căn khung nhìn bản đồ Leaflet vừa với một đối tượng GeoJSON bất kỳ.
 */
export function fitMapToGeoJson(
  map: L.Map,
  geoJson: GeoJSON.GeoJsonObject,
  options: L.FitBoundsOptions = { padding: [32, 32], maxZoom: 16 }
): void {
  try {
    const bounds = L.geoJSON(geoJson).getBounds();
    if (bounds.isValid()) {
      map.fitBounds(bounds, options);
    }
  } catch {
    // Bỏ qua nếu geometry không hợp lệ
  }
}

/**
 * Phóng/căn khung nhìn bản đồ tới một Geometry tác động (Point dùng setView, Line/Polygon dùng fitBounds).
 */
export function fitMapToImpactGeometry(map: L.Map, geometry: Geometry): void {
  try {
    if (geometry.type === 'Point') {
      const [lng, lat] = geometry.coordinates;
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        map.setView([lat, lng], Math.max(map.getZoom(), 17), { animate: true });
      }
      return;
    }
    const bounds = L.geoJSON(geometry).getBounds();
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [48, 48], maxZoom: 18 });
    }
  } catch {
    // Bỏ qua nếu geometry không hợp lệ
  }
}

/**
 * Phóng/căn khung nhìn bản đồ Leaflet tới một bounding box [minLng, minLat, maxLng, maxLat].
 */
export function fitMapToBbox(
  map: L.Map,
  bbox: [number, number, number, number],
  options: L.FitBoundsOptions = { padding: [36, 36], maxZoom: 16 }
): void {
  const [minLng, minLat, maxLng, maxLat] = bbox;
  if (
    !Number.isFinite(minLng) ||
    !Number.isFinite(minLat) ||
    !Number.isFinite(maxLng) ||
    !Number.isFinite(maxLat)
  ) {
    return;
  }
  const bounds = L.latLngBounds(
    [minLat, minLng],
    [maxLat, maxLng]
  );
  if (bounds.isValid()) {
    map.fitBounds(bounds, options);
  }
}

/**
 * Thêm một dòng th/td an toàn (dùng textContent) vào tbody của bảng popup Leaflet.
 */
export function appendPopupRow(
  tbody: HTMLTableSectionElement,
  label: string,
  valueNode: string | HTMLElement
): void {
  const row = document.createElement('tr');
  const th = document.createElement('th');
  th.textContent = label;
  const td = document.createElement('td');

  if (typeof valueNode === 'string') {
    td.textContent = valueNode;
  } else {
    td.appendChild(valueNode);
  }

  row.appendChild(th);
  row.appendChild(td);
  tbody.appendChild(row);
}

/**
 * Tạo phần tử DOM popup chuẩn gồm tiêu đề và bảng thông số key-value cho đối tượng GIS.
 */
export function buildImpactPopupElement(
  titleText: string,
  rows: Array<[string, string]>
): HTMLElement {
  const container = document.createElement('div');
  container.className = 'gis-popup flood-impact-popup';

  const title = document.createElement('div');
  title.className = 'gis-popup-title';
  title.textContent = titleText;
  container.appendChild(title);

  const table = document.createElement('table');
  table.className = 'gis-popup-table';
  const tbody = document.createElement('tbody');

  for (const [label, value] of rows) {
    appendPopupRow(tbody, label, value);
  }

  table.appendChild(tbody);
  container.appendChild(table);
  return container;
}
