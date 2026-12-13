from django.db.models import Count, Q
from rest_framework.decorators import action
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.viewsets import ModelViewSet

from .models import FloodEvent, FloodZone
from .serializers import (
    FloodEventSerializer,
    FloodZoneDetailSerializer,
    FloodZoneListGeoSerializer,
    FloodZoneSerializer,
)
from .services import get_flood_zone_spatial_impact


class FloodEventView(ModelViewSet):
    queryset = FloodEvent.objects.all()
    serializer_class = FloodEventSerializer

    def get_queryset(self):
        return (
            super()
            .get_queryset()
            .filter(status=FloodEvent.Status.VISIBLE)
            .annotate(
                zone_count=Count(
                    "flood_zones",
                    filter=Q(flood_zones__is_cancelled=False),
                )
            )
            .order_by("-started_at")
        )

    def get_permissions(self):
        if self.action in ("list", "retrieve"):
            return [AllowAny()]
        return super().get_permissions()


class FloodZoneView(ModelViewSet):
    queryset = FloodZone.objects.all()
    serializer_class = FloodZoneSerializer

    def get_queryset(self):
        queryset = (
            super()
            .get_queryset()
            .select_related("flood_event", "created_by")
            .filter(
                Q(is_cancelled=False)
                & (
                    Q(flood_event__isnull=True)
                    | Q(flood_event__status=FloodEvent.Status.VISIBLE)
                )
            )
        )
        request = getattr(self, "request", None)
        if request is not None:
            flood_event_param = request.query_params.get("flood_event")
            if flood_event_param:
                try:
                    flood_event_id = int(flood_event_param)
                except (TypeError, ValueError):
                    flood_event_id = None
                if flood_event_id is not None and flood_event_id > 0:
                    queryset = queryset.filter(flood_event_id=flood_event_id)
        return queryset

    def get_serializer_class(self):
        if self.action == "list":
            return FloodZoneListGeoSerializer
        if self.action == "retrieve":
            return FloodZoneDetailSerializer
        return super().get_serializer_class()

    def get_permissions(self):
        if self.action in ("list", "retrieve", "impact"):
            return [AllowAny()]
        return super().get_permissions()

    @action(detail=True, methods=["get"], url_path="impact")
    def impact(self, request, pk=None):
        """Trả về thống kê và danh sách đối tượng hạ tầng bị ảnh hưởng bởi vùng ngập."""
        zone = self.get_object()
        impact_data = get_flood_zone_spatial_impact(zone)
        return Response(impact_data)