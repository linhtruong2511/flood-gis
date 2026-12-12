from django.contrib.gis import admin
from .models import (
    AdministrativeBoundary,
    AreaOfInterest,
    BuildingAoi03,
    FloodsAoi03,
    PoinsAAoi03,
    PoinsAoi03,
    RoadsAoi03,
    WaterAoi03,
)


@admin.register(AdministrativeBoundary)
class AdministrativeBoundaryAdmin(admin.GISModelAdmin):
    list_display = ("gid", "province_name", "province_code", "commune_name", "commune_code", "population", "area")
    search_fields = ("province_name", "province_code", "commune_name", "commune_code")
    list_filter = ("province_name",)


@admin.register(AreaOfInterest)
class AreaOfInterestAdmin(admin.GISModelAdmin):
    list_display = ("gid", "emsr_id", "glide_no", "area_id", "locality", "map_type")
    search_fields = ("emsr_id", "glide_no", "area_id", "locality")
    list_filter = ("map_type",)


@admin.register(BuildingAoi03)
class BuildingAoi03Admin(admin.GISModelAdmin):
    list_display = ("gid", "osm_id", "name", "fclass", "type", "code")
    search_fields = ("osm_id", "name", "fclass", "type")
    list_filter = ("fclass", "type")


@admin.register(FloodsAoi03)
class FloodsAoi03Admin(admin.GISModelAdmin):
    list_display = ("gid", "region_id", "reg_name", "area", "avg_depth", "source", "start_time", "end_time")
    search_fields = ("region_id", "reg_name", "source")
    list_filter = ("source", "start_time", "end_time")


@admin.register(PoinsAAoi03)
class PoinsAAoi03Admin(admin.GISModelAdmin):
    list_display = ("gid", "osm_id", "name", "fclass", "code")
    search_fields = ("osm_id", "name", "fclass")
    list_filter = ("fclass",)


@admin.register(PoinsAoi03)
class PoinsAoi03Admin(admin.GISModelAdmin):
    list_display = ("gid", "osm_id", "name", "fclass", "code")
    search_fields = ("osm_id", "name", "fclass")
    list_filter = ("fclass",)


@admin.register(RoadsAoi03)
class RoadsAoi03Admin(admin.GISModelAdmin):
    list_display = ("gid", "osm_id", "name", "ref", "fclass", "oneway", "maxspeed", "bridge", "tunnel")
    search_fields = ("osm_id", "name", "ref", "fclass")
    list_filter = ("fclass", "oneway", "bridge", "tunnel")


@admin.register(WaterAoi03)
class WaterAoi03Admin(admin.GISModelAdmin):
    list_display = ("gid", "osm_id", "name", "fclass", "code")
    search_fields = ("osm_id", "name", "fclass")
    list_filter = ("fclass",)