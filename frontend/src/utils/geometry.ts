import type { LatLngPoint } from '../types/gis';

function orientation(a: LatLngPoint, b: LatLngPoint, c: LatLngPoint): number {
  const val = (b.lng - a.lng) * (c.lat - a.lat) - (b.lat - a.lat) * (c.lng - a.lng);
  if (Math.abs(val) < 1e-12) return 0;
  return val > 0 ? 1 : 2;
}

function onSegment(a: LatLngPoint, b: LatLngPoint, p: LatLngPoint): boolean {
  return (
    p.lng <= Math.max(a.lng, b.lng) + 1e-12 &&
    p.lng >= Math.min(a.lng, b.lng) - 1e-12 &&
    p.lat <= Math.max(a.lat, b.lat) + 1e-12 &&
    p.lat >= Math.min(a.lat, b.lat) - 1e-12
  );
}

function segmentsIntersect(
  p1: LatLngPoint,
  q1: LatLngPoint,
  p2: LatLngPoint,
  q2: LatLngPoint
): boolean {
  const o1 = orientation(p1, q1, p2);
  const o2 = orientation(p1, q1, q2);
  const o3 = orientation(p2, q2, p1);
  const o4 = orientation(p2, q2, q1);

  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(p1, q1, p2)) return true;
  if (o2 === 0 && onSegment(p1, q1, q2)) return true;
  if (o3 === 0 && onSegment(p2, q2, p1)) return true;
  if (o4 === 0 && onSegment(p2, q2, q1)) return true;
  return false;
}

/**
 * Kiểm tra đa giác có cạnh tự cắt nhau hay không (luồng thay thế 3a của UC006).
 */
export function hasPolygonSelfIntersection(vertices: LatLngPoint[]): boolean {
  const n = vertices.length;
  if (n < 4) return false;

  for (let i = 0; i < n; i += 1) {
    const a1 = vertices[i];
    const a2 = vertices[(i + 1) % n];

    for (let j = i + 1; j < n; j += 1) {
      // Bỏ qua 2 cạnh kề nhau (chung đỉnh)
      if (j === i || j === (i + 1) % n || (i === 0 && j === n - 1)) {
        continue;
      }
      const b1 = vertices[j];
      const b2 = vertices[(j + 1) % n];
      if (segmentsIntersect(a1, a2, b1, b2)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Chuyển danh sách đỉnh [lat, lng] sang đối tượng GeoJSON Polygon khép kín [lng, lat].
 */
export function buildGeoJsonPolygonFromVertices(
  vertices: LatLngPoint[],
  closed = true
): GeoJSON.Polygon {
  const ring = vertices.map((v) => [v.lng, v.lat]);
  if (closed && ring.length >= 1) {
    ring.push([vertices[0].lng, vertices[0].lat]);
  }
  return {
    type: 'Polygon',
    coordinates: [ring],
  };
}

/**
 * Trích xuất danh sách đỉnh [lat, lng] của vòng ngoài đa giác từ Polygon hoặc MultiPolygon GeoJSON.
 */
export function extractExteriorVerticesFromGeoJson(
  geom: GeoJSON.Polygon | GeoJSON.MultiPolygon | null | undefined
): LatLngPoint[] {
  if (!geom) return [];
  const outerRing =
    geom.type === 'Polygon'
      ? geom.coordinates?.[0]
      : geom.type === 'MultiPolygon'
        ? geom.coordinates?.[0]?.[0]
        : null;
  if (!Array.isArray(outerRing) || outerRing.length < 3) return [];
  const limit =
    outerRing.length > 1 &&
    outerRing[0][0] === outerRing[outerRing.length - 1][0] &&
    outerRing[0][1] === outerRing[outerRing.length - 1][1]
      ? outerRing.length - 1
      : outerRing.length;
  return outerRing.slice(0, limit).map(([lng, lat]) => ({
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
  }));
}
