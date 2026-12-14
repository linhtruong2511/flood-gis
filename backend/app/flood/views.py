import math

from django.db.models import Count, Q
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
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
from .services import MAX_BUFFER_M, get_flood_zone_spatial_impact


_TRUE_VALUES = {"true", "1", "yes", "on"}
_FALSE_VALUES = {"false", "0", "no", "off"}


def _parse_bool_query_param(raw_value: str | None, default: bool = False) -> bool:
    """Chuyển chuỗi query param boolean sang bool, báo lỗi 400 nếu không hợp lệ."""
    if raw_value is None or raw_value == "":
        return default
    normalized = raw_value.strip().lower()
    if normalized in _TRUE_VALUES:
        return True
    if normalized in _FALSE_VALUES:
        return False
    raise ValidationError(
        {"include_geom": "Giá trị include_geom không hợp lệ (hỗ trợ true/false)."}
    )


def _parse_non_negative_int_param(
    raw_value: str | None,
    field_name: str,
    default: int | None = None,
) -> int | None:
    """Chuyển query param số nguyên không âm, báo lỗi 400 nếu sai định dạng."""
    if raw_value is None or raw_value == "":
        return default
    try:
        value = int(raw_value)
    except (TypeError, ValueError) as exc:
        raise ValidationError(
            {field_name: f"Tham số {field_name} phải là số nguyên không âm."}
        ) from exc
    if value < 0:
        raise ValidationError(
            {field_name: f"Tham số {field_name} phải lớn hơn hoặc bằng 0."}
        )
    return value


def _parse_non_negative_float_param(
    raw_value: str | None,
    field_name: str,
    default: float = 0.0,
    max_value: float = MAX_BUFFER_M,
) -> float:
    """Chuyển query param số thực không âm, báo lỗi 400 nếu sai định dạng hoặc vượt ngưỡng."""
    if raw_value is None or raw_value.strip() == "":
        return default
    try:
        value = float(raw_value.strip())
    except (TypeError, ValueError) as exc:
        raise ValidationError(
            {field_name: f"Tham số {field_name} phải là số không âm."}
        ) from exc
    if not math.isfinite(value) or value < 0:
        raise ValidationError(
            {field_name: f"Tham số {field_name} phải lớn hơn hoặc bằng 0."}
        )
    if value > max_value:
        raise ValidationError(
            {field_name: f"Tham số {field_name} không được vượt quá {int(max_value)} m."}
        )
    return value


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
        include_geom = _parse_bool_query_param(
            request.query_params.get("include_geom"), default=False
        )
        limit = _parse_non_negative_int_param(
            request.query_params.get("limit"), "limit", default=None
        )
        offset = _parse_non_negative_int_param(
            request.query_params.get("offset"), "offset", default=0
        )
        buffer_m = _parse_non_negative_float_param(
            request.query_params.get("buffer_m"), "buffer_m", default=0.0
        )
        impact_data = get_flood_zone_spatial_impact(
            zone,
            include_geom=include_geom,
            limit=limit,
            offset=offset,
            buffer_m=buffer_m,
        )
        return Response(impact_data)