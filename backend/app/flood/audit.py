import json
from typing import Any

from django.db.models import Q, TextField
from django.db.models.functions import Cast
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from core.permissions import get_effective_role
from core.utils import paginate_items, parse_datetime_bound, parse_pagination_params
from flood.models import AuditLog, FloodEvent, FloodZone
from users.models import User

ENTITY_TYPE_LABELS = {
    AuditLog.EntityType.FLOOD_EVENT: "Đợt ngập",
    AuditLog.EntityType.FLOOD_ZONE: "Vùng ngập",
    AuditLog.EntityType.USER: "Tài khoản",
    AuditLog.EntityType.BASE_LAYER: "Dữ liệu nền",
    AuditLog.EntityType.FINALIZED_REPORT: "Báo cáo chốt",
}

ACTION_LABELS = {
    AuditLog.Action.CREATE: "Thêm mới",
    AuditLog.Action.UPDATE: "Cập nhật",
    AuditLog.Action.CANCEL: "Hủy",
    AuditLog.Action.RESTORE: "Khôi phục",
    AuditLog.Action.HIDE: "Ẩn",
    AuditLog.Action.UNHIDE: "Hiện lại",
    AuditLog.Action.DELETE: "Xóa",
    AuditLog.Action.LOCK: "Khóa",
    AuditLog.Action.UNLOCK: "Mở khóa",
    AuditLog.Action.FINALIZE: "Chốt báo cáo",
}


def serialize_flood_event_snapshot(event: FloodEvent) -> dict[str, Any]:
    """Chuyển thông tin đợt ngập sang dict JSON-safe để lưu nhật ký thao tác (FR-11)."""
    return {
        "id": event.id,
        "code": event.code,
        "name": event.name,
        "event_type": event.event_type,
        "started_at": event.started_at.isoformat() if event.started_at else None,
        "ended_at": event.ended_at.isoformat() if event.ended_at else None,
        "description": event.description,
        "status": event.status,
    }


def serialize_flood_zone_snapshot(zone: FloodZone) -> dict[str, Any]:
    """Chuyển thông tin vùng ngập sang dict JSON-safe (kèm GeoJSON ranh giới) để lưu audit_logs (FR-11)."""
    return {
        "id": zone.id,
        "code": zone.code,
        "flood_event_id": zone.flood_event_id,
        "boundary_type": zone.boundary_type,
        "center_point": json.loads(zone.center_point.geojson) if zone.center_point else None,
        "estimated_radius_m": (
            float(zone.estimated_radius_m) if zone.estimated_radius_m is not None else None
        ),
        "geom": json.loads(zone.geom.geojson) if zone.geom else None,
        "started_at": zone.started_at.isoformat() if zone.started_at else None,
        "ended_at": zone.ended_at.isoformat() if zone.ended_at else None,
        "max_depth_cm": zone.max_depth_cm,
        "avg_depth_cm": zone.avg_depth_cm,
        "severity_level": zone.severity_level,
        "area_ha": float(zone.area_ha) if zone.area_ha is not None else None,
        "data_source": zone.data_source,
        "note": zone.note,
        "photos": list(zone.photos) if isinstance(zone.photos, list) else [],
        "is_cancelled": zone.is_cancelled,
    }


def record_audit_log(
    *,
    entity_type: str,
    entity_id: int,
    action: str,
    performed_by: User,
    old_values: dict[str, Any] | None = None,
    new_values: dict[str, Any] | None = None,
) -> AuditLog:
    """Ghi một bản ghi nhật ký thao tác hệ thống vào bảng audit_logs."""
    return AuditLog.objects.create(
        entity_type=entity_type,
        entity_id=entity_id,
        action=action,
        old_values=old_values,
        new_values=new_values,
        performed_by=performed_by,
    )


def filter_audit_logs_queryset(params) -> Any:
    """Áp dụng bộ lọc tìm kiếm nhật ký thao tác cho cả xem danh sách và xuất CSV."""
    qs = AuditLog.objects.select_related("performed_by").order_by("-performed_at", "-id")

    raw_entity = (params.get("entity_type") or "").strip().upper()
    if raw_entity:
        if raw_entity not in AuditLog.EntityType.values:
            raise ValidationError({"entity_type": f"Loại đối tượng không hợp lệ: {raw_entity}."})
        qs = qs.filter(entity_type=raw_entity)

    raw_action = (params.get("action") or "").strip().upper()
    if raw_action:
        if raw_action not in AuditLog.Action.values:
            raise ValidationError({"action": f"Hành động không hợp lệ: {raw_action}."})
        qs = qs.filter(action=raw_action)

    date_from = parse_datetime_bound(params.get("date_from"), "date_from", is_end=False)
    date_to = parse_datetime_bound(params.get("date_to"), "date_to", is_end=True)
    if date_from is not None and date_to is not None and date_from > date_to:
        raise ValidationError(
            {"date_range": "Thời gian bắt đầu không được lớn hơn thời gian kết thúc."}
        )
    if date_from is not None:
        qs = qs.filter(performed_at__gte=date_from)
    if date_to is not None:
        qs = qs.filter(performed_at__lte=date_to)

    q = (params.get("q") or "").strip()
    if q:
        qs = qs.annotate(
            old_values_text=Cast("old_values", output_field=TextField()),
            new_values_text=Cast("new_values", output_field=TextField()),
        )
        q_filter = (
            Q(performed_by__username__icontains=q)
            | Q(old_values_text__icontains=q)
            | Q(new_values_text__icontains=q)
        )
        if q.isdigit():
            q_filter = q_filter | Q(entity_id=int(q))
        qs = qs.filter(q_filter)

    return qs


def list_audit_logs(params) -> dict[str, Any]:
    """Lọc và phân trang danh sách nhật ký thao tác hệ thống (FR-11)."""
    qs = filter_audit_logs_queryset(params)
    page, page_size = parse_pagination_params(params)
    return paginate_items(qs, page=page, page_size=page_size)


def extract_audit_entity_label(log: AuditLog) -> str:
    """Trích xuất nhãn dễ đọc (tên/mã) từ snapshot mới hoặc cũ của bản ghi audit."""
    snapshot = log.new_values if isinstance(log.new_values, dict) else None
    if snapshot is None and isinstance(log.old_values, dict):
        snapshot = log.old_values
    if not snapshot:
        return f"#{log.entity_id}"
    name = snapshot.get("name") or snapshot.get("username")
    code = snapshot.get("code")
    if name and code:
        return f"{name} ({code})"
    if name:
        return str(name)
    if code:
        return str(code)
    return f"#{log.entity_id}"


def compute_changed_fields(
    old_values: dict[str, Any] | None,
    new_values: dict[str, Any] | None,
) -> list[str]:
    """Liệt kê tên các trường có sự thay đổi giữa old_values và new_values."""
    old_dict = old_values if isinstance(old_values, dict) else {}
    new_dict = new_values if isinstance(new_values, dict) else {}
    all_keys = list(dict.fromkeys([*old_dict.keys(), *new_dict.keys()]))
    return [key for key in all_keys if old_dict.get(key) != new_dict.get(key)]


def export_audit_logs_csv(queryset) -> tuple[bytes, str]:
    """Xuất danh sách nhật ký thao tác ra file CSV UTF-8 BOM chuẩn Excel."""
    from flood.export import write_csv_bytes

    logs = list(queryset)
    if not logs:
        raise ValidationError({"detail": "Không có dữ liệu nhật ký để xuất."})

    headers = [
        "ID",
        "Thời điểm",
        "Người thực hiện",
        "Vai trò",
        "Loại đối tượng",
        "ID đối tượng",
        "Tên / Mã đối tượng",
        "Hành động",
        "Trường thay đổi",
        "Giá trị cũ",
        "Giá trị mới",
    ]
    rows: list[list[Any]] = []
    for log in logs:
        role = get_effective_role(log.performed_by) or ""
        changed = compute_changed_fields(log.old_values, log.new_values)
        rows.append(
            [
                log.id,
                timezone.localtime(log.performed_at).strftime("%Y-%m-%d %H:%M:%S"),
                log.performed_by.username,
                role,
                ENTITY_TYPE_LABELS.get(log.entity_type, log.entity_type),
                log.entity_id,
                extract_audit_entity_label(log),
                ACTION_LABELS.get(log.action, log.action),
                ", ".join(changed),
                json.dumps(log.old_values, ensure_ascii=False)
                if log.old_values is not None
                else "",
                json.dumps(log.new_values, ensure_ascii=False)
                if log.new_values is not None
                else "",
            ]
        )

    timestamp = timezone.localtime(timezone.now()).strftime("%Y%m%d_%H%M%S")
    filename = f"audit_logs_{timestamp}.csv"
    return write_csv_bytes(headers, rows), filename
