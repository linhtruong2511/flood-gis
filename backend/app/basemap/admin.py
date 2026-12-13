from django.contrib.gis import admin
from .models import (
    Buildings,
    Pois,
    PoisA,
    Roads,
    Water,
)


@admin.register(Buildings)
class BuildingAoi03Admin(admin.GISModelAdmin):
    list_display = ("gid", "osm_id", "name", "fclass", "type", "code")
    search_fields = ("osm_id", "name", "fclass", "type")
    list_filter = ("fclass", "type")


@admin.register(PoisA)
class PoisAAoi03Admin(admin.GISModelAdmin):
    list_display = ("gid", "osm_id", "name", "fclass", "code")
    search_fields = ("osm_id", "name", "fclass")
    list_filter = ("fclass",)


@admin.register(Pois)
class PoisAoi03Admin(admin.GISModelAdmin):
    list_display = ("gid", "osm_id", "name", "fclass", "code")
    search_fields = ("osm_id", "name", "fclass")
    list_filter = ("fclass",)


@admin.register(Roads)
class RoadsAoi03Admin(admin.GISModelAdmin):
    list_display = (
        "gid",
        "osm_id",
        "name",
        "ref",
        "fclass",
        "oneway",
        "maxspeed",
        "bridge",
        "tunnel",
    )
    search_fields = ("osm_id", "name", "ref", "fclass")
    list_filter = ("fclass", "oneway", "bridge", "tunnel")


@admin.register(Water)
class WaterAoi03Admin(admin.GISModelAdmin):
    list_display = ("gid", "osm_id", "name", "fclass", "code")
    search_fields = ("osm_id", "name", "fclass")
    list_filter = ("fclass",)
