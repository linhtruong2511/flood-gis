from datetime import datetime, time, timezone as dt_timezone
import math
from typing import Any

from django.utils import timezone
from django.utils.dateparse import parse_date, parse_datetime
from rest_framework.exceptions import ValidationError


_TRUE_VALUES = {"true", "1", "yes", "on"}
_FALSE_VALUES = {"false", "0", "no", "off"}


def parse_bool_query_param(
    raw_value: str | None,
    field_name: str = "include_geom",
    default: bool = False,
) -> bool:
    """Chuyển chuỗi query param boolean sang bool, báo lỗi 400 nếu không hợp lệ."""
    if raw_value is None or raw_value == "":
        return default
    normalized = raw_value.strip().lower()
    if normalized in _TRUE_VALUES:
        return True
    if normalized in _FALSE_VALUES:
        return False
    raise ValidationError(
        {field_name: f"Giá trị {field_name} không hợp lệ (hỗ trợ true/false)."}
    )


def parse_bool_flag(
    raw_value: Any,
    field_name: str,
    default: bool = False,
) -> bool:
    """Chuyển cờ boolean (JSON, form hoặc chuỗi) sang bool, báo lỗi 400 nếu không hợp lệ."""
    if raw_value is None or raw_value == "":
        return default
    if isinstance(raw_value, bool):
        return raw_value
    if isinstance(raw_value, int):
        if raw_value == 1:
            return True
        if raw_value == 0:
            return False
        raise ValidationError(
            {field_name: f"Giá trị {field_name} không hợp lệ (hỗ trợ true/false)."}
        )
    if not isinstance(raw_value, str):
        raise ValidationError(
            {field_name: f"Giá trị {field_name} không hợp lệ (hỗ trợ true/false)."}
        )
    return parse_bool_query_param(raw_value, field_name=field_name, default=default)


def parse_optional_int(
    raw_value: Any,
    field_name: str,
    *,
    default: int | None = None,
    min_value: int | None = None,
) -> int | None:
    """Chuyển đầu vào (query param hoặc JSON) sang số nguyên tùy chọn có kiểm tra cận dưới."""
    if raw_value is None or (isinstance(raw_value, str) and not raw_value.strip()):
        return default
    if isinstance(raw_value, (bool, float)):
        raise ValidationError({field_name: f"Tham số {field_name} phải là số nguyên."})
    try:
        value = int(raw_value.strip() if isinstance(raw_value, str) else raw_value)
    except (TypeError, ValueError) as exc:
        raise ValidationError(
            {field_name: f"Tham số {field_name} phải là số nguyên."}
        ) from exc
    if min_value is not None and value < min_value:
        raise ValidationError(
            {field_name: f"Tham số {field_name} phải lớn hơn hoặc bằng {min_value}."}
        )
    return value


def parse_optional_float(
    raw_value: Any,
    field_name: str,
    *,
    default: float | None = None,
    min_value: float | None = None,
    min_exclusive: bool = False,
    max_value: float | None = None,
    max_error_message: str | None = None,
) -> float | None:
    """Chuyển đầu vào (query param hoặc JSON) sang số thực hữu hạn có kiểm tra ngưỡng."""
    if raw_value is None or (isinstance(raw_value, str) and not raw_value.strip()):
        return default
    if isinstance(raw_value, bool):
        raise ValidationError({field_name: f"Tham số {field_name} phải là số hợp lệ."})
    try:
        value = float(raw_value.strip() if isinstance(raw_value, str) else raw_value)
    except (TypeError, ValueError) as exc:
        raise ValidationError(
            {field_name: f"Tham số {field_name} phải là số hợp lệ."}
        ) from exc
    if not math.isfinite(value):
        raise ValidationError(
            {field_name: f"Tham số {field_name} phải là số hữu hạn."}
        )
    if min_value is not None:
        if min_exclusive and value <= min_value:
            raise ValidationError(
                {field_name: f"Tham số {field_name} phải lớn hơn {min_value:g}."}
            )
        if not min_exclusive and value < min_value:
            raise ValidationError(
                {field_name: f"Tham số {field_name} phải lớn hơn hoặc bằng {min_value:g}."}
            )
    if max_value is not None and value > max_value:
        raise ValidationError(
            {
                field_name: max_error_message
                or f"Tham số {field_name} không được vượt quá {max_value:g}."
            }
        )
    return value


def parse_datetime_bound(
    raw_value: Any,
    field_name: str,
    *,
    is_end: bool = False,
) -> datetime | None:
    """Chuyển chuỗi ngày/giờ ISO sang datetime có timezone (mở rộng đầu/cuối ngày nếu là YYYY-MM-DD)."""
    if raw_value is None or (isinstance(raw_value, str) and not raw_value.strip()):
        return None
    if not isinstance(raw_value, str):
        raise ValidationError(
            {field_name: f"Giá trị {field_name} phải là chuỗi ngày/giờ hợp lệ."}
        )

    raw_str = raw_value.strip()
    dt = parse_datetime(raw_str)
    if dt is not None:
        if timezone.is_naive(dt):
            dt = timezone.make_aware(dt, dt_timezone.utc)
        return dt

    parsed_date = parse_date(raw_str)
    if parsed_date is not None:
        bound_time = time.max if is_end else time.min
        return datetime.combine(parsed_date, bound_time, tzinfo=dt_timezone.utc)

    raise ValidationError(
        {
            field_name: (
                f"Định dạng {field_name} không hợp lệ (dùng ISO YYYY-MM-DD hoặc datetime)."
            )
        }
    )


def parse_non_negative_int_param(
    raw_value: str | None,
    field_name: str,
    default: int | None = None,
) -> int | None:
    """Chuyển query param số nguyên không âm, báo lỗi 400 nếu sai định dạng."""
    return parse_optional_int(raw_value, field_name, default=default, min_value=0)


def parse_non_negative_float_param(
    raw_value: str | None,
    field_name: str,
    default: float = 0.0,
    max_value: float | None = None,
) -> float:
    """Chuyển query param số thực không âm, báo lỗi 400 nếu sai định dạng hoặc vượt ngưỡng."""
    parsed = parse_optional_float(
        raw_value,
        field_name,
        default=default,
        min_value=0.0,
        max_value=max_value,
        max_error_message=(
            f"Tham số {field_name} không được vượt quá {int(max_value)} m."
            if max_value is not None
            else None
        ),
    )
    return default if parsed is None else parsed
