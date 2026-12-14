from __future__ import annotations

from decimal import Decimal
from typing import Any

from django.db import transaction
from django.db.models import Count, DecimalField, Exists, OuterRef, Q, Sum
from django.db.models.functions import Coalesce
from rest_framework import status

from flood.audit import record_audit_log, serialize_flood_event_snapshot
from flood.models import AuditLog, FloodEvent, FloodZone
from users.models import User


class EventWorkflowConflict(Exception):
    """Ngoại lệ mang payload HTTP 409 khi thao tác đợt ngập cần xác nhận hoặc bị chặn."""

    def __init__(self, payload: dict[str, Any], http_status: int = status.HTTP_409_CONFLICT):
        super().__init__(payload.get("detail") or "Thao tác không thể thực hiện.")
        self.payload = payload
        self.http_status = http_status


def get_flood_events_queryset(
    *,
    include_hidden: bool = False,
    is_admin: bool = False,
    include_all: bool = False,
):
    """Trả về queryset đợt ngập đã annotate số vùng, cờ có vùng và tổng diện tích."""
    qs = FloodEvent.objects.annotate(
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
    ).order_by("-started_at")

    if include_all or (include_hidden and is_admin):
        return qs
    return qs.filter(status=FloodEvent.Status.VISIBLE)


def find_out_of_range_zones(
    event: FloodEvent, new_started_at, new_ended_at
) -> list[dict[str, Any]]:
    """Liệt kê các vùng ngập thuộc đợt có thời gian nằm ngoài khoảng thời gian mới của đợt (BR-01)."""
    out_of_range: list[dict[str, Any]] = []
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


def create_flood_event(*, user: User, serializer) -> FloodEvent:
    """Tạo mới đợt ngập, ghi audit_logs và trả về bản ghi đã annotate."""
    with transaction.atomic():
        event = serializer.save(created_by=user)
        record_audit_log(
            entity_type=AuditLog.EntityType.FLOOD_EVENT,
            entity_id=event.id,
            action=AuditLog.Action.CREATE,
            performed_by=user,
            old_values=None,
            new_values=serialize_flood_event_snapshot(event),
        )
    return get_flood_events_queryset(include_all=True).get(pk=event.pk)


def update_flood_event(
    *,
    user: User,
    instance: FloodEvent,
    serializer,
    confirm_out_of_range: bool = False,
) -> FloodEvent:
    """Cập nhật đợt ngập kèm kiểm tra vùng lệch thời gian (BR-01) và ghi audit_logs."""
    new_started_at = serializer.validated_data.get("started_at", instance.started_at)
    new_ended_at = serializer.validated_data.get("ended_at", instance.ended_at)

    out_of_range_zones = find_out_of_range_zones(instance, new_started_at, new_ended_at)
    if out_of_range_zones and not confirm_out_of_range:
        raise EventWorkflowConflict(
            {
                "code": "ZONES_OUT_OF_EVENT_RANGE",
                "detail": "Có vùng ngập thuộc đợt có thời gian nằm ngoài thời gian mới của đợt.",
                "out_of_range_zones": out_of_range_zones,
            }
        )

    with transaction.atomic():
        old_values = serialize_flood_event_snapshot(instance)
        updated = serializer.save()
        record_audit_log(
            entity_type=AuditLog.EntityType.FLOOD_EVENT,
            entity_id=updated.id,
            action=AuditLog.Action.UPDATE,
            performed_by=user,
            old_values=old_values,
            new_values=serialize_flood_event_snapshot(updated),
        )
    return get_flood_events_queryset(include_all=True).get(pk=updated.pk)


def delete_flood_event(*, user: User, instance: FloodEvent) -> None:
    """Xóa vật lý đợt ngập nếu chưa có vùng ngập, ngược lại trả 409 EVENT_HAS_ZONES."""
    if instance.flood_zones.exists():
        raise EventWorkflowConflict(
            {
                "code": "EVENT_HAS_ZONES",
                "detail": "Đợt ngập đã có vùng ngập, chỉ có thể ẩn.",
                "can_hide": True,
                "zone_count": instance.flood_zones.filter(is_cancelled=False).count(),
                "total_zone_records": instance.flood_zones.count(),
            }
        )

    with transaction.atomic():
        old_values = serialize_flood_event_snapshot(instance)
        event_id = instance.id
        instance.delete()
        record_audit_log(
            entity_type=AuditLog.EntityType.FLOOD_EVENT,
            entity_id=event_id,
            action=AuditLog.Action.DELETE,
            performed_by=user,
            old_values=old_values,
            new_values=None,
        )


def set_flood_event_visibility(
    *, user: User, instance: FloodEvent, hidden: bool
) -> FloodEvent:
    """Ẩn hoặc hiện lại đợt ngập (UC012) và ghi audit_logs."""
    target_status = FloodEvent.Status.HIDDEN if hidden else FloodEvent.Status.VISIBLE
    audit_action = AuditLog.Action.HIDE if hidden else AuditLog.Action.UNHIDE

    with transaction.atomic():
        if instance.status != target_status:
            old_values = serialize_flood_event_snapshot(instance)
            instance.status = target_status
            instance.save(update_fields=["status"])
            record_audit_log(
                entity_type=AuditLog.EntityType.FLOOD_EVENT,
                entity_id=instance.id,
                action=audit_action,
                performed_by=user,
                old_values=old_values,
                new_values=serialize_flood_event_snapshot(instance),
            )
    return get_flood_events_queryset(include_all=True).get(pk=instance.pk)
