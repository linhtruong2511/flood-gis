from __future__ import annotations

from datetime import datetime
from decimal import Decimal
import json
from pathlib import Path
from typing import Any
import uuid

from django.conf import settings
from django.contrib.gis.db.models.functions import Area, Intersection, MakeValid, Transform
from django.contrib.gis.geos import GEOSException, GEOSGeometry, MultiPolygon, Point
from django.core.files.storage import default_storage
from django.db import connection, transaction
from django.db.models import Max, Q
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import PermissionDenied, ValidationError

from basemap.models import AdministrativeBoundary
from core.permissions import is_admin_user, is_officer_or_admin_user
from core.utils import (
    generate_unique_dated_code,
    paginate_items,
    parse_bool_flag,
    parse_iso_datetime,
    parse_optional_float,
    parse_optional_int,
    parse_pagination_params,
)
from flood.audit import record_audit_log, serialize_flood_zone_snapshot
from flood.models import AuditLog, FloodEvent, FloodNotification, FloodZone, FloodZoneVersion
from users.models import User
from users.services import get_officers_for_commune_gids, get_user_allowed_commune_gids

MIN_ZONE_AREA_M2 = 100.0
MIN_ZONE_AREA_HA = Decimal("0.0100")
MAX_ESTIMATED_RADIUS_M = 1000.0
DUPLICATE_OVERLAP_THRESHOLD = 0.50
MAX_PHOTO_FILE_SIZE_BYTES = 5 * 1024 * 1024
MAX_PHOTOS_PER_ZONE = 10
ALLOWED_PHOTO_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".gif"}
ALLOWED_DATA_SOURCES = {choice for choice, _ in FloodZone.DataSource.choices}
ALLOWED_BOUNDARY_TYPES = {choice for choice, _ in FloodZone.BoundaryType.choices}
ALLOWED_SAVE_MODES = {"NORMAL", "VERSION"}
MAX_CHANGE_NOTE_LENGTH = 500


class ZoneWorkflowConflict(Exception):
    """Ngoại lệ mang payload HTTP 409 khi cần người dùng xác nhận cảnh báo BR-01 hoặc BR-07."""

    def __init__(self, payload: dict[str, Any], http_status: int = status.HTTP_409_CONFLICT):
        super().__init__(payload.get("detail") or "Cần xác nhận thao tác.")
        self.payload = payload
        self.http_status = http_status


def _detect_image_format(header: bytes) -> str | None:
    """Kiểm tra magic bytes đầu file ảnh để không phụ thuộc Pillow."""
    if header.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if header.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if header.startswith(b"GIF87a") or header.startswith(b"GIF89a"):
        return "gif"
    if len(header) >= 12 and header[:4] == b"RIFF" and header[8:12] == b"WEBP":
        return "webp"
    return None


def upload_flood_zone_photo(uploaded_file) -> dict[str, Any]:
    """Kiểm tra và lưu file ảnh hiện trường vào MEDIA_ROOT, trả về đường dẫn URL công khai."""
    if uploaded_file is None:
        raise ValidationError({"file": "Vui lòng chọn file ảnh để tải lên."})

    if uploaded_file.size <= 0:
        raise ValidationError({"file": "File ảnh rỗng."})
    if uploaded_file.size > MAX_PHOTO_FILE_SIZE_BYTES:
        raise ValidationError({"file": "Kích thước mỗi ảnh không được vượt quá 5 MB."})

    original_name = getattr(uploaded_file, "name", "photo.jpg") or "photo.jpg"
    ext = Path(original_name).suffix.lower()
    if ext not in ALLOWED_PHOTO_EXTENSIONS:
        raise ValidationError(
            {"file": "Định dạng ảnh không hợp lệ. Chỉ hỗ trợ JPG, PNG, WebP hoặc GIF."}
        )

    header = uploaded_file.read(32)
    uploaded_file.seek(0)
    detected = _detect_image_format(header)
    if detected is None:
        raise ValidationError({"file": "Nội dung file không phải ảnh hợp lệ."})

    now = timezone.localtime(timezone.now())
    rel_path = f"flood_zones/photos/{now:%Y/%m}/{uuid.uuid4().hex}{ext}"
    saved_path = default_storage.save(rel_path, uploaded_file)
    media_url = (settings.MEDIA_URL or "/media/").rstrip("/")
    url = f"{media_url}/{saved_path.lstrip('/')}"
    return {
        "url": url,
        "name": original_name,
        "size": uploaded_file.size,
    }


def _parse_photos(raw_photos: Any) -> list[str]:
    if raw_photos is None or raw_photos == "":
        return []
    if not isinstance(raw_photos, list):
        raise ValidationError({"photos": "Danh sách ảnh hiện trường phải là một mảng URL."})
    if len(raw_photos) > MAX_PHOTOS_PER_ZONE:
        raise ValidationError(
            {"photos": f"Tối đa {MAX_PHOTOS_PER_ZONE} ảnh hiện trường cho mỗi vùng ngập."}
        )
    cleaned: list[str] = []
    for item in raw_photos:
        if not isinstance(item, str) or not item.strip():
            raise ValidationError({"photos": "Đường dẫn ảnh không hợp lệ."})
        url = item.strip()
        if not (
            url.startswith("/media/")
            or url.startswith("http://")
            or url.startswith("https://")
        ):
            raise ValidationError({"photos": f"Đường dẫn ảnh không hợp lệ: {url}"})
        if url not in cleaned:
            cleaned.append(url)
    return cleaned


def _parse_center_point(raw_point: Any) -> Point:
    if not isinstance(raw_point, dict):
        raise ValidationError(
            {"center_point": "Vui lòng chọn điểm tâm cho vùng ngập ước tính."}
        )

    if raw_point.get("type") == "Point":
        coords = raw_point.get("coordinates")
        if not isinstance(coords, (list, tuple)) or len(coords) < 2:
            raise ValidationError({"center_point": "Tọa độ tâm GeoJSON Point không hợp lệ."})
        lng_raw, lat_raw = coords[0], coords[1]
    else:
        lat_raw = raw_point.get("lat")
        lng_raw = raw_point.get("lng")

    try:
        lat = float(lat_raw)
        lng = float(lng_raw)
    except (TypeError, ValueError) as exc:
        raise ValidationError({"center_point": "Tọa độ vĩ độ/kinh độ của tâm không hợp lệ."}) from exc

    if not (-90.0 <= lat <= 90.0) or not (-180.0 <= lng <= 180.0):
        raise ValidationError({"center_point": "Tọa độ tâm nằm ngoài phạm vi hợp lệ."})
    return Point(lng, lat, srid=4326)


def _parse_estimated_radius(raw_radius: Any) -> Decimal:
    if raw_radius is None or str(raw_radius).strip() == "":
        raise ValidationError(
            {"estimated_radius_m": "Vui lòng nhập bán kính ước tính (mét)."}
        )
    radius_float = parse_optional_float(
        raw_radius,
        "estimated_radius_m",
        min_value=0.0,
        min_exclusive=True,
        max_value=MAX_ESTIMATED_RADIUS_M,
        max_error_message=(
            f"Bán kính ước tính phải lớn hơn 0 và tối đa {int(MAX_ESTIMATED_RADIUS_M)} m."
        ),
    )
    assert radius_float is not None
    return Decimal(str(radius_float)).quantize(Decimal("0.01"))


def _ensure_multipolygon(geom: GEOSGeometry) -> MultiPolygon:
    if geom.geom_type == "Polygon":
        return MultiPolygon(geom, srid=4326)
    if geom.geom_type == "MultiPolygon":
        return geom
    raise ValidationError({"geom": "Ranh giới vùng ngập phải là Polygon hoặc MultiPolygon."})


def _parse_surveyed_geometry(raw_geom: Any, source_srid: int = 4326) -> MultiPolygon:
    if raw_geom is None:
        raise ValidationError({"geom": "Vui lòng vẽ ranh giới vùng ngập trên bản đồ."})

    geom_obj = raw_geom
    if isinstance(raw_geom, str):
        try:
            geom_obj = json.loads(raw_geom)
        except json.JSONDecodeError as exc:
            raise ValidationError({"geom": "Dữ liệu GeoJSON ranh giới không hợp lệ."}) from exc

    if isinstance(geom_obj, dict) and geom_obj.get("type") == "Feature":
        geom_obj = geom_obj.get("geometry")

    if not isinstance(geom_obj, dict) or geom_obj.get("type") not in {"Polygon", "MultiPolygon"}:
        raise ValidationError(
            {"geom": "Ranh giới đo đạc phải là GeoJSON Polygon hoặc MultiPolygon."}
        )

    try:
        geom = GEOSGeometry(json.dumps(geom_obj), srid=source_srid)
    except (GEOSException, TypeError, ValueError) as exc:
        raise ValidationError({"geom": "Ranh giới đa giác không hợp lệ."}) from exc

    if source_srid != 4326:
        geom = geom.transform(4326, clone=True)

    if not geom.valid or geom.empty or geom.area <= 0:
        raise ValidationError(
            {"geom": "Ranh giới đa giác không hợp lệ (tự cắt hoặc chưa khép kín)."}
        )
    return _ensure_multipolygon(geom)


def _normalize_and_clip_geometry(
    *,
    boundary_type: str,
    raw_geom: Any,
    raw_center_point: Any,
    raw_radius_m: Any,
    source_srid: int = 4326,
) -> tuple[MultiPolygon, Point | None, Decimal | None, Decimal, bool]:
    """
    Chuẩn hóa ranh giới (SURVEYED hoặc ESTIMATED), cắt phần vượt ngoài khu vực quản lý
    (administrative_boundary) trên EPSG:3405 và kiểm tra diện tích tối thiểu 100 m² (BR-04, BR-06).
    """
    center_point: Point | None = None
    estimated_radius: Decimal | None = None

    if boundary_type == FloodZone.BoundaryType.ESTIMATED:
        center_point = _parse_center_point(raw_center_point)
        estimated_radius = _parse_estimated_radius(raw_radius_m)
        center_3405 = center_point.transform(3405, clone=True)
        circle_3405 = center_3405.buffer(float(estimated_radius), quadsegs=32)
        raw_geom_4326 = _ensure_multipolygon(circle_3405.transform(4326, clone=True))
    else:
        raw_geom_4326 = _parse_surveyed_geometry(raw_geom, source_srid=source_srid)

    if not AdministrativeBoundary.objects.filter(geom__intersects=raw_geom_4326).exists():
        raise ValidationError(
            {"geom": "Vùng ngập nằm hoàn toàn ngoài khu vực quản lý."}
        )

    raw_geojson = raw_geom_4326.geojson
    with connection.cursor() as cursor:
        cursor.execute(
            """
            WITH input_geom AS (
                SELECT ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326), 3405) AS g3405
            ),
            admin_union AS (
                SELECT ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Transform(geom, 3405)))) AS u3405
                FROM administrative_boundary
                WHERE ST_Intersects(geom, ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326))
            ),
            clipped AS (
                SELECT
                    ST_Area(i.g3405) AS raw_area_m2,
                    ST_Multi(
                        ST_CollectionExtract(
                            ST_MakeValid(ST_Intersection(i.g3405, a.u3405)),
                            3
                        )
                    ) AS c3405
                FROM input_geom i, admin_union a
            )
            SELECT
                raw_area_m2,
                COALESCE(ST_Area(c3405), 0) AS clipped_area_m2,
                ST_AsGeoJSON(ST_Transform(c3405, 4326)) AS clipped_geojson
            FROM clipped
            """,
            [raw_geojson, raw_geojson],
        )
        row = cursor.fetchone()

    if not row or row[2] is None:
        raise ValidationError({"geom": "Vùng ngập nằm hoàn toàn ngoài khu vực quản lý."})

    raw_area_m2 = float(row[0] or 0.0)
    clipped_area_m2 = float(row[1] or 0.0)
    clipped_geojson = row[2]

    if clipped_area_m2 <= 0:
        raise ValidationError({"geom": "Vùng ngập nằm hoàn toàn ngoài khu vực quản lý."})

    if clipped_area_m2 < MIN_ZONE_AREA_M2:
        if raw_area_m2 >= MIN_ZONE_AREA_M2:
            raise ValidationError(
                {
                    "geom": (
                        "Phần diện tích vùng ngập nằm trong khu vực quản lý nhỏ hơn 100 m² "
                        "(0,01 ha) sau khi cắt ranh giới."
                    )
                }
            )
        raise ValidationError(
            {"geom": "Diện tích vùng ngập phải đạt tối thiểu 100 m² (0,01 ha)."}
        )

    clipped_geom = GEOSGeometry(clipped_geojson, srid=4326)
    if not clipped_geom.valid:
        clipped_geom = clipped_geom.buffer(0)
        clipped_geom.srid = 4326
    clipped_multipolygon = _ensure_multipolygon(clipped_geom)
    if not clipped_multipolygon.valid or clipped_multipolygon.empty:
        raise ValidationError({"geom": "Không thể chuẩn hóa ranh giới hợp lệ trong khu vực quản lý."})

    was_clipped = (raw_area_m2 - clipped_area_m2) > 1.0
    area_ha = max(
        MIN_ZONE_AREA_HA,
        Decimal(str(round(clipped_area_m2 / 10000.0, 4))).quantize(Decimal("0.0001")),
    )
    return clipped_multipolygon, center_point, estimated_radius, area_ha, was_clipped


def compute_affected_communes_for_geom(geom_4326: MultiPolygon) -> list[dict[str, Any]]:
    """Tính các đơn vị hành chính giao với ranh giới vùng ngập trên EPSG:3405 (BR-05, BR-06)."""
    geom_3405 = geom_4326.transform(3405, clone=True)
    unit_geom_3405 = MakeValid(Transform("geom", 3405))
    qs = (
        AdministrativeBoundary.objects.filter(geom__intersects=geom_4326)
        .defer("geom")
        .annotate(
            unit_area=Area(unit_geom_3405),
            flooded_area=Area(Intersection(unit_geom_3405, geom_3405)),
        )
    )

    items: list[dict[str, Any]] = []
    for unit in qs:
        flooded_area = getattr(unit, "flooded_area", None)
        flooded_m2 = round(flooded_area.sq_m, 2) if flooded_area else 0.0
        if flooded_m2 <= 0:
            continue
        unit_area = getattr(unit, "unit_area", None)
        unit_m2 = round(unit_area.sq_m, 2) if unit_area else 0.0
        ratio_pct = (
            round(min(100.0, (flooded_m2 / unit_m2) * 100.0), 2)
            if unit_m2 > 0
            else 0.0
        )
        items.append(
            {
                "id": unit.gid,
                "province_code": unit.province_code,
                "province_name": unit.province_name,
                "commune_code": unit.commune_code,
                "commune_name": unit.commune_name,
                "commune_area_ha": round(unit_m2 / 10000.0, 4),
                "flooded_area_m2": flooded_m2,
                "flooded_area_ha": round(flooded_m2 / 10000.0, 4),
                "flooded_ratio_pct": ratio_pct,
            }
        )

    items.sort(
        key=lambda row: (
            -row["flooded_area_m2"],
            -row["flooded_ratio_pct"],
            (row["commune_name"] or "").lower(),
            row["id"],
        )
    )
    return items


def generate_unique_flood_zone_code(started_at: datetime) -> str:
    """Tự động sinh mã vùng ngập duy nhất (<= 30 ký tự) khi không truyền mã."""
    return generate_unique_dated_code(
        "FZ",
        started_at,
        lambda candidate: FloodZone.objects.filter(code=candidate).exists(),
        seq_width=3,
    )


def get_flood_zones_queryset(
    *,
    user=None,
    include_cancelled: bool = False,
    standalone: bool = False,
    flood_event_id: int | None = None,
):
    """Lấy queryset vùng ngập kèm lọc trạng thái hủy, quyền xem đợt ẩn và bộ lọc cơ bản."""
    queryset = FloodZone.objects.select_related("flood_event", "created_by")
    if not include_cancelled:
        queryset = queryset.filter(is_cancelled=False)

    if not is_admin_user(user):
        queryset = queryset.filter(
            Q(flood_event__isnull=True)
            | Q(flood_event__status=FloodEvent.Status.VISIBLE)
        )

    if standalone:
        queryset = queryset.filter(flood_event__isnull=True)
    if flood_event_id is not None and flood_event_id > 0:
        queryset = queryset.filter(flood_event_id=flood_event_id)
    return queryset


def list_managed_flood_zones(user: User, params) -> dict[str, Any]:
    """Lấy danh sách quản lý vùng ngập (lọc quyền BR-09, bộ lọc thuộc tính và phân trang)."""
    qs = FloodZone.objects.select_related("flood_event", "created_by").order_by(
        "-updated_at", "-id"
    )
    is_admin = is_admin_user(user)
    allowed_gids = get_user_allowed_commune_gids(user)

    if not is_admin:
        qs = qs.filter(
            Q(flood_event__isnull=True)
            | Q(flood_event__status=FloodEvent.Status.VISIBLE)
        )
        if not allowed_gids:
            return {
                "count": 0,
                "page": 1,
                "page_size": 20,
                "total_pages": 0,
                "results": [],
            }
        if len(allowed_gids) == 1:
            qs = qs.filter(
                geom__intersects=AdministrativeBoundary.objects.filter(
                    gid__in=allowed_gids
                ).values("geom")[:1]
            )

    status_filter = (params.get("status") or "ALL").strip().upper()
    if status_filter == "CANCELLED":
        qs = qs.filter(is_cancelled=True)
    elif status_filter == "ACTIVE":
        qs = qs.filter(is_cancelled=False, ended_at__isnull=True)
    elif status_filter == "RECEDED":
        qs = qs.filter(is_cancelled=False, ended_at__isnull=False)
    elif status_filter == "NOT_CANCELLED":
        qs = qs.filter(is_cancelled=False)

    severity = (params.get("severity") or "").strip().upper()
    if severity in FloodZone.SeverityLevel.values:
        qs = qs.filter(severity_level=severity)

    event_id = parse_optional_int(params.get("flood_event"), "flood_event", min_value=1)
    if event_id is not None:
        qs = qs.filter(flood_event_id=event_id)

    q = (params.get("q") or "").strip()
    if q:
        qs = qs.filter(
            Q(code__icontains=q)
            | Q(note__icontains=q)
            | Q(flood_event__name__icontains=q)
            | Q(flood_event__code__icontains=q)
        )

    zones_list = list(qs)
    if not is_admin and allowed_gids is not None:
        # Lọc chính xác các vùng có phần nằm trong các xã được giao (BR-09)
        filtered_zones: list[tuple[FloodZone, list[dict]]] = []
        for z in zones_list:
            communes = compute_affected_communes_for_geom(z.geom)
            if any(c["id"] in allowed_gids for c in communes):
                filtered_zones.append((z, communes))
    else:
        filtered_zones = [
            (z, compute_affected_communes_for_geom(z.geom)) for z in zones_list
        ]

    page, page_size = parse_pagination_params(params)
    paged = paginate_items(filtered_zones, page=page, page_size=page_size)

    results = []
    for zone, communes in paged["items"]:
        commune_ids = {c["id"] for c in communes}
        can_edit = (
            not zone.is_cancelled
            and can_user_edit_zone(
                user,
                zone,
                allowed_gids=allowed_gids,
                allowed_gids_loaded=True,
                affected_commune_ids=commune_ids,
            )
        )
        results.append(
            {
                "id": zone.id,
                "code": zone.code,
                "flood_event": (
                    {
                        "id": zone.flood_event.id,
                        "code": zone.flood_event.code,
                        "name": zone.flood_event.name,
                        "status": zone.flood_event.status,
                    }
                    if zone.flood_event
                    else None
                ),
                "boundary_type": zone.boundary_type,
                "severity_level": zone.severity_level,
                "max_depth_cm": zone.max_depth_cm,
                "avg_depth_cm": zone.avg_depth_cm,
                "area_ha": float(zone.area_ha),
                "started_at": zone.started_at.isoformat(),
                "ended_at": zone.ended_at.isoformat() if zone.ended_at else None,
                "is_active": zone.ended_at is None,
                "is_cancelled": zone.is_cancelled,
                "can_edit": can_edit,
                "data_source": zone.data_source,
                "photos_count": len(zone.photos) if isinstance(zone.photos, list) else 0,
                "created_by": {
                    "id": zone.created_by_id,
                    "username": zone.created_by.username,
                },
                "communes": [
                    {
                        "id": c["id"],
                        "commune_name": c["commune_name"],
                        "province_name": c["province_name"],
                        "flooded_area_ha": c["flooded_area_ha"],
                        "flooded_ratio_pct": c["flooded_ratio_pct"],
                    }
                    for c in communes
                ],
                "bbox": list(zone.geom.extent) if zone.geom else None,
                "created_at": zone.created_at.isoformat(),
                "updated_at": zone.updated_at.isoformat(),
            }
        )

    return {
        "count": paged["count"],
        "page": paged["page"],
        "page_size": paged["page_size"],
        "total_pages": paged["total_pages"],
        "results": results,
    }


def _check_event_time_range(
    event: FloodEvent | None,
    started_at: datetime,
    ended_at: datetime | None,
) -> list[str]:
    """Kiểm tra vùng ngập có nằm ngoài khoảng thời gian của đợt ngập không (BR-01)."""
    if event is None:
        return []
    reasons: list[str] = []
    if started_at < event.started_at:
        reasons.append("Thời điểm bắt đầu vùng ngập sớm hơn thời điểm bắt đầu của đợt ngập.")
    if event.ended_at is not None:
        if started_at > event.ended_at:
            reasons.append("Thời điểm bắt đầu vùng ngập muộn hơn thời điểm kết thúc của đợt ngập.")
        if ended_at is None:
            reasons.append("Vùng vẫn đang ngập trong khi đợt ngập đã kết thúc.")
        elif ended_at > event.ended_at:
            reasons.append("Thời điểm kết thúc vùng ngập muộn hơn thời điểm kết thúc của đợt ngập.")
    return reasons


def _find_duplicate_zones(
    *,
    geom_4326: MultiPolygon,
    started_at: datetime,
    ended_at: datetime | None,
    exclude_zone_id: int | None,
    user: User,
    allowed_gids: set[int] | None,
) -> list[dict[str, Any]]:
    """
    Tìm các vùng ngập chưa hủy có thời gian giao nhau và chồng >= 50% diện tích vùng mới (BR-07).
    """
    geom_3405 = geom_4326.transform(3405, clone=True)
    new_area_m2 = geom_3405.area
    if new_area_m2 <= 0:
        return []

    qs = FloodZone.objects.select_related("flood_event").filter(
        is_cancelled=False,
        geom__intersects=geom_4326,
    )
    if exclude_zone_id is not None:
        qs = qs.exclude(pk=exclude_zone_id)

    if not is_admin_user(user):
        qs = qs.filter(
            Q(flood_event__isnull=True) | Q(flood_event__status=FloodEvent.Status.VISIBLE)
        )

    if ended_at is None:
        qs = qs.filter(Q(ended_at__isnull=True) | Q(ended_at__gt=started_at))
    else:
        qs = qs.filter(
            Q(started_at__lt=ended_at)
            & (Q(ended_at__isnull=True) | Q(ended_at__gt=started_at))
        )

    qs = qs.annotate(overlap_area=Area(Intersection(Transform("geom", 3405), geom_3405)))

    duplicates: list[dict[str, Any]] = []
    for candidate in qs:
        overlap_area = getattr(candidate, "overlap_area", None)
        overlap_m2 = overlap_area.sq_m if overlap_area else 0.0
        if overlap_m2 <= 0:
            continue
        ratio = overlap_m2 / new_area_m2
        if ratio < DUPLICATE_OVERLAP_THRESHOLD:
            continue

        can_update = can_user_edit_zone(
            user,
            candidate,
            allowed_gids=allowed_gids,
            allowed_gids_loaded=True,
        )

        duplicates.append(
            {
                "id": candidate.id,
                "code": candidate.code,
                "overlap_pct": round(min(100.0, ratio * 100.0), 2),
                "started_at": candidate.started_at.isoformat(),
                "ended_at": candidate.ended_at.isoformat() if candidate.ended_at else None,
                "is_active": candidate.ended_at is None,
                "max_depth_cm": candidate.max_depth_cm,
                "avg_depth_cm": candidate.avg_depth_cm,
                "severity_level": candidate.severity_level,
                "area_ha": float(candidate.area_ha),
                "boundary_type": candidate.boundary_type,
                "flood_event_id": candidate.flood_event_id,
                "flood_event_name": (
                    candidate.flood_event.name if candidate.flood_event else None
                ),
                "can_update": can_update,
            }
        )

    duplicates.sort(key=lambda item: (-item["overlap_pct"], item["id"]))
    return duplicates


def _get_zone_manage_denial_reason(
    user: User | None,
    zone: FloodZone,
    *,
    allowed_gids: set[int] | None = None,
    allowed_gids_loaded: bool = False,
    affected_commune_ids: set[int] | None = None,
) -> tuple[str | None, set[int] | None]:
    """
    Kiểm tra quyền sửa/hủy vùng ngập hiện có:
    - Bắt buộc là người tạo vùng ngập (`zone.created_by_id == user.id`), áp dụng cho cả ADMIN và OFFICER.
    - Nếu là OFFICER, vùng ngập vẫn phải có phần giao với đơn vị hành chính được giao (BR-09).
    """
    if not is_officer_or_admin_user(user):
        return (
            "Chỉ cán bộ hoặc quản trị viên mới có quyền thực hiện thao tác này.",
            set(),
        )
    if zone.created_by_id != user.id:
        return (
            "Chỉ người tạo vùng ngập mới có quyền chỉnh sửa hoặc hủy vùng ngập này.",
            set(),
        )

    effective_allowed = (
        allowed_gids if allowed_gids_loaded else get_user_allowed_commune_gids(user)
    )
    if effective_allowed is None:
        return None, None
    if not effective_allowed:
        return (
            "Tài khoản cán bộ chưa được giao đơn vị hành chính nào để quản lý vùng ngập.",
            effective_allowed,
        )

    commune_ids = (
        affected_commune_ids
        if affected_commune_ids is not None
        else {item["id"] for item in compute_affected_communes_for_geom(zone.geom)}
    )
    if not any(gid in effective_allowed for gid in commune_ids):
        return (
            "Vùng ngập này không có phần nào nằm trong các đơn vị hành chính bạn được giao.",
            effective_allowed,
        )
    return None, effective_allowed


def can_user_edit_zone(
    user: User | None,
    zone: FloodZone,
    *,
    allowed_gids: set[int] | None = None,
    allowed_gids_loaded: bool = False,
    affected_commune_ids: set[int] | None = None,
) -> bool:
    """Trả về True nếu user hiện tại được phép chỉnh sửa/hủy vùng ngập."""
    denial_reason, _ = _get_zone_manage_denial_reason(
        user,
        zone,
        allowed_gids=allowed_gids,
        allowed_gids_loaded=allowed_gids_loaded,
        affected_commune_ids=affected_commune_ids,
    )
    return denial_reason is None


def _ensure_user_can_manage_zone(user: User, zone: FloodZone) -> set[int] | None:
    """Kiểm tra quyền OFFICER/ADMIN đối với một vùng ngập hiện có (người tạo + BR-09)."""
    denial_reason, allowed_gids = _get_zone_manage_denial_reason(user, zone)
    if denial_reason is not None:
        raise PermissionDenied(denial_reason)
    return allowed_gids


def save_or_update_flood_zone(
    *,
    user: User,
    data: dict[str, Any],
    instance: FloodZone | None = None,
) -> dict[str, Any]:
    """
    Thực hiện quy trình 6 bước lưu/cập nhật vùng ngập (Mục 4.2, FR-02, BR-01..BR-10).
    """
    if not is_officer_or_admin_user(user):
        raise PermissionDenied("Chỉ cán bộ hoặc quản trị viên mới có quyền lưu vùng ngập.")

    allowed_gids = get_user_allowed_commune_gids(user)
    old_affected_gids: set[int] = set()
    if instance is not None:
        allowed_gids = _ensure_user_can_manage_zone(user, instance)
        if instance.is_cancelled:
            raise ValidationError(
                {"detail": "Vùng ngập đã bị hủy. Quản trị viên cần khôi phục trước khi chỉnh sửa."}
            )
        old_affected_gids = {
            item["id"] for item in compute_affected_communes_for_geom(instance.geom)
        }
    elif allowed_gids is not None and not allowed_gids:
        raise PermissionDenied(
            "Tài khoản cán bộ chưa được giao đơn vị hành chính nào để tạo vùng ngập."
        )

    # Bước 1: Kiểm tra thuộc tính đầu vào (BR-01, BR-02, BR-04, BR-06)
    boundary_type = str(
        data.get("boundary_type")
        or (instance.boundary_type if instance is not None else FloodZone.BoundaryType.SURVEYED)
    ).strip().upper()
    if boundary_type not in ALLOWED_BOUNDARY_TYPES:
        raise ValidationError({"boundary_type": "Loại ranh giới không hợp lệ."})

    started_at = parse_iso_datetime(
        data.get("started_at", instance.started_at.isoformat() if instance else None),
        "started_at",
        "Thời điểm bắt đầu",
        required=True,
    )
    assert started_at is not None

    if "ended_at" in data:
        ended_at = parse_iso_datetime(
            data.get("ended_at"), "ended_at", "Thời điểm kết thúc", required=False
        )
    elif instance is not None:
        ended_at = instance.ended_at
    else:
        ended_at = None

    now = timezone.now()
    if started_at > now:
        raise ValidationError({"started_at": "Thời điểm bắt đầu không được ở tương lai."})
    if ended_at is not None:
        if ended_at <= started_at:
            raise ValidationError({"ended_at": "Thời điểm kết thúc phải sau thời điểm bắt đầu."})
        if ended_at > now:
            raise ValidationError(
                {"ended_at": "Thời điểm kết thúc không được ở tương lai (để trống nếu đang ngập)."}
            )

    max_depth_cm = parse_optional_int(
        data.get("max_depth_cm", instance.max_depth_cm if instance else None),
        "max_depth_cm",
        label="Độ sâu lớn nhất (cm)",
        required=True,
        min_value=1,
        max_value=300,
        allow_integer_float=True,
    )
    assert max_depth_cm is not None

    if "avg_depth_cm" in data:
        avg_depth_cm = parse_optional_int(
            data.get("avg_depth_cm"),
            "avg_depth_cm",
            label="Độ sâu trung bình (cm)",
            required=False,
            min_value=1,
            max_value=300,
            allow_integer_float=True,
        )
    elif instance is not None:
        avg_depth_cm = instance.avg_depth_cm
    else:
        avg_depth_cm = None

    if avg_depth_cm is not None and avg_depth_cm > max_depth_cm:
        raise ValidationError(
            {"avg_depth_cm": "Độ sâu trung bình không được lớn hơn độ sâu lớn nhất."}
        )

    # Kiểm tra đợt ngập (tùy chọn)
    if "flood_event" in data or "flood_event_id" in data:
        raw_event_id = data.get("flood_event_id", data.get("flood_event"))
        if raw_event_id in (None, "", 0, "0"):
            flood_event = None
        else:
            try:
                event_id = int(raw_event_id)
            except (TypeError, ValueError) as exc:
                raise ValidationError({"flood_event": "Mã đợt ngập không hợp lệ."}) from exc
            flood_event = FloodEvent.objects.filter(pk=event_id).first()
            if flood_event is None or (
                flood_event.status != FloodEvent.Status.VISIBLE and not is_admin_user(user)
            ):
                raise ValidationError(
                    {"flood_event": "Đợt ngập được chọn không tồn tại hoặc đã bị ẩn."}
                )
    elif instance is not None:
        flood_event = instance.flood_event
    else:
        flood_event = None

    # Nguồn tin, ghi chú, ảnh hiện trường
    if "data_source" in data:
        raw_source = data.get("data_source")
        if raw_source is None or str(raw_source).strip() == "":
            data_source = None
        else:
            data_source = str(raw_source).strip().upper()
            if data_source not in ALLOWED_DATA_SOURCES:
                raise ValidationError({"data_source": "Nguồn tin không hợp lệ."})
    elif instance is not None:
        data_source = instance.data_source
    else:
        data_source = FloodZone.DataSource.SURVEY

    if "note" in data:
        raw_note = data.get("note")
        note = raw_note.strip() if isinstance(raw_note, str) and raw_note.strip() else None
    elif instance is not None:
        note = instance.note
    else:
        note = None

    if "photos" in data:
        photos = _parse_photos(data.get("photos"))
    elif instance is not None:
        photos = list(instance.photos) if isinstance(instance.photos, list) else []
    else:
        photos = []

    raw_code = data.get("code")
    if raw_code is not None and str(raw_code).strip():
        code = str(raw_code).strip()[:30]
        dup_code_qs = FloodZone.objects.filter(code=code)
        if instance is not None:
            dup_code_qs = dup_code_qs.exclude(pk=instance.pk)
        if dup_code_qs.exists():
            raise ValidationError({"code": "Mã vùng ngập đã tồn tại."})
    elif instance is not None:
        code = instance.code
    else:
        code = None

    # Kiểm tra & cắt ranh giới theo khu vực quản lý
    source_srid = (
        parse_optional_int(
            data.get("source_srid", 4326),
            "source_srid",
            label="Hệ tọa độ",
            required=False,
            min_value=1000,
            max_value=999999,
            allow_integer_float=True,
        )
        or 4326
    )

    has_geometry_payload = (
        instance is None
        or "geom" in data
        or "center_point" in data
        or "estimated_radius_m" in data
        or "boundary_type" in data
    )
    if has_geometry_payload:
        geom_input = data.get("geom")
        center_input = data.get("center_point")
        radius_input = data.get("estimated_radius_m")

        # Khi sửa thuộc tính nhưng chỉ gửi một phần dữ liệu ESTIMATED thì lấy fallback từ instance
        if instance is not None and boundary_type == FloodZone.BoundaryType.ESTIMATED:
            if center_input is None and instance.center_point is not None:
                center_input = {
                    "lat": instance.center_point.y,
                    "lng": instance.center_point.x,
                }
            if radius_input is None and instance.estimated_radius_m is not None:
                radius_input = instance.estimated_radius_m
        elif instance is not None and boundary_type == FloodZone.BoundaryType.SURVEYED:
            if geom_input is None:
                geom_input = json.loads(instance.geom.geojson)

        geom_4326, center_point, estimated_radius_m, area_ha, was_clipped = (
            _normalize_and_clip_geometry(
                boundary_type=boundary_type,
                raw_geom=geom_input,
                raw_center_point=center_input,
                raw_radius_m=radius_input,
                source_srid=source_srid,
            )
        )
    else:
        assert instance is not None
        geom_4326 = instance.geom
        center_point = instance.center_point
        estimated_radius_m = instance.estimated_radius_m
        area_ha = instance.area_ha
        was_clipped = False

    # Bước 4 (tính đơn vị hành chính) & kiểm tra quyền (BR-09)
    affected_communes = compute_affected_communes_for_geom(geom_4326)
    if not affected_communes:
        raise ValidationError(
            {"geom": "Vùng ngập không giao với đơn vị hành chính hợp lệ nào trong khu vực quản lý."}
        )
    affected_gids = [item["id"] for item in affected_communes]

    if allowed_gids is not None:
        if not any(gid in allowed_gids for gid in affected_gids):
            raise PermissionDenied(
                "Vùng ngập không có phần nào nằm trong các đơn vị hành chính bạn được giao."
            )

    # Cảnh báo BR-01 nếu thời gian vùng ngập nằm ngoài thời gian đợt ngập
    confirm_out_of_event_range = parse_bool_flag(
        data.get("confirm_out_of_event_range"), "confirm_out_of_event_range", default=False
    )
    out_of_event_reasons = _check_event_time_range(flood_event, started_at, ended_at)
    if out_of_event_reasons and not confirm_out_of_event_range:
        raise ZoneWorkflowConflict(
            {
                "code": "ZONE_OUT_OF_EVENT_RANGE",
                "detail": "Thời gian của vùng ngập nằm ngoài khoảng thời gian của đợt ngập đã chọn.",
                "reasons": out_of_event_reasons,
                "flood_event": {
                    "id": flood_event.id,
                    "code": flood_event.code,
                    "name": flood_event.name,
                    "started_at": flood_event.started_at.isoformat(),
                    "ended_at": flood_event.ended_at.isoformat() if flood_event.ended_at else None,
                },
            }
        )

    # Bước 2: Kiểm tra trùng vùng >= 50% (BR-07)
    confirm_duplicate_new = parse_bool_flag(
        data.get("confirm_duplicate_new"), "confirm_duplicate_new", default=False
    )
    if not confirm_duplicate_new:
        overlapping_zones = _find_duplicate_zones(
            geom_4326=geom_4326,
            started_at=started_at,
            ended_at=ended_at,
            exclude_zone_id=instance.id if instance is not None else None,
            user=user,
            allowed_gids=allowed_gids,
        )
        if overlapping_zones:
            raise ZoneWorkflowConflict(
                {
                    "code": "DUPLICATE_FLOOD_ZONE",
                    "detail": (
                        "Vùng ngập mới chồng lấn từ 50% diện tích trở lên với vùng ngập đã có "
                        "cùng khoảng thời gian. Vui lòng xác nhận đây là lần ngập mới hay cập nhật vùng cũ."
                    ),
                    "overlapping_zones": overlapping_zones,
                }
            )

    save_mode_raw = str(data.get("save_mode") or "").strip().upper()
    if save_mode_raw:
        if save_mode_raw not in ALLOWED_SAVE_MODES:
            raise ValidationError({"save_mode": "Chế độ lưu không hợp lệ (NORMAL hoặc VERSION)."})
        save_as_version = save_mode_raw == "VERSION"
    else:
        save_as_version = parse_bool_flag(
            data.get("save_as_version"), "save_as_version", default=False
        )

    recorded_at_input: datetime | None = None
    change_note = ""
    if instance is not None and save_as_version:
        recorded_at_input = parse_iso_datetime(
            data.get("recorded_at"),
            "recorded_at",
            "Thời điểm ghi nhận",
            required=False,
        )
        if recorded_at_input is None:
            recorded_at_input = now
        elif recorded_at_input > now:
            raise ValidationError(
                {"recorded_at": "Thời điểm ghi nhận phiên bản không được ở tương lai."}
            )
        raw_change_note = data.get("change_note")
        if raw_change_note is not None:
            change_note = str(raw_change_note).strip()[:MAX_CHANGE_NOTE_LENGTH]

    # Bước 3, 5, 6: Lưu vùng ngập + (tùy chọn) lưu phiên bản + ghi AuditLog + tạo FloodNotification
    encroached_communes: list[dict[str, Any]] = []
    if allowed_gids is not None:
        for item in affected_communes:
            gid = item["id"]
            if gid in allowed_gids:
                continue
            if instance is not None and gid in old_affected_gids:
                continue
            encroached_communes.append(item)

    saved_version_number: int | None = None

    with transaction.atomic():
        if instance is None:
            final_code = code or generate_unique_flood_zone_code(started_at)
            saved_zone = FloodZone.objects.create(
                code=final_code,
                flood_event=flood_event,
                boundary_type=boundary_type,
                center_point=center_point,
                estimated_radius_m=estimated_radius_m,
                geom=geom_4326,
                started_at=started_at,
                ended_at=ended_at,
                max_depth_cm=max_depth_cm,
                avg_depth_cm=avg_depth_cm,
                area_ha=area_ha,
                data_source=data_source,
                note=note,
                photos=photos,
                created_by=user,
            )
            saved_zone.refresh_from_db()
            record_audit_log(
                entity_type=AuditLog.EntityType.FLOOD_ZONE,
                entity_id=saved_zone.id,
                action=AuditLog.Action.CREATE,
                performed_by=user,
                old_values=None,
                new_values=serialize_flood_zone_snapshot(saved_zone),
            )
            event_kind = FloodNotification.EventKind.CREATE
        else:
            old_values = serialize_flood_zone_snapshot(instance)
            baseline_snapshot = None
            if save_as_version:
                baseline_snapshot = {
                    "boundary_type": instance.boundary_type,
                    "center_point": instance.center_point,
                    "estimated_radius_m": instance.estimated_radius_m,
                    "geom": instance.geom,
                    "started_at": instance.started_at,
                    "ended_at": instance.ended_at,
                    "max_depth_cm": instance.max_depth_cm,
                    "avg_depth_cm": instance.avg_depth_cm,
                    "severity_level": instance.severity_level,
                    "area_ha": instance.area_ha,
                    "data_source": instance.data_source,
                    "note": instance.note,
                    "photos": list(instance.photos) if isinstance(instance.photos, list) else [],
                    "recorded_at": instance.updated_at or instance.created_at or now,
                    "created_by": instance.created_by,
                }

            instance.code = code or instance.code
            instance.flood_event = flood_event
            instance.boundary_type = boundary_type
            instance.center_point = center_point
            instance.estimated_radius_m = estimated_radius_m
            instance.geom = geom_4326
            instance.started_at = started_at
            instance.ended_at = ended_at
            instance.max_depth_cm = max_depth_cm
            instance.avg_depth_cm = avg_depth_cm
            instance.area_ha = area_ha
            instance.data_source = data_source
            instance.note = note
            instance.photos = photos
            instance.save()
            instance.refresh_from_db()
            saved_zone = instance

            if save_as_version and baseline_snapshot is not None:
                existing_max_ver = (
                    FloodZoneVersion.objects.select_for_update()
                    .filter(flood_zone=saved_zone)
                    .aggregate(max_ver=Max("version_number"))["max_ver"]
                    or 0
                )
                if existing_max_ver == 0:
                    FloodZoneVersion.objects.create(
                        flood_zone=saved_zone,
                        version_number=1,
                        is_baseline=True,
                        boundary_type=baseline_snapshot["boundary_type"],
                        center_point=baseline_snapshot["center_point"],
                        estimated_radius_m=baseline_snapshot["estimated_radius_m"],
                        geom=baseline_snapshot["geom"],
                        started_at=baseline_snapshot["started_at"],
                        ended_at=baseline_snapshot["ended_at"],
                        max_depth_cm=baseline_snapshot["max_depth_cm"],
                        avg_depth_cm=baseline_snapshot["avg_depth_cm"],
                        severity_level=baseline_snapshot["severity_level"],
                        area_ha=baseline_snapshot["area_ha"],
                        data_source=baseline_snapshot["data_source"],
                        note=baseline_snapshot["note"],
                        photos=baseline_snapshot["photos"],
                        recorded_at=baseline_snapshot["recorded_at"],
                        change_note="Trạng thái ban đầu trước khi lưu phiên bản",
                        created_by=baseline_snapshot["created_by"],
                    )
                    next_ver = 2
                else:
                    next_ver = int(existing_max_ver) + 1

                FloodZoneVersion.objects.create(
                    flood_zone=saved_zone,
                    version_number=next_ver,
                    is_baseline=False,
                    boundary_type=saved_zone.boundary_type,
                    center_point=saved_zone.center_point,
                    estimated_radius_m=saved_zone.estimated_radius_m,
                    geom=saved_zone.geom,
                    started_at=saved_zone.started_at,
                    ended_at=saved_zone.ended_at,
                    max_depth_cm=saved_zone.max_depth_cm,
                    avg_depth_cm=saved_zone.avg_depth_cm,
                    severity_level=saved_zone.severity_level,
                    area_ha=saved_zone.area_ha,
                    data_source=saved_zone.data_source,
                    note=saved_zone.note,
                    photos=list(saved_zone.photos) if isinstance(saved_zone.photos, list) else [],
                    recorded_at=recorded_at_input or now,
                    change_note=change_note,
                    created_by=user,
                )
                saved_version_number = next_ver

            new_values = serialize_flood_zone_snapshot(saved_zone)
            if saved_version_number is not None:
                new_values["saved_version_number"] = saved_version_number
                if change_note:
                    new_values["change_note"] = change_note
            record_audit_log(
                entity_type=AuditLog.EntityType.FLOOD_ZONE,
                entity_id=saved_zone.id,
                action=AuditLog.Action.UPDATE,
                performed_by=user,
                old_values=old_values,
                new_values=new_values,
            )
            event_kind = FloodNotification.EventKind.UPDATE

        notifications_created = 0
        if encroached_communes:
            encroached_gids = [item["id"] for item in encroached_communes]
            officers_by_gid = get_officers_for_commune_gids(
                encroached_gids,
                exclude_user_id=user.id,
            )
            commune_lookup = {item["id"]: item for item in encroached_communes}
            notification_rows: list[FloodNotification] = []
            for gid, officers in officers_by_gid.items():
                unit_info = commune_lookup[gid]
                for recipient in officers:
                    notification_rows.append(
                        FloodNotification(
                            flood_zone=saved_zone,
                            encroached_commune_gid=gid,
                            encroached_commune_code=unit_info.get("commune_code"),
                            encroached_commune_name=unit_info.get("commune_name"),
                            encroached_province_name=unit_info.get("province_name"),
                            recipient=recipient,
                            reporter=user,
                            event_kind=event_kind,
                        )
                    )
            if notification_rows:
                FloodNotification.objects.bulk_create(notification_rows)
                notifications_created = len(notification_rows)

    return {
        "zone": saved_zone,
        "saved_version_number": saved_version_number,
        "affected_admin_units": affected_communes,
        "was_clipped": was_clipped,
        "clipping_notice": (
            "Phần ranh giới vượt ra ngoài khu vực quản lý đã được tự động cắt bỏ."
            if was_clipped
            else None
        ),
        "encroached_units": encroached_communes,
        "notifications_sent_count": notifications_created,
    }


def cancel_flood_zone(*, user: User, zone: FloodZone) -> FloodZone:
    """Đánh dấu hủy mềm vùng ngập (BR-08, BR-09) và ghi audit_logs."""
    _ensure_user_can_manage_zone(user, zone)
    if zone.is_cancelled:
        return zone
    with transaction.atomic():
        old_values = serialize_flood_zone_snapshot(zone)
        zone.is_cancelled = True
        zone.save(update_fields=["is_cancelled", "updated_at"])
        zone.refresh_from_db()
        record_audit_log(
            entity_type=AuditLog.EntityType.FLOOD_ZONE,
            entity_id=zone.id,
            action=AuditLog.Action.CANCEL,
            performed_by=user,
            old_values=old_values,
            new_values=serialize_flood_zone_snapshot(zone),
        )
    return zone


def restore_flood_zone(*, user: User, zone: FloodZone) -> FloodZone:
    """Khôi phục vùng ngập đã hủy (chỉ ADMIN theo BR-08) và ghi audit_logs."""
    if not is_admin_user(user):
        raise PermissionDenied("Chỉ quản trị viên mới có quyền khôi phục vùng ngập đã hủy.")
    if not zone.is_cancelled:
        return zone
    with transaction.atomic():
        old_values = serialize_flood_zone_snapshot(zone)
        zone.is_cancelled = False
        zone.save(update_fields=["is_cancelled", "updated_at"])
        zone.refresh_from_db()
        record_audit_log(
            entity_type=AuditLog.EntityType.FLOOD_ZONE,
            entity_id=zone.id,
            action=AuditLog.Action.RESTORE,
            performed_by=user,
            old_values=old_values,
            new_values=serialize_flood_zone_snapshot(zone),
        )
    return zone


def _zone_matches_version(zone: FloodZone, ver: FloodZoneVersion) -> bool:
    """Kiểm tra trạng thái hiện hành của FloodZone có trùng với một FloodZoneVersion không."""
    if (
        zone.boundary_type != ver.boundary_type
        or zone.max_depth_cm != ver.max_depth_cm
        or zone.avg_depth_cm != ver.avg_depth_cm
        or Decimal(zone.area_ha) != Decimal(ver.area_ha)
        or zone.started_at != ver.started_at
        or zone.ended_at != ver.ended_at
    ):
        return False
    if zone.geom is None or ver.geom is None:
        return zone.geom is None and ver.geom is None
    try:
        return bool(zone.geom.equals_exact(ver.geom, tolerance=1e-6))
    except GEOSException:
        return bytes(zone.geom.wkb) == bytes(ver.geom.wkb)


def pick_peak_zone_candidate(candidates: list[dict[str, Any]]) -> dict[str, Any]:
    """
    Chọn mốc Đỉnh lũ (Phương án 2A):
    Ưu tiên diện tích ngập lớn nhất (area_ha), tiếp đến độ sâu tối đa (max_depth_cm),
    rồi đến thời điểm ghi nhận mới nhất.
    """
    return max(
        candidates,
        key=lambda item: (
            float(item["area_ha"]),
            int(item["max_depth_cm"]),
            float(item["sort_ts"]),
            1 if item.get("is_current") else 0,
        ),
    )


def resolve_zone_peak_snapshot(
    zone: FloodZone,
    versions: list[FloodZoneVersion] | None = None,
) -> dict[str, Any]:
    """Xác định trạng thái Đỉnh lũ của một vùng ngập từ các phiên bản cũ và trạng thái hiện tại."""
    ver_list = (
        list(versions)
        if versions is not None
        else list(FloodZoneVersion.objects.filter(flood_zone=zone).order_by("version_number", "id"))
    )
    current_dt = zone.updated_at or zone.created_at or zone.started_at
    candidates: list[dict[str, Any]] = [
        {
            "version_number": None,
            "is_current": True,
            "is_baseline": False,
            "geom": zone.geom,
            "area_ha": float(zone.area_ha),
            "max_depth_cm": int(zone.max_depth_cm),
            "avg_depth_cm": zone.avg_depth_cm,
            "severity_level": zone.severity_level,
            "recorded_at": current_dt,
            "sort_ts": current_dt.timestamp() if current_dt else 0.0,
            "label": "Hiện tại",
        }
    ]
    for ver in ver_list:
        rec_dt = ver.recorded_at or ver.created_at or ver.started_at
        candidates.append(
            {
                "version_number": ver.version_number,
                "is_current": False,
                "is_baseline": ver.is_baseline,
                "geom": ver.geom,
                "area_ha": float(ver.area_ha),
                "max_depth_cm": int(ver.max_depth_cm),
                "avg_depth_cm": ver.avg_depth_cm,
                "severity_level": ver.severity_level,
                "recorded_at": rec_dt,
                "sort_ts": rec_dt.timestamp() if rec_dt else 0.0,
                "label": f"Phiên bản v{ver.version_number}",
            }
        )

    peak = pick_peak_zone_candidate(candidates)
    # Nếu đỉnh lũ trùng hoàn toàn số liệu/hình học với hiện tại và bản mới nhất khớp hiện tại, đánh dấu đồng thời
    if ver_list and peak["version_number"] == ver_list[-1].version_number and _zone_matches_version(
        zone, ver_list[-1]
    ):
        peak["is_same_as_current"] = True
    else:
        peak["is_same_as_current"] = bool(peak["is_current"])
    return peak


def _build_history_entry_from_zone(
    zone: FloodZone,
    *,
    label: str,
    change_note: str,
    is_live_unversioned: bool,
) -> dict[str, Any]:
    rec_dt = zone.updated_at or zone.created_at or zone.started_at
    return {
        "id": f"current-{zone.id}",
        "version_number": None,
        "is_baseline": False,
        "is_current": True,
        "is_peak": False,
        "is_live_unversioned": is_live_unversioned,
        "label": label,
        "boundary_type": zone.boundary_type,
        "center_point": json.loads(zone.center_point.geojson) if zone.center_point else None,
        "estimated_radius_m": (
            float(zone.estimated_radius_m) if zone.estimated_radius_m is not None else None
        ),
        "geometry": json.loads(zone.geom.geojson) if zone.geom else None,
        "bbox": list(zone.geom.extent) if zone.geom else None,
        "started_at": zone.started_at.isoformat(),
        "ended_at": zone.ended_at.isoformat() if zone.ended_at else None,
        "is_active": zone.ended_at is None,
        "max_depth_cm": int(zone.max_depth_cm),
        "avg_depth_cm": zone.avg_depth_cm,
        "severity_level": zone.severity_level,
        "area_ha": float(zone.area_ha),
        "data_source": zone.data_source,
        "note": zone.note,
        "photos": list(zone.photos) if isinstance(zone.photos, list) else [],
        "recorded_at": rec_dt.isoformat() if rec_dt else zone.started_at.isoformat(),
        "change_note": change_note,
        "created_by": {
            "id": zone.created_by_id,
            "username": zone.created_by.username,
        },
        "created_at": zone.created_at.isoformat(),
        "sort_ts": rec_dt.timestamp() if rec_dt else 0.0,
    }


def _build_history_entry_from_version(ver: FloodZoneVersion) -> dict[str, Any]:
    rec_dt = ver.recorded_at or ver.created_at or ver.started_at
    label = (
        f"v{ver.version_number} · Trạng thái gốc"
        if ver.is_baseline
        else f"Phiên bản v{ver.version_number}"
    )
    return {
        "id": f"version-{ver.id}",
        "version_number": ver.version_number,
        "is_baseline": ver.is_baseline,
        "is_current": False,
        "is_peak": False,
        "is_live_unversioned": False,
        "label": label,
        "boundary_type": ver.boundary_type,
        "center_point": json.loads(ver.center_point.geojson) if ver.center_point else None,
        "estimated_radius_m": (
            float(ver.estimated_radius_m) if ver.estimated_radius_m is not None else None
        ),
        "geometry": json.loads(ver.geom.geojson) if ver.geom else None,
        "bbox": list(ver.geom.extent) if ver.geom else None,
        "started_at": ver.started_at.isoformat(),
        "ended_at": ver.ended_at.isoformat() if ver.ended_at else None,
        "is_active": ver.ended_at is None,
        "max_depth_cm": int(ver.max_depth_cm),
        "avg_depth_cm": ver.avg_depth_cm,
        "severity_level": ver.severity_level,
        "area_ha": float(ver.area_ha),
        "data_source": ver.data_source,
        "note": ver.note,
        "photos": list(ver.photos) if isinstance(ver.photos, list) else [],
        "recorded_at": rec_dt.isoformat() if rec_dt else ver.started_at.isoformat(),
        "change_note": ver.change_note or "",
        "created_by": {
            "id": ver.created_by_id,
            "username": ver.created_by.username,
        },
        "created_at": ver.created_at.isoformat(),
        "sort_ts": rec_dt.timestamp() if rec_dt else 0.0,
    }


def get_flood_zone_history(zone: FloodZone) -> dict[str, Any]:
    """
    Lấy danh sách lịch sử các phiên bản ranh giới của 1 vùng ngập theo thứ tự thời gian
    từ cũ nhất đến hiện tại, kèm đánh dấu Đỉnh lũ (Phương án 2A) và chênh lệch diện tích/độ sâu.
    """
    versions = list(
        FloodZoneVersion.objects.filter(flood_zone=zone)
        .select_related("created_by")
        .order_by("version_number", "id")
    )

    items: list[dict[str, Any]] = []
    if not versions:
        items.append(
            _build_history_entry_from_zone(
                zone,
                label="Hiện tại (chưa có lịch sử phiên bản)",
                change_note="",
                is_live_unversioned=True,
            )
        )
    else:
        for ver in versions:
            items.append(_build_history_entry_from_version(ver))

        latest_ver = versions[-1]
        if _zone_matches_version(zone, latest_ver):
            items[-1]["is_current"] = True
        else:
            items.append(
                _build_history_entry_from_zone(
                    zone,
                    label="Hiện tại (chỉnh sửa thông thường)",
                    change_note="Cập nhật trực tiếp sau phiên bản gần nhất",
                    is_live_unversioned=True,
                )
            )

    peak_entry = pick_peak_zone_candidate(items)
    peak_entry["is_peak"] = True

    current_entry = next((item for item in items if item["is_current"]), items[-1])
    prev_item: dict[str, Any] | None = None
    for item in items:
        if prev_item is None:
            item["area_diff_prev_ha"] = None
            item["depth_diff_prev_cm"] = None
        else:
            item["area_diff_prev_ha"] = round(item["area_ha"] - prev_item["area_ha"], 4)
            item["depth_diff_prev_cm"] = item["max_depth_cm"] - prev_item["max_depth_cm"]
        item["area_diff_from_peak_ha"] = round(item["area_ha"] - peak_entry["area_ha"], 4)
        item.pop("sort_ts", None)
        prev_item = item

    return {
        "zone_id": zone.id,
        "zone_code": zone.code,
        "has_versions": len(versions) > 0,
        "version_count": len(versions),
        "peak_item_id": peak_entry["id"],
        "current_item_id": current_entry["id"],
        "current_geometry": json.loads(zone.geom.geojson) if zone.geom else None,
        "items": items,
    }
