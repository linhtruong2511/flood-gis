import math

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


def parse_non_negative_int_param(
    raw_value: str | None,
    field_name: str,
    default: int | None = None,
) -> int | None:
    """Chuyển query param số nguyên không âm, báo lỗi 400 nếu sai định dạng."""
    if raw_value is None or raw_value == "":
        return default
    try:
        value = int(raw_value)
    except (TypeError, ValueError) as exc:
        raise ValidationError(
            {field_name: f"Tham số {field_name} phải là số nguyên không âm."}
        ) from exc
    if value < 0:
        raise ValidationError(
            {field_name: f"Tham số {field_name} phải lớn hơn hoặc bằng 0."}
        )
    return value


def parse_non_negative_float_param(
    raw_value: str | None,
    field_name: str,
    default: float = 0.0,
    max_value: float | None = None,
) -> float:
    """Chuyển query param số thực không âm, báo lỗi 400 nếu sai định dạng hoặc vượt ngưỡng."""
    if raw_value is None or raw_value.strip() == "":
        return default
    try:
        value = float(raw_value.strip())
    except (TypeError, ValueError) as exc:
        raise ValidationError(
            {field_name: f"Tham số {field_name} phải là số không âm."}
        ) from exc
    if not math.isfinite(value) or value < 0:
        raise ValidationError(
            {field_name: f"Tham số {field_name} phải lớn hơn hoặc bằng 0."}
        )
    if max_value is not None and value > max_value:
        raise ValidationError(
            {field_name: f"Tham số {field_name} không được vượt quá {int(max_value)} m."}
        )
    return value
