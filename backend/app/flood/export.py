import csv
from datetime import datetime
import io
import json
import os
import re
import subprocess
import tempfile
from typing import Any
import xml.etree.ElementTree as ET
import zipfile

from django.contrib.gis.geos import ( 
    GEOSException, # type: ignore
    GEOSGeometry,
    GeometryCollection,
    LineString,
    MultiLineString,
    MultiPoint,
    MultiPolygon,
    Point,
    Polygon,
)
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from core.utils import parse_optional_float
from .models import FloodZone
from .search import _fetch_zone_commune_relations, collect_flood_zone_search_data
from .services import MAX_BUFFER_M, get_flood_zone_spatial_impact

VALID_EXPORT_FORMATS = {"geojson", "shapefile", "kml", "csv"}
VALID_SEARCH_TARGETS = {"zones", "events", "admin_units"}
TABULAR_SEARCH_TARGETS = {"events", "admin_units"}
VALID_DETAIL_SCOPES = {
    "all",
    "zone",
    "admin_units",
    "roads",
    "buildings",
    "pois",
    "nearby",
    "summary_by_fclass",
}

FORMAT_META = {
    "geojson": {
        "ext": "geojson",
        "content_type": "application/geo+json; charset=utf-8",
    },
    "shapefile": {
        "ext": "zip",
        "content_type": "application/zip",
    },
    "kml": {
        "ext": "kml",
        "content_type": "application/vnd.google-earth.kml+xml; charset=utf-8",
    },
    "csv": {
        "ext": "csv",
        "content_type": "text/csv; charset=utf-8",
    },
}

SEVERITY_LABELS = {
    "LIGHT": "Nhẹ",
    "MODERATE": "Trung bình",
    "SEVERE": "Nặng",
    "EXTREME": "Rất nặng",
}

EVENT_TYPE_LABELS = {
    "RAIN": "Mưa lớn",
    "STORM": "Bão",
    "HIGH_TIDE": "Triều cường",
    "FLOOD": "Lũ lụt",
}

BOUNDARY_TYPE_LABELS = {
    "SURVEYED": "Khảo sát thực địa",
    "ESTIMATED": "Ước lượng bán kính",
}

DATA_SOURCE_LABELS = {
    "SURVEY": "Khảo sát thực địa",
    "CITIZEN_REPORT": "Người dân phản ánh",
    "PHOTO": "Hình ảnh hiện trường",
    "SENSOR": "Cảm biến",
}

KML_NS = "http://www.opengis.net/kml/2.2"
ET.register_namespace("", KML_NS)

_NUMERIC_STR_RE = re.compile(r"^-?\d+(\.\d+)?$")


def _normalize_export_format(raw_format: Any) -> str:
    fmt = str(raw_format or "").strip().lower()
    if fmt not in VALID_EXPORT_FORMATS:
        raise ValidationError(
            {
                "format": (
                    "Định dạng xuất không hợp lệ. Chỉ hỗ trợ: "
                    "geojson, shapefile, kml, csv."
                )
            }
        )
    return fmt


def _sanitize_filename_part(value: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", (value or "").strip())
    return cleaned.strip("._-") or "export"


def _format_dt_iso(dt: datetime | None) -> str:
    if dt is None:
        return ""
    return dt.isoformat()


def _format_dt_display(value: datetime | str | None) -> str:
    if not value:
        return ""
    dt = value
    if isinstance(value, str):
        try:
            dt = datetime.fromisoformat(value)
        except ValueError:
            return value
    assert isinstance(dt, datetime)
    if timezone.is_aware(dt):
        dt = timezone.localtime(dt)
    return dt.strftime("%d/%m/%Y %H:%M")


def _sanitize_csv_cell(value: Any) -> Any:
    """Chống CSV formula injection khi mở bằng Excel nhưng giữ nguyên số âm."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "Có" if value else "Không"
    if isinstance(value, (int, float)):
        return value
    text = str(value)
    if not text:
        return ""
    if text[0] in ("=", "+", "@", "\t", "\r"):
        return f"'{text}"
    if text[0] == "-" and not _NUMERIC_STR_RE.match(text):
        return f"'{text}"
    return text


def write_csv_bytes(headers: list[str], rows: list[list[Any]]) -> bytes:
    """Tạo nội dung CSV mã hóa UTF-8 with BOM để Excel mở chuẩn tiếng Việt."""
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\r\n")
    writer.writerow(headers)
    for row in rows:
        writer.writerow([_sanitize_csv_cell(cell) for cell in row])
    return buf.getvalue().encode("utf-8-sig")


_write_csv_bytes = write_csv_bytes


def _extract_geometry_for_family(
    raw_geom: dict[str, Any] | GEOSGeometry | None,
    geom_family: str,
) -> dict[str, Any] | None:
    """Chuẩn hóa hình học về đúng nhóm Polygon/LineString/Point để tương thích Shapefile & KML."""
    if raw_geom is None:
        return None
    try:
        geom = (
            raw_geom.clone()
            if isinstance(raw_geom, GEOSGeometry)
            else GEOSGeometry(json.dumps(raw_geom), srid=4326)
        )
    except (GEOSException, TypeError, ValueError):
        return None

    if geom.empty:
        return None

    if geom_family == "Polygon":
        if isinstance(geom, (Polygon, MultiPolygon)):
            return json.loads(geom.geojson)
        if isinstance(geom, GeometryCollection):
            polys = [
                g for g in geom if isinstance(g, (Polygon, MultiPolygon)) and not g.empty
            ]
            if not polys:
                return None
            flat: list[Polygon] = []
            for item in polys:
                if isinstance(item, Polygon):
                    flat.append(item)
                else:
                    flat.extend(list(item))
            return json.loads(MultiPolygon(flat, srid=4326).geojson)
        return None

    if geom_family == "LineString":
        if isinstance(geom, (LineString, MultiLineString)):
            return json.loads(geom.geojson)
        if isinstance(geom, GeometryCollection):
            lines = [
                g
                for g in geom
                if isinstance(g, (LineString, MultiLineString)) and not g.empty
            ]
            if not lines:
                return None
            flat_lines: list[LineString] = []
            for item in lines:
                if isinstance(item, LineString):
                    flat_lines.append(item)
                else:
                    flat_lines.extend(list(item))
            return json.loads(MultiLineString(flat_lines, srid=4326).geojson)
        return None

    if geom_family == "Point":
        if isinstance(geom, (Point, MultiPoint)):
            return json.loads(geom.geojson)
        if isinstance(geom, GeometryCollection):
            pts = [g for g in geom if isinstance(g, (Point, MultiPoint)) and not g.empty]
            if not pts:
                return None
            first = pts[0]
            if isinstance(first, MultiPoint):
                first = first[0]
            return json.loads(first.geojson)
        return None

    return json.loads(geom.geojson)


def _detect_geom_family(raw_geom: dict[str, Any] | None) -> str | None:
    if not isinstance(raw_geom, dict):
        return None
    gtype = raw_geom.get("type")
    if gtype in ("Polygon", "MultiPolygon"):
        return "Polygon"
    if gtype in ("LineString", "MultiLineString"):
        return "LineString"
    if gtype in ("Point", "MultiPoint"):
        return "Point"
    if gtype == "GeometryCollection":
        for family in ("Polygon", "LineString", "Point"):
            if _extract_geometry_for_family(raw_geom, family) is not None:
                return family
    return None


def _remap_properties(
    props: dict[str, Any], field_map: dict[str, str] | None
) -> dict[str, Any]:
    if not field_map:
        return props
    remapped: dict[str, Any] = {}
    for src_key, dst_key in field_map.items():
        val = props.get(src_key)
        if isinstance(val, (list, dict)):
            val = json.dumps(val, ensure_ascii=False)
        elif isinstance(val, str) and len(val) > 250:
            # Giới hạn chuỗi DBF (254 bytes UTF-8) để tránh lỗi/cảnh báo GDAL
            val = val.encode("utf-8")[:245].decode("utf-8", errors="ignore") + "..."
        remapped[dst_key] = val
    return remapped


def _run_ogr2ogr(args: list[str]) -> None:
    try:
        subprocess.run(
            ["ogr2ogr", *args],
            check=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
    except FileNotFoundError as exc:
        raise RuntimeError("Không tìm thấy công cụ ogr2ogr trong môi trường chạy.") from exc
    except subprocess.CalledProcessError as exc:
        err_msg = (exc.stderr or exc.stdout or str(exc)).strip()
        raise RuntimeError(f"Lỗi chuyển đổi dữ liệu GIS bằng ogr2ogr: {err_msg}") from exc


def _convert_layers_to_geojson_bytes(
    layers: list[dict[str, Any]], include_layer_tag: bool
) -> bytes:
    features: list[dict[str, Any]] = []
    for layer in layers:
        for feat in layer["features"]:
            props = dict(feat["properties"])
            if include_layer_tag:
                props = {"layer": layer["name"], "layer_label": layer["label"], **props}
            features.append(
                {
                    "type": "Feature",
                    "properties": props,
                    "geometry": feat["geometry"],
                }
            )
    collection = {"type": "FeatureCollection", "features": features}
    return json.dumps(collection, ensure_ascii=False, indent=2).encode("utf-8")


def _convert_layers_to_shapefile_zip(layers: list[dict[str, Any]]) -> bytes:
    """Chuyển từng lớp GeoJSON sang ESRI Shapefile (UTF-8) và nén thành một file .zip."""
    non_empty = [layer for layer in layers if layer["features"]]
    if not non_empty:
        raise ValidationError({"detail": "Không có dữ liệu để xuất."})

    with tempfile.TemporaryDirectory() as tmpdir:
        shp_dir = os.path.join(tmpdir, "shapefiles")
        os.makedirs(shp_dir, exist_ok=True)

        for idx, layer in enumerate(non_empty):
            layer_name = _sanitize_filename_part(layer["name"])
            field_map = layer.get("shp_field_map")
            remapped_features = [
                {
                    "type": "Feature",
                    "properties": _remap_properties(feat["properties"], field_map),
                    "geometry": feat["geometry"],
                }
                for feat in layer["features"]
            ]
            gj_path = os.path.join(tmpdir, f"{idx}_{layer_name}.geojson")
            with open(gj_path, "w", encoding="utf-8") as fh:
                json.dump(
                    {"type": "FeatureCollection", "features": remapped_features},
                    fh,
                    ensure_ascii=False,
                )

            shp_path = os.path.join(shp_dir, f"{layer_name}.shp")
            nlt = "POINT" if layer["geom_family"] == "Point" else "PROMOTE_TO_MULTI"
            _run_ogr2ogr(
                [
                    "-f",
                    "ESRI Shapefile",
                    "-lco",
                    "ENCODING=UTF-8",
                    "-nlt",
                    nlt,
                    shp_path,
                    gj_path,
                ]
            )
            cpg_path = os.path.join(shp_dir, f"{layer_name}.cpg")
            if not os.path.exists(cpg_path):
                with open(cpg_path, "w", encoding="utf-8") as cpg_fh:
                    cpg_fh.write("UTF-8")

        zip_buf = io.BytesIO()
        with zipfile.ZipFile(zip_buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for fname in sorted(os.listdir(shp_dir)):
                fpath = os.path.join(shp_dir, fname)
                if os.path.isfile(fpath):
                    zf.write(fpath, arcname=fname)
        return zip_buf.getvalue()


def _convert_layers_to_kml_bytes(
    layers: list[dict[str, Any]], document_name: str
) -> bytes:
    """Chuyển từng lớp GeoJSON sang KML và gộp thành một tài liệu KML 2.2 nhiều Folder."""
    non_empty = [layer for layer in layers if layer["features"]]
    if not non_empty:
        raise ValidationError({"detail": "Không có dữ liệu để xuất."})

    with tempfile.TemporaryDirectory() as tmpdir:
        root_kml = ET.Element(f"{{{KML_NS}}}kml")
        doc_el = ET.SubElement(root_kml, f"{{{KML_NS}}}Document", id="root_doc")
        name_el = ET.SubElement(doc_el, f"{{{KML_NS}}}name")
        name_el.text = document_name

        for idx, layer in enumerate(non_empty):
            layer_name = _sanitize_filename_part(layer["name"])
            gj_path = os.path.join(tmpdir, f"{idx}_{layer_name}.geojson")
            kml_path = os.path.join(tmpdir, f"{idx}_{layer_name}.kml")
            with open(gj_path, "w", encoding="utf-8") as fh:
                json.dump(
                    {"type": "FeatureCollection", "features": layer["features"]},
                    fh,
                    ensure_ascii=False,
                )
            _run_ogr2ogr(
                [
                    "-f",
                    "KML",
                    "-nln",
                    layer_name,
                    kml_path,
                    gj_path,
                ]
            )

            parsed = ET.parse(kml_path).getroot()
            src_doc = parsed.find(f"{{{KML_NS}}}Document")
            if src_doc is None:
                continue

            for schema_el in src_doc.findall(f"{{{KML_NS}}}Schema"):
                doc_el.append(schema_el)

            folders = src_doc.findall(f"{{{KML_NS}}}Folder")
            if folders:
                for folder_el in folders:
                    folder_name_el = folder_el.find(f"{{{KML_NS}}}name")
                    if folder_name_el is not None:
                        folder_name_el.text = layer["label"]
                    doc_el.append(folder_el)
            else:
                folder_el = ET.SubElement(doc_el, f"{{{KML_NS}}}Folder")
                f_name = ET.SubElement(folder_el, f"{{{KML_NS}}}name")
                f_name.text = layer["label"]
                for placemark in src_doc.findall(f"{{{KML_NS}}}Placemark"):
                    folder_el.append(placemark)

        xml_bytes = ET.tostring(root_kml, encoding="utf-8", xml_declaration=True)
        return xml_bytes


def _export_spatial_layers(
    layers: list[dict[str, Any]],
    fmt: str,
    document_name: str,
    include_layer_tag_in_geojson: bool = False,
) -> bytes:
    if fmt == "geojson":
        return _convert_layers_to_geojson_bytes(
            layers, include_layer_tag=include_layer_tag_in_geojson
        )
    if fmt == "shapefile":
        return _convert_layers_to_shapefile_zip(layers)
    if fmt == "kml":
        return _convert_layers_to_kml_bytes(layers, document_name=document_name)
    raise ValueError(f"Unsupported spatial format: {fmt}")


def _communes_text_from_list(communes: list[dict[str, Any]]) -> str:
    names = [
        c.get("commune_name") or c.get("commune_code") or ""
        for c in communes
        if c.get("commune_name") or c.get("commune_code")
    ]
    return ", ".join(names)


def export_search_results(
    payload: dict[str, Any] | None,
    *,
    include_hidden_events: bool = False,
) -> tuple[bytes, str, str]:
    """Xuất kết quả tra cứu / danh sách vùng ngập theo UC007 (giữ nguyên toàn bộ bộ lọc)."""
    if payload is None:
        payload = {}
    if not isinstance(payload, dict):
        raise ValidationError({"detail": "Dữ liệu yêu cầu xuất phải là đối tượng JSON."})

    fmt = _normalize_export_format(payload.get("format"))
    target = str(payload.get("target") or "zones").strip().lower()
    if target not in VALID_SEARCH_TARGETS:
        raise ValidationError(
            {
                "target": (
                    "Loại dữ liệu xuất không hợp lệ. Chỉ hỗ trợ: "
                    "zones, events, admin_units."
                )
            }
        )

    # Luồng 1b: Bảng thống kê không có dữ liệu không gian -> chỉ cho phép CSV
    if target in TABULAR_SEARCH_TARGETS and fmt != "csv":
        raise ValidationError(
            {
                "format": (
                    "Bảng thống kê không có dữ liệu không gian, "
                    "chỉ cho phép chọn định dạng CSV."
                )
            }
        )

    collected = collect_flood_zone_search_data(
        payload,
        include_hidden_events=include_hidden_events,
    )
    all_matched_zones: list[FloodZone] = collected["all_matched_zones"]
    communes_by_zone: dict[int, list[dict]] = collected["communes_by_zone"]
    events_summary: list[dict[str, Any]] = collected["events_summary"]
    admin_units_summary: list[dict[str, Any]] = collected["admin_units_summary"]

    timestamp = timezone.localtime(timezone.now()).strftime("%Y%m%d_%H%M%S")
    ext = FORMAT_META[fmt]["ext"]
    content_type = FORMAT_META[fmt]["content_type"]

    if target == "events":
        if not events_summary:
            raise ValidationError({"detail": "Không có dữ liệu để xuất."})
        headers = [
            "Mã đợt lũ",
            "Tên đợt lũ",
            "Loại sự kiện",
            "Số vùng khớp",
            "Tổng diện tích khớp (ha)",
            "Độ sâu tối đa khớp (cm)",
            "Thời gian bắt đầu",
            "Thời gian kết thúc",
        ]
        rows = [
            [
                ev["code"],
                ev["name"],
                EVENT_TYPE_LABELS.get(ev["event_type"], ev["event_type"] or ""),
                ev["matched_zone_count"],
                ev["matched_total_area_ha"],
                ev["matched_max_depth_cm"],
                _format_dt_display(ev["started_at"]),
                _format_dt_display(ev["ended_at"]) if ev["ended_at"] else "Đang diễn ra",
            ]
            for ev in events_summary
        ]
        return (
            _write_csv_bytes(headers, rows),
            content_type,
            f"flood_events_summary_{timestamp}.{ext}",
        )

    if target == "admin_units":
        if not admin_units_summary:
            raise ValidationError({"detail": "Không có dữ liệu để xuất."})
        headers = [
            "Mã ĐVHC",
            "Xã / Phường",
            "Tỉnh / Thành phố",
            "Số vùng ngập khớp",
            "Tổng diện tích vùng khớp (ha)",
            "Độ sâu tối đa khớp (cm)",
        ]
        rows = [
            [
                unit["commune_code"] or f"#{unit['id']}",
                unit["commune_name"] or "",
                unit["province_name"] or "",
                unit["matched_zone_count"],
                unit["matched_total_area_ha"],
                unit["matched_max_depth_cm"],
            ]
            for unit in admin_units_summary
        ]
        return (
            _write_csv_bytes(headers, rows),
            content_type,
            f"flood_admin_units_summary_{timestamp}.{ext}",
        )

    # target == "zones"
    if not all_matched_zones:
        raise ValidationError({"detail": "Không có dữ liệu để xuất."})

    if fmt == "csv":
        headers = [
            "Mã vùng",
            "Đợt lũ",
            "Mã đợt lũ",
            "Các xã/phường bị ngập",
            "Diện tích (ha)",
            "Độ sâu tối đa (cm)",
            "Độ sâu trung bình (cm)",
            "Mức ngập",
            "Loại ranh giới",
            "Thời gian bắt đầu",
            "Thời gian kết thúc",
            "Trạng thái",
            "Ghi chú",
        ]
        rows = []
        for zone in all_matched_zones:
            ev = zone.flood_event
            communes_str = _communes_text_from_list(communes_by_zone.get(zone.id, []))
            rows.append(
                [
                    zone.code,
                    ev.name if ev else "Vùng lũ độc lập",
                    ev.code if ev else "",
                    communes_str,
                    float(zone.area_ha),
                    zone.max_depth_cm,
                    zone.avg_depth_cm if zone.avg_depth_cm is not None else "",
                    SEVERITY_LABELS.get(zone.severity_level, zone.severity_level),
                    BOUNDARY_TYPE_LABELS.get(zone.boundary_type, zone.boundary_type),
                    _format_dt_display(zone.started_at),
                    _format_dt_display(zone.ended_at) if zone.ended_at else "Đang ngập",
                    "Đang ngập" if zone.ended_at is None else "Đã rút",
                    zone.note or "",
                ]
            )
        return (
            _write_csv_bytes(headers, rows),
            content_type,
            f"flood_zones_{timestamp}.{ext}",
        )

    features: list[dict[str, Any]] = []
    for zone in all_matched_zones:
        geom = _extract_geometry_for_family(zone.geom, "Polygon")
        if geom is None:
            continue
        ev = zone.flood_event
        communes_str = _communes_text_from_list(communes_by_zone.get(zone.id, []))
        features.append(
            {
                "type": "Feature",
                "geometry": geom,
                "properties": {
                    "id": zone.id,
                    "name": zone.code,
                    "code": zone.code,
                    "flood_event_id": ev.id if ev else None,
                    "flood_event_code": ev.code if ev else "",
                    "flood_event_name": ev.name if ev else "Vùng lũ độc lập",
                    "communes": communes_str,
                    "area_ha": float(zone.area_ha),
                    "max_depth_cm": zone.max_depth_cm,
                    "avg_depth_cm": zone.avg_depth_cm,
                    "severity_level": zone.severity_level,
                    "severity_label": SEVERITY_LABELS.get(
                        zone.severity_level, zone.severity_level
                    ),
                    "boundary_type": zone.boundary_type,
                    "started_at": _format_dt_iso(zone.started_at),
                    "ended_at": _format_dt_iso(zone.ended_at),
                    "is_active": zone.ended_at is None,
                    "status_label": "Đang ngập" if zone.ended_at is None else "Đã rút",
                    "note": zone.note or "",
                },
            }
        )

    if not features:
        raise ValidationError({"detail": "Không có dữ liệu để xuất."})

    layers = [
        {
            "name": "flood_zones",
            "label": "Danh sách vùng ngập",
            "geom_family": "Polygon",
            "features": features,
            "shp_field_map": {
                "id": "zone_id",
                "code": "code",
                "flood_event_id": "event_id",
                "flood_event_code": "ev_code",
                "flood_event_name": "ev_name",
                "communes": "communes",
                "area_ha": "area_ha",
                "max_depth_cm": "max_depth",
                "avg_depth_cm": "avg_depth",
                "severity_level": "severity",
                "severity_label": "sev_label",
                "boundary_type": "b_type",
                "started_at": "started_at",
                "ended_at": "ended_at",
                "is_active": "is_active",
                "status_label": "status",
                "note": "note",
            },
        }
    ]
    data_bytes = _export_spatial_layers(
        layers,
        fmt=fmt,
        document_name="Kết quả tra cứu vùng ngập",
        include_layer_tag_in_geojson=False,
    )
    return data_bytes, content_type, f"flood_zones_{timestamp}.{ext}"


def _build_zone_feature(
    zone: FloodZone, communes: list[dict[str, Any]]
) -> dict[str, Any] | None:
    geom = _extract_geometry_for_family(zone.geom, "Polygon")
    if geom is None:
        return None
    ev = zone.flood_event
    return {
        "type": "Feature",
        "geometry": geom,
        "properties": {
            "id": zone.id,
            "name": zone.code,
            "code": zone.code,
            "flood_event_id": ev.id if ev else None,
            "flood_event_code": ev.code if ev else "",
            "flood_event_name": ev.name if ev else "Vùng lũ độc lập",
            "communes": _communes_text_from_list(communes),
            "area_ha": float(zone.area_ha),
            "max_depth_cm": zone.max_depth_cm,
            "avg_depth_cm": zone.avg_depth_cm,
            "severity_level": zone.severity_level,
            "severity_label": SEVERITY_LABELS.get(zone.severity_level, zone.severity_level),
            "boundary_type": zone.boundary_type,
            "boundary_label": BOUNDARY_TYPE_LABELS.get(
                zone.boundary_type, zone.boundary_type
            ),
            "data_source": zone.data_source or "",
            "data_source_label": DATA_SOURCE_LABELS.get(
                zone.data_source or "", zone.data_source or ""
            ),
            "started_at": _format_dt_iso(zone.started_at),
            "ended_at": _format_dt_iso(zone.ended_at),
            "is_active": zone.ended_at is None,
            "status_label": "Đang ngập" if zone.ended_at is None else "Đã rút",
            "created_by": zone.created_by.username if zone.created_by else "",
            "note": zone.note or "",
        },
    }


def _build_detail_spatial_layers(
    zone: FloodZone,
    communes: list[dict[str, Any]],
    impact: dict[str, Any] | None,
    scope: str,
    buffer_m: float,
) -> list[dict[str, Any]]:
    layers: list[dict[str, Any]] = []

    if scope in ("all", "zone"):
        zone_feat = _build_zone_feature(zone, communes)
        if zone_feat is not None:
            layers.append(
                {
                    "name": "flood_zone",
                    "label": f"Vùng ngập {zone.code}",
                    "geom_family": "Polygon",
                    "features": [zone_feat],
                    "shp_field_map": {
                        "id": "zone_id",
                        "code": "code",
                        "flood_event_code": "ev_code",
                        "flood_event_name": "ev_name",
                        "communes": "communes",
                        "area_ha": "area_ha",
                        "max_depth_cm": "max_depth",
                        "avg_depth_cm": "avg_depth",
                        "severity_level": "severity",
                        "boundary_type": "b_type",
                        "data_source": "source",
                        "started_at": "started_at",
                        "ended_at": "ended_at",
                        "is_active": "is_active",
                        "created_by": "created_by",
                        "note": "note",
                    },
                }
            )

    if impact is None:
        return layers

    if scope in ("all", "admin_units"):
        admin_features: list[dict[str, Any]] = []
        for unit in impact.get("affected_admin_units") or []:
            geom = _extract_geometry_for_family(
                unit.get("flooded_part_geojson"), "Polygon"
            )
            if geom is None:
                continue
            admin_features.append(
                {
                    "type": "Feature",
                    "geometry": geom,
                    "properties": {
                        "id": unit.get("id"),
                        "name": unit.get("commune_name") or unit.get("commune_code") or "",
                        "province_code": unit.get("province_code") or "",
                        "province_name": unit.get("province_name") or "",
                        "commune_code": unit.get("commune_code") or "",
                        "commune_name": unit.get("commune_name") or "",
                        "population": unit.get("population") or "",
                        "commune_area_ha": unit.get("commune_area_ha"),
                        "flooded_area_m2": unit.get("flooded_area_m2"),
                        "flooded_area_ha": unit.get("flooded_area_ha"),
                        "flooded_ratio_pct": unit.get("flooded_ratio_pct"),
                    },
                }
            )
        if admin_features:
            layers.append(
                {
                    "name": "affected_admin_units",
                    "label": "Đơn vị hành chính bị ngập",
                    "geom_family": "Polygon",
                    "features": admin_features,
                    "shp_field_map": {
                        "id": "admin_id",
                        "province_code": "prov_code",
                        "province_name": "prov_name",
                        "commune_code": "comm_code",
                        "commune_name": "comm_name",
                        "population": "population",
                        "commune_area_ha": "comm_ha",
                        "flooded_area_m2": "flood_m2",
                        "flooded_area_ha": "flood_ha",
                        "flooded_ratio_pct": "ratio_pct",
                    },
                }
            )

    if scope in ("all", "roads"):
        road_features: list[dict[str, Any]] = []
        for road in impact.get("affected_roads") or []:
            geom = _extract_geometry_for_family(
                road.get("flooded_segment_geojson"), "LineString"
            )
            if geom is None:
                continue
            road_features.append(
                {
                    "type": "Feature",
                    "geometry": geom,
                    "properties": {
                        "id": road.get("id") or "",
                        "name": road.get("name") or road.get("fclass") or "Đường",
                        "code": road.get("code"),
                        "fclass": road.get("fclass") or "",
                        "bridge": road.get("bridge") or "",
                        "tunnel": road.get("tunnel") or "",
                        "layer": road.get("layer"),
                        "is_elevated_warning": bool(road.get("is_elevated_warning")),
                        "oneway": road.get("oneway") or "",
                        "maxspeed": road.get("maxspeed"),
                        "flooded_length_m": road.get("flooded_length_m"),
                    },
                }
            )
        if road_features:
            layers.append(
                {
                    "name": "affected_roads",
                    "label": "Đường giao thông bị ngập",
                    "geom_family": "LineString",
                    "features": road_features,
                    "shp_field_map": {
                        "id": "osm_id",
                        "name": "name",
                        "code": "code",
                        "fclass": "fclass",
                        "bridge": "bridge",
                        "tunnel": "tunnel",
                        "layer": "layer",
                        "is_elevated_warning": "elev_warn",
                        "oneway": "oneway",
                        "maxspeed": "maxspeed",
                        "flooded_length_m": "flood_len",
                    },
                }
            )

    if scope in ("all", "buildings"):
        building_features: list[dict[str, Any]] = []
        for bld in impact.get("affected_buildings") or []:
            geom = _extract_geometry_for_family(
                bld.get("flooded_part_geojson"), "Polygon"
            )
            if geom is None:
                continue
            building_features.append(
                {
                    "type": "Feature",
                    "geometry": geom,
                    "properties": {
                        "id": bld.get("id") or "",
                        "name": bld.get("name") or bld.get("fclass") or "Công trình",
                        "code": bld.get("code"),
                        "fclass": bld.get("fclass") or "",
                        "type": bld.get("type") or "",
                        "flooded_area_m2": bld.get("flooded_area_m2"),
                    },
                }
            )
        if building_features:
            layers.append(
                {
                    "name": "affected_buildings",
                    "label": "Công trình bị ngập",
                    "geom_family": "Polygon",
                    "features": building_features,
                    "shp_field_map": {
                        "id": "osm_id",
                        "name": "name",
                        "code": "code",
                        "fclass": "fclass",
                        "type": "b_type",
                        "flooded_area_m2": "flood_m2",
                    },
                }
            )

    if scope in ("all", "pois"):
        poi_points: list[dict[str, Any]] = []
        poi_polys: list[dict[str, Any]] = []
        for poi in impact.get("affected_pois") or []:
            raw_geom = poi.get("geom_geojson")
            family = _detect_geom_family(raw_geom)
            if family is None:
                continue
            norm_geom = _extract_geometry_for_family(raw_geom, family)
            if norm_geom is None:
                continue
            feat = {
                "type": "Feature",
                "geometry": norm_geom,
                "properties": {
                    "id": poi.get("id") or "",
                    "name": poi.get("name") or poi.get("fclass") or "POI",
                    "code": poi.get("code"),
                    "fclass": poi.get("fclass") or "",
                    "source": poi.get("source") or "",
                },
            }
            if family == "Point":
                poi_points.append(feat)
            elif family == "Polygon":
                poi_polys.append(feat)

        poi_field_map = {
            "id": "osm_id",
            "name": "name",
            "code": "code",
            "fclass": "fclass",
            "source": "source",
        }
        if poi_points:
            layers.append(
                {
                    "name": "affected_pois_points",
                    "label": "Địa điểm (POI điểm) bị ngập",
                    "geom_family": "Point",
                    "features": poi_points,
                    "shp_field_map": poi_field_map,
                }
            )
        if poi_polys:
            layers.append(
                {
                    "name": "affected_pois_polygons",
                    "label": "Địa điểm (POI vùng) bị ngập",
                    "geom_family": "Polygon",
                    "features": poi_polys,
                    "shp_field_map": poi_field_map,
                }
            )

    if scope in ("all", "nearby") and buffer_m > 0:
        nearby_buildings = impact.get("nearby_buildings") or []
        nearby_pois = impact.get("nearby_pois") or []
        has_nearby_items = bool(nearby_buildings or nearby_pois)

        # Với scope="nearby", chỉ xuất khi thực sự có đối tượng lân cận (luồng 1c)
        if scope == "all" or has_nearby_items:
            buf_geom = _extract_geometry_for_family(
                impact.get("buffer_geojson"), "Polygon"
            )
            if buf_geom is not None:
                layers.append(
                    {
                        "name": "nearby_buffer",
                        "label": f"Vùng lân cận ({buffer_m:g} m)",
                        "geom_family": "Polygon",
                        "features": [
                            {
                                "type": "Feature",
                                "geometry": buf_geom,
                                "properties": {
                                    "zone_code": zone.code,
                                    "name": f"Vùng đệm {buffer_m:g} m",
                                    "buffer_m": buffer_m,
                                },
                            }
                        ],
                        "shp_field_map": {
                            "zone_code": "zone_code",
                            "name": "name",
                            "buffer_m": "buffer_m",
                        },
                    }
                )

            nb_bld_feats: list[dict[str, Any]] = []
            for bld in nearby_buildings:
                geom = _extract_geometry_for_family(bld.get("geom_geojson"), "Polygon")
                if geom is None:
                    continue
                nb_bld_feats.append(
                    {
                        "type": "Feature",
                        "geometry": geom,
                        "properties": {
                            "id": bld.get("id") or "",
                            "name": bld.get("name") or bld.get("fclass") or "Công trình lân cận",
                            "code": bld.get("code"),
                            "fclass": bld.get("fclass") or "",
                            "type": bld.get("type") or "",
                            "distance_m": bld.get("distance_m"),
                        },
                    }
                )
            if nb_bld_feats:
                layers.append(
                    {
                        "name": "nearby_buildings",
                        "label": "Công trình lân cận",
                        "geom_family": "Polygon",
                        "features": nb_bld_feats,
                        "shp_field_map": {
                            "id": "osm_id",
                            "name": "name",
                            "code": "code",
                            "fclass": "fclass",
                            "type": "b_type",
                            "distance_m": "dist_m",
                        },
                    }
                )

            nb_poi_pts: list[dict[str, Any]] = []
            nb_poi_polys: list[dict[str, Any]] = []
            for poi in nearby_pois:
                raw_geom = poi.get("geom_geojson")
                family = _detect_geom_family(raw_geom)
                if family is None:
                    continue
                norm_geom = _extract_geometry_for_family(raw_geom, family)
                if norm_geom is None:
                    continue
                feat = {
                    "type": "Feature",
                    "geometry": norm_geom,
                    "properties": {
                        "id": poi.get("id") or "",
                        "name": poi.get("name") or poi.get("fclass") or "POI lân cận",
                        "code": poi.get("code"),
                        "fclass": poi.get("fclass") or "",
                        "source": poi.get("source") or "",
                        "distance_m": poi.get("distance_m"),
                    },
                }
                if family == "Point":
                    nb_poi_pts.append(feat)
                elif family == "Polygon":
                    nb_poi_polys.append(feat)

            nb_poi_field_map = {
                "id": "osm_id",
                "name": "name",
                "code": "code",
                "fclass": "fclass",
                "source": "source",
                "distance_m": "dist_m",
            }
            if nb_poi_pts:
                layers.append(
                    {
                        "name": "nearby_pois_points",
                        "label": "POI lân cận (điểm)",
                        "geom_family": "Point",
                        "features": nb_poi_pts,
                        "shp_field_map": nb_poi_field_map,
                    }
                )
            if nb_poi_polys:
                layers.append(
                    {
                        "name": "nearby_pois_polygons",
                        "label": "POI lân cận (vùng)",
                        "geom_family": "Polygon",
                        "features": nb_poi_polys,
                        "shp_field_map": nb_poi_field_map,
                    }
                )

    return layers


def _export_detail_csv(
    zone: FloodZone,
    communes: list[dict[str, Any]],
    impact: dict[str, Any] | None,
    scope: str,
    buffer_m: float,
) -> bytes:
    if scope == "zone":
        ev = zone.flood_event
        headers = [
            "Mã vùng lũ",
            "Đợt lũ",
            "Mã đợt lũ",
            "Đơn vị hành chính bị ngập",
            "Loại ranh giới",
            "Diện tích (ha)",
            "Độ sâu tối đa (cm)",
            "Độ sâu trung bình (cm)",
            "Mức ngập",
            "Nguồn dữ liệu",
            "Thời gian bắt đầu",
            "Thời gian kết thúc",
            "Trạng thái",
            "Người tạo",
            "Ghi chú",
        ]
        rows = [
            [
                zone.code,
                ev.name if ev else "Vùng lũ độc lập",
                ev.code if ev else "",
                _communes_text_from_list(communes),
                BOUNDARY_TYPE_LABELS.get(zone.boundary_type, zone.boundary_type),
                float(zone.area_ha),
                zone.max_depth_cm,
                zone.avg_depth_cm if zone.avg_depth_cm is not None else "",
                SEVERITY_LABELS.get(zone.severity_level, zone.severity_level),
                DATA_SOURCE_LABELS.get(zone.data_source or "", zone.data_source or ""),
                _format_dt_display(zone.started_at),
                _format_dt_display(zone.ended_at) if zone.ended_at else "Đang diễn ra",
                "Đang ngập" if zone.ended_at is None else "Đã rút",
                zone.created_by.username if zone.created_by else "",
                zone.note or "",
            ]
        ]
        return _write_csv_bytes(headers, rows)

    assert impact is not None

    if scope == "summary_by_fclass":
        by_fclass = (impact.get("summary") or {}).get("by_fclass") or {}
        rows: list[list[Any]] = []
        for fclass_key, stat in (by_fclass.get("roads") or {}).items():
            rows.append(
                [
                    "Đường giao thông",
                    fclass_key,
                    stat.get("count", 0),
                    stat.get("total_length_m", 0),
                    "",
                ]
            )
        for fclass_key, stat in (by_fclass.get("buildings") or {}).items():
            rows.append(
                [
                    "Công trình",
                    fclass_key,
                    stat.get("count", 0),
                    "",
                    stat.get("total_area_m2", 0),
                ]
            )
        for fclass_key, stat in (by_fclass.get("pois") or {}).items():
            rows.append(
                [
                    "Địa điểm (POI)",
                    fclass_key,
                    stat.get("count", 0),
                    "",
                    "",
                ]
            )
        if not rows:
            raise ValidationError({"detail": "Không có dữ liệu để xuất."})
        headers = [
            "Nhóm hạ tầng",
            "Phân loại (fclass)",
            "Số lượng",
            "Tổng chiều dài ngập (m)",
            "Tổng diện tích ngập (m²)",
        ]
        return _write_csv_bytes(headers, rows)

    if scope == "admin_units":
        units = impact.get("affected_admin_units") or []
        if not units:
            raise ValidationError({"detail": "Không có dữ liệu để xuất."})
        headers = [
            "Mã ĐVHC",
            "Xã / Phường",
            "Tỉnh / Thành phố",
            "Dân số",
            "Diện tích ĐVHC (ha)",
            "Diện tích ngập (m²)",
            "Diện tích ngập (ha)",
            "Tỷ lệ ngập (%)",
        ]
        rows = [
            [
                u.get("commune_code") or f"#{u.get('id')}",
                u.get("commune_name") or "",
                u.get("province_name") or "",
                u.get("population") or "",
                u.get("commune_area_ha"),
                u.get("flooded_area_m2"),
                u.get("flooded_area_ha"),
                u.get("flooded_ratio_pct"),
            ]
            for u in units
        ]
        return _write_csv_bytes(headers, rows)

    if scope == "roads":
        roads = impact.get("affected_roads") or []
        if not roads:
            raise ValidationError({"detail": "Không có dữ liệu để xuất."})
        headers = [
            "OSM ID",
            "Tên đường",
            "Phân loại (fclass)",
            "Chiều dài ngập (m)",
            "Tầng (layer)",
            "Cảnh báo đường trên cao",
            "Tốc độ tối đa (km/h)",
            "Một chiều",
            "Cầu",
            "Hầm",
        ]
        rows = [
            [
                r.get("id") or "",
                r.get("name") or "",
                r.get("fclass") or "",
                r.get("flooded_length_m"),
                r.get("layer") if r.get("layer") is not None else "",
                bool(r.get("is_elevated_warning")),
                r.get("maxspeed") if r.get("maxspeed") is not None else "",
                r.get("oneway") or "",
                r.get("bridge") or "",
                r.get("tunnel") or "",
            ]
            for r in roads
        ]
        return _write_csv_bytes(headers, rows)

    if scope == "buildings":
        buildings = impact.get("affected_buildings") or []
        if not buildings:
            raise ValidationError({"detail": "Không có dữ liệu để xuất."})
        headers = [
            "OSM ID",
            "Tên công trình",
            "Phân loại (fclass)",
            "Loại chi tiết (type)",
            "Diện tích ngập (m²)",
        ]
        rows = [
            [
                b.get("id") or "",
                b.get("name") or "",
                b.get("fclass") or "",
                b.get("type") or "",
                b.get("flooded_area_m2"),
            ]
            for b in buildings
        ]
        return _write_csv_bytes(headers, rows)

    if scope == "pois":
        pois = impact.get("affected_pois") or []
        if not pois:
            raise ValidationError({"detail": "Không có dữ liệu để xuất."})
        headers = [
            "OSM ID",
            "Tên địa điểm",
            "Phân loại (fclass)",
            "Nguồn hình học",
        ]
        rows = [
            [
                p.get("id") or "",
                p.get("name") or "",
                p.get("fclass") or "",
                "Điểm (poins)" if p.get("source") == "poins" else "Vùng (poins_a)",
            ]
            for p in pois
        ]
        return _write_csv_bytes(headers, rows)

    if scope == "nearby":
        nb_buildings = impact.get("nearby_buildings") or []
        nb_pois = impact.get("nearby_pois") or []
        if not nb_buildings and not nb_pois:
            raise ValidationError({"detail": "Không có dữ liệu để xuất."})
        headers = [
            "Nhóm đối tượng",
            "OSM ID",
            "Tên đối tượng",
            "Phân loại (fclass)",
            "Loại / Nguồn",
            "Khoảng cách tới vùng ngập (m)",
        ]
        rows = []
        for b in nb_buildings:
            rows.append(
                [
                    "Công trình lân cận",
                    b.get("id") or "",
                    b.get("name") or "",
                    b.get("fclass") or "",
                    b.get("type") or "",
                    b.get("distance_m"),
                ]
            )
        for p in nb_pois:
            rows.append(
                [
                    "Địa điểm (POI) lân cận",
                    p.get("id") or "",
                    p.get("name") or "",
                    p.get("fclass") or "",
                    p.get("source") or "",
                    p.get("distance_m"),
                ]
            )
        return _write_csv_bytes(headers, rows)

    # scope == "all": bảng tổng hợp hợp nhất gồm vùng ngập + tất cả đối tượng tác động
    ev = zone.flood_event
    headers = [
        "Nhóm dữ liệu",
        "Mã / OSM ID",
        "Tên đối tượng",
        "Phân loại",
        "Chiều dài (m)",
        "Diện tích (m²)",
        "Diện tích (ha)",
        "Tỷ lệ ngập (%)",
        "Khoảng cách lân cận (m)",
        "Thông tin chi tiết",
    ]
    rows: list[list[Any]] = [
        [
            "Vùng ngập",
            zone.code,
            ev.name if ev else "Vùng lũ độc lập",
            SEVERITY_LABELS.get(zone.severity_level, zone.severity_level),
            "",
            "",
            float(zone.area_ha),
            "",
            "",
            (
                f"Độ sâu max {zone.max_depth_cm} cm | "
                f"{'Đang ngập' if zone.ended_at is None else 'Đã rút'} | "
                f"Bắt đầu: {_format_dt_display(zone.started_at)}"
            ),
        ]
    ]
    for u in impact.get("affected_admin_units") or []:
        rows.append(
            [
                "Đơn vị hành chính bị ngập",
                u.get("commune_code") or f"#{u.get('id')}",
                u.get("commune_name") or "",
                u.get("province_name") or "",
                "",
                u.get("flooded_area_m2"),
                u.get("flooded_area_ha"),
                u.get("flooded_ratio_pct"),
                "",
                f"Diện tích ĐVHC: {u.get('commune_area_ha')} ha",
            ]
        )
    for r in impact.get("affected_roads") or []:
        warn = " | Cảnh báo đường trên cao (layer > 0)" if r.get("is_elevated_warning") else ""
        rows.append(
            [
                "Đường giao thông bị ngập",
                r.get("id") or "",
                r.get("name") or "",
                r.get("fclass") or "",
                r.get("flooded_length_m"),
                "",
                "",
                "",
                "",
                f"Layer: {r.get('layer') if r.get('layer') is not None else 0}{warn}",
            ]
        )
    for b in impact.get("affected_buildings") or []:
        rows.append(
            [
                "Công trình bị ngập",
                b.get("id") or "",
                b.get("name") or "",
                b.get("fclass") or "",
                "",
                b.get("flooded_area_m2"),
                "",
                "",
                "",
                f"Type: {b.get('type') or ''}".strip(),
            ]
        )
    for p in impact.get("affected_pois") or []:
        rows.append(
            [
                "Địa điểm (POI) bị ngập",
                p.get("id") or "",
                p.get("name") or "",
                p.get("fclass") or "",
                "",
                "",
                "",
                "",
                "",
                f"Nguồn: {p.get('source') or ''}",
            ]
        )
    if buffer_m > 0:
        for b in impact.get("nearby_buildings") or []:
            rows.append(
                [
                    "Công trình lân cận",
                    b.get("id") or "",
                    b.get("name") or "",
                    b.get("fclass") or "",
                    "",
                    "",
                    "",
                    "",
                    b.get("distance_m"),
                    f"Trong vùng đệm {buffer_m:g} m",
                ]
            )
        for p in impact.get("nearby_pois") or []:
            rows.append(
                [
                    "Địa điểm (POI) lân cận",
                    p.get("id") or "",
                    p.get("name") or "",
                    p.get("fclass") or "",
                    "",
                    "",
                    "",
                    "",
                    p.get("distance_m"),
                    f"Trong vùng đệm {buffer_m:g} m ({p.get('source') or ''})",
                ]
            )

    return _write_csv_bytes(headers, rows)


def export_flood_zone_detail(
    zone: FloodZone, payload: dict[str, Any] | None
) -> tuple[bytes, str, str]:
    """Xuất thông tin chi tiết và tác động của 1 vùng ngập theo UC007."""
    if payload is None:
        payload = {}
    if not isinstance(payload, dict):
        raise ValidationError({"detail": "Dữ liệu yêu cầu xuất phải là đối tượng JSON."})

    fmt = _normalize_export_format(payload.get("format"))
    scope = str(payload.get("scope") or "all").strip().lower()
    if scope not in VALID_DETAIL_SCOPES:
        raise ValidationError(
            {
                "scope": (
                    "Phạm vi dữ liệu xuất không hợp lệ. Hỗ trợ: "
                    "all, zone, admin_units, roads, buildings, pois, nearby, summary_by_fclass."
                )
            }
        )

    if scope == "summary_by_fclass" and fmt != "csv":
        raise ValidationError(
            {
                "format": (
                    "Bảng thống kê theo loại hình không có dữ liệu không gian, "
                    "chỉ cho phép chọn định dạng CSV."
                )
            }
        )

    buffer_m = (
        parse_optional_float(
            payload.get("buffer_m"),
            "buffer_m",
            default=0.0,
            min_value=0.0,
            max_value=MAX_BUFFER_M,
            max_error_message="Khoảng lân cận tối đa là 5000 m.",
        )
        or 0.0
    )

    communes_by_zone, _ = _fetch_zone_commune_relations([zone.id])
    communes = communes_by_zone.get(zone.id, [])

    impact: dict[str, Any] | None = None
    if scope != "zone":
        include_geom = fmt != "csv" and scope != "summary_by_fclass"
        impact = get_flood_zone_spatial_impact(
            zone,
            include_geom=include_geom,
            limit=None,
            offset=0,
            buffer_m=buffer_m,
        )

    timestamp = timezone.localtime(timezone.now()).strftime("%Y%m%d_%H%M%S")
    ext = FORMAT_META[fmt]["ext"]
    content_type = FORMAT_META[fmt]["content_type"]
    safe_code = _sanitize_filename_part(zone.code)
    filename = f"flood_zone_{safe_code}_{scope}_{timestamp}.{ext}"

    if fmt == "csv":
        csv_bytes = _export_detail_csv(
            zone=zone,
            communes=communes,
            impact=impact,
            scope=scope,
            buffer_m=buffer_m,
        )
        return csv_bytes, content_type, filename

    layers = _build_detail_spatial_layers(
        zone=zone,
        communes=communes,
        impact=impact,
        scope=scope,
        buffer_m=buffer_m,
    )
    if not any(layer["features"] for layer in layers):
        raise ValidationError({"detail": "Không có dữ liệu để xuất."})

    data_bytes = _export_spatial_layers(
        layers,
        fmt=fmt,
        document_name=f"Chi tiết vùng ngập {zone.code}",
        include_layer_tag_in_geojson=(scope in ("all", "nearby", "pois")),
    )
    return data_bytes, content_type, filename


def export_flood_report_csv(
    report_payload: dict[str, Any],
    *,
    finalized_meta: dict[str, Any] | None = None,
) -> tuple[bytes, str, str]:
    """Xuất bảng thống kê báo cáo thiệt hại (FR-07 / UC008 -> UC007) sang CSV UTF-8 BOM."""
    if not report_payload.get("has_data", True):
        raise ValidationError({"detail": "Không có dữ liệu ngập trong kỳ đã chọn để xuất."})

    report_type = str(report_payload.get("report_type") or "").upper()
    rows_data = report_payload.get("rows") or []
    summary = report_payload.get("summary") or {}
    params_display = report_payload.get("parameters_display") or {}

    meta_headers = ["Thông tin báo cáo", "Giá trị"]
    meta_rows: list[list[Any]] = [
        [
            "Loại báo cáo",
            params_display.get("report_type_label") or report_type,
        ],
        [
            "Đợt ngập",
            params_display.get("flood_event_label") or "Tất cả trong khoảng thời gian",
        ],
        [
            "Từ ngày",
            _format_dt_display(params_display.get("date_from")) or "—",
        ],
        [
            "Đến ngày",
            _format_dt_display(params_display.get("date_to")) or "—",
        ],
        [
            "Cấp hành chính",
            params_display.get("admin_level_label") or "—",
        ],
        [
            "Phạm vi đơn vị",
            params_display.get("scope_summary") or "—",
        ],
    ]
    if params_display.get("repeated_min_events") is not None:
        meta_rows.append(
            ["Số đợt lặp lại tối thiểu (N)", params_display.get("repeated_min_events")]
        )
    if finalized_meta:
        meta_rows.extend(
            [
                ["Mã phiên bản chốt", finalized_meta.get("code") or ""],
                ["Phiên bản", f"v{finalized_meta.get('version_number') or 1}"],
                ["Người chốt", finalized_meta.get("finalized_by_username") or ""],
                ["Thời điểm chốt", _format_dt_display(finalized_meta.get("finalized_at"))],
            ]
        )

    csv_rows: list[list[Any]] = [meta_headers, *meta_rows, []]

    if report_type == "BY_ADMIN_UNIT":
        headers = [
            "Mã đơn vị",
            "Đơn vị hành chính",
            "Tỉnh/Thành phố",
            "Số xã trực thuộc",
            "Diện tích đơn vị (ha)",
            "Số vùng ngập",
            "Tổng diện tích ngập (ha)",
            "Tỷ lệ bị ngập (%)",
            "Độ sâu lớn nhất (cm)",
            "Tổng giờ ngập",
            "Số vùng Nhẹ",
            "Số vùng Trung bình",
            "Số vùng Nặng",
            "Số vùng Rất nặng",
        ]
        csv_rows.append(headers)
        for r in rows_data:
            sev = r.get("severity_counts") or {}
            csv_rows.append(
                [
                    r.get("unit_code") or "",
                    r.get("unit_name") or "",
                    r.get("province_name") or "",
                    r.get("commune_count") or 1,
                    r.get("unit_area_ha"),
                    r.get("zone_count"),
                    r.get("flooded_area_ha"),
                    r.get("flooded_ratio_pct"),
                    r.get("max_depth_cm"),
                    r.get("total_flood_hours"),
                    sev.get("LIGHT", 0),
                    sev.get("MODERATE", 0),
                    sev.get("SEVERE", 0),
                    sev.get("EXTREME", 0),
                ]
            )
        sum_sev = summary.get("severity_counts") or {}
        csv_rows.append(
            [
                "TONG_HOP",
                "Tổng hợp (đã gộp trùng)",
                "",
                summary.get("total_admin_units", len(rows_data)),
                summary.get("scope_area_ha", ""),
                summary.get("total_zones", ""),
                summary.get("total_flooded_area_ha", ""),
                summary.get("flooded_ratio_pct", ""),
                summary.get("max_depth_cm", ""),
                summary.get("total_flood_hours", ""),
                sum_sev.get("LIGHT", 0),
                sum_sev.get("MODERATE", 0),
                sum_sev.get("SEVERE", 0),
                sum_sev.get("EXTREME", 0),
            ]
        )
    elif report_type == "BY_FLOOD_EVENT":
        headers = [
            "Mã đợt ngập",
            "Tên đợt ngập",
            "Loại đợt",
            "Bắt đầu",
            "Kết thúc",
            "Số vùng ngập",
            "Độ sâu lớn nhất (cm)",
            "Tổng diện tích ngập (ha)",
            "Số xã bị ảnh hưởng",
            "Số đoạn đường ngập",
            "Chiều dài đường ngập (km)",
            "Số công trình bị ngập",
            "Số địa điểm POI bị ngập",
        ]
        csv_rows.append(headers)
        for r in rows_data:
            csv_rows.append(
                [
                    r.get("event_code") or "",
                    r.get("event_name") or "",
                    EVENT_TYPE_LABELS.get(r.get("event_type") or "", r.get("event_type") or "—"),
                    _format_dt_display(r.get("started_at")) or "—",
                    _format_dt_display(r.get("ended_at")) or "Đang diễn ra",
                    r.get("zone_count"),
                    r.get("max_depth_cm"),
                    r.get("total_area_ha"),
                    r.get("affected_communes_count"),
                    r.get("affected_roads_count"),
                    r.get("flooded_roads_km"),
                    r.get("affected_buildings_count"),
                    r.get("affected_pois_count"),
                ]
            )
        csv_rows.append(
            [
                "TONG_HOP",
                "Tổng hợp toàn kỳ (đã gộp trùng)",
                "",
                "",
                "",
                summary.get("total_zones", ""),
                summary.get("max_depth_cm", ""),
                summary.get("total_area_ha", ""),
                summary.get("affected_communes_count", ""),
                summary.get("affected_roads_count", ""),
                summary.get("flooded_roads_km", ""),
                summary.get("affected_buildings_count", ""),
                summary.get("affected_pois_count", ""),
            ]
        )
    elif report_type == "REPEATED_FLOOD":
        headers = [
            "Mã đơn vị",
            "Đơn vị hành chính",
            "Tỉnh/Thành phố",
            "Diện tích đơn vị (ha)",
            "Diện tích ngập lặp lại (ha)",
            "Tỷ lệ lặp lại (%)",
            "Số đợt chồng lớn nhất",
        ]
        csv_rows.append(headers)
        for r in rows_data:
            csv_rows.append(
                [
                    r.get("unit_code") or "",
                    r.get("unit_name") or "",
                    r.get("province_name") or "",
                    r.get("unit_area_ha"),
                    r.get("repeated_area_ha"),
                    r.get("repeated_ratio_pct"),
                    r.get("max_overlap_events"),
                ]
            )
        csv_rows.append(
            [
                "TONG_HOP",
                f"Tổng hợp (từ {summary.get('min_events', '')} đợt trở lên)",
                "",
                "",
                summary.get("total_repeated_area_ha", 0),
                "",
                summary.get("max_overlap_events", 0),
            ]
        )
    else:
        headers = [
            "Tháng",
            "Nhãn tháng",
            "Số vùng ngập",
            "Số đợt ngập",
            "Độ sâu lớn nhất (cm)",
            "Diện tích ngập đã gộp (ha)",
        ]
        csv_rows.append(headers)
        for r in rows_data:
            csv_rows.append(
                [
                    r.get("month") or "",
                    r.get("month_label") or "",
                    r.get("zone_count"),
                    r.get("event_count"),
                    r.get("max_depth_cm"),
                    r.get("flooded_area_ha"),
                ]
            )
        csv_rows.append(
            [
                "TONG_HOP",
                "Tổng hợp toàn kỳ (đã gộp trùng)",
                summary.get("total_zones", ""),
                "",
                "",
                summary.get("total_union_area_ha", ""),
            ]
        )

    peak_overview = report_payload.get("peak_overview")
    if isinstance(peak_overview, dict) and peak_overview.get("rows"):
        csv_rows.extend(
            [
                [],
                ["TỔNG QUAN VÙNG NGẬP: ĐỈNH LŨ VÀ HIỆN TẠI", ""],
                [
                    "Tổng diện tích Đỉnh lũ (đã gộp, ha)",
                    peak_overview.get("peak_total_area_ha", 0),
                ],
                [
                    "Tổng diện tích Hiện tại (đã gộp, ha)",
                    peak_overview.get("current_total_area_ha", 0),
                ],
                [
                    "Chênh lệch diện tích (ha)",
                    peak_overview.get("area_change_ha", 0),
                ],
                [
                    "Độ sâu max Đỉnh lũ / Hiện tại (cm)",
                    f"{peak_overview.get('peak_max_depth_cm', 0)} / {peak_overview.get('current_max_depth_cm', 0)}",
                ],
                [],
                [
                    "Mã vùng ngập",
                    "Đợt ngập",
                    "Mốc Đỉnh lũ",
                    "Thời điểm Đỉnh lũ",
                    "DT Đỉnh lũ (ha)",
                    "Độ sâu max Đỉnh lũ (cm)",
                    "DT Hiện tại (ha)",
                    "Độ sâu max Hiện tại (cm)",
                    "Thay đổi DT (ha)",
                    "Thay đổi (%)",
                    "Trạng thái",
                ],
            ]
        )
        for pr in peak_overview.get("rows") or []:
            csv_rows.append(
                [
                    pr.get("code") or "",
                    pr.get("flood_event_name") or "",
                    pr.get("peak_label") or "",
                    _format_dt_display(pr.get("peak_recorded_at")) or "—",
                    pr.get("peak_area_ha"),
                    pr.get("peak_max_depth_cm"),
                    pr.get("current_area_ha"),
                    pr.get("current_max_depth_cm"),
                    pr.get("area_change_ha"),
                    pr.get("area_change_pct"),
                    "Đang ngập" if pr.get("is_active") else "Đã rút",
                ]
            )

    csv_bytes = write_csv_bytes(csv_rows[0], csv_rows[1:])
    timestamp = timezone.localtime(timezone.now()).strftime("%Y%m%d_%H%M%S")
    if finalized_meta and finalized_meta.get("code"):
        safe_code = _sanitize_filename_part(str(finalized_meta["code"]))
        filename = f"report_{safe_code}_v{finalized_meta.get('version_number', 1)}_{timestamp}.csv"
    else:
        filename = f"flood_report_{report_type.lower()}_{timestamp}.csv"
    return csv_bytes, FORMAT_META["csv"]["content_type"], filename

