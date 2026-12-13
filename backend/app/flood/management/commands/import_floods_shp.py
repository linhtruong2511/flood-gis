from datetime import date, datetime, time, timezone as dt_timezone
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

from django.contrib.auth import get_user_model
from django.contrib.gis.gdal import DataSource
from django.contrib.gis.geos import GeometryCollection, MultiPolygon, Polygon
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from flood.models import FloodEvent, FloodZone

MIN_AREA_HA = Decimal("0.0100")
DEFAULT_ZERO_DEPTH_MAX_CM = 10
MAX_ALLOWED_DEPTH_CM = 300


def _to_multipolygon_4326(geom):
    """Chuẩn hóa hình học sang MultiPolygon hợp lệ ở hệ tọa độ EPSG:4326."""
    if geom.empty:
        return None

    if geom.srid is None:
        geom.srid = 4326
    elif geom.srid != 4326:
        geom = geom.transform(4326, clone=True)

    if not geom.valid:
        geom = geom.make_valid()

    if isinstance(geom, Polygon):
        mp = MultiPolygon(geom, srid=4326)
    elif isinstance(geom, MultiPolygon):
        mp = geom
    elif isinstance(geom, GeometryCollection):
        polys = []
        for part in geom:
            if isinstance(part, Polygon):
                polys.append(part)
            elif isinstance(part, MultiPolygon):
                polys.extend(part)
        if not polys:
            return None
        mp = MultiPolygon(*polys, srid=4326)
    else:
        return None

    if mp.empty or not mp.valid:
        return None
    mp.srid = 4326
    return mp


def _compute_area_ha_3405(geom_4326: MultiPolygon) -> Decimal:
    """Tính diện tích (ha) trên hệ chiếu mét EPSG:3405 theo BR-04."""
    geom_3405 = geom_4326.transform(3405, clone=True)
    area_ha = Decimal(str(geom_3405.area)) / Decimal("10000")
    return area_ha.quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)


def _map_depths_cm(raw_avg_depth_m):
    """Quy đổi avg_depth (m) sang max_depth_cm và avg_depth_cm thỏa constraint DB."""
    if raw_avg_depth_m is None or raw_avg_depth_m <= 0:
        return DEFAULT_ZERO_DEPTH_MAX_CM, None

    depth_cm = min(max(round(float(raw_avg_depth_m) * 100), 1), MAX_ALLOWED_DEPTH_CM)
    return depth_cm, depth_cm


def _to_utc_datetime(value):
    """Chuyển date/datetime từ thuộc tính shapefile sang UTC datetime."""
    if value is None:
        return None
    if isinstance(value, datetime):
        if value.tzinfo is None:
            return value.replace(tzinfo=dt_timezone.utc)
        return value.astimezone(dt_timezone.utc)
    if isinstance(value, date):
        return datetime.combine(value, time.min, tzinfo=dt_timezone.utc)
    raise CommandError(f"Không hỗ trợ kiểu thời gian: {value!r}")


class Command(BaseCommand):
    help = "Import các vùng ngập từ shapefile vào bảng flood_events và flood_zones."

    def add_arguments(self, parser):
        parser.add_argument("shp_path", type=str, help="Đường dẫn tới file .shp nguồn")
        parser.add_argument(
            "--event-code",
            type=str,
            default="COPERNICUS-AOI03-2024",
            help="Mã FloodEvent để gắn các vùng ngập",
        )
        parser.add_argument(
            "--event-name",
            type=str,
            default="Ngập lụt Hà Nội (Copernicus AOI_03 - 09/2024)",
            help="Tên FloodEvent nếu tạo mới",
        )
        parser.add_argument(
            "--event-type",
            type=str,
            default=FloodEvent.EventType.FLOOD,
            choices=FloodEvent.EventType.values,
            help="Loại sự kiện ngập",
        )
        parser.add_argument(
            "--username",
            type=str,
            default="admin",
            help="Username của người tạo bản ghi (created_by)",
        )
        parser.add_argument(
            "--code-prefix",
            type=str,
            default="FZ-AOI03",
            help="Tiền tố mã FloodZone (tối đa 30 ký tự sau khi ghép số thứ tự)",
        )
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Chạy kiểm tra toàn bộ ràng buộc nhưng rollback, không lưu vào DB",
        )

    def handle(self, *args, **options):
        shp_path = Path(options["shp_path"])
        if not shp_path.exists():
            raise CommandError(f"Không tìm thấy shapefile: {shp_path}")

        User = get_user_model()
        user = User.objects.filter(username=options["username"]).first()
        if user is None:
            user = User.objects.filter(is_superuser=True).order_by("id").first()
        if user is None:
            raise CommandError("Không tìm thấy user hợp lệ để gán created_by.")

        ds = DataSource(str(shp_path))
        if len(ds) == 0:
            raise CommandError("Shapefile không chứa layer nào.")
        layer = ds[0]

        prepared_zones = []
        skipped_invalid_geom = 0
        skipped_small_area = 0
        repaired_geom_count = 0
        zero_depth_count = 0
        clamped_depth_count = 0

        for idx, feat in enumerate(layer, start=1):
            raw_geom = feat.geom.geos
            was_invalid = not raw_geom.valid
            geom = _to_multipolygon_4326(raw_geom)
            if geom is None:
                skipped_invalid_geom += 1
                continue
            if was_invalid:
                repaired_geom_count += 1

            area_ha = _compute_area_ha_3405(geom)
            if area_ha < MIN_AREA_HA:
                skipped_small_area += 1
                continue

            raw_depth = feat.get("avg_depth")
            if raw_depth is None or raw_depth <= 0:
                zero_depth_count += 1
            elif round(float(raw_depth) * 100) > MAX_ALLOWED_DEPTH_CM:
                clamped_depth_count += 1

            max_depth_cm, avg_depth_cm = _map_depths_cm(raw_depth)
            started_at = _to_utc_datetime(feat.get("start_time"))
            ended_at = _to_utc_datetime(feat.get("end_time"))
            if started_at is None:
                raise CommandError(f"Feature #{idx} thiếu start_time.")
            if ended_at is not None and ended_at <= started_at:
                ended_at = None

            source = feat.get("source") or ""
            region_id = feat.get("region_id") or ""
            reg_name = feat.get("reg_name") or ""
            note_parts = [
                f"Source: {source}" if source else None,
                f"Region: {region_id} ({reg_name})".strip() if (region_id or reg_name) else None,
            ]
            note = " | ".join(p for p in note_parts if p) or None

            zone_code = f"{options['code_prefix']}-{idx:04d}"
            if len(zone_code) > 30:
                raise CommandError(f"Mã zone vượt quá 30 ký tự: {zone_code}")

            prepared_zones.append(
                {
                    "code": zone_code,
                    "boundary_type": FloodZone.BoundaryType.SURVEYED,
                    "geom": geom,
                    "started_at": started_at,
                    "ended_at": ended_at,
                    "max_depth_cm": max_depth_cm,
                    "avg_depth_cm": avg_depth_cm,
                    "area_ha": area_ha,
                    "data_source": None,
                    "note": note,
                    "photos": [],
                    "created_by": user,
                }
            )

        if not prepared_zones:
            raise CommandError("Không có vùng ngập hợp lệ nào để import.")

        event_started_at = min(z["started_at"] for z in prepared_zones)
        ended_candidates = [z["ended_at"] for z in prepared_zones if z["ended_at"] is not None]
        event_ended_at = max(ended_candidates) if ended_candidates else None
        if event_ended_at is not None and event_ended_at <= event_started_at:
            event_ended_at = None

        created_zones = 0
        updated_zones = 0

        with transaction.atomic():
            flood_event, event_created = FloodEvent.objects.get_or_create(
                code=options["event_code"],
                defaults={
                    "name": options["event_name"],
                    "event_type": options["event_type"],
                    "started_at": event_started_at,
                    "ended_at": event_ended_at,
                    "description": "Dữ liệu vùng ngập trích xuất từ shapefile Copernicus AOI_03 (Hà Nội).",
                    "status": FloodEvent.Status.VISIBLE,
                    "created_by": user,
                },
            )

            for zone_data in prepared_zones:
                _, created = FloodZone.objects.update_or_create(
                    code=zone_data["code"],
                    defaults={
                        "flood_event": flood_event,
                        **zone_data,
                    },
                )
                if created:
                    created_zones += 1
                else:
                    updated_zones += 1

            if options["dry_run"]:
                transaction.set_rollback(True)

        mode_label = "[DRY-RUN - ROLLED BACK]" if options["dry_run"] else "[COMMITTED]"
        self.stdout.write(
            self.style.SUCCESS(
                f"{mode_label} Event={flood_event.code} (created={event_created}) | "
                f"Total features={len(layer)} | Imported={len(prepared_zones)} "
                f"(created={created_zones}, updated={updated_zones}) | "
                f"Repaired geom={repaired_geom_count} | "
                f"Skipped invalid geom={skipped_invalid_geom}, area<0.01ha={skipped_small_area} | "
                f"Depth=0->10cm={zero_depth_count}, Depth>300->300cm={clamped_depth_count}"
            )
        )
