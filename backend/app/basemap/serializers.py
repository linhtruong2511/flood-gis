from rest_framework_gis.serializers import GeoFeatureModelSerializer
from .models import (
    Buildings,
    Pois,
    PoisA,
    Roads,
    Water,
)


class BuildingsSerializer(GeoFeatureModelSerializer):
    class Meta:
        model = Buildings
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


class PoisSerializer(GeoFeatureModelSerializer):
    class Meta:
        model = Pois
        geo_field = "geom"
        id_field = "gid"
        fields = (
            "gid",
            "osm_id",
            "code",
            "fclass",
            "name",
        )


class PoisASerializer(GeoFeatureModelSerializer):
    class Meta:
        model = PoisA
        geo_field = "geom"
        id_field = "gid"
        fields = (
            "gid",
            "osm_id",
            "code",
            "fclass",
            "name",
        )


class RoadsSerializer(GeoFeatureModelSerializer):
    class Meta:
        model = Roads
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


class WaterSerializer(GeoFeatureModelSerializer):
    class Meta:
        model = Water
        geo_field = "geom"
        id_field = "gid"
        fields = (
            "gid",
            "osm_id",
            "code",
            "fclass",
            "name",
        )