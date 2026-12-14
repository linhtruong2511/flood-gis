from decimal import Decimal

from django.db.models import Count, DecimalField, Q, Sum
from django.db.models.functions import Coalesce
from django.http import HttpResponse
from rest_framework.decorators import action
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.viewsets import ModelViewSet

from core.utils import (
    parse_bool_query_param,
    parse_non_negative_float_param,
    parse_non_negative_int_param,
)
from .export import export_flood_zone_detail, export_search_results
from .models import FloodEvent, FloodZone
from .search import search_flood_zones
from .serializers import (
    FloodEventSerializer,
    FloodZoneDetailSerializer,
    FloodZoneListGeoSerializer,
    FloodZoneSerializer,
)
from .services import MAX_BUFFER_M, get_flood_zone_spatial_impact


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
                ),
                total_area_ha=Coalesce(
                    Sum(
                        "flood_zones__area_ha",
                        filter=Q(flood_zones__is_cancelled=False),
                    ),
                    Decimal("0.0000"),
                    output_field=DecimalField(max_digits=14, decimal_places=4),
                ),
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
            standalone_param = request.query_params.get("standalone")
            if standalone_param is not None and standalone_param != "":
                if parse_bool_query_param(
                    standalone_param, field_name="standalone", default=False
                ):
                    queryset = queryset.filter(flood_event__isnull=True)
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
        if self.action in ("list", "retrieve", "impact", "search"):
            return [AllowAny()]
        if self.action in ("export_search", "export_detail"):
            return [IsAuthenticated()]
        return super().get_permissions()

    @action(detail=False, methods=["post"], url_path="search")
    def search(self, request):
        """Tra cứu vùng ngập đa tiêu chí kết hợp không gian và thuộc tính (UC006)."""
        result = search_flood_zones(request.data)
        return Response(result)

    @action(detail=False, methods=["post"], url_path="export")
    def export_search(self, request):
        """Xuất kết quả tra cứu/danh sách vùng ngập (UC007, yêu cầu đăng nhập)."""
        data_bytes, content_type, filename = export_search_results(request.data)
        response = HttpResponse(data_bytes, content_type=content_type)
        response["Content-Disposition"] = f'attachment; filename="{filename}"'
        return response

    @action(detail=True, methods=["post"], url_path="export")
    def export_detail(self, request, pk=None):
        """Xuất thông tin chi tiết và tác động của 1 vùng ngập (UC007, yêu cầu đăng nhập)."""
        zone = self.get_object()
        data_bytes, content_type, filename = export_flood_zone_detail(
            zone, request.data
        )
        response = HttpResponse(data_bytes, content_type=content_type)
        response["Content-Disposition"] = f'attachment; filename="{filename}"'
        return response

    @action(detail=True, methods=["get"], url_path="impact")
    def impact(self, request, pk=None):
        """Trả về thống kê và danh sách đối tượng hạ tầng bị ảnh hưởng bởi vùng ngập."""
        zone = self.get_object()
        include_geom = parse_bool_query_param(
            request.query_params.get("include_geom"),
            field_name="include_geom",
            default=False,
        )
        limit = parse_non_negative_int_param(
            request.query_params.get("limit"), "limit", default=None
        )
        offset = parse_non_negative_int_param(
            request.query_params.get("offset"), "offset", default=0
        )
        buffer_m = parse_non_negative_float_param(
            request.query_params.get("buffer_m"),
            "buffer_m",
            default=0.0,
            max_value=MAX_BUFFER_M,
        )
        impact_data = get_flood_zone_spatial_impact(
            zone,
            include_geom=include_geom,
            limit=limit,
            offset=offset,
            buffer_m=buffer_m,
        )
        return Response(impact_data)
