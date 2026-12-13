import json

from django.contrib.gis.db.models.functions import Area, Intersection, Length, MakeValid, Transform
from .models import FloodZone
from basemap.models import (
    Buildings,
    Pois, 
    PoisA,
    Roads,
)
import logging
logger = logging.getLogger(__name__)
def get_flood_zone_spatial_impact(zone: FloodZone):
    """Tính toán tác động của 1 vùng ngập"""
    zone_geo_3405 = zone.geom.transform(3405, clone=True)
    
    affected_roads_qs = (
        Roads.objects.filter(geom__intersects=zone.geom)
        .annotate(
            intersected_3405 = Intersection(Transform('geom', 3405), zone_geo_3405),
            flooded_length=Length("intersected_3405"),
            flooded_segment_4326=Transform('intersected_3405', 4326),
        )
        .order_by('-flooded_length')
    )
    logger.debug(f'Số tuyến đường giao cắt với vùng ngập: {len(affected_roads_qs)}')
    # Lấy các tuyến đường bị ngập và tính tổng số m đường bị ngập
    affected_roads = []
    total_road_length_m = 0.0
    for road in affected_roads_qs:
        length_m = round(road.flooded_length.m, 2) if road.flooded_length else 0.0
        if length_m <= 0:
            continue
        
        total_road_length_m += length_m
        affected_roads.append({
            'id': road.osm_id,
            'code': road.code,
            'bridge': road.bridge,
            'tunnel': road.tunnel,
            'fclass': road.fclass,
            'name': road.name,
            "oneway": road.oneway,
            "maxspeed": road.maxspeed,
            "flooded_length_m": length_m,
            "flooded_segment_geojson": (
                json.loads(road.flooded_segment_4326.geojson)
                if road.flooded_segment_4326
                else None
            )
        })
    
    affected_buildings_qs = (
        Buildings.objects.filter(geom__intersects=zone.geom)
        .annotate(
            # MakeValid: tránh lỗi khi polygon trong dữ liệu bị tự cắt
            intersected_3405=Intersection(
                MakeValid(Transform('geom', 3405)), zone_geo_3405
            ),
            flooded_area=Area('intersected_3405'),
            flooded_part_4326=Transform('intersected_3405', 4326),
        )
        .order_by('-flooded_area')
    )
    logger.debug(f'Số công trình giao cắt với vùng ngập: {len(affected_buildings_qs)}')
    affected_buildings = []
    total_building_area_m2 = 0.0
    for building in affected_buildings_qs:
        area_m2 = (
            round(building.flooded_area.sq_m, 2) if building.flooded_area else 0.0
        )
        if area_m2 <= 0:
            continue

        total_building_area_m2 += area_m2
        affected_buildings.append({
            'id': building.osm_id,
            'code': building.code,
            'fclass': building.fclass,
            'name': building.name,
            'type': building.type,
            'flooded_area_m2': area_m2,
            'flooded_part_geojson': (
                json.loads(building.flooded_part_4326.geojson)
                if building.flooded_part_4326
                else None
            ),
        })
        
    affected_pois = [
        {
            'id': poi.osm_id,
            'code': poi.code,
            'fclass': poi.fclass,
            'name': poi.name,
            'source': model._meta.db_table,
        }
        for model in (Pois, PoisA)
        for poi in model.objects.filter(geom__intersects=zone.geom)
    ]
    logger.debug(f'Số địa điểm nằm trong vùng ngập: {len(affected_pois)}')

    return {
        'summary': {
            'total_affected_roads': len(affected_roads),
            'total_flooded_roads_length_m': round(total_road_length_m, 2),
            'total_affected_buildings': len(affected_buildings),
            'total_flooded_buildings_area_m2': round(total_building_area_m2, 2),
            'total_affected_pois': len(affected_pois),
        },
        'affected_roads': affected_roads,
        'affected_buildings': affected_buildings,
        'affected_pois': affected_pois,
    }
    
# from flood.services import get_flood_zone_spatial_impact
# zone = FloodZone.objects.all()[0]
# get_flood_zone_spatial_impact(zone)