from typing import Any

from flood.models import AuditLog, FloodEvent
from users.models import User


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
