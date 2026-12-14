from rest_framework.permissions import BasePermission

from users.models import User


def get_effective_role(user) -> str | None:
    """
    Ánh xạ đồng nhất vai trò giữa cột `role` và cờ chuẩn của Django (`is_superuser`, `is_staff`):
    - Superuser hoặc role=ADMIN -> ADMIN (Quản trị viên)
    - Staff hoặc role=OFFICER -> OFFICER (Cán bộ)
    - Còn lại -> CITIZEN (Người dân)
    """
    if user is None or not getattr(user, "is_authenticated", False):
        return None
    if getattr(user, "is_superuser", False) or getattr(user, "role", None) == User.Role.ADMIN:
        return User.Role.ADMIN
    if getattr(user, "is_staff", False) or getattr(user, "role", None) == User.Role.OFFICER:
        return User.Role.OFFICER
    return User.Role.CITIZEN


def is_active_account(user) -> bool:
    """Kiểm tra tài khoản đã đăng nhập và đang hoạt động (không bị khóa)."""
    if user is None or not getattr(user, "is_authenticated", False):
        return False
    if not getattr(user, "is_active", True):
        return False
    return getattr(user, "status", User.Status.ACTIVE) == User.Status.ACTIVE


def is_admin_user(user) -> bool:
    """Kiểm tra tài khoản có quyền Quản trị viên (ADMIN) đang hoạt động."""
    return is_active_account(user) and get_effective_role(user) == User.Role.ADMIN


def is_officer_or_admin_user(user) -> bool:
    """Kiểm tra tài khoản có quyền Cán bộ (OFFICER) hoặc Quản trị viên (ADMIN) đang hoạt động."""
    if not is_active_account(user):
        return False
    return get_effective_role(user) in (User.Role.ADMIN, User.Role.OFFICER)


class IsAdminRole(BasePermission):
    """Chỉ cho phép Quản trị viên (ADMIN / superuser) đang hoạt động."""

    message = "Chỉ quản trị viên mới có quyền thực hiện thao tác này."

    def has_permission(self, request, view) -> bool:
        return is_admin_user(request.user)


class IsOfficerOrAdminRole(BasePermission):
    """Cho phép Cán bộ (OFFICER) hoặc Quản trị viên (ADMIN) đang hoạt động."""

    message = "Chỉ cán bộ hoặc quản trị viên mới có quyền thực hiện thao tác này."

    def has_permission(self, request, view) -> bool:
        return is_officer_or_admin_user(request.user)
