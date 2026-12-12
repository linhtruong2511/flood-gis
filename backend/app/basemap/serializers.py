from rest_framework_gis.serializers import GeoFeatureModelSerializer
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


class AdministrativeBoundarySerializer(GeoFeatureModelSerializer):
    class Meta:
        model = AdministrativeBoundary
        geo_field = "geom"
        id_field = "gid"
        fields = (
            "gid",
            "province_name",
            "province_code",
            "commune_name",
            "commune_code",
            "population",
            "area",
            "note",
        )


class AreaOfInterestSerializer(GeoFeatureModelSerializer):
    class Meta:
        model = AreaOfInterest
        geo_field = "geom"
        id_field = "gid"
        fields = (
            "gid",
            "emsr_id",
            "glide_no",
            "area_id",
            "locality",
            "map_type",
        )


class BuildingAoi03Serializer(GeoFeatureModelSerializer):
    class Meta:
        model = BuildingAoi03
        geo_field = "geom"
        id_field = "gid"
        fields = (
            "gid",
            "osm_id",
            "code",
            "fclass",
            "name",
            "type",
        )


class FloodsAoi03Serializer(GeoFeatureModelSerializer):
    class Meta:
        model = FloodsAoi03
        geo_field = "geom"
        id_field = "gid"
        fields = (
            "gid",
            "area",
            "source",
            "start_time",
            "end_time",
            "avg_depth",
            "region_id",
            "reg_name",
        )


class PoinsAAoi03Serializer(GeoFeatureModelSerializer):
    class Meta:
        model = PoinsAAoi03
        geo_field = "geom"
        id_field = "gid"
        fields = (
            "gid",
            "osm_id",
            "code",
            "fclass",
            "name",
        )


class PoinsAoi03Serializer(GeoFeatureModelSerializer):
    class Meta:
        model = PoinsAoi03
        geo_field = "geom"
        id_field = "gid"
        fields = (
            "gid",
            "osm_id",
            "code",
            "fclass",
            "name",
        )


class RoadsAoi03Serializer(GeoFeatureModelSerializer):
    class Meta:
        model = RoadsAoi03
        geo_field = "geom"
        id_field = "gid"
        fields = (
            "gid",
            "osm_id",
            "code",
            "fclass",
            "name",
            "ref",
            "oneway",
            "maxspeed",
            "layer",
            "bridge",
            "tunnel",
        )


class WaterAoi03Serializer(GeoFeatureModelSerializer):
    class Meta:
        model = WaterAoi03
        geo_field = "geom"
        id_field = "gid"
        fields = (
            "gid",
            "osm_id",
            "code",
            "fclass",
            "name",
        )