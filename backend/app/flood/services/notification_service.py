from __future__ import annotations

from typing import Any

from django.utils import timezone

from core.utils import paginate_items
from flood.models import FloodNotification
from users.models import User


def get_user_notifications_queryset(user: User):
    """Lấy queryset thông báo lấn đơn vị hành chính của một người nhận."""
    return (
        FloodNotification.objects.select_related("flood_zone", "reporter")
        .filter(recipient=user)
        .order_by("-created_at", "-id")
    )


def list_user_notifications(
    *,
    user: User,
    unread_only: bool = False,
    page: int = 1,
    page_size: int = 20,
) -> dict[str, Any]:
    """Lọc, đếm chưa đọc và phân trang danh sách thông báo của người dùng (BR-10, UC025)."""
    base_qs = get_user_notifications_queryset(user)
    unread_count = base_qs.filter(is_read=False).count()
    qs = base_qs.filter(is_read=False) if unread_only else base_qs
    paged = paginate_items(qs, page=page, page_size=page_size)
    return {
        "unread_count": unread_count,
        **paged,
    }


def mark_notification_read(notification: FloodNotification) -> FloodNotification:
    """Đánh dấu một thông báo là đã đọc."""
    if not notification.is_read:
        notification.is_read = True
        notification.read_at = timezone.now()
        notification.save(update_fields=["is_read", "read_at"])
    return notification


def mark_all_notifications_read(user: User) -> int:
    """Đánh dấu toàn bộ thông báo chưa đọc của người dùng là đã đọc."""
    now = timezone.now()
    return (
        get_user_notifications_queryset(user)
        .filter(is_read=False)
        .update(is_read=True, read_at=now)
    )
