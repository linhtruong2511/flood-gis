from decimal import Decimal

from django.core.paginator import Paginator
from django.db import transaction
from django.db.models import Count, DecimalField, Exists, OuterRef, Q, Sum
from django.db.models.functions import Coalesce
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.viewsets import ModelViewSet, ReadOnlyModelViewSet

from basemap.models import AdministrativeBoundary
from core.permissions import (
    IsAdminRole,
    IsOfficerOrAdminRole,
    is_admin_user,
    is_officer_or_admin_user,
)
from core.utils import (
    parse_bool_query_param,
    parse_non_negative_float_param,
    parse_non_negative_int_param,
    parse_optional_int,
)
from users.services import get_user_allowed_commune_gids
from .audit import (
    export_audit_logs_csv,
    filter_audit_logs_queryset,
    record_audit_log,
    serialize_flood_event_snapshot,
)
from .export import export_flood_zone_detail, export_search_results
from .models import AuditLog, FloodEvent, FloodNotification, FloodZone
from .search import search_flood_zones
from .serializers import (
    AuditLogSerializer,
    FloodEventSerializer,
    FloodEventWriteSerializer,
    FloodNotificationSerializer,
    FloodZoneDetailSerializer,
    FloodZoneListGeoSerializer,
    FloodZoneSerializer,
)
from .services import MAX_BUFFER_M, get_flood_zone_spatial_impact
from .zone_management import (
    ZoneWorkflowConflict,
    cancel_flood_zone,
    compute_affected_communes_for_geom,
    restore_flood_zone,
    save_or_update_flood_zone,
    upload_flood_zone_photo,
)


def _parse_confirm_flag(raw_value) -> bool:
    if isinstance(raw_value, bool):
        return raw_value
    if raw_value is None or raw_value == "":
        return False
    return parse_bool_query_param(str(raw_value), field_name="confirm_out_of_range", default=False)


def _find_out_of_range_zones(event: FloodEvent, new_started_at, new_ended_at) -> list[dict]:
    """Liệt kê các vùng ngập thuộc đợt có thời gian nằm ngoài khoảng thời gian mới của đợt (BR-01)."""
    out_of_range: list[dict] = []
    zones = event.flood_zones.filter(is_cancelled=False).order_by("started_at", "code")
    for zone in zones:
        reasons: list[str] = []
        if zone.started_at < new_started_at:
            reasons.append("Bắt đầu trước thời điểm bắt đầu mới của đợt")
        if new_ended_at is not None:
            if zone.started_at > new_ended_at:
                reasons.append("Bắt đầu sau thời điểm kết thúc mới của đợt")
            if zone.ended_at is None:
                reasons.append("Vùng vẫn đang ngập trong khi đợt đã có thời điểm kết thúc")
            elif zone.ended_at > new_ended_at:
                reasons.append("Kết thúc sau thời điểm kết thúc mới của đợt")
        if reasons:
            out_of_range.append(
                {
                    "id": zone.id,
                    "code": zone.code,
                    "started_at": zone.started_at.isoformat(),
                    "ended_at": zone.ended_at.isoformat() if zone.ended_at else None,
                    "reasons": reasons,
                }
            )
    return out_of_range


class FloodEventView(ModelViewSet):
    queryset = FloodEvent.objects.all()
    serializer_class = FloodEventSerializer

    def _annotated_queryset(self):
        return (
            super()
            .get_queryset()
            .annotate(
                zone_count=Count(
                    "flood_zones",
                    filter=Q(flood_zones__is_cancelled=False),
                ),
                has_zones=Exists(
                    FloodZone.objects.filter(flood_event_id=OuterRef("pk"))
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

    def get_queryset(self):
        qs = self._annotated_queryset()
        if self.action in ("update", "partial_update", "destroy", "hide", "unhide"):
            return qs

        request = getattr(self, "request", None)
        include_hidden = False
        if request is not None:
            include_hidden = parse_bool_query_param(
                request.query_params.get("include_hidden"),
                field_name="include_hidden",
                default=False,
            )
        if include_hidden and request is not None and is_admin_user(request.user):
            return qs
        return qs.filter(status=FloodEvent.Status.VISIBLE)

    def get_serializer_class(self):
        if self.action in ("create", "update", "partial_update"):
            return FloodEventWriteSerializer
        return FloodEventSerializer

    def get_permissions(self):
        if self.action in ("list", "retrieve"):
            return [AllowAny()]
        return [IsAdminRole()]

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            event = serializer.save(created_by=request.user)
            record_audit_log(
                entity_type=AuditLog.EntityType.FLOOD_EVENT,
                entity_id=event.id,
                action=AuditLog.Action.CREATE,
                performed_by=request.user,
                old_values=None,
                new_values=serialize_flood_event_snapshot(event),
            )
        annotated = self._annotated_queryset().get(pk=event.pk)
        return Response(
            FloodEventSerializer(annotated).data,
            status=status.HTTP_201_CREATED,
        )

    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        serializer = self.get_serializer(instance, data=request.data, partial=partial)
        serializer.is_valid(raise_exception=True)

        new_started_at = serializer.validated_data.get("started_at", instance.started_at)
        new_ended_at = serializer.validated_data.get("ended_at", instance.ended_at)
        confirm_out_of_range = _parse_confirm_flag(request.data.get("confirm_out_of_range"))

        out_of_range_zones = _find_out_of_range_zones(instance, new_started_at, new_ended_at)
        if out_of_range_zones and not confirm_out_of_range:
            return Response(
                {
                    "code": "ZONES_OUT_OF_EVENT_RANGE",
                    "detail": "Có vùng ngập thuộc đợt có thời gian nằm ngoài thời gian mới của đợt.",
                    "out_of_range_zones": out_of_range_zones,
                },
                status=status.HTTP_409_CONFLICT,
            )

        with transaction.atomic():
            old_values = serialize_flood_event_snapshot(instance)
            updated = serializer.save()
            record_audit_log(
                entity_type=AuditLog.EntityType.FLOOD_EVENT,
                entity_id=updated.id,
                action=AuditLog.Action.UPDATE,
                performed_by=request.user,
                old_values=old_values,
                new_values=serialize_flood_event_snapshot(updated),
            )
        annotated = self._annotated_queryset().get(pk=updated.pk)
        return Response(FloodEventSerializer(annotated).data, status=status.HTTP_200_OK)

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if instance.flood_zones.exists():
            return Response(
                {
                    "code": "EVENT_HAS_ZONES",
                    "detail": "Đợt ngập đã có vùng ngập, chỉ có thể ẩn.",
                    "can_hide": True,
                    "zone_count": instance.flood_zones.filter(is_cancelled=False).count(),
                    "total_zone_records": instance.flood_zones.count(),
                },
                status=status.HTTP_409_CONFLICT,
            )

        with transaction.atomic():
            old_values = serialize_flood_event_snapshot(instance)
            event_id = instance.id
            instance.delete()
            record_audit_log(
                entity_type=AuditLog.EntityType.FLOOD_EVENT,
                entity_id=event_id,
                action=AuditLog.Action.DELETE,
                performed_by=request.user,
                old_values=old_values,
                new_values=None,
            )
        return Response({"detail": "Xóa đợt ngập thành công."}, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="hide")
    def hide(self, request, pk=None):
        """Ẩn đợt ngập (UC012)."""
        instance = self.get_object()
        with transaction.atomic():
            if instance.status != FloodEvent.Status.HIDDEN:
                old_values = serialize_flood_event_snapshot(instance)
                instance.status = FloodEvent.Status.HIDDEN
                instance.save(update_fields=["status"])
                record_audit_log(
                    entity_type=AuditLog.EntityType.FLOOD_EVENT,
                    entity_id=instance.id,
                    action=AuditLog.Action.HIDE,
                    performed_by=request.user,
                    old_values=old_values,
                    new_values=serialize_flood_event_snapshot(instance),
                )
        annotated = self._annotated_queryset().get(pk=instance.pk)
        return Response(FloodEventSerializer(annotated).data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="unhide")
    def unhide(self, request, pk=None):
        """Hiện lại đợt ngập đã ẩn (UC012)."""
        instance = self.get_object()
        with transaction.atomic():
            if instance.status != FloodEvent.Status.VISIBLE:
                old_values = serialize_flood_event_snapshot(instance)
                instance.status = FloodEvent.Status.VISIBLE
                instance.save(update_fields=["status"])
                record_audit_log(
                    entity_type=AuditLog.EntityType.FLOOD_EVENT,
                    entity_id=instance.id,
                    action=AuditLog.Action.UNHIDE,
                    performed_by=request.user,
                    old_values=old_values,
                    new_values=serialize_flood_event_snapshot(instance),
                )
        annotated = self._annotated_queryset().get(pk=instance.pk)
        return Response(FloodEventSerializer(annotated).data, status=status.HTTP_200_OK)


class FloodZoneView(ModelViewSet):
    queryset = FloodZone.objects.all()
    serializer_class = FloodZoneSerializer

    def get_queryset(self):
        queryset = super().get_queryset().select_related("flood_event", "created_by")
        request = getattr(self, "request", None)
        user = getattr(request, "user", None) if request is not None else None

        include_cancelled = False
        if self.action == "restore":
            include_cancelled = True
        elif request is not None and is_officer_or_admin_user(user):
            include_cancelled = parse_bool_query_param(
                request.query_params.get("include_cancelled"),
                field_name="include_cancelled",
                default=False,
            )

        if not include_cancelled:
            queryset = queryset.filter(is_cancelled=False)

        if not is_admin_user(user):
            queryset = queryset.filter(
                Q(flood_event__isnull=True)
                | Q(flood_event__status=FloodEvent.Status.VISIBLE)
            )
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
        if self.action == "restore":
            return [IsAdminRole()]
        if self.action in (
            "create",
            "update",
            "partial_update",
            "destroy",
            "cancel",
            "upload_photo",
            "manage_list",
        ):
            return [IsOfficerOrAdminRole()]
        return super().get_permissions()

    def create(self, request, *args, **kwargs):
        try:
            outcome = save_or_update_flood_zone(user=request.user, data=request.data)
        except ZoneWorkflowConflict as conflict:
            return Response(conflict.payload, status=conflict.http_status)

        saved_zone = outcome["zone"]
        return Response(
            {
                "zone": FloodZoneDetailSerializer(saved_zone).data,
                "affected_admin_units": outcome["affected_admin_units"],
                "was_clipped": outcome["was_clipped"],
                "clipping_notice": outcome["clipping_notice"],
                "encroached_units": outcome["encroached_units"],
                "notifications_sent_count": outcome["notifications_sent_count"],
            },
            status=status.HTTP_201_CREATED,
        )

    def update(self, request, *args, **kwargs):
        instance = self.get_object()
        try:
            outcome = save_or_update_flood_zone(
                user=request.user,
                data=request.data,
                instance=instance,
            )
        except ZoneWorkflowConflict as conflict:
            return Response(conflict.payload, status=conflict.http_status)

        saved_zone = outcome["zone"]
        return Response(
            {
                "zone": FloodZoneDetailSerializer(saved_zone).data,
                "affected_admin_units": outcome["affected_admin_units"],
                "was_clipped": outcome["was_clipped"],
                "clipping_notice": outcome["clipping_notice"],
                "encroached_units": outcome["encroached_units"],
                "notifications_sent_count": outcome["notifications_sent_count"],
            },
            status=status.HTTP_200_OK,
        )

    def destroy(self, request, *args, **kwargs):
        return Response(
            {
                "code": "ZONE_DELETE_NOT_ALLOWED",
                "detail": "Vùng ngập không được xóa vật lý theo BR-08. Vui lòng sử dụng thao tác hủy vùng ngập.",
            },
            status=status.HTTP_405_METHOD_NOT_ALLOWED,
        )

    @action(detail=True, methods=["post"], url_path="cancel")
    def cancel(self, request, pk=None):
        """Hủy mềm vùng ngập (BR-08, BR-09)."""
        zone = self.get_object()
        cancelled = cancel_flood_zone(user=request.user, zone=zone)
        return Response(
            {
                "detail": f"Đã hủy vùng ngập {cancelled.code}.",
                "zone": FloodZoneDetailSerializer(cancelled).data,
            },
            status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=["post"], url_path="restore")
    def restore(self, request, pk=None):
        """Khôi phục vùng ngập đã hủy (chỉ ADMIN theo BR-08)."""
        zone = self.get_object()
        restored = restore_flood_zone(user=request.user, zone=zone)
        return Response(
            {
                "detail": f"Đã khôi phục vùng ngập {restored.code}.",
                "zone": FloodZoneDetailSerializer(restored).data,
            },
            status=status.HTTP_200_OK,
        )

    @action(
        detail=False,
        methods=["post"],
        url_path="upload-photo",
        parser_classes=[MultiPartParser, FormParser],
    )
    def upload_photo(self, request):
        """Tải ảnh hiện trường lên server cho vùng ngập (FR-02)."""
        uploaded_file = request.FILES.get("file") or request.FILES.get("photo")
        result = upload_flood_zone_photo(uploaded_file)
        return Response(result, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=["get"], url_path="manage-list")
    def manage_list(self, request):
        """Danh sách quản lý vùng ngập (kèm vùng đã hủy, lọc & phân trang cho Cán bộ/Admin)."""
        qs = (
            FloodZone.objects.select_related("flood_event", "created_by")
            .order_by("-updated_at", "-id")
        )
        is_admin = is_admin_user(request.user)
        allowed_gids = get_user_allowed_commune_gids(request.user)

        if not is_admin:
            qs = qs.filter(
                Q(flood_event__isnull=True)
                | Q(flood_event__status=FloodEvent.Status.VISIBLE)
            )
            if not allowed_gids:
                return Response(
                    {
                        "count": 0,
                        "page": 1,
                        "page_size": 20,
                        "total_pages": 0,
                        "results": [],
                    }
                )
            qs = qs.filter(
                geom__intersects=AdministrativeBoundary.objects.filter(
                    gid__in=allowed_gids
                ).values("geom")[:1]
            ) if len(allowed_gids) == 1 else qs

        status_filter = (request.query_params.get("status") or "ALL").strip().upper()
        if status_filter == "CANCELLED":
            qs = qs.filter(is_cancelled=True)
        elif status_filter == "ACTIVE":
            qs = qs.filter(is_cancelled=False, ended_at__isnull=True)
        elif status_filter == "RECEDED":
            qs = qs.filter(is_cancelled=False, ended_at__isnull=False)
        elif status_filter == "NOT_CANCELLED":
            qs = qs.filter(is_cancelled=False)

        severity = (request.query_params.get("severity") or "").strip().upper()
        if severity in FloodZone.SeverityLevel.values:
            qs = qs.filter(severity_level=severity)

        event_id = parse_optional_int(
            request.query_params.get("flood_event"), "flood_event", min_value=1
        )
        if event_id is not None:
            qs = qs.filter(flood_event_id=event_id)

        q = (request.query_params.get("q") or "").strip()
        if q:
            qs = qs.filter(
                Q(code__icontains=q)
                | Q(note__icontains=q)
                | Q(flood_event__name__icontains=q)
                | Q(flood_event__code__icontains=q)
            )

        zones_list = list(qs)
        if not is_admin and allowed_gids is not None:
            # Lọc chính xác các vùng có phần nằm trong các xã được giao (BR-09)
            filtered_zones: list[tuple[FloodZone, list[dict]]] = []
            for z in zones_list:
                communes = compute_affected_communes_for_geom(z.geom)
                if any(c["id"] in allowed_gids for c in communes):
                    filtered_zones.append((z, communes))
        else:
            filtered_zones = [
                (z, compute_affected_communes_for_geom(z.geom)) for z in zones_list
            ]

        page = (
            parse_optional_int(
                request.query_params.get("page"), "page", default=1, min_value=1
            )
            or 1
        )
        page_size = (
            parse_optional_int(
                request.query_params.get("page_size"),
                "page_size",
                default=20,
                min_value=1,
            )
            or 20
        )
        page_size = min(page_size, 100)
        total_count = len(filtered_zones)
        paginator = Paginator(filtered_zones, page_size)
        safe_page = min(page, paginator.num_pages) if paginator.num_pages > 0 else 1
        page_items = paginator.get_page(safe_page).object_list

        results = []
        for zone, communes in page_items:
            results.append(
                {
                    "id": zone.id,
                    "code": zone.code,
                    "flood_event": (
                        {
                            "id": zone.flood_event.id,
                            "code": zone.flood_event.code,
                            "name": zone.flood_event.name,
                            "status": zone.flood_event.status,
                        }
                        if zone.flood_event
                        else None
                    ),
                    "boundary_type": zone.boundary_type,
                    "severity_level": zone.severity_level,
                    "max_depth_cm": zone.max_depth_cm,
                    "avg_depth_cm": zone.avg_depth_cm,
                    "area_ha": float(zone.area_ha),
                    "started_at": zone.started_at.isoformat(),
                    "ended_at": zone.ended_at.isoformat() if zone.ended_at else None,
                    "is_active": zone.ended_at is None,
                    "is_cancelled": zone.is_cancelled,
                    "data_source": zone.data_source,
                    "photos_count": len(zone.photos) if isinstance(zone.photos, list) else 0,
                    "created_by": {
                        "id": zone.created_by_id,
                        "username": zone.created_by.username,
                    },
                    "communes": [
                        {
                            "id": c["id"],
                            "commune_name": c["commune_name"],
                            "province_name": c["province_name"],
                            "flooded_area_ha": c["flooded_area_ha"],
                            "flooded_ratio_pct": c["flooded_ratio_pct"],
                        }
                        for c in communes
                    ],
                    "bbox": list(zone.geom.extent) if zone.geom else None,
                    "created_at": zone.created_at.isoformat(),
                    "updated_at": zone.updated_at.isoformat(),
                }
            )

        return Response(
            {
                "count": total_count,
                "page": safe_page,
                "page_size": page_size,
                "total_pages": paginator.num_pages if total_count > 0 else 0,
                "results": results,
            }
        )

    @action(detail=False, methods=["post"], url_path="search")
    def search(self, request):
        """Tra cứu vùng ngập đa tiêu chí kết hợp không gian và thuộc tính (UC006)."""
        result = search_flood_zones(
            request.data,
            include_hidden_events=is_admin_user(request.user),
        )
        return Response(result)

    @action(detail=False, methods=["post"], url_path="export")
    def export_search(self, request):
        """Xuất kết quả tra cứu/danh sách vùng ngập (UC007, yêu cầu đăng nhập)."""
        data_bytes, content_type, filename = export_search_results(
            request.data,
            include_hidden_events=is_admin_user(request.user),
        )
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


class AuditLogViewSet(ReadOnlyModelViewSet):
    """Xem, lọc và xuất CSV nhật ký thao tác hệ thống (FR-11, chỉ ADMIN)."""

    queryset = AuditLog.objects.select_related("performed_by").order_by(
        "-performed_at", "-id"
    )
    serializer_class = AuditLogSerializer
    permission_classes = [IsAdminRole]

    def list(self, request, *args, **kwargs):
        qs = filter_audit_logs_queryset(request.query_params)
        page = parse_optional_int(
            request.query_params.get("page"), "page", default=1, min_value=1
        ) or 1
        page_size = (
            parse_optional_int(
                request.query_params.get("page_size"),
                "page_size",
                default=20,
                min_value=1,
            )
            or 20
        )
        page_size = min(page_size, 100)

        total_count = qs.count()
        paginator = Paginator(qs, page_size)
        safe_page = min(page, paginator.num_pages) if paginator.num_pages > 0 else 1
        page_obj = paginator.get_page(safe_page)
        serializer = self.get_serializer(page_obj.object_list, many=True)
        return Response(
            {
                "count": total_count,
                "page": safe_page,
                "page_size": page_size,
                "total_pages": paginator.num_pages if total_count > 0 else 0,
                "results": serializer.data,
            }
        )

    @action(detail=False, methods=["get"], url_path="export")
    def export(self, request):
        """Xuất file CSV nhật ký thao tác theo bộ lọc hiện tại."""
        qs = filter_audit_logs_queryset(request.query_params)
        csv_bytes, filename = export_audit_logs_csv(qs)
        response = HttpResponse(csv_bytes, content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = f'attachment; filename="{filename}"'
        return response


class NotificationViewSet(ReadOnlyModelViewSet):
    """Danh sách và đánh dấu đã đọc thông báo lấn đơn vị hành chính (BR-10, UC025)."""

    serializer_class = FloodNotificationSerializer
    permission_classes = [IsOfficerOrAdminRole]

    def get_queryset(self):
        return (
            FloodNotification.objects.select_related("flood_zone", "reporter")
            .filter(recipient=self.request.user)
            .order_by("-created_at", "-id")
        )

    def list(self, request, *args, **kwargs):
        base_qs = self.get_queryset()
        unread_count = base_qs.filter(is_read=False).count()

        qs = base_qs
        unread_only = parse_bool_query_param(
            request.query_params.get("unread_only"),
            field_name="unread_only",
            default=False,
        )
        if unread_only:
            qs = qs.filter(is_read=False)

        page = (
            parse_optional_int(
                request.query_params.get("page"), "page", default=1, min_value=1
            )
            or 1
        )
        page_size = (
            parse_optional_int(
                request.query_params.get("page_size"),
                "page_size",
                default=20,
                min_value=1,
            )
            or 20
        )
        page_size = min(page_size, 100)

        total_count = qs.count()
        paginator = Paginator(qs, page_size)
        safe_page = min(page, paginator.num_pages) if paginator.num_pages > 0 else 1
        page_obj = paginator.get_page(safe_page)
        serializer = self.get_serializer(page_obj.object_list, many=True)
        return Response(
            {
                "unread_count": unread_count,
                "count": total_count,
                "page": safe_page,
                "page_size": page_size,
                "total_pages": paginator.num_pages if total_count > 0 else 0,
                "results": serializer.data,
            }
        )

    @action(detail=True, methods=["post"], url_path="read")
    def mark_read(self, request, pk=None):
        notification = self.get_object()
        if not notification.is_read:
            notification.is_read = True
            notification.read_at = timezone.now()
            notification.save(update_fields=["is_read", "read_at"])
        return Response(self.get_serializer(notification).data, status=status.HTTP_200_OK)

    @action(detail=False, methods=["post"], url_path="read-all")
    def mark_all_read(self, request):
        now = timezone.now()
        updated = self.get_queryset().filter(is_read=False).update(
            is_read=True, read_at=now
        )
        return Response({"marked_count": updated}, status=status.HTTP_200_OK)
