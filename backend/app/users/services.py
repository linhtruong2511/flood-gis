from typing import Any

from django.db.models import Q
from rest_framework.exceptions import ValidationError

from basemap.models import AdministrativeBoundary
from core.permissions import get_effective_role, is_active_account, is_admin_user
from users.models import User, UserAdministrativeUnit


def apply_role_flags(user: User, role: str) -> None:
    """Đồng bộ cột role với cờ is_staff và is_superuser của Django."""
    user.role = role
    if role == User.Role.ADMIN:
        user.is_superuser = True
        user.is_staff = True
    elif role == User.Role.OFFICER:
        user.is_superuser = False
        user.is_staff = True
    else:
        user.role = User.Role.CITIZEN
        user.is_superuser = False
        user.is_staff = False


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


def serialize_user_audit_snapshot(user: User) -> dict[str, Any]:
    """Chuyển thông tin tài khoản sang dict JSON-safe để ghi audit_logs (không gồm mật khẩu)."""
    return {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "first_name": user.first_name,
        "last_name": user.last_name,
        "role": get_effective_role(user) or User.Role.CITIZEN,
        "status": user.status,
        "is_active": user.is_active,
        "is_staff": user.is_staff,
        "is_superuser": user.is_superuser,
        "assigned_admin_units": serialize_user_assigned_units(user),
    }


def assign_admin_units_to_user(
    target_user: User,
    raw_province_codes: Any,
    raw_commune_ids: Any,
) -> list[dict[str, Any]]:
    """Kiểm tra và thay thế danh sách đơn vị hành chính (tỉnh/xã) gán cho người dùng."""
    province_codes_input = raw_province_codes if raw_province_codes is not None else []
    commune_ids_input = raw_commune_ids if raw_commune_ids is not None else []
    if not isinstance(province_codes_input, list) or not isinstance(commune_ids_input, list):
        raise ValidationError({"detail": "province_codes và commune_ids phải là danh sách."})

    province_codes = list(
        dict.fromkeys(
            str(code).strip() for code in province_codes_input if str(code).strip()
        )
    )
    commune_ids: list[int] = []
    for raw_id in commune_ids_input:
        try:
            parsed = int(raw_id)
        except (TypeError, ValueError) as exc:
            raise ValidationError(
                {"commune_ids": f"ID đơn vị xã/phường không hợp lệ: {raw_id}."}
            ) from exc
        if parsed not in commune_ids:
            commune_ids.append(parsed)

    province_map: dict[str, str | None] = {}
    if province_codes:
        rows = AdministrativeBoundary.objects.filter(
            province_code__in=province_codes
        ).values("province_code", "province_name")
        for row in rows:
            p_code = row["province_code"]
            if p_code and p_code not in province_map:
                province_map[p_code] = row["province_name"]
        missing_provinces = [c for c in province_codes if c not in province_map]
        if missing_provinces:
            raise ValidationError(
                {"province_codes": f"Không tìm thấy mã tỉnh: {', '.join(missing_provinces)}."}
            )

    commune_map: dict[int, AdministrativeBoundary] = {}
    if commune_ids:
        communes = AdministrativeBoundary.objects.filter(gid__in=commune_ids).defer("geom")
        commune_map = {unit.gid: unit for unit in communes}
        missing_communes = [str(cid) for cid in commune_ids if cid not in commune_map]
        if missing_communes:
            raise ValidationError(
                {"commune_ids": f"Không tìm thấy đơn vị hành chính ID: {', '.join(missing_communes)}."}
            )

    target_user.assigned_admin_units.all().delete()
    new_records: list[UserAdministrativeUnit] = []
    for p_code in province_codes:
        new_records.append(
            UserAdministrativeUnit(
                user=target_user,
                scope_level=UserAdministrativeUnit.ScopeLevel.PROVINCE,
                province_code=p_code,
                province_name=province_map.get(p_code),
            )
        )
    for gid in commune_ids:
        unit = commune_map[gid]
        new_records.append(
            UserAdministrativeUnit(
                user=target_user,
                scope_level=UserAdministrativeUnit.ScopeLevel.COMMUNE,
                province_code=unit.province_code,
                province_name=unit.province_name,
                commune_gid=unit.gid,
                commune_code=unit.commune_code,
                commune_name=unit.commune_name,
            )
        )
    if new_records:
        UserAdministrativeUnit.objects.bulk_create(new_records)
    return serialize_user_assigned_units(target_user)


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
