from typing import Any

from django.db.models import Q

from basemap.models import AdministrativeBoundary
from core.permissions import get_effective_role, is_active_account, is_admin_user
from users.models import User, UserAdministrativeUnit


def serialize_user_assigned_units(user: User) -> list[dict[str, Any]]:
    """Trả về danh sách đơn vị hành chính đã gán cho người dùng."""
    units = user.assigned_admin_units.order_by("scope_level", "province_name", "commune_name", "id")
    return [
        {
            "id": item.id,
            "scope_level": item.scope_level,
            "province_code": item.province_code,
            "province_name": item.province_name,
            "commune_gid": item.commune_gid,
            "commune_code": item.commune_code,
            "commune_name": item.commune_name,
        }
        for item in units
    ]


def get_user_allowed_commune_gids(user: User | None) -> set[int] | None:
    """
    Trả về tập gid của AdministrativeBoundary mà người dùng được phép quản lý (BR-09):
    - None: Quản trị viên (ADMIN) có toàn quyền trên mọi đơn vị hành chính.
    - set[int]: Cán bộ (OFFICER) được gán cấp xã hoặc cấp tỉnh (bao gồm các xã trực thuộc).
    - set(): Người dùng không có quyền hoặc tài khoản không hoạt động.
    """
    if not is_active_account(user):
        return set()
    if is_admin_user(user):
        return None
    if get_effective_role(user) != User.Role.OFFICER:
        return set()

    assignments = list(user.assigned_admin_units.all())
    if not assignments:
        return set()

    province_codes = [
        item.province_code
        for item in assignments
        if item.scope_level == UserAdministrativeUnit.ScopeLevel.PROVINCE and item.province_code
    ]
    commune_gids = [
        item.commune_gid
        for item in assignments
        if item.scope_level == UserAdministrativeUnit.ScopeLevel.COMMUNE and item.commune_gid is not None
    ]

    q_filter = Q()
    if province_codes:
        q_filter |= Q(province_code__in=province_codes)
    if commune_gids:
        q_filter |= Q(gid__in=commune_gids)
    if not q_filter:
        return set()

    return set(AdministrativeBoundary.objects.filter(q_filter).values_list("gid", flat=True))


def get_officers_for_commune_gids(
    commune_gids: list[int],
    *,
    exclude_user_id: int | None = None,
) -> dict[int, list[User]]:
    """
    Tìm danh sách cán bộ (OFFICER đang hoạt động) phụ trách từng xã/phường (trực tiếp hoặc qua cấp tỉnh)
    để gửi thông báo lấn đơn vị theo BR-10.
    """
    if not commune_gids:
        return {}

    boundaries = list(
        AdministrativeBoundary.objects.filter(gid__in=commune_gids).values(
            "gid", "province_code"
        )
    )
    if not boundaries:
        return {}

    province_codes = {
        row["province_code"] for row in boundaries if row.get("province_code")
    }
    assignments_qs = (
        UserAdministrativeUnit.objects.select_related("user")
        .filter(
            Q(
                scope_level=UserAdministrativeUnit.ScopeLevel.COMMUNE,
                commune_gid__in=commune_gids,
            )
            | Q(
                scope_level=UserAdministrativeUnit.ScopeLevel.PROVINCE,
                province_code__in=province_codes,
            )
        )
        .filter(user__is_active=True, user__status=User.Status.ACTIVE)
    )
    if exclude_user_id is not None:
        assignments_qs = assignments_qs.exclude(user_id=exclude_user_id)

    province_to_users: dict[str, dict[int, User]] = {}
    commune_to_users: dict[int, dict[int, User]] = {}

    for item in assignments_qs:
        if get_effective_role(item.user) != User.Role.OFFICER:
            continue
        if (
            item.scope_level == UserAdministrativeUnit.ScopeLevel.PROVINCE
            and item.province_code
        ):
            province_to_users.setdefault(item.province_code, {})[item.user_id] = item.user
        elif (
            item.scope_level == UserAdministrativeUnit.ScopeLevel.COMMUNE
            and item.commune_gid is not None
        ):
            commune_to_users.setdefault(item.commune_gid, {})[item.user_id] = item.user

    result: dict[int, list[User]] = {}
    for row in boundaries:
        gid = row["gid"]
        merged: dict[int, User] = {}
        merged.update(commune_to_users.get(gid, {}))
        p_code = row.get("province_code")
        if p_code:
            merged.update(province_to_users.get(p_code, {}))
        if merged:
            result[gid] = list(merged.values())
    return result
