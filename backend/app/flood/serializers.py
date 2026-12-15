from datetime import datetime
from decimal import Decimal

from django.utils import timezone
from rest_framework import serializers
from rest_framework_gis.serializers import GeoFeatureModelSerializer

from core.permissions import get_effective_role
from core.utils import generate_unique_dated_code
from users.models import User
from .audit import compute_changed_fields, extract_audit_entity_label
from .models import (
    AuditLog,
    FinalizedReport,
    FinalizedReportDocument,
    FloodEvent,
    FloodNotification,
    FloodZone,
    ReportDocumentProfile,
)
from .services import REPORT_TYPE_LABELS, can_user_edit_zone, normalize_map_options

EVENT_CODE_PREFIXES = {
    FloodEvent.EventType.RAIN: "RAIN",
    FloodEvent.EventType.STORM: "STORM",
    FloodEvent.EventType.HIGH_TIDE: "TIDE",
    FloodEvent.EventType.FLOOD: "FLOOD",
}


def generate_unique_flood_event_code(event_type: str, started_at: datetime) -> str:
    """Tự động sinh mã đợt ngập duy nhất (<= 30 ký tự) khi người dùng không nhập mã."""
    prefix = EVENT_CODE_PREFIXES.get(event_type, "EVT")
    return generate_unique_dated_code(
        prefix,
        started_at,
        lambda candidate: FloodEvent.objects.filter(code=candidate).exists(),
        seq_width=2,
    )


class FloodEventSerializer(serializers.ModelSerializer):
    zone_count = serializers.IntegerField(read_only=True, default=0)
    has_zones = serializers.BooleanField(read_only=True, default=False)
    total_area_ha = serializers.DecimalField(
        max_digits=14,
        decimal_places=4,
        read_only=True,
        default=Decimal("0.0000"),
    )

    class Meta:
        model = FloodEvent
        fields = "__all__"


class FloodEventWriteSerializer(serializers.ModelSerializer):
    """Serializer tạo/cập nhật đợt ngập (UC010, UC011) theo BR-01."""

    code = serializers.CharField(max_length=30, required=False, allow_blank=True, allow_null=True)
    name = serializers.CharField(
        max_length=200,
        required=True,
        allow_blank=False,
        error_messages={
            "blank": "Tên đợt ngập không được để trống.",
            "required": "Tên đợt ngập không được để trống.",
            "null": "Tên đợt ngập không được để trống.",
        },
    )
    event_type = serializers.ChoiceField(
        choices=FloodEvent.EventType.choices,
        required=True,
        error_messages={
            "invalid_choice": "Loại đợt ngập không hợp lệ (Mưa / Bão / Triều cường / Lũ).",
            "required": "Loại đợt ngập không được để trống.",
            "null": "Loại đợt ngập không được để trống.",
        },
    )
    started_at = serializers.DateTimeField(
        required=True,
        error_messages={
            "required": "Thời điểm bắt đầu không được để trống.",
            "null": "Thời điểm bắt đầu không được để trống.",
            "invalid": "Thời điểm bắt đầu không hợp lệ.",
        },
    )
    ended_at = serializers.DateTimeField(
        required=False,
        allow_null=True,
        error_messages={
            "invalid": "Thời điểm kết thúc không hợp lệ.",
        },
    )
    description = serializers.CharField(required=False, allow_blank=True, allow_null=True)

    class Meta:
        model = FloodEvent
        fields = (
            "id",
            "code",
            "name",
            "event_type",
            "started_at",
            "ended_at",
            "description",
        )

    def validate_name(self, value: str) -> str:
        cleaned = (value or "").strip()
        if not cleaned:
            raise serializers.ValidationError("Tên đợt ngập không được để trống.")
        return cleaned

    def validate_code(self, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        qs = FloodEvent.objects.filter(code=cleaned)
        if self.instance is not None:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("Mã đợt ngập đã tồn tại.")
        return cleaned

    def validate_description(self, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned if cleaned else None

    def validate(self, attrs):
        attrs = super().validate(attrs)
        started_at = attrs.get(
            "started_at",
            self.instance.started_at if self.instance is not None else None,
        )
        ended_at = attrs.get(
            "ended_at",
            self.instance.ended_at if self.instance is not None else None,
        )

        errors: dict[str, str] = {}
        now = timezone.now()

        if started_at is None:
            errors["started_at"] = "Thời điểm bắt đầu không được để trống."
        elif started_at > now:
            errors["started_at"] = "Thời điểm bắt đầu không được ở tương lai."

        if ended_at is not None:
            if started_at is not None and ended_at <= started_at:
                errors["ended_at"] = "Thời điểm kết thúc phải sau thời điểm bắt đầu."
            elif ended_at > now:
                errors["ended_at"] = (
                    "Thời điểm kết thúc không được ở tương lai (để trống nếu đợt chưa kết thúc)."
                )

        if errors:
            raise serializers.ValidationError(errors)

        return attrs

    def create(self, validated_data):
        if not validated_data.get("code"):
            validated_data["code"] = generate_unique_flood_event_code(
                validated_data["event_type"],
                validated_data["started_at"],
            )
        return super().create(validated_data)

    def update(self, instance, validated_data):
        if not validated_data.get("code"):
            validated_data.pop("code", None)
        return super().update(instance, validated_data)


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


class AuditLogSerializer(serializers.ModelSerializer):
    """Serializer đọc nhật ký thao tác hệ thống (FR-11)."""

    performed_by_username = serializers.CharField(
        source="performed_by.username", read_only=True
    )
    performed_by_role = serializers.SerializerMethodField()
    entity_label = serializers.SerializerMethodField()
    changed_fields = serializers.SerializerMethodField()

    class Meta:
        model = AuditLog
        fields = (
            "id",
            "entity_type",
            "entity_id",
            "entity_label",
            "action",
            "changed_fields",
            "old_values",
            "new_values",
            "performed_by",
            "performed_by_username",
            "performed_by_role",
            "performed_at",
        )

    def get_performed_by_role(self, obj: AuditLog) -> str:
        return get_effective_role(obj.performed_by) or User.Role.CITIZEN

    def get_entity_label(self, obj: AuditLog) -> str:
        return extract_audit_entity_label(obj)

    def get_changed_fields(self, obj: AuditLog) -> list[str]:
        return compute_changed_fields(obj.old_values, obj.new_values)


class FloodZoneDetailSerializer(GeoFeatureModelSerializer):
    """Serializer GeoJSON Feature cho API xem chi tiết 1 vùng ngập."""

    flood_event = FloodEventSummarySerializer(read_only=True)
    created_by = FloodZoneCreatorSerializer(read_only=True)
    is_active = serializers.SerializerMethodField()
    can_edit = serializers.SerializerMethodField()
    version_count = serializers.SerializerMethodField()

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
            "can_edit",
            "version_count",
            "is_cancelled",
            "created_at",
            "updated_at",
        )

    def get_is_active(self, obj: FloodZone) -> bool:
        """Vùng ngập đang diễn ra khi chưa có thời điểm kết thúc (BR-01)."""
        return obj.ended_at is None

    def get_can_edit(self, obj: FloodZone) -> bool:
        """Chỉ người tạo vùng ngập (kèm phạm vi đơn vị nếu là OFFICER) mới được sửa/hủy."""
        if obj.is_cancelled:
            return False
        request = self.context.get("request")
        user = getattr(request, "user", None) if request is not None else None
        return can_user_edit_zone(user, obj)

    def get_version_count(self, obj: FloodZone) -> int:
        return obj.versions.count()


class FloodNotificationSerializer(serializers.ModelSerializer):
    """Serializer thông báo lấn đơn vị hành chính (BR-10, UC025)."""

    flood_zone_code = serializers.CharField(source="flood_zone.code", read_only=True)
    flood_zone_severity = serializers.CharField(
        source="flood_zone.severity_level", read_only=True
    )
    flood_zone_is_cancelled = serializers.BooleanField(
        source="flood_zone.is_cancelled", read_only=True
    )
    reporter_username = serializers.CharField(source="reporter.username", read_only=True)

    class Meta:
        model = FloodNotification
        fields = (
            "id",
            "flood_zone",
            "flood_zone_code",
            "flood_zone_severity",
            "flood_zone_is_cancelled",
            "encroached_commune_gid",
            "encroached_commune_code",
            "encroached_commune_name",
            "encroached_province_name",
            "reporter",
            "reporter_username",
            "event_kind",
            "created_at",
            "is_read",
            "read_at",
        )


class FinalizedReportListSerializer(serializers.ModelSerializer):
    """Serializer danh sách phiên bản báo cáo đã chốt (UC008 Luồng 1a, BR-11)."""

    report_type_label = serializers.SerializerMethodField()
    finalized_by_username = serializers.CharField(
        source="finalized_by.username", read_only=True
    )
    parameters_display = serializers.SerializerMethodField()
    summary = serializers.SerializerMethodField()

    class Meta:
        model = FinalizedReport
        fields = (
            "id",
            "code",
            "report_type",
            "report_type_label",
            "parameters",
            "parameters_hash",
            "parameters_display",
            "version_number",
            "summary",
            "finalized_by",
            "finalized_by_username",
            "finalized_at",
        )

    def get_report_type_label(self, obj: FinalizedReport) -> str:
        return REPORT_TYPE_LABELS.get(obj.report_type, obj.report_type)

    def get_parameters_display(self, obj: FinalizedReport) -> dict:
        snapshot = obj.result_snapshot if isinstance(obj.result_snapshot, dict) else {}
        return snapshot.get("parameters_display") or {}

    def get_summary(self, obj: FinalizedReport) -> dict:
        snapshot = obj.result_snapshot if isinstance(obj.result_snapshot, dict) else {}
        return snapshot.get("summary") or {}


class FinalizedReportDetailSerializer(FinalizedReportListSerializer):
    """Serializer chi tiết phiên bản báo cáo đã chốt kèm result_snapshot bất biến (BR-11)."""

    class Meta(FinalizedReportListSerializer.Meta):
        fields = (
            *FinalizedReportListSerializer.Meta.fields,
            "result_snapshot",
        )


class ReportDocumentProfileSerializer(serializers.ModelSerializer):
    """Serializer hồ sơ thông tin cơ quan, người ký mặc định của người dùng."""

    class Meta:
        model = ReportDocumentProfile
        fields = (
            "id",
            "parent_agency",
            "issuing_agency",
            "location_name",
            "signer_title",
            "signer_name",
            "default_recipients",
            "updated_at",
        )


class FinalizedReportDocumentSerializer(serializers.ModelSerializer):
    """Serializer đọc bản soạn thảo văn bản hành chính của một phiên bản báo cáo."""

    class Meta:
        model = FinalizedReportDocument
        fields = (
            "id",
            "finalized_report",
            "author",
            "parent_agency",
            "issuing_agency",
            "doc_number",
            "location_name",
            "issued_date",
            "doc_title",
            "subject",
            "recipient_to",
            "opening_text",
            "summary_comment",
            "recommendations",
            "recipients_list",
            "signer_title",
            "signer_name",
            "include_map",
            "map_options",
            "landscape_table",
            "include_chart",
            "created_at",
            "updated_at",
        )


class PreviousReportDocumentSerializer(FinalizedReportDocumentSerializer):
    """Serializer bản nháp gần nhất từ báo cáo khác để người dùng kế thừa nhanh nội dung."""

    source_report_id = serializers.IntegerField(source="finalized_report.id", read_only=True)
    source_report_code = serializers.CharField(source="finalized_report.code", read_only=True)
    source_version_number = serializers.IntegerField(
        source="finalized_report.version_number", read_only=True
    )

    class Meta(FinalizedReportDocumentSerializer.Meta):
        fields = (
            *FinalizedReportDocumentSerializer.Meta.fields,
            "source_report_id",
            "source_report_code",
            "source_version_number",
        )


class FinalizedReportDocumentWriteSerializer(serializers.Serializer):
    """Serializer kiểm tra dữ liệu lưu bản nháp văn bản hành chính."""

    parent_agency = serializers.CharField(max_length=255, required=False, allow_blank=True)
    issuing_agency = serializers.CharField(max_length=255, required=False, allow_blank=True)
    doc_number = serializers.CharField(max_length=80, required=False, allow_blank=True)
    location_name = serializers.CharField(max_length=120, required=False, allow_blank=True)
    issued_date = serializers.DateField(required=False, allow_null=True)
    doc_title = serializers.CharField(max_length=120, required=False, allow_blank=True)
    subject = serializers.CharField(max_length=500, required=False, allow_blank=True)
    recipient_to = serializers.CharField(required=False, allow_blank=True)
    opening_text = serializers.CharField(required=False, allow_blank=True)
    summary_comment = serializers.CharField(required=False, allow_blank=True)
    recommendations = serializers.CharField(required=False, allow_blank=True)
    recipients_list = serializers.CharField(required=False, allow_blank=True)
    signer_title = serializers.CharField(max_length=200, required=False, allow_blank=True)
    signer_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    include_map = serializers.BooleanField(required=False, default=True)
    map_options = serializers.DictField(required=False, default=dict)
    landscape_table = serializers.BooleanField(required=False, default=False)
    include_chart = serializers.BooleanField(required=False, default=True)
    save_profile = serializers.BooleanField(required=False, default=True)

    def to_internal_value(self, data):
        if isinstance(data, dict) and data.get("issued_date") == "":
            data = {**data, "issued_date": None}
        return super().to_internal_value(data)

    def validate_map_options(self, value):
        if value is not None and not isinstance(value, dict):
            raise serializers.ValidationError("map_options phải là đối tượng JSON.")
        return normalize_map_options(value)


class ReportWordExportSerializer(FinalizedReportDocumentWriteSerializer):
    """Serializer yêu cầu xuất tệp Word (.docx) từ trình biên tập văn bản báo cáo."""

    save_draft = serializers.BooleanField(required=False, default=True)
    chart_image_base64 = serializers.CharField(
        required=False, allow_blank=True, allow_null=True, default=None
    )


class ReportMapRenderSerializer(serializers.Serializer):
    """Serializer cấu hình lớp và tiêu đề khi dựng ảnh bản đồ quy chuẩn nhà nước."""

    show_water = serializers.BooleanField(required=False, default=True)
    show_roads = serializers.BooleanField(required=False, default=True)
    show_labels = serializers.BooleanField(required=False, default=True)
    show_zone_labels = serializers.BooleanField(required=False, default=False)
    map_title = serializers.CharField(
        max_length=250, required=False, allow_blank=True, allow_null=True, default=None
    )
