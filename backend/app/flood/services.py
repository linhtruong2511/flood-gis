import json
import logging

from django.contrib.gis.db.models.functions import (
    Area,
    Intersection,
    Length,
    MakeValid,
    Transform,
)

from basemap.models import (
    Buildings,
    Pois,
    PoisA,
    Roads,
)
from .models import FloodZone

logger = logging.getLogger(__name__)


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
) -> tuple[int, float, list[dict]]:
    """Tính toán danh sách đường giao cắt và tổng chiều dài bị ngập."""
    qs = Roads.objects.filter(geom__intersects=zone.geom).defer("geom")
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
    qs = qs.order_by("-flooded_length", "gid")

    valid_roads: list[tuple[Roads, float]] = []
    total_length_m = 0.0
    for road in qs:
        length_m = round(road.flooded_length.m, 2) if road.flooded_length else 0.0
        if length_m <= 0:
            continue
        total_length_m += length_m
        valid_roads.append((road, length_m))

    logger.debug("Số tuyến đường bị ngập hợp lệ: %d", len(valid_roads))
    paged_roads = _slice_items(valid_roads, limit=limit, offset=offset)

    items = [
        {
            "id": road.osm_id,
            "code": road.code,
            "bridge": road.bridge,
            "tunnel": road.tunnel,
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
    return len(valid_roads), round(total_length_m, 2), items


def _get_affected_buildings(
    zone: FloodZone,
    zone_geo_3405,
    include_geom: bool,
    limit: int | None,
    offset: int,
) -> tuple[int, float, list[dict]]:
    """Tính toán danh sách công trình giao cắt và tổng diện tích bị ngập."""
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
    qs = qs.order_by("-flooded_area", "gid")

    valid_buildings: list[tuple[Buildings, float]] = []
    total_area_m2 = 0.0
    for building in qs:
        area_m2 = (
            round(building.flooded_area.sq_m, 2) if building.flooded_area else 0.0
        )
        if area_m2 <= 0:
            continue
        total_area_m2 += area_m2
        valid_buildings.append((building, area_m2))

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
    return len(valid_buildings), round(total_area_m2, 2), items


def _get_affected_pois(
    zone: FloodZone,
    limit: int | None,
    offset: int,
) -> tuple[int, list[dict]]:
    """Lấy danh sách địa điểm (POI điểm và vùng) nằm trong vùng ngập."""
    all_pois = [
        {
            "id": poi.osm_id,
            "code": poi.code,
            "fclass": poi.fclass,
            "name": poi.name,
            "source": model._meta.db_table,
        }
        for model in (Pois, PoisA)
        for poi in model.objects.filter(geom__intersects=zone.geom)
        .defer("geom")
        .order_by("gid")
    ]
    logger.debug("Số địa điểm nằm trong vùng ngập: %d", len(all_pois))
    return len(all_pois), _slice_items(all_pois, limit=limit, offset=offset)


def get_flood_zone_spatial_impact(
    zone: FloodZone,
    include_geom: bool = True,
    limit: int | None = None,
    offset: int = 0,
):
    """Tính toán tác động của 1 vùng ngập.

    - include_geom=True (mặc định): trả kèm GeoJSON đoạn đường/phần công trình bị ngập.
    - include_geom=False: bỏ qua Transform sang 4326 và serialize GeoJSON để giảm payload.
    - limit/offset: phân trang các danh sách đối tượng nhưng giữ nguyên số tổng hợp summary.
    """
    if offset < 0:
        raise ValueError("offset must be >= 0")
    if limit is not None and limit < 0:
        raise ValueError("limit must be >= 0")

    zone_geo_3405 = zone.geom.transform(3405, clone=True)

    total_roads, total_road_length_m, affected_roads = _get_affected_roads(
        zone, zone_geo_3405, include_geom=include_geom, limit=limit, offset=offset
    )
    total_buildings, total_building_area_m2, affected_buildings = _get_affected_buildings(
        zone, zone_geo_3405, include_geom=include_geom, limit=limit, offset=offset
    )
    total_pois, affected_pois = _get_affected_pois(zone, limit=limit, offset=offset)

    return {
        "summary": {
            "total_affected_roads": total_roads,
            "total_flooded_roads_length_m": total_road_length_m,
            "total_affected_buildings": total_buildings,
            "total_flooded_buildings_area_m2": total_building_area_m2,
            "total_affected_pois": total_pois,
        },
        "affected_roads": affected_roads,
        "affected_buildings": affected_buildings,
        "affected_pois": affected_pois,
    }
    
# from flood.services import get_flood_zone_spatial_impact
# zone = FloodZone.objects.all()[0]
# get_flood_zone_spatial_impact(zone)