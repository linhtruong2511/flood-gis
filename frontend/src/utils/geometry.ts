import type { Geometry } from 'geojson';
import type { LatLngPoint } from '../types/gis';

export type BoundaryScopeStatus = 'EMPTY' | 'INSIDE' | 'ENCROACHING' | 'OUTSIDE';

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

function isPointInRing(point: LatLngPoint, ring: number[][]): boolean {
  if (ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];

    const a: LatLngPoint = { lat: yi, lng: xi };
    const b: LatLngPoint = { lat: yj, lng: xj };
    if (orientation(a, b, point) === 0 && onSegment(a, b, point)) {
      return true;
    }

    const intersect =
      yi > point.lat !== yj > point.lat &&
      point.lng < ((xj - xi) * (point.lat - yi)) / (yj - yi) + xi;
    if (intersect) {
      inside = !inside;
    }
  }
  return inside;
}

function isPointInPolygonCoords(point: LatLngPoint, rings: number[][][]): boolean {
  if (!rings.length || !isPointInRing(point, rings[0])) return false;
  for (let i = 1; i < rings.length; i += 1) {
    if (isPointInRing(point, rings[i])) {
      return false;
    }
  }
  return true;
}

/**
 * Kiểm tra một điểm tọa độ có nằm trong Polygon / MultiPolygon GeoJSON hay không.
 */
export function isPointInGeoJsonGeometry(
  point: LatLngPoint,
  geom: Geometry | null | undefined
): boolean {
  if (!geom) return false;
  if (geom.type === 'Polygon') {
    return isPointInPolygonCoords(point, geom.coordinates);
  }
  if (geom.type === 'MultiPolygon') {
    return geom.coordinates.some((polyCoords) => isPointInPolygonCoords(point, polyCoords));
  }
  return false;
}

function isPointInAnyGeometry(point: LatLngPoint, geometries: Geometry[]): boolean {
  return geometries.some((geom) => isPointInGeoJsonGeometry(point, geom));
}

function segmentIntersectionParam(
  a: LatLngPoint,
  b: LatLngPoint,
  c: LatLngPoint,
  d: LatLngPoint
): number | null {
  const dx1 = b.lng - a.lng;
  const dy1 = b.lat - a.lat;
  const dx2 = d.lng - c.lng;
  const dy2 = d.lat - c.lat;
  const denom = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(denom) <= 1e-12) return null;

  const t = ((c.lng - a.lng) * dy2 - (c.lat - a.lat) * dx2) / denom;
  const u = ((c.lng - a.lng) * dy1 - (c.lat - a.lat) * dx1) / denom;
  if (t >= -1e-9 && t <= 1 + 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) {
    return Math.min(1, Math.max(0, t));
  }
  return null;
}

interface Bbox2D {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

function bboxesOverlap(a: Bbox2D, b: Bbox2D): boolean {
  return (
    a.minLng <= b.maxLng &&
    a.maxLng >= b.minLng &&
    a.minLat <= b.maxLat &&
    a.maxLat >= b.minLat
  );
}

interface IndexedRing {
  points: LatLngPoint[];
  bbox: Bbox2D;
}

function buildRingIndex(geometries: Geometry[]): {
  rings: IndexedRing[];
  samplePoints: LatLngPoint[];
} {
  const rings: IndexedRing[] = [];
  const samplePoints: LatLngPoint[] = [];

  const pushRings = (polyCoords: number[][][]) => {
    polyCoords.forEach((rawRing, ringIdx) => {
      if (rawRing.length < 3) return;
      const points: LatLngPoint[] = [];
      let minLat = Infinity;
      let maxLat = -Infinity;
      let minLng = Infinity;
      let maxLng = -Infinity;
      for (const [lng, lat] of rawRing) {
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
        points.push({ lat, lng });
      }
      rings.push({
        points,
        bbox: { minLat, maxLat, minLng, maxLng },
      });
      if (ringIdx === 0 && points.length > 0) {
        samplePoints.push(points[0]);
      }
    });
  };

  for (const geom of geometries) {
    if (geom.type === 'Polygon') {
      pushRings(geom.coordinates);
    } else if (geom.type === 'MultiPolygon') {
      geom.coordinates.forEach((poly) => pushRings(poly));
    }
  }

  return { rings, samplePoints };
}

/**
 * Tạo danh sách đỉnh xấp xỉ hình tròn trên bề mặt WGS84 từ tâm và bán kính (mét).
 */
export function buildCirclePolygonVertices(
  center: LatLngPoint,
  radiusMeters: number,
  steps = 32
): LatLngPoint[] {
  if (!Number.isFinite(radiusMeters) || radiusMeters <= 0) return [];
  const dLat = radiusMeters / 111320;
  const cosLat = Math.max(0.1, Math.cos((center.lat * Math.PI) / 180));
  const dLng = radiusMeters / (111320 * cosLat);
  const vertices: LatLngPoint[] = [];
  for (let i = 0; i < steps; i += 1) {
    const angle = (2 * Math.PI * i) / steps;
    vertices.push({
      lat: center.lat + dLat * Math.sin(angle),
      lng: center.lng + dLng * Math.cos(angle),
    });
  }
  return vertices;
}

/**
 * Đánh giá tương quan không gian của vùng ngập đang vẽ so với danh sách ranh giới được phân công.
 */
export function evaluatePolygonAgainstBoundaries(
  vertices: LatLngPoint[],
  isClosed: boolean,
  boundaryGeometries: Geometry[]
): BoundaryScopeStatus {
  if (vertices.length === 0 || boundaryGeometries.length === 0) {
    return 'EMPTY';
  }

  if (vertices.length === 1) {
    return isPointInAnyGeometry(vertices[0], boundaryGeometries) ? 'INSIDE' : 'OUTSIDE';
  }

  const { rings, samplePoints } = buildRingIndex(boundaryGeometries);
  const segCount = isClosed && vertices.length >= 3 ? vertices.length : vertices.length - 1;

  let hasInsidePart = false;
  let hasOutsidePart = false;

  for (let i = 0; i < segCount; i += 1) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    const segBbox: Bbox2D = {
      minLat: Math.min(a.lat, b.lat),
      maxLat: Math.max(a.lat, b.lat),
      minLng: Math.min(a.lng, b.lng),
      maxLng: Math.max(a.lng, b.lng),
    };

    const ts: number[] = [0, 1];
    for (const ring of rings) {
      if (!bboxesOverlap(segBbox, ring.bbox)) continue;
      const pts = ring.points;
      for (let k = 0; k < pts.length; k += 1) {
        const nextPt = pts[(k + 1) % pts.length];
        const t = segmentIntersectionParam(a, b, pts[k], nextPt);
        if (t !== null && t > 1e-6 && t < 1 - 1e-6) {
          ts.push(t);
        }
      }
    }

    ts.sort((x, y) => x - y);
    for (let k = 0; k < ts.length - 1; k += 1) {
      if (ts[k + 1] - ts[k] <= 1e-6) continue;
      const midT = (ts[k] + ts[k + 1]) / 2;
      const midPoint: LatLngPoint = {
        lat: a.lat + (b.lat - a.lat) * midT,
        lng: a.lng + (b.lng - a.lng) * midT,
      };
      if (isPointInAnyGeometry(midPoint, boundaryGeometries)) {
        hasInsidePart = true;
      } else {
        hasOutsidePart = true;
      }
      if (hasInsidePart && hasOutsidePart) {
        return 'ENCROACHING';
      }
    }
  }

  if (hasInsidePart && !hasOutsidePart) {
    return 'INSIDE';
  }

  if (!hasInsidePart && isClosed && vertices.length >= 3) {
    const drawnRing = vertices.map((v) => [v.lng, v.lat]);
    if (samplePoints.some((pt) => isPointInRing(pt, drawnRing))) {
      return 'ENCROACHING';
    }
  }

  return 'OUTSIDE';
}

/**
 * Tạo mảng các vòng tọa độ [lat, lng] cho lớp mặt nạ làm mờ khu vực ngoài phạm vi được phân công
 * (kết hợp `fillRule: 'evenodd'` của Leaflet).
 */
export function buildOutsideMaskPositions(geometries: Geometry[]): [number, number][][] {
  if (geometries.length === 0) return [];
  const worldRing: [number, number][] = [
    [-90, -180],
    [-90, 180],
    [90, 180],
    [90, -180],
  ];
  const rings: [number, number][][] = [worldRing];

  const appendPolyRings = (polyCoords: number[][][]) => {
    for (const ring of polyCoords) {
      if (ring.length < 3) continue;
      rings.push(ring.map(([lng, lat]) => [lat, lng]));
    }
  };

  for (const geom of geometries) {
    if (geom.type === 'Polygon') {
      appendPolyRings(geom.coordinates);
    } else if (geom.type === 'MultiPolygon') {
      geom.coordinates.forEach((poly) => appendPolyRings(poly));
    }
  }

  return rings.length > 1 ? rings : [];
}
