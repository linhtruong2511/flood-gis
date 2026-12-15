from __future__ import annotations

import calendar
from datetime import datetime, time, timezone as dt_timezone
import hashlib
import json
from typing import Any

from django.db import IntegrityError, connection, transaction
from django.db.models import Max, Prefetch, Q
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError

from basemap.models import AdministrativeBoundary
from core.permissions import is_admin_user, is_officer_or_admin_user
from core.utils import (
    generate_unique_dated_code,
    paginate_items,
    parse_datetime_bound,
    parse_optional_int,
    parse_pagination_params,
)
from flood.audit import record_audit_log
from flood.models import (
    AuditLog,
    FinalizedReport,
    FloodEvent,
    FloodZone,
    FloodZoneVersion,
)
from flood.services.zone_service import resolve_zone_peak_snapshot
from users.models import User
from users.services import get_user_allowed_commune_gids

VALID_REPORT_TYPES = {choice for choice, _ in FinalizedReport.ReportType.choices}
VALID_ADMIN_LEVELS = {"COMMUNE", "PROVINCE"}
MAX_MONTHLY_RANGE_MONTHS = 120

REPORT_TYPE_LABELS: dict[str, str] = {
    FinalizedReport.ReportType.BY_ADMIN_UNIT: "Thống kê theo đơn vị hành chính",
    FinalizedReport.ReportType.BY_FLOOD_EVENT: "Thống kê theo đợt ngập",
    FinalizedReport.ReportType.REPEATED_FLOOD: "Khu vực ngập lặp lại",
    FinalizedReport.ReportType.MONTHLY_TREND: "Biểu đồ diện tích ngập theo tháng",
}

ADMIN_LEVEL_LABELS: dict[str, str] = {
    "COMMUNE": "Cấp Xã/Phường",
    "PROVINCE": "Cấp Tỉnh/Thành phố",
}

REPORT_CODE_PREFIXES: dict[str, str] = {
    FinalizedReport.ReportType.BY_ADMIN_UNIT: "RPT-ADM",
    FinalizedReport.ReportType.BY_FLOOD_EVENT: "RPT-EVT",
    FinalizedReport.ReportType.REPEATED_FLOOD: "RPT-REP",
    FinalizedReport.ReportType.MONTHLY_TREND: "RPT-MON",
}


def compute_parameters_hash(parameters: dict[str, Any]) -> str:
    """Tính mã băm SHA-256 chuẩn hóa từ bộ tham số báo cáo để quản lý phiên bản (BR-11)."""
    encoded = json.dumps(
        parameters,
        sort_keys=True,
        ensure_ascii=False,
        separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _parse_str_list(raw_value: Any, single_value: Any = None) -> list[str]:
    items: list[str] = []
    if isinstance(raw_value, (list, tuple)):
        items.extend(str(item).strip() for item in raw_value if str(item or "").strip())
    elif isinstance(raw_value, str) and raw_value.strip():
        items.extend(part.strip() for part in raw_value.split(",") if part.strip())
    if single_value is not None and str(single_value).strip():
        items.append(str(single_value).strip())
    return sorted(set(items))


def _parse_int_list(raw_value: Any, field_name: str, single_value: Any = None) -> list[int]:
    collected: list[Any] = []
    if isinstance(raw_value, (list, tuple)):
        collected.extend(raw_value)
    elif isinstance(raw_value, str) and raw_value.strip():
        collected.extend(part.strip() for part in raw_value.split(",") if part.strip())
    elif raw_value is not None and str(raw_value).strip() != "":
        collected.append(raw_value)

    if single_value is not None and str(single_value).strip() != "":
        collected.append(single_value)

    parsed_ids: list[int] = []
    for item in collected:
        if item is None or str(item).strip() == "":
            continue
        val = parse_optional_int(
            item,
            field_name,
            min_value=1,
            label="Mã đơn vị hành chính",
        )
        if val is not None:
            parsed_ids.append(val)
    return sorted(set(parsed_ids))


def _resolve_scope_communes(
    *,
    user: User,
    province_codes: list[str],
    admin_unit_ids: list[int],
) -> tuple[list[int] | None, str]:
    """
    Xác định tập xã/phường trong phạm vi báo cáo theo vai trò:
    - ADMIN: toàn bộ hoặc lọc theo tỉnh/xã đã chọn.
    - OFFICER: bắt buộc nằm trong các đơn vị hành chính được giao (BR-09).
    """
    is_admin = is_admin_user(user)
    allowed_gids: set[int] | None = None

    if not is_admin:
        allowed_gids = get_user_allowed_commune_gids(user)
        if not allowed_gids:
            raise PermissionDenied(
                "Tài khoản cán bộ chưa được giao đơn vị hành chính nào để lập báo cáo."
            )

    resolved_ids: list[int] | None = None

    if admin_unit_ids:
        units = list(
            AdministrativeBoundary.objects.filter(gid__in=admin_unit_ids).values(
                "gid", "province_code", "province_name", "commune_name"
            )
        )
        found_gids = {row["gid"] for row in units}
        missing = [gid for gid in admin_unit_ids if gid not in found_gids]
        if missing:
            raise ValidationError(
                {"admin_unit_ids": "Có đơn vị hành chính được chọn không tồn tại."}
            )
        if province_codes:
            out_of_province = [
                row["gid"] for row in units if row["province_code"] not in province_codes
            ]
            if out_of_province:
                raise ValidationError(
                    {
                        "admin_unit_ids": (
                            "Đơn vị hành chính đã chọn không thuộc tỉnh/thành phố đang lọc."
                        )
                    }
                )
        if allowed_gids is not None and not found_gids.issubset(allowed_gids):
            raise PermissionDenied(
                "Cán bộ chỉ được phép lập báo cáo trên các đơn vị hành chính được giao."
            )
        resolved_ids = sorted(found_gids)
    elif province_codes:
        prov_units = list(
            AdministrativeBoundary.objects.filter(province_code__in=province_codes).values(
                "gid", "province_code", "province_name"
            )
        )
        if not prov_units:
            raise ValidationError(
                {"province_codes": "Tỉnh/thành phố đã chọn không tồn tại trong dữ liệu nền."}
            )
        prov_gids = {row["gid"] for row in prov_units}
        if allowed_gids is not None:
            intersected = sorted(prov_gids & allowed_gids)
            if not intersected:
                raise PermissionDenied(
                    "Tài khoản cán bộ không có đơn vị nào được giao trong tỉnh/thành phố đã chọn."
                )
            resolved_ids = intersected
        else:
            resolved_ids = sorted(prov_gids)
    elif allowed_gids is not None:
        resolved_ids = sorted(allowed_gids)

    if resolved_ids is None:
        return None, "Toàn bộ khu vực quản lý"

    selected_rows = list(
        AdministrativeBoundary.objects.filter(gid__in=resolved_ids)
        .order_by("province_name", "commune_name", "gid")
        .values("commune_name", "province_name")
    )
    names = [
        f"{r['commune_name'] or 'Không rõ'} ({r['province_name'] or ''})".strip()
        for r in selected_rows
    ]
    if len(names) <= 3:
        return resolved_ids, ", ".join(names)
    return resolved_ids, f"{len(names)} xã/phường ({', '.join(names[:2])}, ...)"


def validate_and_normalize_report_params(
    user: User,
    raw_params: dict[str, Any] | None,
) -> dict[str, Any]:
    """Kiểm tra tham số UC008 (luồng 2a, 2b, phân quyền đơn vị) và chuẩn hóa canonical parameters."""
    if not is_officer_or_admin_user(user):
        raise PermissionDenied("Chỉ cán bộ hoặc quản trị viên mới có quyền lập báo cáo.")

    payload = raw_params if isinstance(raw_params, dict) else {}

    report_type = str(payload.get("report_type") or "").strip().upper()
    if report_type not in VALID_REPORT_TYPES:
        raise ValidationError(
            {
                "report_type": (
                    "Loại báo cáo không hợp lệ. Chỉ hỗ trợ: "
                    "BY_ADMIN_UNIT, BY_FLOOD_EVENT, REPEATED_FLOOD, MONTHLY_TREND."
                )
            }
        )

    flood_event_id = parse_optional_int(
        payload.get("flood_event_id"),
        "flood_event_id",
        min_value=1,
        label="Đợt ngập",
    )
    date_from = parse_datetime_bound(payload.get("date_from"), "date_from", is_end=False)
    date_to = parse_datetime_bound(payload.get("date_to"), "date_to", is_end=True)

    if flood_event_id is None and date_from is None and date_to is None:
        raise ValidationError({"detail": "Cần chọn khoảng thời gian hoặc đợt ngập."})

    if date_from is not None and date_to is not None and date_from > date_to:
        raise ValidationError(
            {"date_range": "Thời gian bắt đầu không được lớn hơn thời gian kết thúc."}
        )

    event_obj: FloodEvent | None = None
    if flood_event_id is not None:
        event_obj = FloodEvent.objects.filter(
            id=flood_event_id,
            status=FloodEvent.Status.VISIBLE,
        ).first()
        if event_obj is None:
            raise ValidationError(
                {"flood_event_id": "Đợt ngập không tồn tại hoặc đang bị ẩn."}
            )

    admin_level = str(payload.get("admin_level") or "COMMUNE").strip().upper()
    if admin_level not in VALID_ADMIN_LEVELS:
        raise ValidationError(
            {"admin_level": "Cấp đơn vị hành chính phải là COMMUNE hoặc PROVINCE."}
        )
    if not is_admin_user(user) and admin_level != "COMMUNE":
        raise PermissionDenied("Cán bộ chỉ được phép lập báo cáo ở cấp Xã/Phường.")

    province_codes = _parse_str_list(
        payload.get("province_codes"),
        payload.get("province_code"),
    )
    admin_unit_ids = _parse_int_list(
        payload.get("admin_unit_ids"),
        "admin_unit_ids",
        payload.get("admin_unit_id"),
    )

    repeated_min_events: int | None = None
    if report_type == FinalizedReport.ReportType.REPEATED_FLOOD:
        raw_n = payload.get("repeated_min_events")
        if raw_n is None or str(raw_n).strip() == "":
            raise ValidationError({"repeated_min_events": "Vui lòng nhập số đợt N."})
        repeated_min_events = parse_optional_int(
            raw_n,
            "repeated_min_events",
            min_value=2,
            max_value=100,
            required=True,
            label="Số đợt lặp lại N",
        )

    scope_commune_ids, scope_summary = _resolve_scope_communes(
        user=user,
        province_codes=province_codes,
        admin_unit_ids=admin_unit_ids,
    )

    canonical_params = {
        "report_type": report_type,
        "flood_event_id": flood_event_id,
        "date_from": date_from.isoformat() if date_from else None,
        "date_to": date_to.isoformat() if date_to else None,
        "admin_level": admin_level,
        "scope_commune_ids": scope_commune_ids,
        "repeated_min_events": repeated_min_events,
    }
    parameters_hash = compute_parameters_hash(canonical_params)

    parameters_display = {
        "report_type_label": REPORT_TYPE_LABELS[report_type],
        "flood_event_label": (
            f"{event_obj.name} ({event_obj.code})" if event_obj is not None else None
        ),
        "date_from": payload.get("date_from") or None,
        "date_to": payload.get("date_to") or None,
        "admin_level_label": ADMIN_LEVEL_LABELS[admin_level],
        "scope_summary": scope_summary,
        "repeated_min_events": repeated_min_events,
    }

    return {
        "report_type": report_type,
        "flood_event": event_obj,
        "flood_event_id": flood_event_id,
        "date_from": date_from,
        "date_to": date_to,
        "admin_level": admin_level,
        "scope_commune_ids": scope_commune_ids,
        "repeated_min_events": repeated_min_events,
        "canonical_params": canonical_params,
        "parameters_hash": parameters_hash,
        "parameters_display": parameters_display,
    }


def _find_matching_zone_ids(validated: dict[str, Any]) -> list[int]:
    """Lọc vùng ngập chưa hủy, thuộc đợt VISIBLE (hoặc độc lập), thỏa thời gian & phạm vi đơn vị."""
    qs = FloodZone.objects.filter(is_cancelled=False).filter(
        Q(flood_event__isnull=True) | Q(flood_event__status=FloodEvent.Status.VISIBLE)
    )

    flood_event_id = validated["flood_event_id"]
    if flood_event_id is not None:
        qs = qs.filter(flood_event_id=flood_event_id)

    date_from = validated["date_from"]
    if date_from is not None:
        qs = qs.filter(Q(ended_at__isnull=True) | Q(ended_at__gte=date_from))

    date_to = validated["date_to"]
    if date_to is not None:
        qs = qs.filter(started_at__lte=date_to)

    candidate_ids = list(qs.order_by("id").values_list("id", flat=True))
    if not candidate_ids:
        return []

    scope_commune_ids = validated["scope_commune_ids"]
    if scope_commune_ids is None:
        return candidate_ids

    with connection.cursor() as cursor:
        cursor.execute(
            """
            WITH scope AS (
                SELECT ST_UnaryUnion(
                    ST_Collect(ST_MakeValid(ST_Transform(ab.geom, 3405)))
                ) AS geom_3405
                FROM administrative_boundary ab
                WHERE ab.gid = ANY(%s) AND ab.geom IS NOT NULL
            )
            SELECT fz.id
            FROM flood_zones fz, scope
            WHERE fz.id = ANY(%s)
              AND scope.geom_3405 IS NOT NULL
              AND ST_Intersects(ST_MakeValid(ST_Transform(fz.geom, 3405)), scope.geom_3405)
              AND ST_Area(
                  ST_Intersection(ST_MakeValid(ST_Transform(fz.geom, 3405)), scope.geom_3405)
              ) > 0
            ORDER BY fz.id
            """,
            [scope_commune_ids, candidate_ids],
        )
        return [row[0] for row in cursor.fetchall()]


def _compute_by_admin_unit(
    *,
    zone_ids: list[int],
    admin_level: str,
    scope_commune_ids: list[int] | None,
    as_of: datetime,
) -> dict[str, Any]:
    """Báo cáo thống kê ngập theo đơn vị hành chính (xã hoặc tỉnh) theo BR-05."""
    with connection.cursor() as cursor:
        if admin_level == "PROVINCE":
            cursor.execute(
                """
                WITH units AS (
                    SELECT
                        COALESCE(NULLIF(TRIM(ab.province_code), ''), ab.province_name, '') AS unit_key,
                        MAX(ab.province_code) AS unit_code,
                        MAX(ab.province_name) AS unit_name,
                        COUNT(DISTINCT ab.gid) AS commune_count,
                        ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Transform(ab.geom, 3405)))) AS geom_3405,
                        ST_Area(
                            ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Transform(ab.geom, 3405))))
                        ) AS unit_area_m2
                    FROM administrative_boundary ab
                    WHERE ab.geom IS NOT NULL
                      AND (%s::bigint[] IS NULL OR ab.gid = ANY(%s::bigint[]))
                    GROUP BY COALESCE(NULLIF(TRIM(ab.province_code), ''), ab.province_name, '')
                ),
                zone_geoms AS (
                    SELECT
                        fz.id,
                        fz.max_depth_cm,
                        fz.severity_level,
                        EXTRACT(EPOCH FROM (COALESCE(fz.ended_at, %s) - fz.started_at)) / 3600.0 AS duration_hours,
                        ST_MakeValid(ST_Transform(fz.geom, 3405)) AS geom_3405
                    FROM flood_zones fz
                    WHERE fz.id = ANY(%s)
                ),
                unit_zone_pairs AS (
                    SELECT
                        u.unit_key,
                        u.unit_code,
                        u.unit_name,
                        u.commune_count,
                        u.unit_area_m2,
                        z.id AS zone_id,
                        z.max_depth_cm,
                        z.severity_level,
                        z.duration_hours,
                        ST_Intersection(z.geom_3405, u.geom_3405) AS inter_geom_3405
                    FROM units u
                    JOIN zone_geoms z
                      ON ST_Intersects(z.geom_3405, u.geom_3405)
                    WHERE ST_Area(ST_Intersection(z.geom_3405, u.geom_3405)) > 0
                )
                SELECT
                    unit_key,
                    unit_code,
                    unit_name,
                    commune_count,
                    ROUND((unit_area_m2 / 10000.0)::numeric, 4) AS unit_area_ha,
                    COUNT(DISTINCT zone_id) AS zone_count,
                    ROUND((ST_Area(ST_UnaryUnion(ST_Collect(inter_geom_3405))) / 10000.0)::numeric, 4) AS flooded_area_ha,
                    CASE
                        WHEN unit_area_m2 > 0 THEN ROUND(
                            ((ST_Area(ST_UnaryUnion(ST_Collect(inter_geom_3405))) / unit_area_m2) * 100.0)::numeric,
                            2
                        )
                        ELSE 0
                    END AS flooded_ratio_pct,
                    MAX(max_depth_cm) AS max_depth_cm,
                    ROUND(COALESCE(SUM(duration_hours), 0)::numeric, 2) AS total_flood_hours,
                    COUNT(DISTINCT zone_id) FILTER (WHERE severity_level = 'LIGHT') AS light_count,
                    COUNT(DISTINCT zone_id) FILTER (WHERE severity_level = 'MODERATE') AS moderate_count,
                    COUNT(DISTINCT zone_id) FILTER (WHERE severity_level = 'SEVERE') AS severe_count,
                    COUNT(DISTINCT zone_id) FILTER (WHERE severity_level = 'EXTREME') AS extreme_count
                FROM unit_zone_pairs
                GROUP BY unit_key, unit_code, unit_name, commune_count, unit_area_m2
                ORDER BY flooded_area_ha DESC, unit_name ASC
                """,
                [scope_commune_ids, scope_commune_ids, as_of, zone_ids],
            )
            rows = [
                {
                    "unit_id": None,
                    "unit_code": row[1],
                    "unit_name": row[2],
                    "province_code": row[1],
                    "province_name": row[2],
                    "commune_count": int(row[3] or 0),
                    "unit_area_ha": float(row[4] or 0),
                    "zone_count": int(row[5] or 0),
                    "flooded_area_ha": float(row[6] or 0),
                    "flooded_ratio_pct": float(row[7] or 0),
                    "max_depth_cm": int(row[8] or 0),
                    "total_flood_hours": float(row[9] or 0),
                    "severity_counts": {
                        "LIGHT": int(row[10] or 0),
                        "MODERATE": int(row[11] or 0),
                        "SEVERE": int(row[12] or 0),
                        "EXTREME": int(row[13] or 0),
                    },
                }
                for row in cursor.fetchall()
            ]
        else:
            cursor.execute(
                """
                WITH units AS (
                    SELECT
                        ab.gid AS unit_id,
                        ab.commune_code AS unit_code,
                        ab.commune_name AS unit_name,
                        ab.province_code,
                        ab.province_name,
                        ST_MakeValid(ST_Transform(ab.geom, 3405)) AS geom_3405,
                        ST_Area(ST_MakeValid(ST_Transform(ab.geom, 3405))) AS unit_area_m2
                    FROM administrative_boundary ab
                    WHERE ab.geom IS NOT NULL
                      AND (%s::bigint[] IS NULL OR ab.gid = ANY(%s::bigint[]))
                ),
                zone_geoms AS (
                    SELECT
                        fz.id,
                        fz.max_depth_cm,
                        fz.severity_level,
                        EXTRACT(EPOCH FROM (COALESCE(fz.ended_at, %s) - fz.started_at)) / 3600.0 AS duration_hours,
                        ST_MakeValid(ST_Transform(fz.geom, 3405)) AS geom_3405
                    FROM flood_zones fz
                    WHERE fz.id = ANY(%s)
                ),
                unit_zone_pairs AS (
                    SELECT
                        u.unit_id,
                        u.unit_code,
                        u.unit_name,
                        u.province_code,
                        u.province_name,
                        u.unit_area_m2,
                        z.id AS zone_id,
                        z.max_depth_cm,
                        z.severity_level,
                        z.duration_hours,
                        ST_Intersection(z.geom_3405, u.geom_3405) AS inter_geom_3405
                    FROM units u
                    JOIN zone_geoms z
                      ON ST_Intersects(z.geom_3405, u.geom_3405)
                    WHERE ST_Area(ST_Intersection(z.geom_3405, u.geom_3405)) > 0
                )
                SELECT
                    unit_id,
                    unit_code,
                    unit_name,
                    province_code,
                    province_name,
                    ROUND((unit_area_m2 / 10000.0)::numeric, 4) AS unit_area_ha,
                    COUNT(DISTINCT zone_id) AS zone_count,
                    ROUND((ST_Area(ST_UnaryUnion(ST_Collect(inter_geom_3405))) / 10000.0)::numeric, 4) AS flooded_area_ha,
                    CASE
                        WHEN unit_area_m2 > 0 THEN ROUND(
                            ((ST_Area(ST_UnaryUnion(ST_Collect(inter_geom_3405))) / unit_area_m2) * 100.0)::numeric,
                            2
                        )
                        ELSE 0
                    END AS flooded_ratio_pct,
                    MAX(max_depth_cm) AS max_depth_cm,
                    ROUND(COALESCE(SUM(duration_hours), 0)::numeric, 2) AS total_flood_hours,
                    COUNT(DISTINCT zone_id) FILTER (WHERE severity_level = 'LIGHT') AS light_count,
                    COUNT(DISTINCT zone_id) FILTER (WHERE severity_level = 'MODERATE') AS moderate_count,
                    COUNT(DISTINCT zone_id) FILTER (WHERE severity_level = 'SEVERE') AS severe_count,
                    COUNT(DISTINCT zone_id) FILTER (WHERE severity_level = 'EXTREME') AS extreme_count
                FROM unit_zone_pairs
                GROUP BY unit_id, unit_code, unit_name, province_code, province_name, unit_area_m2
                ORDER BY flooded_area_ha DESC, province_name ASC, unit_name ASC
                """,
                [scope_commune_ids, scope_commune_ids, as_of, zone_ids],
            )
            rows = [
                {
                    "unit_id": int(row[0]),
                    "unit_code": row[1],
                    "unit_name": row[2],
                    "province_code": row[3],
                    "province_name": row[4],
                    "commune_count": 1,
                    "unit_area_ha": float(row[5] or 0),
                    "zone_count": int(row[6] or 0),
                    "flooded_area_ha": float(row[7] or 0),
                    "flooded_ratio_pct": float(row[8] or 0),
                    "max_depth_cm": int(row[9] or 0),
                    "total_flood_hours": float(row[10] or 0),
                    "severity_counts": {
                        "LIGHT": int(row[11] or 0),
                        "MODERATE": int(row[12] or 0),
                        "SEVERE": int(row[13] or 0),
                        "EXTREME": int(row[14] or 0),
                    },
                }
                for row in cursor.fetchall()
            ]

        if not rows:
            return {"has_data": False, "rows": [], "summary": {}}

        cursor.execute(
            """
            WITH scope_geom AS (
                SELECT ST_UnaryUnion(
                    ST_Collect(ST_MakeValid(ST_Transform(ab.geom, 3405)))
                ) AS geom_3405,
                ST_Area(
                    ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Transform(ab.geom, 3405))))
                ) AS scope_area_m2
                FROM administrative_boundary ab
                WHERE ab.geom IS NOT NULL
                  AND (%s::bigint[] IS NULL OR ab.gid = ANY(%s::bigint[]))
            ),
            zone_geoms AS (
                SELECT
                    fz.id,
                    fz.max_depth_cm,
                    fz.severity_level,
                    EXTRACT(EPOCH FROM (COALESCE(fz.ended_at, %s) - fz.started_at)) / 3600.0 AS duration_hours,
                    ST_MakeValid(ST_Transform(fz.geom, 3405)) AS geom_3405
                FROM flood_zones fz
                WHERE fz.id = ANY(%s)
            ),
            clipped AS (
                SELECT
                    z.id,
                    z.max_depth_cm,
                    z.severity_level,
                    z.duration_hours,
                    ST_Intersection(z.geom_3405, s.geom_3405) AS inter_geom_3405,
                    s.scope_area_m2
                FROM zone_geoms z, scope_geom s
                WHERE s.geom_3405 IS NOT NULL
                  AND ST_Intersects(z.geom_3405, s.geom_3405)
                  AND ST_Area(ST_Intersection(z.geom_3405, s.geom_3405)) > 0
            )
            SELECT
                COUNT(DISTINCT id) AS total_zones,
                ROUND((ST_Area(ST_UnaryUnion(ST_Collect(inter_geom_3405))) / 10000.0)::numeric, 4) AS total_flooded_area_ha,
                ROUND((MAX(scope_area_m2) / 10000.0)::numeric, 4) AS scope_area_ha,
                CASE
                    WHEN MAX(scope_area_m2) > 0 THEN ROUND(
                        ((ST_Area(ST_UnaryUnion(ST_Collect(inter_geom_3405))) / MAX(scope_area_m2)) * 100.0)::numeric,
                        2
                    )
                    ELSE 0
                END AS flooded_ratio_pct,
                MAX(max_depth_cm) AS max_depth_cm,
                ROUND(COALESCE(SUM(duration_hours), 0)::numeric, 2) AS total_flood_hours,
                COUNT(*) FILTER (WHERE severity_level = 'LIGHT') AS light_count,
                COUNT(*) FILTER (WHERE severity_level = 'MODERATE') AS moderate_count,
                COUNT(*) FILTER (WHERE severity_level = 'SEVERE') AS severe_count,
                COUNT(*) FILTER (WHERE severity_level = 'EXTREME') AS extreme_count
            FROM clipped
            """,
            [scope_commune_ids, scope_commune_ids, as_of, zone_ids],
        )
        s = cursor.fetchone()

    return {
        "has_data": True,
        "rows": rows,
        "summary": {
            "total_admin_units": len(rows),
            "total_zones": int(s[0] or 0),
            "total_flooded_area_ha": float(s[1] or 0),
            "scope_area_ha": float(s[2] or 0),
            "flooded_ratio_pct": float(s[3] or 0),
            "max_depth_cm": int(s[4] or 0),
            "total_flood_hours": float(s[5] or 0),
            "severity_counts": {
                "LIGHT": int(s[6] or 0),
                "MODERATE": int(s[7] or 0),
                "SEVERE": int(s[8] or 0),
                "EXTREME": int(s[9] or 0),
            },
        },
    }


def _compute_union_impact_metrics(
    cursor,
    *,
    union_sql: str,
    union_params: list[Any],
    scope_commune_ids: list[int] | None,
) -> dict[str, Any]:
    """Đo diện tích, số xã, km đường và số công trình bị ngập trên một vùng hợp nhất (BR-05)."""
    cursor.execute(
        f"""
        WITH target_union AS (
            SELECT
                u.geom_3405,
                ST_Transform(u.geom_3405, 4326) AS geom_4326
            FROM ({union_sql}) u
            WHERE u.geom_3405 IS NOT NULL AND NOT ST_IsEmpty(u.geom_3405)
        ),
        commune_stats AS (
            SELECT COUNT(DISTINCT ab.gid) AS affected_communes_count
            FROM administrative_boundary ab, target_union tu
            WHERE ab.geom IS NOT NULL
              AND (%s::bigint[] IS NULL OR ab.gid = ANY(%s::bigint[]))
              AND ST_Intersects(ab.geom, tu.geom_4326)
              AND ST_Area(
                  ST_Intersection(ST_MakeValid(ST_Transform(ab.geom, 3405)), tu.geom_3405)
              ) > 0
        ),
        road_stats AS (
            SELECT
                COUNT(DISTINCT r.gid) AS affected_roads_count,
                COALESCE(
                    SUM(ST_Length(ST_Intersection(ST_Transform(r.geom, 3405), tu.geom_3405))),
                    0
                ) AS flooded_roads_length_m
            FROM roads r, target_union tu
            WHERE r.geom IS NOT NULL
              AND COALESCE(r.bridge, '') <> 'T'
              AND r.geom && tu.geom_4326
              AND ST_Intersects(r.geom, tu.geom_4326)
              AND ST_Length(ST_Intersection(ST_Transform(r.geom, 3405), tu.geom_3405)) > 0
        ),
        building_stats AS (
            SELECT COUNT(DISTINCT b.gid) AS affected_buildings_count
            FROM buildings b, target_union tu
            WHERE b.geom IS NOT NULL
              AND b.geom && tu.geom_4326
              AND ST_Intersects(ST_MakeValid(ST_Transform(b.geom, 3405)), tu.geom_3405)
        ),
        poi_point_stats AS (
            SELECT COUNT(DISTINCT p.gid) AS cnt
            FROM poins p, target_union tu
            WHERE p.geom IS NOT NULL
              AND p.geom && tu.geom_4326
              AND ST_Intersects(p.geom, tu.geom_4326)
        ),
        poi_poly_stats AS (
            SELECT COUNT(DISTINCT pa.gid) AS cnt
            FROM poins_a pa, target_union tu
            WHERE pa.geom IS NOT NULL
              AND pa.geom && tu.geom_4326
              AND ST_Intersects(ST_MakeValid(ST_Transform(pa.geom, 3405)), tu.geom_3405)
        )
        SELECT
            ROUND((ST_Area(tu.geom_3405) / 10000.0)::numeric, 4) AS total_area_ha,
            cs.affected_communes_count,
            rs.affected_roads_count,
            ROUND((rs.flooded_roads_length_m / 1000.0)::numeric, 3) AS flooded_roads_km,
            bs.affected_buildings_count,
            (pps.cnt + pas.cnt) AS affected_pois_count
        FROM target_union tu, commune_stats cs, road_stats rs, building_stats bs, poi_point_stats pps, poi_poly_stats pas
        """,
        [*union_params, scope_commune_ids, scope_commune_ids],
    )
    row = cursor.fetchone()
    if not row:
        return {
            "total_area_ha": 0.0,
            "affected_communes_count": 0,
            "affected_roads_count": 0,
            "flooded_roads_km": 0.0,
            "affected_buildings_count": 0,
            "affected_pois_count": 0,
        }
    return {
        "total_area_ha": float(row[0] or 0),
        "affected_communes_count": int(row[1] or 0),
        "affected_roads_count": int(row[2] or 0),
        "flooded_roads_km": float(row[3] or 0),
        "affected_buildings_count": int(row[4] or 0),
        "affected_pois_count": int(row[5] or 0),
    }


def _compute_by_flood_event(
    *,
    zone_ids: list[int],
    scope_commune_ids: list[int] | None,
) -> dict[str, Any]:
    """Báo cáo thống kê thiệt hại theo từng đợt ngập (gộp vùng trước rồi đo/đếm theo BR-05)."""
    zones_meta = list(
        FloodZone.objects.filter(id__in=zone_ids)
        .select_related("flood_event")
        .values(
            "id",
            "flood_event_id",
            "flood_event__code",
            "flood_event__name",
            "flood_event__event_type",
            "flood_event__started_at",
            "flood_event__ended_at",
            "max_depth_cm",
        )
    )
    groups: dict[int, dict[str, Any]] = {}
    for z in zones_meta:
        key = z["flood_event_id"] or 0
        bucket = groups.setdefault(
            key,
            {
                "flood_event_id": z["flood_event_id"],
                "event_code": z["flood_event__code"] or "DOC_LAP",
                "event_name": z["flood_event__name"] or "Vùng ngập độc lập (không gắn đợt)",
                "event_type": z["flood_event__event_type"],
                "started_at": z["flood_event__started_at"].isoformat()
                if z["flood_event__started_at"]
                else None,
                "ended_at": z["flood_event__ended_at"].isoformat()
                if z["flood_event__ended_at"]
                else None,
                "zone_ids": [],
                "max_depth_cm": 0,
            },
        )
        bucket["zone_ids"].append(z["id"])
        bucket["max_depth_cm"] = max(bucket["max_depth_cm"], int(z["max_depth_cm"] or 0))

    rows: list[dict[str, Any]] = []
    with connection.cursor() as cursor:
        for key, group in groups.items():
            if scope_commune_ids is not None:
                union_sql = """
                    SELECT ST_Intersection(
                        ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Transform(fz.geom, 3405)))),
                        (
                            SELECT ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Transform(ab.geom, 3405))))
                            FROM administrative_boundary ab
                            WHERE ab.gid = ANY(%s) AND ab.geom IS NOT NULL
                        )
                    ) AS geom_3405
                    FROM flood_zones fz
                    WHERE fz.id = ANY(%s)
                """
                union_params: list[Any] = [scope_commune_ids, group["zone_ids"]]
            else:
                union_sql = """
                    SELECT ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Transform(fz.geom, 3405)))) AS geom_3405
                    FROM flood_zones fz
                    WHERE fz.id = ANY(%s)
                """
                union_params = [group["zone_ids"]]

            metrics = _compute_union_impact_metrics(
                cursor,
                union_sql=union_sql,
                union_params=union_params,
                scope_commune_ids=scope_commune_ids,
            )
            rows.append(
                {
                    "flood_event_id": group["flood_event_id"],
                    "event_code": group["event_code"],
                    "event_name": group["event_name"],
                    "event_type": group["event_type"],
                    "started_at": group["started_at"],
                    "ended_at": group["ended_at"],
                    "zone_count": len(group["zone_ids"]),
                    "max_depth_cm": group["max_depth_cm"],
                    **metrics,
                }
            )

        rows.sort(key=lambda r: (-r["total_area_ha"], r["event_name"]))

        if scope_commune_ids is not None:
            global_union_sql = """
                SELECT ST_Intersection(
                    ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Transform(fz.geom, 3405)))),
                    (
                        SELECT ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Transform(ab.geom, 3405))))
                        FROM administrative_boundary ab
                        WHERE ab.gid = ANY(%s) AND ab.geom IS NOT NULL
                    )
                ) AS geom_3405
                FROM flood_zones fz
                WHERE fz.id = ANY(%s)
            """
            global_params: list[Any] = [scope_commune_ids, zone_ids]
        else:
            global_union_sql = """
                SELECT ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Transform(fz.geom, 3405)))) AS geom_3405
                FROM flood_zones fz
                WHERE fz.id = ANY(%s)
            """
            global_params = [zone_ids]

        global_metrics = _compute_union_impact_metrics(
            cursor,
            union_sql=global_union_sql,
            union_params=global_params,
            scope_commune_ids=scope_commune_ids,
        )

    return {
        "has_data": True,
        "rows": rows,
        "summary": {
            "total_events": len(rows),
            "total_zones": len(zone_ids),
            "max_depth_cm": max((r["max_depth_cm"] for r in rows), default=0),
            **global_metrics,
        },
    }


def _compute_repeated_flood(
    *,
    zone_ids: list[int],
    min_events: int,
    admin_level: str,
    scope_commune_ids: list[int] | None,
) -> dict[str, Any]:
    """Báo cáo diện tích ngập lặp lại từ N đợt trở lên (gộp theo đợt trước khi đếm chồng lớp)."""
    bucket_rows = list(
        FloodZone.objects.filter(id__in=zone_ids).values("id", "flood_event_id")
    )
    buckets_count = len(
        {
            f"E:{row['flood_event_id']}" if row["flood_event_id"] is not None else f"Z:{row['id']}"
            for row in bucket_rows
        }
    )

    if buckets_count < min_events:
        return {
            "has_data": True,
            "rows": [],
            "summary": {
                "min_events": min_events,
                "total_event_buckets": buckets_count,
                "total_repeated_area_ha": 0.0,
                "max_overlap_events": buckets_count,
                "affected_admin_units_count": 0,
            },
            "notice": (
                f"Kỳ đã chọn chỉ có {buckets_count} đợt/lần ngập khác nhau, "
                f"chưa đạt ngưỡng lặp lại từ {min_events} đợt trở lên."
            ),
        }

    with connection.cursor() as cursor:
        scope_cte = (
            """
            scope_geom AS (
                SELECT ST_UnaryUnion(
                    ST_Collect(ST_MakeValid(ST_Transform(ab.geom, 3405)))
                ) AS geom_3405
                FROM administrative_boundary ab
                WHERE ab.gid = ANY(%s) AND ab.geom IS NOT NULL
            ),
            """
            if scope_commune_ids is not None
            else "scope_geom AS (SELECT NULL::geometry AS geom_3405),"
        )

        unit_cte = (
            """
            units AS (
                SELECT
                    NULL::bigint AS unit_id,
                    MAX(ab.province_code) AS unit_code,
                    MAX(ab.province_name) AS unit_name,
                    MAX(ab.province_code) AS province_code,
                    MAX(ab.province_name) AS province_name,
                    ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Transform(ab.geom, 3405)))) AS geom_3405,
                    ST_Area(
                        ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Transform(ab.geom, 3405))))
                    ) AS unit_area_m2
                FROM administrative_boundary ab
                WHERE ab.geom IS NOT NULL
                  AND (%s::bigint[] IS NULL OR ab.gid = ANY(%s::bigint[]))
                GROUP BY COALESCE(NULLIF(TRIM(ab.province_code), ''), ab.province_name, '')
            )
            """
            if admin_level == "PROVINCE"
            else """
            units AS (
                SELECT
                    ab.gid AS unit_id,
                    ab.commune_code AS unit_code,
                    ab.commune_name AS unit_name,
                    ab.province_code,
                    ab.province_name,
                    ST_MakeValid(ST_Transform(ab.geom, 3405)) AS geom_3405,
                    ST_Area(ST_MakeValid(ST_Transform(ab.geom, 3405))) AS unit_area_m2
                FROM administrative_boundary ab
                WHERE ab.geom IS NOT NULL
                  AND (%s::bigint[] IS NULL OR ab.gid = ANY(%s::bigint[]))
            )
            """
        )

        common_overlay_ctes = f"""
            WITH {scope_cte}
            buckets AS (
                SELECT
                    CASE
                        WHEN fz.flood_event_id IS NOT NULL THEN 'E:' || fz.flood_event_id::text
                        ELSE 'Z:' || fz.id::text
                    END AS bucket_key,
                    ST_MakeValid(
                        CASE
                            WHEN (SELECT geom_3405 FROM scope_geom) IS NOT NULL THEN
                                ST_Intersection(
                                    ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Transform(fz.geom, 3405)))),
                                    (SELECT geom_3405 FROM scope_geom)
                                )
                            ELSE
                                ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Transform(fz.geom, 3405))))
                        END
                    ) AS geom_3405
                FROM flood_zones fz
                WHERE fz.id = ANY(%s)
                GROUP BY bucket_key
            ),
            candidate_buckets AS (
                SELECT b1.bucket_key, b1.geom_3405
                FROM buckets b1
                WHERE b1.geom_3405 IS NOT NULL
                  AND NOT ST_IsEmpty(b1.geom_3405)
                  AND (
                      SELECT COUNT(*)
                      FROM buckets b2
                      WHERE b2.bucket_key <> b1.bucket_key
                        AND b2.geom_3405 && b1.geom_3405
                        AND ST_Intersects(b2.geom_3405, b1.geom_3405)
                  ) >= %s
            ),
            noded_lines AS (
                SELECT ST_UnaryUnion(ST_Collect(ST_Boundary(geom_3405))) AS lines
                FROM candidate_buckets
            ),
            faces AS (
                SELECT (ST_Dump(ST_Polygonize(lines))).geom AS face_geom
                FROM noded_lines
                WHERE lines IS NOT NULL AND NOT ST_IsEmpty(lines)
            ),
            scored_faces AS (
                SELECT
                    f.face_geom,
                    ST_Area(f.face_geom) AS face_area_m2,
                    COUNT(cb.bucket_key) AS overlap_count
                FROM faces f
                JOIN candidate_buckets cb
                  ON cb.geom_3405 && f.face_geom
                 AND ST_Contains(cb.geom_3405, ST_PointOnSurface(f.face_geom))
                WHERE ST_Area(f.face_geom) > 1.0
                GROUP BY f.face_geom
                HAVING COUNT(cb.bucket_key) >= %s
            )
        """

        base_params: list[Any] = (
            [scope_commune_ids, zone_ids, min_events - 1, min_events]
            if scope_commune_ids is not None
            else [zone_ids, min_events - 1, min_events]
        )

        cursor.execute(
            f"""
            {common_overlay_ctes}
            SELECT
                ROUND((COALESCE(SUM(face_area_m2), 0) / 10000.0)::numeric, 4) AS total_repeated_area_ha,
                COALESCE(MAX(overlap_count), 0) AS max_overlap_events
            FROM scored_faces
            """,
            base_params,
        )
        summary_row = cursor.fetchone()
        total_repeated_area_ha = float(summary_row[0] or 0) if summary_row else 0.0
        max_overlap_events = int(summary_row[1] or 0) if summary_row else 0

        if total_repeated_area_ha <= 0:
            return {
                "has_data": True,
                "rows": [],
                "summary": {
                    "min_events": min_events,
                    "total_event_buckets": buckets_count,
                    "total_repeated_area_ha": 0.0,
                    "max_overlap_events": max_overlap_events,
                    "affected_admin_units_count": 0,
                },
                "notice": f"Không có khu vực nào bị ngập từ {min_events} đợt trở lên trong kỳ đã chọn.",
            }

        cursor.execute(
            f"""
            {common_overlay_ctes},
            {unit_cte}
            SELECT
                u.unit_id,
                u.unit_code,
                u.unit_name,
                u.province_code,
                u.province_name,
                ROUND((u.unit_area_m2 / 10000.0)::numeric, 4) AS unit_area_ha,
                ROUND(
                    (SUM(ST_Area(ST_Intersection(sf.face_geom, u.geom_3405))) / 10000.0)::numeric,
                    4
                ) AS repeated_area_ha,
                CASE
                    WHEN u.unit_area_m2 > 0 THEN ROUND(
                        ((SUM(ST_Area(ST_Intersection(sf.face_geom, u.geom_3405))) / u.unit_area_m2) * 100.0)::numeric,
                        2
                    )
                    ELSE 0
                END AS repeated_ratio_pct,
                MAX(sf.overlap_count) AS max_overlap_events
            FROM scored_faces sf
            JOIN units u
              ON sf.face_geom && u.geom_3405
             AND ST_Intersects(sf.face_geom, u.geom_3405)
            WHERE ST_Area(ST_Intersection(sf.face_geom, u.geom_3405)) > 1.0
            GROUP BY u.unit_id, u.unit_code, u.unit_name, u.province_code, u.province_name, u.unit_area_m2
            ORDER BY repeated_area_ha DESC, u.province_name ASC, u.unit_name ASC
            """,
            [*base_params, scope_commune_ids, scope_commune_ids],
        )
        rows = [
            {
                "unit_id": int(row[0]) if row[0] is not None else None,
                "unit_code": row[1],
                "unit_name": row[2],
                "province_code": row[3],
                "province_name": row[4],
                "unit_area_ha": float(row[5] or 0),
                "repeated_area_ha": float(row[6] or 0),
                "repeated_ratio_pct": float(row[7] or 0),
                "max_overlap_events": int(row[8] or 0),
            }
            for row in cursor.fetchall()
        ]

    return {
        "has_data": True,
        "rows": rows,
        "summary": {
            "min_events": min_events,
            "total_event_buckets": buckets_count,
            "total_repeated_area_ha": total_repeated_area_ha,
            "max_overlap_events": max_overlap_events,
            "affected_admin_units_count": len(rows),
        },
        "notice": None,
    }


def _build_month_buckets(
    *,
    zone_ids: list[int],
    date_from: datetime | None,
    date_to: datetime | None,
    as_of: datetime,
) -> list[tuple[datetime, datetime, str]]:
    bounds = FloodZone.objects.filter(id__in=zone_ids).values("started_at", "ended_at")
    min_start: datetime | None = None
    max_end: datetime | None = None
    for item in bounds:
        z_start = item["started_at"]
        z_end = item["ended_at"] or as_of
        if min_start is None or z_start < min_start:
            min_start = z_start
        if max_end is None or z_end > max_end:
            max_end = z_end

    if min_start is None or max_end is None:
        return []

    range_start = date_from if date_from is not None else min_start
    range_end = date_to if date_to is not None else max(max_end, range_start)

    start_utc = range_start.astimezone(dt_timezone.utc)
    end_utc = range_end.astimezone(dt_timezone.utc)
    if start_utc > end_utc:
        start_utc, end_utc = end_utc, start_utc

    buckets: list[tuple[datetime, datetime, str]] = []
    year, month = start_utc.year, start_utc.month
    end_ym = (end_utc.year, end_utc.month)

    while (year, month) <= end_ym and len(buckets) < MAX_MONTHLY_RANGE_MONTHS:
        last_day = calendar.monthrange(year, month)[1]
        m_start = datetime(year, month, 1, 0, 0, 0, tzinfo=dt_timezone.utc)
        m_end = datetime(year, month, last_day, 23, 59, 59, 999999, tzinfo=dt_timezone.utc)
        eff_start = max(m_start, start_utc)
        eff_end = min(m_end, end_utc)
        if eff_start <= eff_end:
            buckets.append((eff_start, eff_end, f"{year:04d}-{month:02d}"))
        if month == 12:
            year += 1
            month = 1
        else:
            month += 1
    return buckets


def _compute_monthly_trend(
    *,
    zone_ids: list[int],
    date_from: datetime | None,
    date_to: datetime | None,
    scope_commune_ids: list[int] | None,
    as_of: datetime,
) -> dict[str, Any]:
    """Báo cáo diễn biến diện tích ngập theo tháng (gộp vùng trong từng tháng theo BR-05)."""
    buckets = _build_month_buckets(
        zone_ids=zone_ids,
        date_from=date_from,
        date_to=date_to,
        as_of=as_of,
    )
    if not buckets:
        return {"has_data": False, "rows": [], "summary": {}}

    starts = [b[0] for b in buckets]
    ends = [b[1] for b in buckets]
    labels = [b[2] for b in buckets]

    with connection.cursor() as cursor:
        if scope_commune_ids is not None:
            cursor.execute(
                """
                WITH scope_geom AS (
                    SELECT ST_UnaryUnion(
                        ST_Collect(ST_MakeValid(ST_Transform(ab.geom, 3405)))
                    ) AS geom_3405
                    FROM administrative_boundary ab
                    WHERE ab.gid = ANY(%s) AND ab.geom IS NOT NULL
                ),
                months AS (
                    SELECT
                        m.month_label,
                        m.m_start,
                        m.m_end
                    FROM UNNEST(%s::text[], %s::timestamptz[], %s::timestamptz[])
                        AS m(month_label, m_start, m_end)
                ),
                month_zones AS (
                    SELECT
                        m.month_label,
                        fz.id AS zone_id,
                        fz.flood_event_id,
                        fz.max_depth_cm,
                        ST_Intersection(
                            ST_MakeValid(ST_Transform(fz.geom, 3405)),
                            s.geom_3405
                        ) AS geom_3405
                    FROM months m
                    CROSS JOIN scope_geom s
                    LEFT JOIN flood_zones fz
                      ON fz.id = ANY(%s)
                     AND fz.started_at <= m.m_end
                     AND (fz.ended_at IS NULL OR fz.ended_at >= m.m_start)
                )
                SELECT
                    month_label,
                    COUNT(DISTINCT zone_id) AS zone_count,
                    COUNT(DISTINCT flood_event_id) FILTER (WHERE flood_event_id IS NOT NULL) AS event_count,
                    COALESCE(MAX(max_depth_cm), 0) AS max_depth_cm,
                    ROUND(
                        (
                            COALESCE(
                                ST_Area(
                                    ST_UnaryUnion(ST_Collect(geom_3405) FILTER (WHERE zone_id IS NOT NULL))
                                ),
                                0
                            ) / 10000.0
                        )::numeric,
                        4
                    ) AS flooded_area_ha
                FROM month_zones
                GROUP BY month_label
                ORDER BY month_label ASC
                """,
                [scope_commune_ids, labels, starts, ends, zone_ids],
            )
        else:
            cursor.execute(
                """
                WITH months AS (
                    SELECT
                        m.month_label,
                        m.m_start,
                        m.m_end
                    FROM UNNEST(%s::text[], %s::timestamptz[], %s::timestamptz[])
                        AS m(month_label, m_start, m_end)
                ),
                month_zones AS (
                    SELECT
                        m.month_label,
                        fz.id AS zone_id,
                        fz.flood_event_id,
                        fz.max_depth_cm,
                        ST_MakeValid(ST_Transform(fz.geom, 3405)) AS geom_3405
                    FROM months m
                    LEFT JOIN flood_zones fz
                      ON fz.id = ANY(%s)
                     AND fz.started_at <= m.m_end
                     AND (fz.ended_at IS NULL OR fz.ended_at >= m.m_start)
                )
                SELECT
                    month_label,
                    COUNT(DISTINCT zone_id) AS zone_count,
                    COUNT(DISTINCT flood_event_id) FILTER (WHERE flood_event_id IS NOT NULL) AS event_count,
                    COALESCE(MAX(max_depth_cm), 0) AS max_depth_cm,
                    ROUND(
                        (
                            COALESCE(
                                ST_Area(
                                    ST_UnaryUnion(ST_Collect(geom_3405) FILTER (WHERE zone_id IS NOT NULL))
                                ),
                                0
                            ) / 10000.0
                        )::numeric,
                        4
                    ) AS flooded_area_ha
                FROM month_zones
                GROUP BY month_label
                ORDER BY month_label ASC
                """,
                [labels, starts, ends, zone_ids],
            )

        rows = [
            {
                "month": row[0],
                "month_label": f"Tháng {row[0][5:7]}/{row[0][:4]}",
                "zone_count": int(row[1] or 0),
                "event_count": int(row[2] or 0),
                "max_depth_cm": int(row[3] or 0),
                "flooded_area_ha": float(row[4] or 0),
            }
            for row in cursor.fetchall()
        ]

        if scope_commune_ids is not None:
            cursor.execute(
                """
                WITH scope_geom AS (
                    SELECT ST_UnaryUnion(
                        ST_Collect(ST_MakeValid(ST_Transform(ab.geom, 3405)))
                    ) AS geom_3405
                    FROM administrative_boundary ab
                    WHERE ab.gid = ANY(%s) AND ab.geom IS NOT NULL
                )
                SELECT ROUND(
                    (
                        ST_Area(
                            ST_Intersection(
                                ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Transform(fz.geom, 3405)))),
                                (SELECT geom_3405 FROM scope_geom)
                            )
                        ) / 10000.0
                    )::numeric,
                    4
                )
                FROM flood_zones fz
                WHERE fz.id = ANY(%s)
                """,
                [scope_commune_ids, zone_ids],
            )
        else:
            cursor.execute(
                """
                SELECT ROUND(
                    (
                        ST_Area(
                            ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Transform(fz.geom, 3405))))
                        ) / 10000.0
                    )::numeric,
                    4
                )
                FROM flood_zones fz
                WHERE fz.id = ANY(%s)
                """,
                [zone_ids],
            )
        total_union_area_ha = float((cursor.fetchone() or [0])[0] or 0)

    peak_row = max(rows, key=lambda r: r["flooded_area_ha"], default=None)
    return {
        "has_data": True,
        "rows": rows,
        "summary": {
            "total_months": len(rows),
            "total_zones": len(zone_ids),
            "total_union_area_ha": total_union_area_ha,
            "peak_month": peak_row["month_label"] if peak_row else None,
            "peak_area_ha": peak_row["flooded_area_ha"] if peak_row else 0.0,
        },
    }


def compute_peak_vs_current_overview(
    *,
    zone_ids: list[int],
    scope_commune_ids: list[int] | None,
) -> dict[str, Any]:
    """
    Tổng hợp tổng quan vùng ngập theo 2 thời điểm: Đỉnh lũ (Phương án 2A từ các version + hiện tại)
    và Hiện tại (lấy từ bảng flood_zones).
    """
    if not zone_ids:
        return {
            "total_zones": 0,
            "zones_with_versions_count": 0,
            "zones_changed_from_peak_count": 0,
            "active_zones_count": 0,
            "receded_zones_count": 0,
            "peak_total_area_ha": 0.0,
            "current_total_area_ha": 0.0,
            "area_change_ha": 0.0,
            "area_change_pct": 0.0,
            "peak_max_depth_cm": 0,
            "current_max_depth_cm": 0,
            "rows": [],
        }

    zones = list(
        FloodZone.objects.filter(id__in=zone_ids)
        .select_related("flood_event")
        .prefetch_related(
            Prefetch(
                "versions",
                queryset=FloodZoneVersion.objects.order_by("version_number", "id"),
            )
        )
        .order_by("id")
    )
    if not zones:
        return {
            "total_zones": 0,
            "zones_with_versions_count": 0,
            "zones_changed_from_peak_count": 0,
            "active_zones_count": 0,
            "receded_zones_count": 0,
            "peak_total_area_ha": 0.0,
            "current_total_area_ha": 0.0,
            "area_change_ha": 0.0,
            "area_change_pct": 0.0,
            "peak_max_depth_cm": 0,
            "current_max_depth_cm": 0,
            "rows": [],
        }

    resolved_items: list[tuple[FloodZone, list[FloodZoneVersion], dict[str, Any]]] = []
    peak_wkt_ids: list[int] = []
    peak_wkts: list[str] = []

    for zone in zones:
        versions = list(zone.versions.all())
        peak = resolve_zone_peak_snapshot(zone, versions)
        resolved_items.append((zone, versions, peak))
        if peak.get("geom") is not None:
            peak_wkt_ids.append(zone.id)
            peak_wkts.append(peak["geom"].wkt)

    scoped_area_by_zone: dict[int, tuple[float, float]] = {}
    peak_union_area_ha = 0.0
    current_union_area_ha = 0.0

    with connection.cursor() as cursor:
        if scope_commune_ids is not None:
            cursor.execute(
                """
                WITH scope_geom AS (
                    SELECT ST_UnaryUnion(
                        ST_Collect(ST_MakeValid(ST_Transform(ab.geom, 3405)))
                    ) AS geom_3405
                    FROM administrative_boundary ab
                    WHERE ab.gid = ANY(%s) AND ab.geom IS NOT NULL
                ),
                peak_input AS (
                    SELECT
                        t.zone_id,
                        ST_Intersection(
                            ST_MakeValid(ST_Transform(ST_GeomFromText(t.peak_wkt, 4326), 3405)),
                            (SELECT geom_3405 FROM scope_geom)
                        ) AS peak_3405
                    FROM UNNEST(%s::bigint[], %s::text[]) AS t(zone_id, peak_wkt)
                ),
                curr_input AS (
                    SELECT
                        fz.id AS zone_id,
                        ST_Intersection(
                            ST_MakeValid(ST_Transform(fz.geom, 3405)),
                            (SELECT geom_3405 FROM scope_geom)
                        ) AS curr_3405
                    FROM flood_zones fz
                    WHERE fz.id = ANY(%s)
                ),
                per_zone AS (
                    SELECT
                        c.zone_id,
                        COALESCE(ST_Area(p.peak_3405), 0) / 10000.0 AS peak_ha,
                        COALESCE(ST_Area(c.curr_3405), 0) / 10000.0 AS curr_ha
                    FROM curr_input c
                    LEFT JOIN peak_input p ON p.zone_id = c.zone_id
                ),
                unions AS (
                    SELECT
                        COALESCE(ST_Area((SELECT ST_UnaryUnion(ST_Collect(peak_3405)) FROM peak_input)), 0) / 10000.0 AS peak_union_ha,
                        COALESCE(ST_Area((SELECT ST_UnaryUnion(ST_Collect(curr_3405)) FROM curr_input)), 0) / 10000.0 AS curr_union_ha
                )
                SELECT pz.zone_id, pz.peak_ha, pz.curr_ha, u.peak_union_ha, u.curr_union_ha
                FROM per_zone pz, unions u
                """,
                [scope_commune_ids, peak_wkt_ids, peak_wkts, zone_ids],
            )
            for row in cursor.fetchall():
                scoped_area_by_zone[int(row[0])] = (float(row[1] or 0.0), float(row[2] or 0.0))
                peak_union_area_ha = float(row[3] or 0.0)
                current_union_area_ha = float(row[4] or 0.0)
        else:
            cursor.execute(
                """
                WITH peak_input AS (
                    SELECT
                        t.zone_id,
                        ST_MakeValid(ST_Transform(ST_GeomFromText(t.peak_wkt, 4326), 3405)) AS peak_3405
                    FROM UNNEST(%s::bigint[], %s::text[]) AS t(zone_id, peak_wkt)
                ),
                curr_input AS (
                    SELECT
                        fz.id AS zone_id,
                        ST_MakeValid(ST_Transform(fz.geom, 3405)) AS curr_3405
                    FROM flood_zones fz
                    WHERE fz.id = ANY(%s)
                )
                SELECT
                    COALESCE(ST_Area((SELECT ST_UnaryUnion(ST_Collect(peak_3405)) FROM peak_input)), 0) / 10000.0,
                    COALESCE(ST_Area((SELECT ST_UnaryUnion(ST_Collect(curr_3405)) FROM curr_input)), 0) / 10000.0
                """,
                [peak_wkt_ids, peak_wkts, zone_ids],
            )
            row = cursor.fetchone()
            if row:
                peak_union_area_ha = float(row[0] or 0.0)
                current_union_area_ha = float(row[1] or 0.0)

    comparison_rows: list[dict[str, Any]] = []
    zones_with_versions_count = 0
    zones_changed_from_peak_count = 0
    active_zones_count = 0
    receded_zones_count = 0
    peak_max_depth_cm = 0
    current_max_depth_cm = 0

    for zone, versions, peak in resolved_items:
        has_versions = len(versions) > 0
        if has_versions:
            zones_with_versions_count += 1
        if zone.ended_at is None:
            active_zones_count += 1
        else:
            receded_zones_count += 1

        if zone.id in scoped_area_by_zone:
            p_area, c_area = scoped_area_by_zone[zone.id]
        else:
            p_area = float(peak["area_ha"])
            c_area = float(zone.area_ha)

        p_area = round(p_area, 4)
        c_area = round(c_area, 4)
        p_depth = int(peak["max_depth_cm"])
        c_depth = int(zone.max_depth_cm)
        peak_max_depth_cm = max(peak_max_depth_cm, p_depth)
        current_max_depth_cm = max(current_max_depth_cm, c_depth)

        is_same_as_current = bool(peak.get("is_same_as_current"))
        if not is_same_as_current:
            zones_changed_from_peak_count += 1

        area_change_ha = round(c_area - p_area, 4)
        area_change_pct = round(((c_area - p_area) / p_area) * 100.0, 2) if p_area > 0 else 0.0
        current_dt = zone.updated_at or zone.created_at or zone.started_at
        peak_dt = peak.get("recorded_at")

        comparison_rows.append(
            {
                "zone_id": zone.id,
                "code": zone.code,
                "flood_event_name": (
                    zone.flood_event.name if zone.flood_event else "Vùng ngập độc lập"
                ),
                "has_versions": has_versions,
                "version_count": len(versions),
                "is_active": zone.ended_at is None,
                "peak_label": peak["label"],
                "peak_recorded_at": peak_dt.isoformat() if peak_dt else None,
                "peak_area_ha": p_area,
                "peak_max_depth_cm": p_depth,
                "peak_severity_level": peak["severity_level"],
                "current_recorded_at": current_dt.isoformat() if current_dt else None,
                "current_area_ha": c_area,
                "current_max_depth_cm": c_depth,
                "current_severity_level": zone.severity_level,
                "area_change_ha": area_change_ha,
                "area_change_pct": area_change_pct,
                "depth_change_cm": c_depth - p_depth,
                "is_same_as_current": is_same_as_current,
            }
        )

    comparison_rows.sort(key=lambda item: (-item["peak_area_ha"], item["code"]))

    peak_total = round(peak_union_area_ha, 4)
    current_total = round(current_union_area_ha, 4)
    total_change = round(current_total - peak_total, 4)
    total_change_pct = round(((current_total - peak_total) / peak_total) * 100.0, 2) if peak_total > 0 else 0.0

    return {
        "total_zones": len(zones),
        "zones_with_versions_count": zones_with_versions_count,
        "zones_changed_from_peak_count": zones_changed_from_peak_count,
        "active_zones_count": active_zones_count,
        "receded_zones_count": receded_zones_count,
        "peak_total_area_ha": peak_total,
        "current_total_area_ha": current_total,
        "area_change_ha": total_change,
        "area_change_pct": total_change_pct,
        "peak_max_depth_cm": peak_max_depth_cm,
        "current_max_depth_cm": current_max_depth_cm,
        "rows": comparison_rows,
    }


def generate_flood_report(
    *,
    user: User,
    raw_params: dict[str, Any] | None,
) -> dict[str, Any]:
    """Tính toán báo cáo thống kê thiệt hại theo tham số (chỉ xem, không lưu DB)."""
    validated = validate_and_normalize_report_params(user, raw_params)
    as_of = timezone.now()
    zone_ids = _find_matching_zone_ids(validated)

    base_meta = {
        "report_type": validated["report_type"],
        "parameters": validated["canonical_params"],
        "parameters_hash": validated["parameters_hash"],
        "parameters_display": validated["parameters_display"],
        "generated_at": as_of.isoformat(),
    }

    if not zone_ids:
        return {
            **base_meta,
            "has_data": False,
            "empty_message": "Không có dữ liệu ngập trong kỳ đã chọn.",
            "summary": {},
            "rows": [],
            "peak_overview": compute_peak_vs_current_overview(
                zone_ids=[],
                scope_commune_ids=validated["scope_commune_ids"],
            ),
            "notice": None,
        }

    report_type = validated["report_type"]
    if report_type == FinalizedReport.ReportType.BY_ADMIN_UNIT:
        computed = _compute_by_admin_unit(
            zone_ids=zone_ids,
            admin_level=validated["admin_level"],
            scope_commune_ids=validated["scope_commune_ids"],
            as_of=as_of,
        )
    elif report_type == FinalizedReport.ReportType.BY_FLOOD_EVENT:
        computed = _compute_by_flood_event(
            zone_ids=zone_ids,
            scope_commune_ids=validated["scope_commune_ids"],
        )
    elif report_type == FinalizedReport.ReportType.REPEATED_FLOOD:
        computed = _compute_repeated_flood(
            zone_ids=zone_ids,
            min_events=validated["repeated_min_events"],
            admin_level=validated["admin_level"],
            scope_commune_ids=validated["scope_commune_ids"],
        )
    else:
        computed = _compute_monthly_trend(
            zone_ids=zone_ids,
            date_from=validated["date_from"],
            date_to=validated["date_to"],
            scope_commune_ids=validated["scope_commune_ids"],
            as_of=as_of,
        )

    if not computed["has_data"]:
        return {
            **base_meta,
            "has_data": False,
            "empty_message": "Không có dữ liệu ngập trong kỳ đã chọn.",
            "summary": {},
            "rows": [],
            "peak_overview": compute_peak_vs_current_overview(
                zone_ids=[],
                scope_commune_ids=validated["scope_commune_ids"],
            ),
            "notice": None,
        }

    peak_overview = compute_peak_vs_current_overview(
        zone_ids=zone_ids,
        scope_commune_ids=validated["scope_commune_ids"],
    )

    return {
        **base_meta,
        "has_data": True,
        "empty_message": None,
        "summary": computed.get("summary") or {},
        "rows": computed.get("rows") or [],
        "peak_overview": peak_overview,
        "notice": computed.get("notice"),
    }


def _generate_finalized_report_code(report_type: str, finalized_at: datetime) -> str:
    prefix = REPORT_CODE_PREFIXES.get(report_type, "RPT")
    return generate_unique_dated_code(
        prefix,
        finalized_at,
        lambda candidate: FinalizedReport.objects.filter(code=candidate).exists(),
        seq_width=3,
        max_length=40,
    )


def finalize_flood_report(
    *,
    user: User,
    raw_params: dict[str, Any] | None,
) -> FinalizedReport:
    """
    Chạy lại đúng báo cáo trong một giao dịch và lưu thành phiên bản mới bất biến (BR-11),
    đồng thời ghi nhật ký FINALIZED_REPORT / FINALIZE.
    """
    validated = validate_and_normalize_report_params(user, raw_params)
    report_type = validated["report_type"]
    parameters_hash = validated["parameters_hash"]
    lock_key = int(parameters_hash[:15], 16)

    for attempt in range(3):
        try:
            with transaction.atomic():
                if connection.vendor == "postgresql":
                    with connection.cursor() as cursor:
                        cursor.execute("SELECT pg_advisory_xact_lock(%s)", [lock_key])

                report_data = generate_flood_report(user=user, raw_params=raw_params)
                if not report_data.get("has_data"):
                    raise ValidationError(
                        {"detail": "Không có dữ liệu ngập trong kỳ đã chọn."}
                    )

                latest_version = (
                    FinalizedReport.objects.select_for_update()
                    .filter(report_type=report_type, parameters_hash=parameters_hash)
                    .aggregate(max_ver=Max("version_number"))["max_ver"]
                    or 0
                )
                next_version = int(latest_version) + 1
                now = timezone.now()
                code = _generate_finalized_report_code(report_type, now)

                snapshot = {
                    "report_type": report_data["report_type"],
                    "parameters_display": report_data["parameters_display"],
                    "generated_at": report_data["generated_at"],
                    "summary": report_data["summary"],
                    "rows": report_data["rows"],
                    "peak_overview": report_data.get("peak_overview"),
                    "notice": report_data.get("notice"),
                }

                finalized = FinalizedReport.objects.create(
                    code=code,
                    report_type=report_type,
                    parameters=report_data["parameters"],
                    parameters_hash=parameters_hash,
                    version_number=next_version,
                    result_snapshot=snapshot,
                    finalized_by=user,
                )

                record_audit_log(
                    entity_type=AuditLog.EntityType.FINALIZED_REPORT,
                    entity_id=finalized.id,
                    action=AuditLog.Action.FINALIZE,
                    performed_by=user,
                    old_values=None,
                    new_values={
                        "id": finalized.id,
                        "code": finalized.code,
                        "name": f"{REPORT_TYPE_LABELS[report_type]} v{finalized.version_number}",
                        "report_type": finalized.report_type,
                        "version_number": finalized.version_number,
                        "parameters_hash": finalized.parameters_hash,
                        "parameters": finalized.parameters,
                    },
                )
                return finalized
        except IntegrityError:
            if attempt >= 2:
                raise


def _user_can_access_finalized_report(
    *,
    user: User,
    report: FinalizedReport,
    allowed_gids: set[int] | None,
) -> bool:
    if allowed_gids is None:
        return True
    if report.finalized_by_id == user.id:
        return True
    params = report.parameters or {}
    if params.get("admin_level") == "PROVINCE":
        return False
    scope_ids = params.get("scope_commune_ids")
    if not isinstance(scope_ids, list) or not scope_ids:
        return False
    return set(scope_ids).issubset(allowed_gids)


def list_finalized_reports(
    *,
    user: User,
    query_params,
) -> dict[str, Any]:
    """Liệt kê các phiên bản báo cáo đã chốt (lọc theo loại, từ khóa, thời gian hoặc tham số)."""
    if not is_officer_or_admin_user(user):
        raise PermissionDenied("Chỉ cán bộ hoặc quản trị viên mới có quyền xem báo cáo.")

    qs = FinalizedReport.objects.select_related("finalized_by").order_by(
        "-finalized_at", "-version_number", "-id"
    )

    raw_type = (query_params.get("report_type") or "").strip().upper()
    if raw_type:
        if raw_type not in VALID_REPORT_TYPES:
            raise ValidationError({"report_type": "Loại báo cáo không hợp lệ."})
        qs = qs.filter(report_type=raw_type)

    raw_hash = (query_params.get("parameters_hash") or "").strip().lower()
    if raw_hash:
        qs = qs.filter(parameters_hash=raw_hash)

    date_from = parse_datetime_bound(query_params.get("date_from"), "date_from", is_end=False)
    date_to = parse_datetime_bound(query_params.get("date_to"), "date_to", is_end=True)
    if date_from is not None and date_to is not None and date_from > date_to:
        raise ValidationError(
            {"date_range": "Thời gian bắt đầu không được lớn hơn thời gian kết thúc."}
        )
    if date_from is not None:
        qs = qs.filter(finalized_at__gte=date_from)
    if date_to is not None:
        qs = qs.filter(finalized_at__lte=date_to)

    q = (query_params.get("q") or "").strip()
    if q:
        qs = qs.filter(Q(code__icontains=q) | Q(finalized_by__username__icontains=q))

    is_admin = is_admin_user(user)
    allowed_gids = None if is_admin else get_user_allowed_commune_gids(user)
    if allowed_gids is not None:
        if not allowed_gids:
            qs = qs.filter(finalized_by=user)
        else:
            accessible_ids = [
                report.id
                for report in qs
                if _user_can_access_finalized_report(
                    user=user,
                    report=report,
                    allowed_gids=allowed_gids,
                )
            ]
            qs = qs.filter(id__in=accessible_ids)

    page, page_size = parse_pagination_params(query_params)
    return paginate_items(qs, page=page, page_size=page_size)


def get_finalized_report_for_user(*, user: User, report: FinalizedReport) -> FinalizedReport:
    """Kiểm tra quyền xem chi tiết / xuất phiên bản báo cáo đã chốt (không tính lại số liệu)."""
    if not is_officer_or_admin_user(user):
        raise PermissionDenied("Chỉ cán bộ hoặc quản trị viên mới có quyền xem báo cáo.")
    if is_admin_user(user):
        return report
    allowed_gids = get_user_allowed_commune_gids(user)
    if not _user_can_access_finalized_report(
        user=user,
        report=report,
        allowed_gids=allowed_gids,
    ):
        raise PermissionDenied("Bạn không có quyền xem phiên bản báo cáo ngoài phạm vi đơn vị được giao.")
    return report
