from datetime import datetime, timezone as dt_timezone
import json
import logging
import math

from django.contrib.gis.db.models.functions import (
    Area,
    Difference,
    Distance,
    Intersection,
    Length,
    MakeValid,
    Transform,
)
from django.core.cache import cache

from basemap.models import (
    AdministrativeBoundary,
    Buildings,
    Pois,
    PoisA,
    Roads,
)
from .models import FloodEvent, FloodZone

logger = logging.getLogger(__name__)

IMPACT_CACHE_TIMEOUT_SECONDS = 300
MAX_BUFFER_M = 5000.0
_NON_CRITICAL_RANK = 999

CRITICAL_ROAD_FCLASS_RANKS: dict[str, int] = {
    "motorway": 10,
    "motorway_link": 15,
    "trunk": 20,
    "trunk_link": 25,
    "primary": 30,
    "primary_link": 35,
    "secondary": 40,
    "secondary_link": 45,
}

CRITICAL_FACILITY_FCLASS_RANKS: dict[str, int] = {
    "hospital": 10,
    "clinic": 20,
    "doctors": 25,
    "fire_station": 30,
    "police": 40,
    "school": 50,
    "kindergarten": 60,
    "university": 70,
    "college": 75,
    "townhall": 80,
    "public_building": 82,
    "government": 84,
    "courthouse": 86,
    "shelter": 88,
    "pharmacy": 90,
    "water_works": 92,
    "water_tower": 94,
    "power_station": 96,
    "substation": 98,
}


def _normalize_fclass(fclass: str | None) -> str:
    """Chuẩn hóa tên fclass phục vụ nhóm thống kê."""
    normalized = (fclass or "").strip().lower()
    return normalized if normalized else "unknown"


def _has_name(name: str | None) -> bool:
    """Kiểm tra đối tượng có tên hợp lệ (không rỗng/khoảng trắng)."""
    return bool(name and name.strip())


def _is_elevated_layer(layer: float | None) -> bool:
    """Kiểm tra đoạn đường có nằm ở tầng trên cao (layer > 0) cần cảnh báo hay không."""
    return layer is not None and layer > 0


def _get_fclass_rank(fclass: str | None, critical_ranks: dict[str, int]) -> int | None:
    """Trả về thứ hạng ưu tiên nếu fclass thuộc nhóm đối tượng trọng yếu."""
    if not fclass:
        return None
    return critical_ranks.get(fclass.strip().lower())


def _build_fclass_summary(
    records: list[tuple[str | None, float | None]],
    critical_ranks: dict[str, int],
    metric_key: str | None = None,
) -> dict[str, dict[str, int | float]]:
    """Nhóm thống kê số lượng (và tổng chỉ số nếu có) theo fclass."""
    grouped: dict[str, dict[str, float]] = {}
    for raw_fclass, metric_value in records:
        fclass_key = _normalize_fclass(raw_fclass)
        bucket = grouped.setdefault(
            fclass_key,
            {"count": 0, "metric_total": 0.0},
        )
        bucket["count"] += 1
        if metric_value is not None:
            bucket["metric_total"] += metric_value

    def _group_sort_key(item: tuple[str, dict[str, float]]) -> tuple:
        fclass_key, stats = item
        rank = critical_ranks.get(fclass_key)
        return (
            rank is None,
            rank if rank is not None else _NON_CRITICAL_RANK,
            -stats["count"],
            -stats["metric_total"],
            fclass_key,
        )

    result: dict[str, dict[str, int | float]] = {}
    for fclass_key, stats in sorted(grouped.items(), key=_group_sort_key):
        entry: dict[str, int | float] = {"count": int(stats["count"])}
        if metric_key is not None:
            entry[metric_key] = round(stats["metric_total"], 2)
        result[fclass_key] = entry
    return result


def _road_sort_key(item: tuple[Roads, float]) -> tuple:
    """Ưu tiên đường trọng yếu có tên, theo hạng fclass rồi chiều dài ngập giảm dần."""
    road, length_m = item
    rank = _get_fclass_rank(road.fclass, CRITICAL_ROAD_FCLASS_RANKS)
    return (
        rank is None,
        not _has_name(road.name),
        rank if rank is not None else _NON_CRITICAL_RANK,
        -length_m,
        road.gid,
    )


def _building_sort_key(item: tuple[Buildings, float]) -> tuple:
    """Ưu tiên công trình trọng yếu có tên, theo hạng fclass/type rồi diện tích ngập."""
    building, area_m2 = item
    rank = _get_fclass_rank(building.fclass, CRITICAL_FACILITY_FCLASS_RANKS)
    if rank is None:
        rank = _get_fclass_rank(building.type, CRITICAL_FACILITY_FCLASS_RANKS)
    return (
        rank is None,
        not _has_name(building.name),
        rank if rank is not None else _NON_CRITICAL_RANK,
        -area_m2,
        building.gid,
    )


def _poi_sort_key(entry: tuple[int, Pois | PoisA, str]) -> tuple:
    """Ưu tiên địa điểm trọng yếu có tên, theo hạng fclass rồi tên và nguồn."""
    source_idx, poi, _ = entry
    rank = _get_fclass_rank(poi.fclass, CRITICAL_FACILITY_FCLASS_RANKS)
    return (
        rank is None,
        not _has_name(poi.name),
        rank if rank is not None else _NON_CRITICAL_RANK,
        (poi.name or "").strip().lower(),
        source_idx,
        poi.gid,
    )


def _slice_items(items: list, limit: int | None = None, offset: int = 0) -> list:
    """Cắt danh sách theo offset và limit sau khi đã tính tổng hợp đầy đủ."""
    if offset < 0:
        raise ValueError("offset must be >= 0")
    if limit is not None and limit < 0:
        raise ValueError("limit must be >= 0")
    if limit is None:
        return items[offset:]
    return items[offset : offset + limit]


def _get_affected_roads(
    zone: FloodZone,
    zone_geo_3405,
    include_geom: bool,
    limit: int | None,
    offset: int,
) -> tuple[int, float, int, dict[str, dict[str, int | float]], list[dict]]:
    """Tính toán danh sách đường giao cắt (loại bỏ cầu), thống kê theo fclass và tổng chiều dài bị ngập."""
    qs = (
        Roads.objects.filter(geom__intersects=zone.geom)
        .exclude(bridge="T")
        .defer("geom")
    )
    if include_geom:
        qs = qs.annotate(
            intersected_3405=Intersection(Transform("geom", 3405), zone_geo_3405),
            flooded_length=Length("intersected_3405"),
            flooded_segment_4326=Transform("intersected_3405", 4326),
        )
    else:
        qs = qs.annotate(
            flooded_length=Length(
                Intersection(Transform("geom", 3405), zone_geo_3405)
            ),
        )

    valid_roads: list[tuple[Roads, float]] = []
    total_length_m = 0.0
    elevated_warning_count = 0
    for road in qs:
        flooded_length = getattr(road, 'flooded_length', 0.0)
        length_m = round(getattr(flooded_length, 'm'), 2)
        if length_m <= 0:
            continue
        total_length_m += length_m
        if _is_elevated_layer(road.layer):
            elevated_warning_count += 1
        valid_roads.append((road, length_m))

    valid_roads.sort(key=_road_sort_key)
    by_fclass = _build_fclass_summary(
        [(road.fclass, length_m) for road, length_m in valid_roads],
        CRITICAL_ROAD_FCLASS_RANKS,
        metric_key="total_length_m",
    )

    logger.debug("Số tuyến đường bị ngập hợp lệ: %d", len(valid_roads))
    paged_roads = _slice_items(valid_roads, limit=limit, offset=offset)

    items = [
        {
            "id": road.osm_id,
            "code": road.code,
            "bridge": road.bridge,
            "tunnel": road.tunnel,
            "layer": road.layer,
            "is_elevated_warning": _is_elevated_layer(road.layer),
            "fclass": road.fclass,
            "name": road.name,
            "oneway": road.oneway,
            "maxspeed": road.maxspeed,
            "flooded_length_m": length_m,
            "flooded_segment_geojson": (
                json.loads(road.flooded_segment_4326.geojson)
                if include_geom and road.flooded_segment_4326
                else None
            ),
        }
        for road, length_m in paged_roads
    ]
    return (
        len(valid_roads),
        round(total_length_m, 2),
        elevated_warning_count,
        by_fclass,
        items,
    )


def _get_affected_buildings(
    zone: FloodZone,
    zone_geo_3405,
    include_geom: bool,
    limit: int | None,
    offset: int,
) -> tuple[int, float, dict[str, dict[str, int | float]], list[dict]]:
    """Tính toán danh sách công trình giao cắt, thống kê theo fclass và tổng diện tích ngập."""
    qs = Buildings.objects.filter(geom__intersects=zone.geom).defer("geom")
    if include_geom:
        qs = qs.annotate(
            # MakeValid: tránh lỗi khi polygon trong dữ liệu bị tự cắt
            intersected_3405=Intersection(
                MakeValid(Transform("geom", 3405)), zone_geo_3405
            ),
            flooded_area=Area("intersected_3405"),
            flooded_part_4326=Transform("intersected_3405", 4326),
        )
    else:
        qs = qs.annotate(
            flooded_area=Area(
                Intersection(MakeValid(Transform("geom", 3405)), zone_geo_3405)
            ),
        )

    valid_buildings: list[tuple[Buildings, float]] = []
    total_area_m2 = 0.0
    for building in qs:
        flooded_area = getattr(building, "flooded_area", None)
        area_m2 = round(flooded_area.sq_m, 2) if flooded_area else 0.0
        if area_m2 <= 0:
            continue
        total_area_m2 += area_m2
        valid_buildings.append((building, area_m2))

    valid_buildings.sort(key=_building_sort_key)
    by_fclass = _build_fclass_summary(
        [(building.fclass, area_m2) for building, area_m2 in valid_buildings],
        CRITICAL_FACILITY_FCLASS_RANKS,
        metric_key="total_area_m2",
    )

    logger.debug("Số công trình bị ngập hợp lệ: %d", len(valid_buildings))
    paged_buildings = _slice_items(valid_buildings, limit=limit, offset=offset)

    items = [
        {
            "id": building.osm_id,
            "code": building.code,
            "fclass": building.fclass,
            "name": building.name,
            "type": building.type,
            "flooded_area_m2": area_m2,
            "flooded_part_geojson": (
                json.loads(building.flooded_part_4326.geojson)
                if include_geom and building.flooded_part_4326
                else None
            ),
        }
        for building, area_m2 in paged_buildings
    ]
    return len(valid_buildings), round(total_area_m2, 2), by_fclass, items


def _get_affected_pois(
    zone: FloodZone,
    include_geom: bool,
    limit: int | None,
    offset: int,
) -> tuple[int, dict[str, dict[str, int | float]], list[dict]]:
    """Lấy danh sách địa điểm (POI điểm và vùng) nằm trong vùng ngập và thống kê theo fclass."""
    raw_pois: list[tuple[int, Pois | PoisA, str]] = []
    for source_idx, model in enumerate((Pois, PoisA)):
        qs = model.objects.filter(geom__intersects=zone.geom).order_by("gid")
        if not include_geom:
            qs = qs.defer("geom")
        for poi in qs:
            raw_pois.append((source_idx, poi, model._meta.db_table))

    raw_pois.sort(key=_poi_sort_key)
    by_fclass = _build_fclass_summary(
        [(poi.fclass, None) for _, poi, _ in raw_pois],
        CRITICAL_FACILITY_FCLASS_RANKS,
    )

    logger.debug("Số địa điểm nằm trong vùng ngập: %d", len(raw_pois))
    paged_pois = _slice_items(raw_pois, limit=limit, offset=offset)
    items = [
        {
            "id": poi.osm_id,
            "code": poi.code,
            "fclass": poi.fclass,
            "name": poi.name,
            "source": source_table,
            "geom_geojson": (
                json.loads(poi.geom.geojson)
                if include_geom and poi.geom
                else None
            ),
        }
        for _, poi, source_table in paged_pois
    ]
    return len(raw_pois), by_fclass, items


def _admin_unit_sort_key(
    item: tuple[AdministrativeBoundary, float, float, float],
) -> tuple:
    """Ưu tiên đơn vị hành chính có diện tích ngập và tỷ lệ ngập lớn nhất."""
    unit, _, flooded_m2, ratio_pct = item
    return (
        -flooded_m2,
        -ratio_pct,
        (unit.commune_name or "").strip().lower(),
        unit.gid,
    )


def _get_affected_admin_units(
    zone: FloodZone,
    zone_geo_3405,
    include_geom: bool,
    limit: int | None,
    offset: int,
) -> tuple[int, int, list[dict]]:
    """Tính các đơn vị hành chính giao cắt vùng ngập, diện tích/tỷ lệ ngập và ranh giới không ngập."""
    unit_geom_3405 = MakeValid(Transform("geom", 3405))
    qs = AdministrativeBoundary.objects.filter(geom__intersects=zone.geom).defer("geom")
    if include_geom:
        qs = qs.annotate(
            unit_area=Area(unit_geom_3405),
            intersected_3405=Intersection(unit_geom_3405, zone_geo_3405),
            flooded_area=Area("intersected_3405"),
            flooded_part_4326=Transform("intersected_3405", 4326),
            unflooded_part_4326=Transform(
                Difference(unit_geom_3405, zone_geo_3405), 4326
            ),
        )
    else:
        qs = qs.annotate(
            unit_area=Area(unit_geom_3405),
            flooded_area=Area(Intersection(unit_geom_3405, zone_geo_3405)),
        )

    valid_units: list[tuple[AdministrativeBoundary, float, float, float]] = []
    provinces: set[str] = set()
    for unit in qs:
        flooded_area = getattr(unit, "flooded_area", None)
        flooded_m2 = round(flooded_area.sq_m, 2) if flooded_area else 0.0
        if flooded_m2 <= 0:
            continue
        unit_area = getattr(unit, "unit_area", None)
        unit_m2 = round(unit_area.sq_m, 2) if unit_area else 0.0
        ratio_pct = (
            round(min(100.0, (flooded_m2 / unit_m2) * 100.0), 2)
            if unit_m2 > 0
            else 0.0
        )
        province_key = (unit.province_code or unit.province_name or "").strip()
        if province_key:
            provinces.add(province_key)
        valid_units.append((unit, unit_m2, flooded_m2, ratio_pct))

    valid_units.sort(key=_admin_unit_sort_key)
    logger.debug("Số đơn vị hành chính bị ngập hợp lệ: %d", len(valid_units))
    paged_units = _slice_items(valid_units, limit=limit, offset=offset)

    items = [
        {
            "id": unit.gid,
            "province_code": unit.province_code,
            "province_name": unit.province_name,
            "commune_code": unit.commune_code,
            "commune_name": unit.commune_name,
            "population": unit.population,
            "commune_area_ha": round(unit_m2 / 10000.0, 4),
            "flooded_area_m2": flooded_m2,
            "flooded_area_ha": round(flooded_m2 / 10000.0, 4),
            "flooded_ratio_pct": ratio_pct,
            "flooded_part_geojson": (
                json.loads(unit.flooded_part_4326.geojson)
                if include_geom
                and unit.flooded_part_4326
                and not unit.flooded_part_4326.empty
                else None
            ),
            "unflooded_part_geojson": (
                json.loads(unit.unflooded_part_4326.geojson)
                if include_geom
                and unit.unflooded_part_4326
                and not unit.unflooded_part_4326.empty
                else None
            ),
        }
        for unit, unit_m2, flooded_m2, ratio_pct in paged_units
    ]
    return len(valid_units), len(provinces), items


def _nearby_building_sort_key(item: tuple[Buildings, float]) -> tuple:
    """Sắp xếp công trình lân cận theo khoảng cách tăng dần, sau đó ưu tiên công trình trọng yếu có tên."""
    building, distance_m = item
    rank = _get_fclass_rank(building.fclass, CRITICAL_FACILITY_FCLASS_RANKS)
    if rank is None:
        rank = _get_fclass_rank(building.type, CRITICAL_FACILITY_FCLASS_RANKS)
    return (
        distance_m,
        rank is None,
        not _has_name(building.name),
        rank if rank is not None else _NON_CRITICAL_RANK,
        building.gid,
    )


def _nearby_poi_sort_key(entry: tuple[int, Pois | PoisA, str, float]) -> tuple:
    """Sắp xếp địa điểm lân cận theo khoảng cách tăng dần, sau đó ưu tiên POI trọng yếu có tên."""
    source_idx, poi, _, distance_m = entry
    rank = _get_fclass_rank(poi.fclass, CRITICAL_FACILITY_FCLASS_RANKS)
    return (
        distance_m,
        rank is None,
        not _has_name(poi.name),
        rank if rank is not None else _NON_CRITICAL_RANK,
        (poi.name or "").strip().lower(),
        source_idx,
        poi.gid,
    )


def _get_nearby_buildings(
    zone: FloodZone,
    zone_geo_3405,
    buffer_geo_4326,
    buffer_m: float,
    include_geom: bool,
    limit: int | None,
    offset: int,
) -> tuple[int, list[dict]]:
    """Lấy danh sách công trình nằm ngoài vùng ngập nhưng trong khoảng lân cận buffer_m (m)."""
    qs = (
        Buildings.objects.filter(geom__intersects=buffer_geo_4326)
        .exclude(geom__intersects=zone.geom)
        .annotate(
            distance_to_zone=Distance(
                MakeValid(Transform("geom", 3405)), zone_geo_3405
            )
        )
    )
    if not include_geom:
        qs = qs.defer("geom")

    valid_nearby: list[tuple[Buildings, float]] = []
    for building in qs:
        dist_obj = getattr(building, "distance_to_zone", None)
        if dist_obj is None:
            continue
        distance_m = round(dist_obj.m, 2)
        if distance_m <= 0 or distance_m > buffer_m:
            continue
        valid_nearby.append((building, distance_m))

    valid_nearby.sort(key=_nearby_building_sort_key)
    paged = _slice_items(valid_nearby, limit=limit, offset=offset)
    items = [
        {
            "id": building.osm_id,
            "code": building.code,
            "fclass": building.fclass,
            "name": building.name,
            "type": building.type,
            "distance_m": distance_m,
            "geom_geojson": (
                json.loads(building.geom.geojson)
                if include_geom and building.geom
                else None
            ),
        }
        for building, distance_m in paged
    ]
    return len(valid_nearby), items


def _get_nearby_pois(
    zone: FloodZone,
    zone_geo_3405,
    buffer_geo_4326,
    buffer_m: float,
    include_geom: bool,
    limit: int | None,
    offset: int,
) -> tuple[int, list[dict]]:
    """Lấy danh sách POI nằm ngoài vùng ngập nhưng trong khoảng lân cận buffer_m (m)."""
    raw_nearby: list[tuple[int, Pois | PoisA, str, float]] = []
    for source_idx, model in enumerate((Pois, PoisA)):
        qs = (
            model.objects.filter(geom__intersects=buffer_geo_4326)
            .exclude(geom__intersects=zone.geom)
            .annotate(
                distance_to_zone=Distance(Transform("geom", 3405), zone_geo_3405)
            )
            .order_by("gid")
        )
        if not include_geom:
            qs = qs.defer("geom")
        for poi in qs:
            dist_obj = getattr(poi, "distance_to_zone", None)
            if dist_obj is None:
                continue
            distance_m = round(dist_obj.m, 2)
            if distance_m <= 0 or distance_m > buffer_m:
                continue
            raw_nearby.append((source_idx, poi, model._meta.db_table, distance_m))

    raw_nearby.sort(key=_nearby_poi_sort_key)
    paged = _slice_items(raw_nearby, limit=limit, offset=offset)
    items = [
        {
            "id": poi.osm_id,
            "code": poi.code,
            "fclass": poi.fclass,
            "name": poi.name,
            "source": source_table,
            "distance_m": distance_m,
            "geom_geojson": (
                json.loads(poi.geom.geojson)
                if include_geom and poi.geom
                else None
            ),
        }
        for _, poi, source_table, distance_m in paged
    ]
    return len(raw_nearby), items


def _build_impact_cache_key(
    zone_id: int,
    updated_at: datetime,
    include_geom: bool,
    limit: int | None,
    offset: int,
    buffer_m: float = 0.0,
) -> str:
    """Tạo khóa cache theo vùng ngập, thời điểm cập nhật và tham số truy vấn."""
    updated_part = (
        updated_at.astimezone(dt_timezone.utc).isoformat()
        if updated_at.tzinfo is not None
        else updated_at.isoformat()
    )
    limit_part = "all" if limit is None else str(limit)
    buffer_part = f"{round(float(buffer_m), 2):g}"
    return (
        f"flood_zone_impact:v4:zone={zone_id}"
        f":updated={updated_part}"
        f":geom={int(bool(include_geom))}"
        f":limit={limit_part}"
        f":offset={offset}"
        f":buffer={buffer_part}"
    )


def get_flood_zone_spatial_impact(
    zone: FloodZone,
    include_geom: bool = True,
    limit: int | None = None,
    offset: int = 0,
    buffer_m: float = 0.0,
):
    """Tính toán tác động của 1 vùng ngập (có cache theo zone.id, updated_at và tham số).

    - include_geom=True (mặc định): trả kèm GeoJSON đoạn đường/phần công trình/POI bị ngập và vùng đệm.
    - include_geom=False: bỏ qua Transform sang 4326 và serialize GeoJSON để giảm payload.
    - limit/offset: phân trang các danh sách đối tượng nhưng giữ nguyên số tổng hợp summary.
    - buffer_m: khoảng lân cận (m, >= 0) để liệt kê công trình/POI gần ranh giới vùng ngập.
    """
    if offset < 0:
        raise ValueError("offset must be >= 0")
    if limit is not None and limit < 0:
        raise ValueError("limit must be >= 0")
    normalized_buffer_m = round(float(buffer_m), 2)
    if not math.isfinite(normalized_buffer_m) or normalized_buffer_m < 0:
        raise ValueError("buffer_m must be >= 0")
    if normalized_buffer_m > MAX_BUFFER_M:
        raise ValueError(f"buffer_m must be <= {int(MAX_BUFFER_M)}")

    cache_key = None
    if zone.id is not None and zone.updated_at is not None:
        cache_key = _build_impact_cache_key(
            zone_id=zone.id,
            updated_at=zone.updated_at,
            include_geom=include_geom,
            limit=limit,
            offset=offset,
            buffer_m=normalized_buffer_m,
        )
        cached_result = cache.get(cache_key)
        if cached_result is not None:
            logger.debug("Cache hit tác động vùng ngập key=%s", cache_key)
            return cached_result

    zone_geo_3405 = zone.geom.transform(3405, clone=True)

    (
        total_roads,
        total_road_length_m,
        elevated_warning_roads,
        roads_by_fclass,
        affected_roads,
    ) = _get_affected_roads(
        zone, zone_geo_3405, include_geom=include_geom, limit=limit, offset=offset
    )
    (
        total_buildings,
        total_building_area_m2,
        buildings_by_fclass,
        affected_buildings,
    ) = _get_affected_buildings(
        zone, zone_geo_3405, include_geom=include_geom, limit=limit, offset=offset
    )
    total_pois, pois_by_fclass, affected_pois = _get_affected_pois(
        zone, include_geom=include_geom, limit=limit, offset=offset
    )
    (
        total_admin_units,
        total_affected_provinces,
        affected_admin_units,
    ) = _get_affected_admin_units(
        zone, zone_geo_3405, include_geom=include_geom, limit=limit, offset=offset
    )

    total_nearby_buildings = 0
    nearby_buildings: list[dict] = []
    total_nearby_pois = 0
    nearby_pois: list[dict] = []
    buffer_geojson = None

    if normalized_buffer_m > 0:
        buffer_geo_3405 = zone_geo_3405.buffer(normalized_buffer_m)
        buffer_geo_4326 = buffer_geo_3405.transform(4326, clone=True)
        if include_geom:
            buffer_geojson = json.loads(buffer_geo_4326.geojson)
        total_nearby_buildings, nearby_buildings = _get_nearby_buildings(
            zone,
            zone_geo_3405,
            buffer_geo_4326,
            buffer_m=normalized_buffer_m,
            include_geom=include_geom,
            limit=limit,
            offset=offset,
        )
        total_nearby_pois, nearby_pois = _get_nearby_pois(
            zone,
            zone_geo_3405,
            buffer_geo_4326,
            buffer_m=normalized_buffer_m,
            include_geom=include_geom,
            limit=limit,
            offset=offset,
        )

    result = {
        "summary": {
            "total_affected_roads": total_roads,
            "total_flooded_roads_length_m": total_road_length_m,
            "elevated_warning_roads": elevated_warning_roads,
            "total_affected_buildings": total_buildings,
            "total_flooded_buildings_area_m2": total_building_area_m2,
            "total_affected_pois": total_pois,
            "total_affected_admin_units": total_admin_units,
            "total_affected_provinces": total_affected_provinces,
            "buffer_m": normalized_buffer_m,
            "total_nearby_buildings": total_nearby_buildings,
            "total_nearby_pois": total_nearby_pois,
            "by_fclass": {
                "roads": roads_by_fclass,
                "buildings": buildings_by_fclass,
                "pois": pois_by_fclass,
            },
        },
        "affected_roads": affected_roads,
        "affected_buildings": affected_buildings,
        "affected_pois": affected_pois,
        "affected_admin_units": affected_admin_units,
        "nearby_buildings": nearby_buildings,
        "nearby_pois": nearby_pois,
        "buffer_geojson": buffer_geojson,
    }
    if cache_key is not None:
        cache.set(cache_key, result, timeout=IMPACT_CACHE_TIMEOUT_SECONDS)
    return result


def find_out_of_range_zones(
    event: FloodEvent, new_started_at, new_ended_at
) -> list[dict]:
    """Liệt kê các vùng ngập thuộc đợt có thời gian nằm ngoài khoảng thời gian mới của đợt (BR-01)."""
    out_of_range: list[dict] = []
    zones = event.flood_zones.filter(is_cancelled=False).order_by("started_at", "code")
    for zone in zones:
        reasons: list[str] = []
        if zone.started_at < new_started_at:
            reasons.append("Bắt đầu trước thời điểm bắt đầu mới của đợt")
        if new_ended_at is not None:
            if zone.started_at > new_ended_at:
                reasons.append("Bắt đầu sau thời điểm kết thúc mới của đợt")
            if zone.ended_at is None:
                reasons.append("Vùng vẫn đang ngập trong khi đợt đã có thời điểm kết thúc")
            elif zone.ended_at > new_ended_at:
                reasons.append("Kết thúc sau thời điểm kết thúc mới của đợt")
        if reasons:
            out_of_range.append(
                {
                    "id": zone.id,
                    "code": zone.code,
                    "started_at": zone.started_at.isoformat(),
                    "ended_at": zone.ended_at.isoformat() if zone.ended_at else None,
                    "reasons": reasons,
                }
            )
    return out_of_range

# from flood.services import get_flood_zone_spatial_impact
# zone = FloodZone.objects.all()[0]
# get_flood_zone_spatial_impact(zone)