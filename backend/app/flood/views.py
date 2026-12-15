from django.http import HttpResponse
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.viewsets import ModelViewSet, ReadOnlyModelViewSet, ViewSet

from core.permissions import (
    IsAdminRole,
    IsOfficerOrAdminRole,
    is_admin_user,
    is_officer_or_admin_user,
)
from core.utils import (
    parse_bool_flag,
    parse_bool_query_param,
    parse_non_negative_float_param,
    parse_non_negative_int_param,
    parse_pagination_params,
)
from .audit import (
    export_audit_logs_csv,
    filter_audit_logs_queryset,
    list_audit_logs,
)
from .export import (
    export_flood_report_csv,
    export_flood_zone_detail,
    export_search_results,
)
from .models import AuditLog, FinalizedReport, FloodEvent, FloodZone
from .search import search_flood_zones
from .serializers import (
    AuditLogSerializer,
    FinalizedReportDetailSerializer,
    FinalizedReportDocumentSerializer,
    FinalizedReportDocumentWriteSerializer,
    FinalizedReportListSerializer,
    FloodEventSerializer,
    FloodEventWriteSerializer,
    FloodNotificationSerializer,
    FloodZoneDetailSerializer,
    FloodZoneListGeoSerializer,
    FloodZoneSerializer,
    PreviousReportDocumentSerializer,
    ReportDocumentProfileSerializer,
    ReportMapRenderSerializer,
    ReportWordExportSerializer,
)
from .services import (
    MAX_BUFFER_M,
    EventWorkflowConflict,
    ZoneWorkflowConflict,
    cancel_flood_zone,
    create_flood_event,
    delete_flood_event,
    export_finalized_report_word,
    finalize_flood_report,
    generate_flood_report,
    get_finalized_report_for_user,
    get_flood_events_queryset,
    get_flood_zone_history,
    get_flood_zone_spatial_impact,
    get_flood_zones_queryset,
    get_report_document_editor_context,
    get_user_notifications_queryset,
    list_finalized_reports,
    list_managed_flood_zones,
    list_user_notifications,
    mark_all_notifications_read,
    mark_notification_read,
    render_report_map,
    render_report_maps_bundle,
    restore_flood_zone,
    save_or_update_flood_zone,
    save_report_document_draft,
    set_flood_event_visibility,
    update_flood_event,
    upload_flood_zone_photo,
)


def _build_zone_save_response(
    outcome: dict,
    *,
    http_status: int,
    request=None,
) -> Response:
    serializer_context = {"request": request} if request is not None else {}
    return Response(
        {
            "zone": FloodZoneDetailSerializer(
                outcome["zone"], context=serializer_context
            ).data,
            "saved_version_number": outcome.get("saved_version_number"),
            "affected_admin_units": outcome["affected_admin_units"],
            "was_clipped": outcome["was_clipped"],
            "clipping_notice": outcome["clipping_notice"],
            "encroached_units": outcome["encroached_units"],
            "notifications_sent_count": outcome["notifications_sent_count"],
        },
        status=http_status,
    )


class FloodEventView(ModelViewSet):
    queryset = FloodEvent.objects.all()
    serializer_class = FloodEventSerializer

    def get_queryset(self):
        if self.action in ("update", "partial_update", "destroy", "hide", "unhide"):
            return get_flood_events_queryset(include_all=True)

        request = getattr(self, "request", None)
        include_hidden = False
        if request is not None:
            include_hidden = parse_bool_query_param(
                request.query_params.get("include_hidden"),
                field_name="include_hidden",
                default=False,
            )
        return get_flood_events_queryset(
            include_hidden=include_hidden,
            is_admin=request is not None and is_admin_user(request.user),
        )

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
        annotated = create_flood_event(user=request.user, serializer=serializer)
        return Response(
            FloodEventSerializer(annotated).data,
            status=status.HTTP_201_CREATED,
        )

    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        serializer = self.get_serializer(instance, data=request.data, partial=partial)
        serializer.is_valid(raise_exception=True)

        confirm_out_of_range = parse_bool_flag(
            request.data.get("confirm_out_of_range"),
            field_name="confirm_out_of_range",
            default=False,
        )
        try:
            annotated = update_flood_event(
                user=request.user,
                instance=instance,
                serializer=serializer,
                confirm_out_of_range=confirm_out_of_range,
            )
        except EventWorkflowConflict as conflict:
            return Response(conflict.payload, status=conflict.http_status)
        return Response(FloodEventSerializer(annotated).data, status=status.HTTP_200_OK)

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        try:
            delete_flood_event(user=request.user, instance=instance)
        except EventWorkflowConflict as conflict:
            return Response(conflict.payload, status=conflict.http_status)
        return Response({"detail": "Xóa đợt ngập thành công."}, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="hide")
    def hide(self, request, pk=None):
        """Ẩn đợt ngập (UC012)."""
        instance = self.get_object()
        annotated = set_flood_event_visibility(
            user=request.user, instance=instance, hidden=True
        )
        return Response(FloodEventSerializer(annotated).data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="unhide")
    def unhide(self, request, pk=None):
        """Hiện lại đợt ngập đã ẩn (UC012)."""
        instance = self.get_object()
        annotated = set_flood_event_visibility(
            user=request.user, instance=instance, hidden=False
        )
        return Response(FloodEventSerializer(annotated).data, status=status.HTTP_200_OK)


class FloodZoneView(ModelViewSet):
    queryset = FloodZone.objects.all()
    serializer_class = FloodZoneSerializer

    def get_queryset(self):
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

        standalone = False
        flood_event_id = None
        if request is not None:
            standalone_param = request.query_params.get("standalone")
            if standalone_param is not None and standalone_param != "":
                standalone = parse_bool_query_param(
                    standalone_param, field_name="standalone", default=False
                )
            flood_event_param = request.query_params.get("flood_event")
            if flood_event_param:
                try:
                    parsed_event_id = int(flood_event_param)
                except (TypeError, ValueError):
                    parsed_event_id = None
                if parsed_event_id is not None and parsed_event_id > 0:
                    flood_event_id = parsed_event_id

        return get_flood_zones_queryset(
            user=user,
            include_cancelled=include_cancelled,
            standalone=standalone,
            flood_event_id=flood_event_id,
        )

    def get_serializer_class(self):
        if self.action == "list":
            return FloodZoneListGeoSerializer
        if self.action == "retrieve":
            return FloodZoneDetailSerializer
        return super().get_serializer_class()

    def get_permissions(self):
        if self.action in ("list", "retrieve", "impact", "history", "search"):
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
        return _build_zone_save_response(
            outcome, http_status=status.HTTP_201_CREATED, request=request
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
        return _build_zone_save_response(
            outcome, http_status=status.HTTP_200_OK, request=request
        )

    def destroy(self, request, *args, **kwargs):
        return Response(
            {
                "code": "ZONE_DELETE_NOT_ALLOWED",
                "detail": "Không thể xóa vĩnh viễn vùng ngập. Vui lòng sử dụng thao tác hủy vùng ngập.",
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
                "zone": FloodZoneDetailSerializer(
                    cancelled, context={"request": request}
                ).data,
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
                "zone": FloodZoneDetailSerializer(
                    restored, context={"request": request}
                ).data,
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
        payload = list_managed_flood_zones(request.user, request.query_params)
        return Response(payload)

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

    @action(detail=True, methods=["get"], url_path="history")
    def history(self, request, pk=None):
        """Trả về lịch sử các phiên bản ranh giới của 1 vùng ngập theo thời gian."""
        zone = self.get_object()
        return Response(get_flood_zone_history(zone), status=status.HTTP_200_OK)


class AuditLogViewSet(ReadOnlyModelViewSet):
    """Xem, lọc và xuất CSV nhật ký thao tác hệ thống (FR-11, chỉ ADMIN)."""

    queryset = AuditLog.objects.select_related("performed_by").order_by(
        "-performed_at", "-id"
    )
    serializer_class = AuditLogSerializer
    permission_classes = [IsAdminRole]

    def list(self, request, *args, **kwargs):
        paged = list_audit_logs(request.query_params)
        serializer = self.get_serializer(paged["items"], many=True)
        return Response(
            {
                "count": paged["count"],
                "page": paged["page"],
                "page_size": paged["page_size"],
                "total_pages": paged["total_pages"],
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
        return get_user_notifications_queryset(self.request.user)

    def list(self, request, *args, **kwargs):
        unread_only = parse_bool_query_param(
            request.query_params.get("unread_only"),
            field_name="unread_only",
            default=False,
        )
        page, page_size = parse_pagination_params(request.query_params)
        paged = list_user_notifications(
            user=request.user,
            unread_only=unread_only,
            page=page,
            page_size=page_size,
        )
        serializer = self.get_serializer(paged["items"], many=True)
        return Response(
            {
                "unread_count": paged["unread_count"],
                "count": paged["count"],
                "page": paged["page"],
                "page_size": paged["page_size"],
                "total_pages": paged["total_pages"],
                "results": serializer.data,
            }
        )

    @action(detail=True, methods=["post"], url_path="read")
    def mark_read(self, request, pk=None):
        notification = mark_notification_read(self.get_object())
        return Response(self.get_serializer(notification).data, status=status.HTTP_200_OK)

    @action(detail=False, methods=["post"], url_path="read-all")
    def mark_all_read(self, request):
        updated = mark_all_notifications_read(request.user)
        return Response({"marked_count": updated}, status=status.HTTP_200_OK)


class FloodReportViewSet(ViewSet):
    """Thống kê, chốt phiên bản báo cáo thiệt hại và xuất CSV (FR-07, BR-11, UC008)."""

    permission_classes = [IsOfficerOrAdminRole]

    @staticmethod
    def _validate_csv_export_format(payload) -> None:
        if not isinstance(payload, dict):
            return
        raw_fmt = payload.get("format")
        if raw_fmt is None or str(raw_fmt).strip() == "":
            return
        fmt = str(raw_fmt).strip().lower()
        if fmt != "csv":
            raise ValidationError(
                {
                    "format": (
                        "Bảng thống kê báo cáo thiệt hại chỉ hỗ trợ xuất định dạng CSV."
                    )
                }
            )

    @action(detail=False, methods=["post"], url_path="preview")
    def preview(self, request):
        """Tính toán và trả kết quả báo cáo trực tiếp trên màn hình (không lưu DB)."""
        payload = generate_flood_report(user=request.user, raw_params=request.data)
        return Response(payload, status=status.HTTP_200_OK)

    @action(detail=False, methods=["post"], url_path="finalize")
    def finalize(self, request):
        """Chạy lại báo cáo trong 1 transaction, chốt phiên bản mới và ghi nhật ký (BR-11)."""
        finalized = finalize_flood_report(user=request.user, raw_params=request.data)
        return Response(
            {
                "detail": (
                    f"Chốt báo cáo thành công: {finalized.code} "
                    f"(Phiên bản v{finalized.version_number})."
                ),
                "report": FinalizedReportDetailSerializer(finalized).data,
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=False, methods=["post"], url_path="export")
    def export_live(self, request):
        """Xuất CSV bảng thống kê báo cáo đang xem (UC008 Luồng 4a -> UC007)."""
        self._validate_csv_export_format(request.data)
        report_payload = generate_flood_report(user=request.user, raw_params=request.data)
        data_bytes, content_type, filename = export_flood_report_csv(report_payload)
        response = HttpResponse(data_bytes, content_type=content_type)
        response["Content-Disposition"] = f'attachment; filename="{filename}"'
        return response

    @action(detail=False, methods=["get"], url_path="finalized")
    def list_finalized(self, request):
        """Danh sách các phiên bản báo cáo đã chốt (UC008 Luồng 1a)."""
        paged = list_finalized_reports(
            user=request.user,
            query_params=request.query_params,
        )
        serializer = FinalizedReportListSerializer(paged["items"], many=True)
        return Response(
            {
                "count": paged["count"],
                "page": paged["page"],
                "page_size": paged["page_size"],
                "total_pages": paged["total_pages"],
                "results": serializer.data,
            }
        )

    @action(detail=False, methods=["get"], url_path=r"finalized/(?P<report_id>[0-9]+)")
    def retrieve_finalized(self, request, report_id=None):
        """Xem lại đúng snapshot của một phiên bản báo cáo đã chốt, không tính lại (BR-11)."""
        report = FinalizedReport.objects.select_related("finalized_by").filter(id=report_id).first()
        if report is None:
            return Response(
                {"detail": "Không tìm thấy phiên bản báo cáo đã chốt."},
                status=status.HTTP_404_NOT_FOUND,
            )
        get_finalized_report_for_user(user=request.user, report=report)
        return Response(FinalizedReportDetailSerializer(report).data, status=status.HTTP_200_OK)

    @action(
        detail=False,
        methods=["post"],
        url_path=r"finalized/(?P<report_id>[0-9]+)/export",
    )
    def export_finalized(self, request, report_id=None):
        """Xuất CSV từ đúng snapshot đã lưu của phiên bản báo cáo đã chốt (UC007, BR-11)."""
        self._validate_csv_export_format(request.data)
        report = FinalizedReport.objects.select_related("finalized_by").filter(id=report_id).first()
        if report is None:
            return Response(
                {"detail": "Không tìm thấy phiên bản báo cáo đã chốt."},
                status=status.HTTP_404_NOT_FOUND,
            )
        get_finalized_report_for_user(user=request.user, report=report)
        snapshot = report.result_snapshot if isinstance(report.result_snapshot, dict) else {}
        report_payload = {
            "report_type": report.report_type,
            "has_data": True,
            "parameters_display": snapshot.get("parameters_display") or {},
            "summary": snapshot.get("summary") or {},
            "rows": snapshot.get("rows") or [],
            "peak_overview": snapshot.get("peak_overview"),
        }
        finalized_meta = {
            "code": report.code,
            "version_number": report.version_number,
            "finalized_by_username": report.finalized_by.username,
            "finalized_at": report.finalized_at,
        }
        data_bytes, content_type, filename = export_flood_report_csv(
            report_payload,
            finalized_meta=finalized_meta,
        )
        response = HttpResponse(data_bytes, content_type=content_type)
        response["Content-Disposition"] = f'attachment; filename="{filename}"'
        return response

    def _get_authorized_finalized_report(self, request, report_id) -> FinalizedReport | Response:
        report = (
            FinalizedReport.objects.select_related("finalized_by")
            .filter(id=report_id)
            .first()
        )
        if report is None:
            return Response(
                {"detail": "Không tìm thấy phiên bản báo cáo đã chốt."},
                status=status.HTTP_404_NOT_FOUND,
            )
        get_finalized_report_for_user(user=request.user, report=report)
        return report

    @action(
        detail=False,
        methods=["get", "put"],
        url_path=r"finalized/(?P<report_id>[0-9]+)/document-editor",
    )
    def document_editor(self, request, report_id=None):
        """Tải hoặc lưu hồ sơ văn bản hành chính của phiên bản báo cáo đã chốt."""
        report_or_resp = self._get_authorized_finalized_report(request, report_id)
        if isinstance(report_or_resp, Response):
            return report_or_resp
        report = report_or_resp

        if request.method == "GET":
            ctx = get_report_document_editor_context(user=request.user, report=report)
            return Response(
                {
                    "report": FinalizedReportDetailSerializer(ctx["report"]).data,
                    "profile": (
                        ReportDocumentProfileSerializer(ctx["profile"]).data
                        if ctx["profile"] is not None
                        else None
                    ),
                    "draft": (
                        FinalizedReportDocumentSerializer(ctx["draft"]).data
                        if ctx["draft"] is not None
                        else None
                    ),
                    "previous_draft": (
                        PreviousReportDocumentSerializer(ctx["previous_draft"]).data
                        if ctx["previous_draft"] is not None
                        else None
                    ),
                    "suggested_fields": ctx["suggested_fields"],
                },
                status=status.HTTP_200_OK,
            )

        serializer = FinalizedReportDocumentWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        validated = dict(serializer.validated_data)
        save_profile = bool(validated.pop("save_profile", True))
        saved = save_report_document_draft(
            user=request.user,
            report=report,
            validated_data=validated,
            save_profile=save_profile,
        )
        return Response(
            {
                "detail": "Đã lưu bản nháp văn bản báo cáo.",
                "draft": FinalizedReportDocumentSerializer(saved["draft"]).data,
                "profile": (
                    ReportDocumentProfileSerializer(saved["profile"]).data
                    if saved["profile"] is not None
                    else None
                ),
            },
            status=status.HTTP_200_OK,
        )

    @action(
        detail=False,
        methods=["post"],
        url_path=r"finalized/(?P<report_id>[0-9]+)/render-map",
    )
    def render_map(self, request, report_id=None):
        """Dựng ảnh bản đồ PNG 300 DPI chuẩn quy chuẩn nhà nước cho báo cáo đã chốt."""
        report_or_resp = self._get_authorized_finalized_report(request, report_id)
        if isinstance(report_or_resp, Response):
            return report_or_resp
        report = report_or_resp

        serializer = ReportMapRenderSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        opts = serializer.validated_data
        bundle = render_report_maps_bundle(
            report,
            show_water=opts["show_water"],
            show_roads=opts["show_roads"],
            show_labels=opts["show_labels"],
            show_zone_labels=opts["show_zone_labels"],
            map_title=opts.get("map_title"),
        )
        current_rendered = bundle["current"]
        peak_rendered = bundle["peak"]
        return Response(
            {
                "image_data_url": current_rendered["image_data_url"],
                "scale_text": current_rendered["scale_text"],
                "zone_count": current_rendered["zone_count"],
                "snapshot_zone_count": current_rendered["snapshot_zone_count"],
                "data_drift_warning": current_rendered["data_drift_warning"],
                "has_peak_difference": bundle["has_peak_difference"],
                "peak_map": {
                    "image_data_url": peak_rendered["image_data_url"],
                    "scale_text": peak_rendered["scale_text"],
                    "zone_count": peak_rendered["zone_count"],
                    "has_peak_difference": bundle["has_peak_difference"],
                },
            },
            status=status.HTTP_200_OK,
        )

    @action(
        detail=False,
        methods=["post"],
        url_path=r"finalized/(?P<report_id>[0-9]+)/export-word",
    )
    def export_word(self, request, report_id=None):
        """Xuất tệp Word (.docx) chuẩn Nghị định 30/2020/NĐ-CP từ báo cáo đã chốt."""
        report_or_resp = self._get_authorized_finalized_report(request, report_id)
        if isinstance(report_or_resp, Response):
            return report_or_resp
        report = report_or_resp

        serializer = ReportWordExportSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        validated = dict(serializer.validated_data)
        save_draft = bool(validated.pop("save_draft", True))
        save_profile = bool(validated.pop("save_profile", True))
        chart_image_base64 = validated.pop("chart_image_base64", None)

        docx_bytes, content_type, filename = export_finalized_report_word(
            user=request.user,
            report=report,
            validated_data=validated,
            save_draft=save_draft,
            save_profile=save_profile,
            chart_image_base64=chart_image_base64,
        )
        response = HttpResponse(docx_bytes, content_type=content_type)
        response["Content-Disposition"] = f'attachment; filename="{filename}"'
        return response

