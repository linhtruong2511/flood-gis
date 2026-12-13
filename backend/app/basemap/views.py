import json

from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework_gis.filters import InBBoxFilter
from django.contrib.gis.db.models import Union
from .models import (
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


# class AdministrativeBoundaryViewSet(BaseGeoViewSet):
#     queryset = AdministrativeBoundary.objects.all()
#     serializer_class = AdministrativeBoundarySerializer

#     @action(detail=False, methods=['get'], url_path='provinces')
#     def provinces(self, request):
#         """
#         Gộp tất cả các phường/xã theo từng tỉnh thành 1 polygon duy nhất.
#         """
#         # 1. Lấy queryset gốc (kế thừa luôn các filter như in_bbox nếu BaseGeoViewSet có hỗ trợ,
#         # hoặc dùng self.get_queryset() nếu muốn lấy toàn bộ tỉnh không bị cắt theo khung nhìn)
#         qs = self.get_queryset()

#         # 2. Nhóm theo tỉnh và gộp hình học trực tiếp trên PostGIS bằng Union
#         # Dùng SimplifyPreserveTopology(0.0005) giúp làm nhẹ geometry khi zoom xa (tùy chọn)
#         merged_qs = (
#             qs.values('province_code', 'province_name')
#             .annotate(
#                 merged_geom=Union('geom')
#             )
#         )

#         # 3. Đóng gói kết quả thành chuẩn GeoJSON FeatureCollection
#         features = []
#         for item in merged_qs:
#             geom = item['merged_geom']
#             if not geom:
#                 continue

#             features.append({
#                 "type": "Feature",
#                 "properties": {
#                     "province_code": item['province_code'],
#                     "province_name": item['province_name'],
#                 },
#                 "geometry": json.loads(geom.geojson)
#             })

#         return Response({
#             "type": "FeatureCollection",
#             "features": features
#         })

# class AreaOfInterestViewSet(BaseGeoViewSet):
#     queryset = AreaOfInterest.objects.all()
#     serializer_class = AreaOfInterestSerializer


class BuildingViewSet(BaseGeoViewSet):
    queryset = Buildings.objects.all()
    serializer_class = BuildingsSerializer


# class FloodsViewSet(BaseGeoViewSet):
#     queryset = Floods.objects.all()
#     serializer_class = FloodsSerializer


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
