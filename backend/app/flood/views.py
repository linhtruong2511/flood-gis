from decimal import Decimal
import json

from django.db.models import Count, DecimalField, Q, Sum
from django.db.models.functions import Coalesce
from rest_framework.decorators import action
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.viewsets import ModelViewSet

from basemap.models import AdministrativeBoundary
from core.utils import (
    parse_bool_query_param,
    parse_non_negative_float_param,
    parse_non_negative_int_param,
)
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
                if parse_bool_query_param(standalone_param, field_name="standalone", default=False):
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
        return super().get_permissions()

    @action(detail=False, methods=["post"], url_path="search")
    def search(self, request):
        """Tra cứu vùng ngập đa tiêu chí kết hợp không gian và thuộc tính (UC006)."""
        result = search_flood_zones(request.data)
        return Response(result)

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


class AdminUnitListView(APIView):
    """Danh mục đơn vị hành chính phục vụ bộ lọc tra cứu vùng ngập (UC006)."""

    permission_classes = [AllowAny]

    def get(self, request):
        include_geom = parse_bool_query_param(
            request.query_params.get("include_geom"),
            field_name="include_geom",
            default=False,
        )
        qs = AdministrativeBoundary.objects.all().order_by("province_name", "commune_name", "gid")
        if not include_geom:
            qs = qs.defer("geom")

        items = [
            {
                "id": unit.gid,
                "province_code": unit.province_code,
                "province_name": unit.province_name,
                "commune_code": unit.commune_code,
                "commune_name": unit.commune_name,
                "population": unit.population,
                "geom_geojson": (
                    json.loads(unit.geom.geojson)
                    if include_geom and unit.geom
                    else None
                ),
            }
            for unit in qs
        ]
        return Response(items)