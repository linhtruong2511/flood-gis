from datetime import datetime
import json
from typing import Any

from django.contrib.gis.geos import GEOSException, GEOSGeometry, MultiPolygon, Point  # type: ignore
from django.core.paginator import Paginator
from django.db import connection
from django.db.models import Case, F, IntegerField, Q, Value, When
from rest_framework.exceptions import ValidationError

from basemap.models import AdministrativeBoundary
from core.utils import (
    parse_datetime_bound,
    parse_optional_float,
    parse_optional_int,
)
from .models import FloodEvent, FloodZone
from .serializers import FloodZoneListGeoSerializer
from .services import MAX_BUFFER_M

DEFAULT_SEARCH_RADIUS_M = 500.0
DEFAULT_PAGE_SIZE = 20
MAX_PAGE_SIZE = 100

VALID_SEVERITIES = {choice for choice, _ in FloodZone.SeverityLevel.choices}
VALID_STATUSES = {"ALL", "ACTIVE", "RECEDED"}
VALID_SPATIAL_MODES = {"NONE", "POLYGON", "POINT_RADIUS"}
VALID_SORT_FIELDS = {
    "started_at",
    "area_ha",
    "max_depth_cm",
    "code",
    "severity_level",
}


def _validate_and_build_polygon(raw_polygon: Any) -> GEOSGeometry:
    """Kiểm tra đa giác GeoJSON: tối thiểu 3 đỉnh, khép kín, không tự cắt."""
    if raw_polygon is None:
        raise ValidationError({"polygon": "Vui lòng vẽ một vùng đa giác trên bản đồ."})

    geom_dict = raw_polygon
    if isinstance(raw_polygon, dict) and raw_polygon.get("type") == "Feature":
        geom_dict = raw_polygon.get("geometry")

    if not isinstance(geom_dict, dict) or geom_dict.get("type") != "Polygon":
        raise ValidationError(
            {"polygon": "Vùng vẽ phải là một Polygon GeoJSON hợp lệ."}
        )

    coords = geom_dict.get("coordinates")
    if not isinstance(coords, list) or not coords or not isinstance(coords[0], list):
        raise ValidationError({"polygon": "Vùng vẽ không hợp lệ. Vui lòng vẽ lại."})

    exterior_ring = coords[0]
    if len(exterior_ring) < 4:
        if len(exterior_ring) >= 2 and exterior_ring[0] != exterior_ring[-1]:
            raise ValidationError(
                {"polygon": "Vùng vẽ chưa khép kín. Vui lòng vẽ lại."}
            )
        raise ValidationError(
            {"polygon": "Vùng vẽ phải có ít nhất 3 đỉnh và được khép kín."}
        )

    if exterior_ring[0] != exterior_ring[-1]:
        raise ValidationError({"polygon": "Vùng vẽ chưa khép kín. Vui lòng vẽ lại."})

    try:
        geom = GEOSGeometry(json.dumps(geom_dict), srid=4326)
    except (GEOSException, TypeError, ValueError) as exc:
        raise ValidationError(
            {"polygon": "Vùng vẽ không hợp lệ. Vui lòng vẽ lại."}
        ) from exc

    if geom.geom_type != "Polygon" or not geom.valid or geom.empty or geom.area <= 0:
        raise ValidationError(
            {
                "polygon": "Vùng vẽ không hợp lệ (tự cắt hoặc chưa khép kín). Vui lòng vẽ lại."
            }
        )
    return geom


def _validate_and_build_point_buffer(
    raw_point: Any, raw_radius_m: Any
) -> tuple[GEOSGeometry, float]:
    """Kiểm tra tọa độ điểm và bán kính tìm kiếm (mặc định 500 m, tối đa 5000 m)."""
    if not isinstance(raw_point, dict):
        raise ValidationError(
            {"point": "Vui lòng chọn một điểm hoặc vị trí hiện tại trên bản đồ."}
        )

    lat = parse_optional_float(raw_point.get("lat"), "point.lat", min_value=-90.0, max_value=90.0)
    lng = parse_optional_float(raw_point.get("lng"), "point.lng", min_value=-180.0, max_value=180.0)
    if lat is None or lng is None:
        raise ValidationError({"point": "Tọa độ điểm tìm kiếm không hợp lệ."})

    radius_m = parse_optional_float(
        raw_radius_m,
        "radius_m",
        default=DEFAULT_SEARCH_RADIUS_M,
        min_value=0.0,
        min_exclusive=True,
        max_value=MAX_BUFFER_M,
        max_error_message="Bán kính tối đa là 5 km.",
    )
    assert radius_m is not None

    point_4326 = Point(lng, lat, srid=4326)
    point_3405 = point_4326.transform(3405, clone=True)
    buffer_3405 = point_3405.buffer(radius_m, quadsegs=24)
    buffer_4326 = buffer_3405.transform(4326, clone=True)
    return buffer_4326, round(radius_m, 2)


def _fetch_zone_commune_relations(
    zone_ids: list[int],
) -> tuple[dict[int, list[dict]], dict[int, dict]]:
    """
    Truy vấn một lần trong PostGIS để lấy quan hệ giao cắt thực (diện tích > 0)
    giữa các FloodZone khớp và AdministrativeBoundary.
    """
    if not zone_ids:
        return {}, {}

    sql = """
        SELECT
            fz.id AS zone_id,
            ab.gid AS admin_id,
            ab.commune_code,
            ab.commune_name,
            ab.province_name,
            ST_XMin(ab.geom) AS min_lng,
            ST_YMin(ab.geom) AS min_lat,
            ST_XMax(ab.geom) AS max_lng,
            ST_YMax(ab.geom) AS max_lat
        FROM flood_zones fz
        JOIN administrative_boundary ab
          ON ST_Intersects(fz.geom, ab.geom)
         AND ST_Relate(fz.geom, ab.geom, '2********')
        WHERE fz.id = ANY(%s)
        ORDER BY ab.commune_name ASC, ab.gid ASC
    """
    communes_by_zone: dict[int, list[dict]] = {}
    admin_meta: dict[int, dict] = {}

    with connection.cursor() as cursor:
        cursor.execute(sql, [zone_ids])
        for row in cursor.fetchall():
            (
                zone_id,
                admin_id,
                commune_code,
                commune_name,
                province_name,
                min_lng,
                min_lat,
                max_lng,
                max_lat,
            ) = row
            commune_info = {
                "id": admin_id,
                "commune_code": commune_code,
                "commune_name": commune_name,
                "province_name": province_name,
            }
            communes_by_zone.setdefault(zone_id, []).append(commune_info)

            if admin_id not in admin_meta:
                bbox = (
                    [
                        round(min_lng, 6),
                        round(min_lat, 6),
                        round(max_lng, 6),
                        round(max_lat, 6),
                    ]
                    if None not in (min_lng, min_lat, max_lng, max_lat)
                    else None
                )
                admin_meta[admin_id] = {
                    **commune_info,
                    "bbox": bbox,
                    "zone_ids": set(),
                }
            admin_meta[admin_id]["zone_ids"].add(zone_id)

    return communes_by_zone, admin_meta


def _merge_bbox(
    current: list[float] | None, extent: tuple[float, float, float, float]
) -> list[float]:
    minx, miny, maxx, maxy = extent
    if current is None:
        return [round(minx, 6), round(miny, 6), round(maxx, 6), round(maxy, 6)]
    return [
        round(min(current[0], minx), 6),
        round(min(current[1], miny), 6),
        round(max(current[2], maxx), 6),
        round(max(current[3], maxy), 6),
    ]


def collect_flood_zone_search_data(
    payload: dict[str, Any],
    *,
    include_hidden_events: bool = False,
) -> dict[str, Any]:
    """Xác thực bộ lọc UC006, truy vấn toàn bộ vùng ngập khớp và tổng hợp bảng tóm tắt."""
    if payload is None:
        payload = {}
    if not isinstance(payload, dict):
        raise ValidationError(
            {"detail": "Dữ liệu tìm kiếm phải là một đối tượng JSON."}
        )

    q = (payload.get("q") or "").strip()

    raw_event_ids = payload.get("flood_event_ids")
    flood_event_ids: list[int] = []
    if raw_event_ids is not None:
        if not isinstance(raw_event_ids, list):
            raise ValidationError(
                {"flood_event_ids": "Danh sách đợt lũ phải là mảng số nguyên."}
            )
        for idx, item in enumerate(raw_event_ids):
            val = parse_optional_int(item, f"flood_event_ids[{idx}]", min_value=1)
            if val is not None:
                flood_event_ids.append(val)

    include_standalone = bool(payload.get("include_standalone", False))

    raw_severities = payload.get("severities")  # Mức ngập
    severities: list[str] = []
    if raw_severities is not None:
        if not isinstance(raw_severities, list):
            raise ValidationError(
                {"severities": "Danh sách mức ngập phải là một mảng."}
            )
        for item in raw_severities:
            code = str(item).strip().upper()
            if code not in VALID_SEVERITIES:
                raise ValidationError({"severities": f"Mức ngập không hợp lệ: {item}."})
            severities.append(code)

    status_filter = str(payload.get("status") or "ALL").strip().upper()  # trạng thái
    if status_filter not in VALID_STATUSES:
        raise ValidationError(
            {"status": "Trạng thái không hợp lệ (hỗ trợ ALL, ACTIVE, RECEDED)."}
        )

    date_from = parse_datetime_bound(
        payload.get("date_from"), "date_from", is_end=False
    )
    date_to = parse_datetime_bound(payload.get("date_to"), "date_to", is_end=True)
    if date_from is not None and date_to is not None and date_from > date_to:
        raise ValidationError(
            {"date_range": "Thời gian bắt đầu không được lớn hơn thời gian kết thúc."}
        )

    depth_min = parse_optional_int(payload.get("depth_min"), "depth_min", min_value=0)
    depth_max = parse_optional_int(payload.get("depth_max"), "depth_max", min_value=0)
    if depth_min is not None and depth_max is not None and depth_min > depth_max:
        raise ValidationError(
            {"depth_range": "Độ sâu tối thiểu không được lớn hơn độ sâu tối đa."}
        )

    raw_admin_ids = payload.get("admin_unit_ids")  # Đơn vị hành chính
    admin_unit_ids: list[int] = []
    if raw_admin_ids is not None:
        if not isinstance(raw_admin_ids, list):
            raise ValidationError(
                {"admin_unit_ids": "Danh sách đơn vị hành chính phải là mảng."}
            )
        for idx, item in enumerate(raw_admin_ids):
            val = parse_optional_int(item, f"admin_unit_ids[{idx}]", min_value=1)
            if val is not None:
                admin_unit_ids.append(val)

    raw_commune_codes = payload.get("commune_codes")  # Mã xã phường
    commune_codes: list[str] = []
    if raw_commune_codes is not None:
        if not isinstance(raw_commune_codes, list):
            raise ValidationError(
                {"commune_codes": "Danh sách mã xã/phường phải là mảng."}
            )
        commune_codes = [
            str(code).strip() for code in raw_commune_codes if str(code).strip()
        ]

    spatial_mode = str(payload.get("spatial_mode") or "NONE").strip().upper()
    if spatial_mode not in VALID_SPATIAL_MODES:
        raise ValidationError(
            {"spatial_mode": "Chế độ chọn vùng không gian không hợp lệ."}
        )

    search_geom: GEOSGeometry | None = None
    applied_radius_m: float | None = None
    if spatial_mode == "POLYGON":
        search_geom = _validate_and_build_polygon(payload.get("polygon"))
    elif spatial_mode == "POINT_RADIUS":
        search_geom, applied_radius_m = _validate_and_build_point_buffer(
            payload.get("point"), payload.get("radius_m")
        )

    sort_by = str(payload.get("sort_by") or "started_at").strip()
    if sort_by not in VALID_SORT_FIELDS:
        raise ValidationError({"sort_by": f"Trường sắp xếp không hợp lệ: {sort_by}."})

    sort_dir = str(payload.get("sort_dir") or "desc").strip().lower()
    if sort_dir not in {"asc", "desc"}:
        raise ValidationError({"sort_dir": "Hướng sắp xếp phải là asc hoặc desc."})

    page = parse_optional_int(payload.get("page"), "page", min_value=1) or 1
    page_size = (
        parse_optional_int(payload.get("page_size"), "page_size", min_value=1)
        or DEFAULT_PAGE_SIZE
    )
    page_size = min(page_size, MAX_PAGE_SIZE)
    include_matched_geojson = bool(payload.get("include_matched_geojson", True))

    qs = FloodZone.objects.select_related("flood_event").filter(is_cancelled=False)
    if not include_hidden_events:
        qs = qs.filter(
            Q(flood_event__isnull=True)
            | Q(flood_event__status=FloodEvent.Status.VISIBLE)
        )

    if q:
        # Các xã phường khớp với query
        matching_commune_ids = list(
            AdministrativeBoundary.objects.filter(
                Q(commune_name__icontains=q) | Q(commune_code__icontains=q)
            ).values_list("gid", flat=True)
        )
        
        # Note: Lưu ý về hàm ST_Relate
        # ST_Relate: là hàm kiểm tra quan hệ tô-pô (topological relationship) giữa hai hình học 𝐴 và 𝐵 theo chuẩn quốc tế DE-9IM (Dimensionally Extended 9-Intersection Model).
        # ST_Relate(A, B) → trả về chuỗi 9 ký tự mô tả đầy đủ quan hệ giữa A và B
        # ST_Relate(A, B, pattern) → trả về boolean
        commune_zone_ids: list[int] = []
        if matching_commune_ids:
            with connection.cursor() as cursor:
                cursor.execute(
                    """
                    SELECT DISTINCT fz.id
                    FROM flood_zones fz
                    JOIN administrative_boundary ab
                      ON ST_Intersects(fz.geom, ab.geom)
                     AND ST_Relate(fz.geom, ab.geom, '2********')
                    WHERE fz.is_cancelled = FALSE
                      AND ab.gid = ANY(%s)
                    """,
                    [matching_commune_ids],
                )
                commune_zone_ids = [row[0] for row in cursor.fetchall()]

        q_filter = (
            Q(code__icontains=q)
            | Q(note__icontains=q)
            | Q(flood_event__name__icontains=q)
            | Q(flood_event__code__icontains=q)
        )
        if commune_zone_ids:
            q_filter |= Q(id__in=commune_zone_ids)
        qs = qs.filter(q_filter)

    if flood_event_ids and include_standalone:
        qs = qs.filter(
            Q(flood_event_id__in=flood_event_ids) | Q(flood_event__isnull=True)
        )
    elif flood_event_ids:
        qs = qs.filter(flood_event_id__in=flood_event_ids)
    elif include_standalone:
        qs = qs.filter(flood_event__isnull=True)

    if severities:
        qs = qs.filter(severity_level__in=severities)

    if status_filter == "ACTIVE":
        qs = qs.filter(ended_at__isnull=True)
    elif status_filter == "RECEDED":
        qs = qs.filter(ended_at__isnull=False)

    if date_from is not None:
        qs = qs.filter(Q(ended_at__isnull=True) | Q(ended_at__gte=date_from))
    if date_to is not None:
        qs = qs.filter(started_at__lte=date_to)

    if depth_min is not None:
        qs = qs.filter(max_depth_cm__gte=depth_min)
    if depth_max is not None:
        qs = qs.filter(max_depth_cm__lte=depth_max)

    admin_area_geojson = None
    if admin_unit_ids or commune_codes:
        admin_qs = AdministrativeBoundary.objects.all()
        admin_filter = Q()
        if admin_unit_ids:
            admin_filter |= Q(gid__in=admin_unit_ids)
        if commune_codes:
            admin_filter |= Q(commune_code__in=commune_codes)
        matched_admins = list(admin_qs.filter(admin_filter))
        if not matched_admins:
            qs = qs.none()
        else:
            admin_gids = [u.gid for u in matched_admins]
            with connection.cursor() as cursor:
                cursor.execute(
                    """
                    SELECT DISTINCT fz.id
                    FROM flood_zones fz
                    JOIN administrative_boundary ab
                      ON ST_Intersects(fz.geom, ab.geom)
                     AND ST_Relate(fz.geom, ab.geom, '2********')
                    WHERE fz.is_cancelled = FALSE
                      AND ab.gid = ANY(%s)
                    """,
                    [admin_gids],
                )
                admin_zone_ids = [row[0] for row in cursor.fetchall()]
            qs = qs.filter(id__in=admin_zone_ids)

            if search_geom is None:
                union_geom = None
                for unit in matched_admins:
                    if not unit.geom:
                        continue
                    union_geom = (
                        unit.geom if union_geom is None else union_geom.union(unit.geom)
                    )
                if union_geom is not None:
                    admin_area_geojson = json.loads(union_geom.geojson)

    if search_geom is not None:
        qs = qs.filter(
            geom__intersects=search_geom, geom__relate=(search_geom, "2********")
        )

    if sort_by == "severity_level":
        qs = qs.annotate(
            _severity_rank=Case(
                When(severity_level="LIGHT", then=Value(1)),
                When(severity_level="MODERATE", then=Value(2)),
                When(severity_level="SEVERE", then=Value(3)),
                When(severity_level="EXTREME", then=Value(4)),
                default=Value(0),
                output_field=IntegerField(),
            )
        )
        order_expr = "_severity_rank" if sort_dir == "asc" else "-_severity_rank"
    else:
        order_expr = sort_by if sort_dir == "asc" else f"-{sort_by}"

    qs = qs.order_by(order_expr, "-id")

    all_matched_zones = list(qs)
    matched_zone_ids = [z.id for z in all_matched_zones]
    communes_by_zone, admin_meta = _fetch_zone_commune_relations(matched_zone_ids)

    zones_by_id: dict[int, FloodZone] = {z.id: z for z in all_matched_zones}

    # Tổng hợp tab Đợt lũ từ các vùng ngập khớp
    event_buckets: dict[int | None, dict[str, Any]] = {}
    for zone in all_matched_zones:
        ev = zone.flood_event
        ev_id = ev.id if ev is not None else None
        bucket = event_buckets.get(ev_id)
        if bucket is None:
            bucket = {
                "id": ev_id,
                "code": ev.code if ev else "INDEPENDENT",
                "name": ev.name if ev else "Vùng lũ độc lập",
                "event_type": ev.event_type if ev else None,
                "started_at": ev.started_at.isoformat() if ev else None,
                "ended_at": ev.ended_at.isoformat() if (ev and ev.ended_at) else None,
                "matched_zone_count": 0,
                "matched_total_area_ha": 0.0,
                "matched_max_depth_cm": 0,
                "bbox": None,
                "matched_zone_ids": [],
            }
            event_buckets[ev_id] = bucket

        bucket["matched_zone_count"] += 1
        bucket["matched_total_area_ha"] = round(
            bucket["matched_total_area_ha"] + float(zone.area_ha), 4
        )
        bucket["matched_max_depth_cm"] = max(
            bucket["matched_max_depth_cm"], int(zone.max_depth_cm)
        )
        bucket["matched_zone_ids"].append(zone.id)
        if zone.geom:
            bucket["bbox"] = _merge_bbox(bucket["bbox"], zone.geom.extent)

    events_summary = sorted(
        event_buckets.values(),
        key=lambda item: (
            item["id"] is None,
            (
                -(datetime.fromisoformat(item["started_at"]).timestamp())
                if item["started_at"]
                else 0.0
            ),
            -item["matched_total_area_ha"],
        ),
    )

    # Tổng hợp tab Đơn vị hành chính từ các vùng ngập khớp
    admin_units_summary: list[dict[str, Any]] = []
    for meta in admin_meta.values():
        z_ids = sorted(meta["zone_ids"])
        total_area = round(
            sum(float(zones_by_id[zid].area_ha) for zid in z_ids if zid in zones_by_id),
            4,
        )
        max_depth = max(
            (int(zones_by_id[zid].max_depth_cm) for zid in z_ids if zid in zones_by_id),
            default=0,
        )
        admin_units_summary.append(
            {
                "id": meta["id"],
                "commune_code": meta["commune_code"],
                "commune_name": meta["commune_name"],
                "province_name": meta["province_name"],
                "matched_zone_count": len(z_ids),
                "matched_total_area_ha": total_area,
                "matched_max_depth_cm": max_depth,
                "bbox": meta["bbox"],
                "matched_zone_ids": z_ids,
            }
        )
    admin_units_summary.sort(
        key=lambda item: (
            -item["matched_zone_count"],
            -item["matched_total_area_ha"],
            item["commune_name"] or "",
        )
    )

    return {
        "all_matched_zones": all_matched_zones,
        "matched_zone_ids": matched_zone_ids,
        "communes_by_zone": communes_by_zone,
        "events_summary": events_summary,
        "admin_units_summary": admin_units_summary,
        "applied_radius_m": applied_radius_m,
        "search_geom": search_geom,
        "admin_area_geojson": admin_area_geojson,
        "page": page,
        "page_size": page_size,
        "include_matched_geojson": include_matched_geojson,
    }


def search_flood_zones(
    payload: dict[str, Any],
    *,
    include_hidden_events: bool = False,
) -> dict[str, Any]:
    """Thực hiện tra cứu vùng ngập đa tiêu chí theo UC006."""
    collected = collect_flood_zone_search_data(
        payload,
        include_hidden_events=include_hidden_events,
    )
    all_matched_zones = collected["all_matched_zones"]
    communes_by_zone = collected["communes_by_zone"]
    page = collected["page"]
    page_size = collected["page_size"]
    include_matched_geojson = collected["include_matched_geojson"]
    search_geom = collected["search_geom"]
    admin_area_geojson = collected["admin_area_geojson"]

    # Phân trang bảng Vùng lũ
    paginator = Paginator(all_matched_zones, page_size)
    safe_page = min(page, paginator.num_pages) if paginator.num_pages > 0 else 1
    page_obj = paginator.get_page(safe_page)

    results = []
    for zone in page_obj.object_list:
        ev = zone.flood_event
        results.append(
            {
                "id": zone.id,
                "code": zone.code,
                "flood_event": (
                    {
                        "id": ev.id,
                        "code": ev.code,
                        "name": ev.name,
                        "event_type": ev.event_type,
                        "started_at": ev.started_at.isoformat(),
                        "ended_at": ev.ended_at.isoformat() if ev.ended_at else None,
                        "status": ev.status,
                    }
                    if ev is not None
                    else None
                ),
                "communes": communes_by_zone.get(zone.id, []),
                "area_ha": float(zone.area_ha),
                "max_depth_cm": zone.max_depth_cm,
                "avg_depth_cm": zone.avg_depth_cm,
                "severity_level": zone.severity_level,
                "started_at": zone.started_at.isoformat(),
                "ended_at": zone.ended_at.isoformat() if zone.ended_at else None,
                "is_active": zone.ended_at is None,
                "boundary_type": zone.boundary_type,
                "bbox": (
                    [round(v, 6) for v in zone.geom.extent] if zone.geom else None
                ),
            }
        )

    matched_geojson = None
    if include_matched_geojson:
        matched_geojson = FloodZoneListGeoSerializer(all_matched_zones, many=True).data

    search_area_geojson = None
    if search_geom is not None:
        search_area_geojson = json.loads(search_geom.geojson)
    elif admin_area_geojson is not None:
        search_area_geojson = admin_area_geojson

    return {
        "count": len(all_matched_zones),
        "page": safe_page,
        "page_size": page_size,
        "total_pages": paginator.num_pages if len(all_matched_zones) > 0 else 0,
        "applied_radius_m": collected["applied_radius_m"],
        "search_area_geojson": search_area_geojson,
        "matched_zone_ids": collected["matched_zone_ids"],
        "matched_geojson": matched_geojson,
        "results": results,
        "events_summary": collected["events_summary"],
        "admin_units_summary": collected["admin_units_summary"],
    }
