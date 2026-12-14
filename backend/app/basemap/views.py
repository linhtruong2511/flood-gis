import json

from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_gis.filters import InBBoxFilter
from django.contrib.gis.db.models import Union
from core.utils import parse_bool_query_param
from .models import (
    AdministrativeBoundary,
    Buildings,
    Pois,
    PoisA,
    Roads,
    Water,
)
from .serializers import (
    BuildingsSerializer,
    PoisASerializer,
    PoisSerializer,
    RoadsSerializer,
    WaterSerializer,
)


class BaseGeoViewSet(viewsets.ReadOnlyModelViewSet):
    """Base ViewSet hỗ trợ lọc theo Bounding Box và tắt phân trang mặc định nếu cần trả full GeoJSON."""

    bbox_filter_field = "geom"
    filter_backends = (InBBoxFilter,)
    bbox_filter_include_overlapping = True
    pagination_class = None


class BuildingViewSet(BaseGeoViewSet):
    queryset = Buildings.objects.all()
    serializer_class = BuildingsSerializer


class PoisAViewSet(BaseGeoViewSet):
    queryset = PoisA.objects.all()
    serializer_class = PoisASerializer


class PoisViewSet(BaseGeoViewSet):
    queryset = Pois.objects.all()
    serializer_class = PoisSerializer


class RoadsViewSet(BaseGeoViewSet):
    queryset = Roads.objects.all()
    serializer_class = RoadsSerializer


class WaterViewSet(BaseGeoViewSet):
    queryset = Water.objects.all()
    serializer_class = WaterSerializer


class AdminUnitListView(APIView):
    """Danh mục đơn vị hành chính phục vụ tra cứu và bộ lọc vùng ngập."""

    permission_classes = [AllowAny]

    def get(self, request):
        include_geom = parse_bool_query_param(
            request.query_params.get("include_geom"),
            field_name="include_geom",
            default=False,
        )
        qs = AdministrativeBoundary.objects.all().order_by(
            "province_name", "commune_name", "gid"
        )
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
