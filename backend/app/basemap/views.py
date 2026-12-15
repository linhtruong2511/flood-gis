import json

from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_gis.filters import InBBoxFilter
from django.contrib.gis.db.models import Union
from core.permissions import IsAdminRole
from core.utils import parse_bool_query_param, parse_optional_int
from users.services import get_user_allowed_commune_gids
from .services import (
    get_base_layer_dataset_detail,
    get_base_layer_dataset_features,
    import_basemap_upload,
    inspect_basemap_upload,
    list_base_layer_datasets,
)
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
        assigned_only = parse_bool_query_param(
            request.query_params.get("assigned_only"),
            field_name="assigned_only",
            default=False,
        )

        raw_ids = request.query_params.get("ids")
        filter_ids: list[int] | None = None
        if raw_ids is not None and raw_ids.strip():
            filter_ids = []
            for token in raw_ids.split(","):
                stripped = token.strip()
                if not stripped:
                    continue
                parsed_id = parse_optional_int(
                    stripped,
                    "ids",
                    label="Mã đơn vị hành chính",
                    min_value=1,
                )
                if parsed_id is not None and parsed_id not in filter_ids:
                    filter_ids.append(parsed_id)

        qs = AdministrativeBoundary.objects.all().order_by(
            "province_name", "commune_name", "gid"
        )
        if assigned_only:
            allowed_gids = get_user_allowed_commune_gids(request.user)
            if allowed_gids is not None:
                if not allowed_gids:
                    return Response([])
                qs = qs.filter(gid__in=allowed_gids)

        if filter_ids:
            qs = qs.filter(gid__in=filter_ids)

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


def _extract_uploaded_files(request) -> list:
    files = list(request.FILES.getlist("files"))
    if not files:
        single = request.FILES.get("file")
        if single is not None:
            files = [single]
    return files


class BasemapDatasetListView(APIView):
    """Danh sách các bộ dữ liệu nền cho trang Quản lý dữ liệu nền của Quản trị viên."""

    permission_classes = [IsAdminRole]

    def get(self, request):
        return Response(list_base_layer_datasets())


class BasemapDatasetDetailView(APIView):
    """Chi tiết thông tin, cấu trúc cột và lịch sử cập nhật của một bộ dữ liệu nền."""

    permission_classes = [IsAdminRole]

    def get(self, request, layer_key: str):
        return Response(get_base_layer_dataset_detail(layer_key))


class BasemapDatasetFeaturesView(APIView):
    """Truy vấn đối tượng GeoJSON theo khung nhìn viewport (bbox) hiện tại của bản đồ."""

    permission_classes = [IsAdminRole]

    def get(self, request, layer_key: str):
        payload = get_base_layer_dataset_features(
            layer_key,
            bbox_raw=request.query_params.get("bbox"),
            zoom_raw=request.query_params.get("zoom"),
            limit_raw=request.query_params.get("limit"),
        )
        return Response(payload)


class BasemapDatasetInspectView(APIView):
    """Kiểm tra tự động định dạng tệp, hệ tọa độ, ánh xạ cột và mẫu dữ liệu trước khi nạp."""

    permission_classes = [IsAdminRole]
    parser_classes = [MultiPartParser, FormParser]

    def post(self, request, layer_key: str):
        payload = inspect_basemap_upload(
            layer_key=layer_key,
            uploaded_files=_extract_uploaded_files(request),
            source_srid_raw=request.data.get("source_srid"),
            import_mode_raw=request.data.get("import_mode"),
        )
        return Response(payload)


class BasemapDatasetImportView(APIView):
    """Nạp dữ liệu nền từ SHP (zip/bộ tệp/đơn lẻ), KML, GeoJSON hoặc CSV vào PostGIS."""

    permission_classes = [IsAdminRole]
    parser_classes = [MultiPartParser, FormParser]

    def post(self, request, layer_key: str):
        payload = import_basemap_upload(
            layer_key=layer_key,
            uploaded_files=_extract_uploaded_files(request),
            performed_by=request.user,
            import_mode_raw=request.data.get("import_mode"),
            data_source_raw=request.data.get("data_source"),
            source_srid_raw=request.data.get("source_srid"),
            column_mapping_raw=request.data.get("column_mapping"),
        )
        return Response(payload)
