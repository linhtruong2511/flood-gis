from decimal import Decimal
from rest_framework import serializers
from rest_framework_gis.serializers import GeoFeatureModelSerializer

from users.models import User
from .models import FloodEvent, FloodZone


class FloodEventSerializer(serializers.ModelSerializer):
    zone_count = serializers.IntegerField(read_only=True, default=0)
    total_area_ha = serializers.DecimalField(
        max_digits=14,
        decimal_places=4,
        read_only=True,
        default=Decimal("0.0000"),
    )

    class Meta:
        model = FloodEvent
        fields = "__all__"


class FloodEventSummarySerializer(serializers.ModelSerializer):
    """Thông tin tóm tắt sự kiện ngập gắn với vùng ngập."""

    class Meta:
        model = FloodEvent
        fields = (
            "id",
            "code",
            "name",
            "event_type",
            "started_at",
            "ended_at",
            "status",
        )


class FloodZoneCreatorSerializer(serializers.ModelSerializer):
    """Thông tin công khai tối giản của người tạo vùng ngập."""

    class Meta:
        model = User
        fields = ("id", "username")


class FloodZoneSerializer(serializers.ModelSerializer):
    class Meta:
        model = FloodZone
        fields = "__all__"


class FloodZoneListGeoSerializer(GeoFeatureModelSerializer):
    """Serializer GeoJSON FeatureCollection gọn cho danh sách vùng ngập trên bản đồ."""

    is_active = serializers.SerializerMethodField()

    class Meta:
        model = FloodZone
        geo_field = "geom"
        id_field = "id"
        fields = (
            "id",
            "code",
            "flood_event",
            "boundary_type",
            "severity_level",
            "max_depth_cm",
            "avg_depth_cm",
            "area_ha",
            "started_at",
            "ended_at",
            "is_active",
            "geom",
        )

    def get_is_active(self, obj: FloodZone) -> bool:
        """Vùng ngập đang diễn ra khi chưa có thời điểm kết thúc (BR-01)."""
        return obj.ended_at is None


class FloodZoneDetailSerializer(GeoFeatureModelSerializer):
    """Serializer GeoJSON Feature cho API xem chi tiết 1 vùng ngập."""

    flood_event = FloodEventSummarySerializer(read_only=True)
    created_by = FloodZoneCreatorSerializer(read_only=True)
    is_active = serializers.SerializerMethodField()

    class Meta:
        model = FloodZone
        geo_field = "geom"
        id_field = "id"
        fields = (
            "id",
            "code",
            "flood_event",
            "boundary_type",
            "center_point",
            "estimated_radius_m",
            "geom",
            "started_at",
            "ended_at",
            "is_active",
            "max_depth_cm",
            "avg_depth_cm",
            "severity_level",
            "area_ha",
            "data_source",
            "note",
            "photos",
            "created_by",
            "is_cancelled",
            "created_at",
            "updated_at",
        )

    def get_is_active(self, obj: FloodZone) -> bool:
        """Vùng ngập đang diễn ra khi chưa có thời điểm kết thúc (BR-01)."""
        return obj.ended_at is None