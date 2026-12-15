from __future__ import annotations

from contextlib import contextmanager
import csv
from dataclasses import dataclass
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from typing import Any
import uuid
import zipfile

from django.contrib.gis.geos import GEOSException, GEOSGeometry
from django.db import connection, transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from basemap.models import AdministrativeBoundary, BaseLayerDataset, BaseLayerImportLog
from core.utils import parse_optional_int
from flood.audit import record_audit_log
from flood.models import AuditLog
from flood.services.zone_impact_service import bump_basemap_cache_version
from users.models import User, UserAdministrativeUnit
from .dataset_service import (
    ensure_base_layer_datasets_initialized,
    recompute_dataset_stats,
    serialize_dataset_summary,
)
from .registry import BasemapLayerSpec, ColumnSpec, get_basemap_spec

MAX_UPLOAD_BYTES = 100 * 1024 * 1024  # 100 MB
MAX_UNZIPPED_BYTES = 250 * 1024 * 1024  # 250 MB
MAX_ZIP_MEMBERS = 50
ALLOWED_IMPORT_MODES = {
    BaseLayerImportLog.ImportMode.REPLACE,
    BaseLayerImportLog.ImportMode.APPEND,
}
SHP_COMPANION_EXTENSIONS = {".shp", ".shx", ".dbf", ".prj", ".cpg", ".qpj"}
GEOJSON_TYPES = {
    "FeatureCollection",
    "Feature",
    "Point",
    "MultiPoint",
    "LineString",
    "MultiLineString",
    "Polygon",
    "MultiPolygon",
    "GeometryCollection",
}
_SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]+")
_NUMERIC_INT_RE = re.compile(r"^-?\d+$")
_NUMERIC_FLOAT_RE = re.compile(r"^-?\d+(?:\.\d+)?$")


@dataclass
class PreparedSpatialSource:
    file_format: str
    source_path: str
    display_name: str
    total_size_bytes: int
    open_options: tuple[str, ...]
    env_overrides: dict[str, str]
    warnings: list[str]
    has_explicit_crs: bool


def _sanitize_basename(raw_name: str, fallback: str = "upload") -> str:
    name = Path(raw_name or fallback).name
    cleaned = _SAFE_FILENAME_RE.sub("_", name).strip("._")
    return cleaned or fallback


def _normalize_uploaded_files(uploaded_files: list[Any]) -> list[Any]:
    files = [f for f in uploaded_files if f is not None]
    if not files:
        raise ValidationError({"files": "Vui lòng chọn ít nhất một tệp dữ liệu để tải lên."})
    total_size = sum(int(getattr(f, "size", 0) or 0) for f in files)
    if total_size <= 0:
        raise ValidationError({"files": "Tệp tải lên rỗng."})
    if total_size > MAX_UPLOAD_BYTES:
        raise ValidationError(
            {"files": "Tổng dung lượng tệp tải lên không được vượt quá 100 MB."}
        )
    return files


def _read_sample_bytes(uploaded_file: Any, length: int = 8192) -> bytes:
    pos = uploaded_file.tell() if hasattr(uploaded_file, "tell") else 0
    chunk = uploaded_file.read(length)
    uploaded_file.seek(pos)
    return chunk


def _write_uploaded_file(uploaded_file: Any, target_path: Path) -> None:
    uploaded_file.seek(0)
    with open(target_path, "wb") as out:
        for chunk in uploaded_file.chunks() if hasattr(uploaded_file, "chunks") else [uploaded_file.read()]:
            out.write(chunk)
    uploaded_file.seek(0)


def _decode_text_bytes(raw: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-8", "cp1258", "latin-1"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    raise ValidationError({"files": "Không thể giải mã nội dung văn bản của tệp CSV/GeoJSON/KML."})


def _looks_like_geojson(raw_bytes: bytes) -> bool:
    stripped = raw_bytes.lstrip()
    if not (stripped.startswith(b"{") or stripped.startswith(b"[")):
        return False
    try:
        parsed = json.loads(_decode_text_bytes(raw_bytes))
    except Exception:
        return False
    return isinstance(parsed, dict) and parsed.get("type") in GEOJSON_TYPES


def _looks_like_kml(sample: bytes) -> bool:
    lowered = sample.lstrip().lower()
    return b"<kml" in lowered or (
        lowered.startswith(b"<?xml") and b"opengis.net/kml" in lowered
    )


def _looks_like_shp_binary(sample: bytes) -> bool:
    # Shapefile header magic: big-endian 9994 (0x0000270A)
    return len(sample) >= 4 and sample[:4] == b"\x00\x00'\n"


def _prepare_zip_source(uploaded_file: Any, work_dir: Path) -> PreparedSpatialSource:
    zip_path = work_dir / _sanitize_basename(getattr(uploaded_file, "name", "archive.zip"), "archive.zip")
    _write_uploaded_file(uploaded_file, zip_path)
    extract_dir = work_dir / "extracted"
    extract_dir.mkdir(parents=True, exist_ok=True)

    try:
        with zipfile.ZipFile(zip_path, "r") as zf:
            members = [m for m in zf.infolist() if not m.is_dir()]
            if len(members) > MAX_ZIP_MEMBERS:
                raise ValidationError({"files": "Tệp ZIP chứa quá nhiều tệp con (tối đa 50)."})

            total_uncompressed = 0
            for member in members:
                if member.filename.startswith("__MACOSX/") or "/." in member.filename:
                    continue
                norm_parts = Path(member.filename).parts
                if Path(member.filename).is_absolute() or ".." in norm_parts:
                    raise ValidationError({"files": "Tệp ZIP chứa đường dẫn không hợp lệ."})
                total_uncompressed += int(member.file_size or 0)
                if total_uncompressed > MAX_UNZIPPED_BYTES:
                    raise ValidationError({"files": "Dung lượng giải nén ZIP vượt quá giới hạn 250 MB."})

                target = (extract_dir / Path(member.filename).name).resolve()
                if not str(target).startswith(str(extract_dir.resolve())):
                    raise ValidationError({"files": "Đường dẫn giải nén ZIP không hợp lệ."})
                with zf.open(member, "r") as src, open(target, "wb") as dst:
                    dst.write(src.read())
    except zipfile.BadZipFile as exc:
        raise ValidationError({"files": "Tệp ZIP không hợp lệ hoặc bị hỏng."}) from exc

    extracted_files = list(extract_dir.iterdir())
    shp_files = sorted(p for p in extracted_files if p.suffix.lower() == ".shp")
    if shp_files:
        if len(shp_files) > 1:
            raise ValidationError(
                {"files": "Tệp ZIP chứa nhiều hơn 1 tệp .shp. Vui lòng đóng gói mỗi lớp 1 bộ Shapefile."}
            )
        shp_path = shp_files[0]
        stem = shp_path.stem.lower()
        siblings = {p.suffix.lower() for p in extracted_files if p.stem.lower() == stem}
        warnings: list[str] = []
        env_overrides: dict[str, str] = {}
        if ".dbf" not in siblings:
            warnings.append("Bộ Shapefile trong ZIP thiếu tệp .dbf: các trường thuộc tính sẽ để trống.")
        if ".shx" not in siblings:
            env_overrides["SHAPE_RESTORE_SHX"] = "YES"
            warnings.append("Bộ Shapefile thiếu tệp .shx: hệ thống tự khôi phục chỉ mục hình học.")
        if ".prj" not in siblings:
            warnings.append("Bộ Shapefile thiếu tệp .prj: cần kiểm tra/chọn hệ tọa độ nguồn phù hợp (mặc định EPSG:4326).")

        return PreparedSpatialSource(
            file_format="SHP_ZIP",
            source_path=str(shp_path),
            display_name=getattr(uploaded_file, "name", shp_path.name),
            total_size_bytes=int(getattr(uploaded_file, "size", 0) or 0),
            open_options=(),
            env_overrides=env_overrides,
            warnings=warnings,
            has_explicit_crs=".prj" in siblings,
        )

    other_candidates = [
        p for p in extracted_files if p.suffix.lower() in {".geojson", ".json", ".kml", ".csv"}
    ]
    if len(other_candidates) == 1:
        candidate = other_candidates[0]
        raw = candidate.read_bytes()
        if candidate.suffix.lower() in {".geojson", ".json"} and _looks_like_geojson(raw):
            return PreparedSpatialSource(
                file_format="GEOJSON",
                source_path=str(candidate),
                display_name=getattr(uploaded_file, "name", candidate.name),
                total_size_bytes=int(getattr(uploaded_file, "size", 0) or 0),
                open_options=(),
                env_overrides={},
                warnings=[],
                has_explicit_crs=True,
            )
        if candidate.suffix.lower() == ".kml" and _looks_like_kml(raw[:8192]):
            return PreparedSpatialSource(
                file_format="KML",
                source_path=str(candidate),
                display_name=getattr(uploaded_file, "name", candidate.name),
                total_size_bytes=int(getattr(uploaded_file, "size", 0) or 0),
                open_options=(),
                env_overrides={},
                warnings=[],
                has_explicit_crs=True,
            )

    raise ValidationError(
        {"files": "Không tìm thấy tệp Shapefile (.shp) hợp lệ bên trong tệp ZIP."}
    )


def _prepare_shapefile_files(
    uploaded_files: list[Any],
    work_dir: Path,
) -> PreparedSpatialSource:
    saved_paths: list[Path] = []
    total_size = 0
    for f in uploaded_files:
        safe_name = _sanitize_basename(getattr(f, "name", "layer.shp"), "layer.shp")
        ext = Path(safe_name).suffix.lower()
        if ext not in SHP_COMPANION_EXTENSIONS:
            raise ValidationError(
                {
                    "files": (
                        f"Tệp '{safe_name}' không thuộc bộ Shapefile hợp lệ "
                        "(.shp, .shx, .dbf, .prj, .cpg)."
                    )
                }
            )
        dest = work_dir / safe_name
        _write_uploaded_file(f, dest)
        saved_paths.append(dest)
        total_size += int(getattr(f, "size", 0) or 0)

    shp_files = [p for p in saved_paths if p.suffix.lower() == ".shp"]
    if len(shp_files) != 1:
        raise ValidationError(
            {"files": "Vui lòng chọn đúng 1 tệp .shp (có thể kèm .shx, .dbf, .prj, .cpg cùng tên)."}
        )

    shp_path = shp_files[0]
    if not _looks_like_shp_binary(shp_path.read_bytes()[:16]):
        raise ValidationError({"files": f"Nội dung tệp '{shp_path.name}' không đúng chuẩn nhị phân Shapefile."})

    # Chuẩn hóa tên file thành phần cùng stem với file .shp nếu người dùng chọn lẻ bị đổi tên prefix
    stem = shp_path.stem
    present_exts = {".shp"}
    for p in saved_paths:
        if p == shp_path:
            continue
        ext = p.suffix.lower()
        present_exts.add(ext)
        if p.stem != stem:
            renamed = work_dir / f"{stem}{ext}"
            p.rename(renamed)

    warnings: list[str] = []
    env_overrides: dict[str, str] = {}
    is_single = len(saved_paths) == 1
    if ".dbf" not in present_exts:
        warnings.append(
            "Thiếu tệp .dbf: hệ thống chỉ đọc được hình học, toàn bộ cột thuộc tính (tên, mã, loại...) sẽ để trống."
        )
    if ".shx" not in present_exts:
        env_overrides["SHAPE_RESTORE_SHX"] = "YES"
        warnings.append("Thiếu tệp .shx: hệ thống tự khôi phục chỉ mục hình học từ .shp.")
    if ".prj" not in present_exts:
        warnings.append(
            "Thiếu tệp .prj: không xác định được hệ tọa độ gốc, mặc định dùng EPSG:4326 trừ khi bạn chọn lại."
        )

    return PreparedSpatialSource(
        file_format="SHP_SINGLE" if is_single else "SHP_MULTI",
        source_path=str(shp_path),
        display_name=", ".join(p.name for p in saved_paths),
        total_size_bytes=total_size,
        open_options=(),
        env_overrides=env_overrides,
        warnings=warnings,
        has_explicit_crs=".prj" in present_exts,
    )


def _prepare_csv_source(
    uploaded_file: Any,
    spec: BasemapLayerSpec,
    work_dir: Path,
) -> PreparedSpatialSource:
    raw_bytes = uploaded_file.read()
    uploaded_file.seek(0)
    text = _decode_text_bytes(raw_bytes)
    if not text.strip():
        raise ValidationError({"files": "Tệp CSV rỗng."})

    sample = text[:4096]
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",;\t")
        delimiter = dialect.delimiter
    except csv.Error:
        delimiter = ","

    reader = csv.DictReader(io.StringIO(text), delimiter=delimiter)
    if not reader.fieldnames:
        raise ValidationError({"files": "Tệp CSV không có dòng tiêu đề cột."})

    normalized_headers = {h.strip().lower(): h for h in reader.fieldnames if h and h.strip()}
    wkt_col = next(
        (
            orig
            for low, orig in normalized_headers.items()
            if low in {"wkt", "geom", "geometry", "the_geom", "geom_wkt"}
        ),
        None,
    )
    geojson_col = next(
        (orig for low, orig in normalized_headers.items() if low in {"geojson", "geom_geojson"}),
        None,
    )
    x_col = next(
        (orig for low, orig in normalized_headers.items() if low in {"lon", "lng", "long", "longitude", "x"}),
        None,
    )
    y_col = next(
        (orig for low, orig in normalized_headers.items() if low in {"lat", "latitude", "y"}),
        None,
    )

    if not wkt_col and not geojson_col and not (x_col and y_col):
        raise ValidationError(
            {
                "files": (
                    "Tệp CSV phải chứa cột hình học (wkt/geom/geojson) hoặc cặp cột tọa độ điểm (lat/lon)."
                )
            }
        )

    if not wkt_col and not geojson_col and (x_col and y_col) and spec.geom_family != "POINT":
        raise ValidationError(
            {
                "files": (
                    f"Bộ dữ liệu '{spec.name}' yêu cầu hình học dạng {spec.geometry_type}. "
                    "File CSV chỉ có cột tọa độ lat/lon chỉ dùng được cho dữ liệu Điểm (POI); "
                    "với Đường hoặc Đa giác vui lòng cung cấp cột WKT hoặc GeoJSON."
                )
            }
        )

    out_csv_path = work_dir / "normalized.csv"
    warnings: list[str] = []

    if geojson_col and not wkt_col:
        # Chuyển cột GeoJSON sang WKT để ogrinfo/ogr2ogr đọc đồng nhất mọi hình học
        fieldnames = [h for h in reader.fieldnames if h != geojson_col] + ["wkt"]
        rows_written = 0
        with open(out_csv_path, "w", encoding="utf-8", newline="") as out_f:
            writer = csv.DictWriter(out_f, fieldnames=fieldnames)
            writer.writeheader()
            for row in reader:
                raw_gj = (row.pop(geojson_col, "") or "").strip()
                wkt_val = ""
                if raw_gj:
                    try:
                        wkt_val = GEOSGeometry(raw_gj).wkt
                    except GEOSException:
                        wkt_val = ""
                row["wkt"] = wkt_val
                writer.writerow(row)
                rows_written += 1
        if rows_written == 0:
            raise ValidationError({"files": "Tệp CSV không có dòng dữ liệu nào."})
    else:
        # Ghi lại bằng UTF-8 dấu phẩy chuẩn để GDAL đọc ổn định
        with open(out_csv_path, "w", encoding="utf-8", newline="") as out_f:
            writer = csv.DictWriter(out_f, fieldnames=reader.fieldnames)
            writer.writeheader()
            rows_written = 0
            for row in reader:
                writer.writerow(row)
                rows_written += 1
        if rows_written == 0:
            raise ValidationError({"files": "Tệp CSV không có dòng dữ liệu nào."})

    warnings.append("Tệp CSV không mang thông tin hệ tọa độ (.prj): mặc định EPSG:4326 trừ khi bạn chọn lại.")
    return PreparedSpatialSource(
        file_format="CSV",
        source_path=str(out_csv_path),
        display_name=getattr(uploaded_file, "name", "data.csv"),
        total_size_bytes=int(getattr(uploaded_file, "size", 0) or 0),
        open_options=(
            "X_POSSIBLE_NAMES=lon*,lng*,long*,x*",
            "Y_POSSIBLE_NAMES=lat*,y*",
            "GEOM_POSSIBLE_NAMES=wkt*,geom*,the_geom*,geometry*",
            "KEEP_GEOM_COLUMNS=NO",
        ),
        env_overrides={},
        warnings=warnings,
        has_explicit_crs=False,
    )


@contextmanager
def _prepare_spatial_source(uploaded_files: list[Any], spec: BasemapLayerSpec):
    files = _normalize_uploaded_files(uploaded_files)
    with tempfile.TemporaryDirectory(prefix="basemap_import_") as tmp_dir:
        work_dir = Path(tmp_dir)
        exts = [Path(getattr(f, "name", "") or "").suffix.lower() for f in files]

        if len(files) == 1:
            single = files[0]
            sample = _read_sample_bytes(single, 8192)
            ext = exts[0]

            if sample.startswith((b"PK\x03\x04", b"PK\x05\x06")) or ext == ".zip":
                yield _prepare_zip_source(single, work_dir)
                return

            if ext == ".shp" or _looks_like_shp_binary(sample):
                yield _prepare_shapefile_files([single], work_dir)
                return

            if _looks_like_kml(sample) or ext == ".kml":
                if not _looks_like_kml(sample):
                    raise ValidationError({"files": "Nội dung tệp không phải KML hợp lệ."})
                kml_path = work_dir / _sanitize_basename(getattr(single, "name", "data.kml"), "data.kml")
                _write_uploaded_file(single, kml_path)
                yield PreparedSpatialSource(
                    file_format="KML",
                    source_path=str(kml_path),
                    display_name=getattr(single, "name", kml_path.name),
                    total_size_bytes=int(getattr(single, "size", 0) or 0),
                    open_options=(),
                    env_overrides={},
                    warnings=[],
                    has_explicit_crs=True,
                )
                return

            if ext in {".geojson", ".json"} or sample.lstrip().startswith((b"{", b"[")):
                raw_all = single.read()
                single.seek(0)
                if not _looks_like_geojson(raw_all):
                    raise ValidationError({"files": "Nội dung tệp không phải GeoJSON hợp lệ."})
                gj_path = work_dir / _sanitize_basename(getattr(single, "name", "data.geojson"), "data.geojson")
                _write_uploaded_file(single, gj_path)
                yield PreparedSpatialSource(
                    file_format="GEOJSON",
                    source_path=str(gj_path),
                    display_name=getattr(single, "name", gj_path.name),
                    total_size_bytes=int(getattr(single, "size", 0) or 0),
                    open_options=(),
                    env_overrides={},
                    warnings=[],
                    has_explicit_crs=True,
                )
                return

            if ext == ".csv" or b"," in sample or b";" in sample:
                yield _prepare_csv_source(single, spec, work_dir)
                return

            raise ValidationError(
                {
                    "files": (
                        "Không nhận dạng được định dạng tệp. Chỉ hỗ trợ Shapefile (.zip hoặc bộ .shp/.shx/.dbf), "
                        "KML (.kml), GeoJSON (.geojson/.json) và CSV (.csv)."
                    )
                }
            )

        # Nhiều tệp: chỉ chấp nhận bộ thành phần Shapefile
        if any(ext in SHP_COMPANION_EXTENSIONS for ext in exts):
            yield _prepare_shapefile_files(files, work_dir)
            return

        raise ValidationError(
            {
                "files": (
                    "Upload nhiều tệp cùng lúc chỉ hỗ trợ bộ thành phần Shapefile "
                    "(.shp, .shx, .dbf, .prj, .cpg)."
                )
            }
        )


def _build_oo_args(open_options: tuple[str, ...]) -> list[str]:
    args: list[str] = []
    for opt in open_options:
        args.extend(["-oo", opt])
    return args


def _run_ogrinfo(source: PreparedSpatialSource) -> dict[str, Any]:
    cmd = ["ogrinfo", "-json", "-so", *_build_oo_args(source.open_options), source.source_path]
    env = os.environ.copy()
    env.update(source.env_overrides)
    proc = subprocess.run(cmd, capture_output=True, text=True, env=env, timeout=60)
    if proc.returncode != 0:
        detail = (proc.stderr or proc.stdout or "").strip()
        raise ValidationError(
            {"files": f"Không thể đọc tệp dữ liệu không gian ({detail or 'lỗi GDAL'})."}
        )
    try:
        return json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise ValidationError({"files": "Không thể phân tích metadata từ tệp GIS."}) from exc


def _extract_crs_info(layer_info: dict[str, Any]) -> tuple[str | None, int | None]:
    geom_fields = layer_info.get("geometryFields") or []
    if not geom_fields:
        return None, None
    cs = geom_fields[0].get("coordinateSystem")
    if not isinstance(cs, dict):
        return None, None
    projjson = cs.get("projjson") or {}
    crs_name = projjson.get("name") or None
    id_obj = projjson.get("id") or {}
    srid = None
    if id_obj.get("authority") == "EPSG" and id_obj.get("code") is not None:
        try:
            srid = int(id_obj["code"])
        except (TypeError, ValueError):
            srid = None
    return crs_name, srid


def _check_geometry_compatibility(
    spec: BasemapLayerSpec,
    source_geom_types: list[str],
) -> None:
    cleaned = [g.upper() for g in source_geom_types if g]
    if not cleaned:
        raise ValidationError({"files": "Tệp tải lên không có trường hình học."})
    # Cho phép 'UNKNOWN', 'GEOMETRY', 'GEOMETRYCOLLECTION' đi tiếp để lọc từng feature
    generic = {"UNKNOWN", "UNKNOWN (ANY)", "GEOMETRY", "GEOMETRYCOLLECTION", "NONE"}
    if any(g in generic for g in cleaned):
        return

    if spec.geom_family == "POLYGON":
        if not any("POLYGON" in g for g in cleaned):
            raise ValidationError(
                {
                    "files": (
                        f"Hình học trong tệp ({', '.join(source_geom_types)}) không tương thích với "
                        f"bộ dữ liệu '{spec.name}' (yêu cầu Polygon/MultiPolygon)."
                    )
                }
            )
    elif spec.geom_family == "LINE":
        if not any("LINE" in g for g in cleaned):
            raise ValidationError(
                {
                    "files": (
                        f"Hình học trong tệp ({', '.join(source_geom_types)}) không tương thích với "
                        f"bộ dữ liệu '{spec.name}' (yêu cầu LineString/MultiLineString)."
                    )
                }
            )
    elif spec.geom_family == "POINT":
        if not any("POINT" in g for g in cleaned):
            raise ValidationError(
                {
                    "files": (
                        f"Hình học trong tệp ({', '.join(source_geom_types)}) không tương thích với "
                        f"bộ dữ liệu '{spec.name}' (yêu cầu Point)."
                    )
                }
            )


def _suggest_column_mapping(
    spec: BasemapLayerSpec,
    source_field_names: list[str],
) -> dict[str, str | None]:
    lower_to_actual: dict[str, str] = {}
    for name in source_field_names:
        low = name.strip().lower()
        if low and low not in lower_to_actual:
            lower_to_actual[low] = name

    used_sources: set[str] = set()
    mapping: dict[str, str | None] = {}

    # Vòng 1: khớp chính xác tên cột
    for col in spec.columns:
        match = lower_to_actual.get(col.name.lower())
        if match and match not in used_sources:
            mapping[col.name] = match
            used_sources.add(match)
        else:
            mapping[col.name] = None

    # Vòng 2: khớp theo alias
    for col in spec.columns:
        if mapping[col.name] is not None:
            continue
        for alias in col.aliases:
            match = lower_to_actual.get(alias.lower())
            if match and match not in used_sources:
                mapping[col.name] = match
                used_sources.add(match)
                break

    return mapping


def _run_ogr2ogr_geojsonseq(
    source: PreparedSpatialSource,
    *,
    layer_name: str,
    out_path: Path,
    source_srid: int | None,
    limit: int | None = None,
) -> None:
    cmd = [
        "ogr2ogr",
        "-f",
        "GeoJSONSeq",
        "-t_srs",
        "EPSG:4326",
        "-dim",
        "XY",
        "-makevalid",
        *_build_oo_args(source.open_options),
    ]
    if source_srid is not None and (not source.has_explicit_crs or source_srid != 4326):
        cmd.extend(["-s_srs", f"EPSG:{source_srid}"])
    if limit is not None:
        cmd.extend(["-limit", str(limit)])
    cmd.extend([str(out_path), source.source_path, layer_name])

    env = os.environ.copy()
    env.update(source.env_overrides)
    proc = subprocess.run(cmd, capture_output=True, text=True, env=env, timeout=180)
    if proc.returncode != 0:
        detail = (proc.stderr or proc.stdout or "").strip()
        raise ValidationError(
            {"files": f"Không thể chuẩn hóa hình học từ tệp tải lên ({detail or 'lỗi ogr2ogr'})."}
        )


def _compute_admin_boundary_impact(
    source: PreparedSpatialSource,
    *,
    layer_name: str,
    source_srid: int | None,
    commune_code_field: str | None,
    import_mode: str,
) -> dict[str, Any] | None:
    if import_mode != BaseLayerImportLog.ImportMode.REPLACE:
        return None

    total_assignments = UserAdministrativeUnit.objects.count()
    commune_assignments = list(
        UserAdministrativeUnit.objects.filter(
            scope_level=UserAdministrativeUnit.ScopeLevel.COMMUNE
        ).values("id", "commune_gid", "commune_code", "commune_name")
    )
    province_assignments = list(
        UserAdministrativeUnit.objects.filter(
            scope_level=UserAdministrativeUnit.ScopeLevel.PROVINCE
        ).values("id", "province_code", "province_name")
    )

    incoming_commune_codes: set[str] = set()
    if commune_code_field:
        with tempfile.TemporaryDirectory(prefix="bm_adm_chk_") as tmp:
            out_path = Path(tmp) / "adm.geojsonl"
            _run_ogr2ogr_geojsonseq(
                source,
                layer_name=layer_name,
                out_path=out_path,
                source_srid=source_srid,
            )
            with open(out_path, "r", encoding="utf-8") as f:
                for line in f:
                    stripped = line.strip()
                    if not stripped:
                        continue
                    feat = json.loads(stripped)
                    props = feat.get("properties") or {}
                    val = props.get(commune_code_field)
                    if val is not None and str(val).strip():
                        incoming_commune_codes.add(str(val).strip())

    matched_communes = sum(
        1
        for item in commune_assignments
        if item.get("commune_code") and str(item["commune_code"]).strip() in incoming_commune_codes
    )
    unmatched_communes = len(commune_assignments) - matched_communes
    return {
        "total_officer_assignments": total_assignments,
        "commune_assignments": len(commune_assignments),
        "province_assignments": len(province_assignments),
        "matched_commune_assignments": matched_communes,
        "unmatched_commune_assignments": unmatched_communes,
        "note": (
            "Dữ liệu lịch sử giữa vùng ngập và cán bộ (vùng ngập đã tạo, nhật ký, thông báo, "
            "phân công đơn vị hành chính) sẽ luôn được giữ nguyên."
        ),
    }


def inspect_basemap_upload(
    *,
    layer_key: str,
    uploaded_files: list[Any],
    source_srid_raw: Any = None,
    import_mode_raw: Any = None,
) -> dict[str, Any]:
    """Tự động nhận diện định dạng tệp, đọc schema/CRS/mẫu dòng và kiểm tra tương thích với dataset đích."""
    spec = get_basemap_spec(layer_key)
    ensure_base_layer_datasets_initialized()
    dataset = BaseLayerDataset.objects.get(layer_key=layer_key)

    source_srid = parse_optional_int(
        source_srid_raw,
        "source_srid",
        min_value=1000,
        max_value=999999,
        label="Mã EPSG nguồn",
    )
    import_mode = (
        str(import_mode_raw or BaseLayerImportLog.ImportMode.REPLACE).strip().upper()
    )
    if import_mode not in ALLOWED_IMPORT_MODES:
        raise ValidationError({"import_mode": "Chế độ cập nhật phải là REPLACE hoặc APPEND."})

    with _prepare_spatial_source(uploaded_files, spec) as source:
        info = _run_ogrinfo(source)
        layers = info.get("layers") or []
        if not layers:
            raise ValidationError({"files": "Tệp dữ liệu không chứa lớp hình học nào."})

        # Chọn lớp đầu tiên có hình học (KML có thể nhiều folder -> chọn lớp có nhiều feature nhất)
        chosen_layer = max(layers, key=lambda lyr: int(lyr.get("featureCount") or 0))
        layer_name = chosen_layer.get("name") or ""
        geom_fields = chosen_layer.get("geometryFields") or []
        geom_types = [str(gf.get("type") or "") for gf in geom_fields]
        _check_geometry_compatibility(spec, geom_types)

        crs_name, detected_srid = _extract_crs_info(chosen_layer)
        effective_srid = source_srid or detected_srid or 4326
        source_fields = [
            {
                "name": fld.get("name"),
                "type": fld.get("type") or "String",
            }
            for fld in (chosen_layer.get("fields") or [])
            if fld.get("name")
        ]
        source_field_names = [f["name"] for f in source_fields]
        suggested_mapping = _suggest_column_mapping(spec, source_field_names)

        # Lấy tối đa 5 dòng mẫu sau khi chuẩn hóa về EPSG:4326
        sample_rows: list[dict[str, Any]] = []
        with tempfile.TemporaryDirectory(prefix="basemap_sample_") as sample_dir:
            sample_path = Path(sample_dir) / "sample.geojsonl"
            _run_ogr2ogr_geojsonseq(
                source,
                layer_name=layer_name,
                out_path=sample_path,
                source_srid=effective_srid if not source.has_explicit_crs or source_srid else None,
                limit=5,
            )
            with open(sample_path, "r", encoding="utf-8") as f:
                for line in f:
                    stripped = line.strip()
                    if not stripped:
                        continue
                    feat = json.loads(stripped)
                    props = feat.get("properties") or {}
                    sample_rows.append(props)

        warnings = list(source.warnings)
        if len(layers) > 1:
            warnings.append(
                f"Tệp chứa {len(layers)} lớp dữ liệu; hệ thống đang đọc lớp '{layer_name}'."
            )

        admin_impact = None
        if spec.layer_key == "administrative_boundary":
            admin_impact = _compute_admin_boundary_impact(
                source,
                layer_name=layer_name,
                source_srid=effective_srid if not source.has_explicit_crs or source_srid else None,
                commune_code_field=suggested_mapping.get("commune_code"),
                import_mode=import_mode,
            )

        extent = geom_fields[0].get("extent") if geom_fields else None

        return {
            "layer_key": spec.layer_key,
            "dataset_name": dataset.name,
            "target_geometry_type": spec.geometry_type,
            "detected_format": source.file_format,
            "file_name": source.display_name,
            "file_size_bytes": source.total_size_bytes,
            "source_layer_name": layer_name,
            "source_geometry_types": geom_types,
            "source_feature_count": int(chosen_layer.get("featureCount") or 0),
            "source_crs_name": crs_name,
            "detected_srid": detected_srid,
            "effective_srid": effective_srid,
            "has_explicit_crs": source.has_explicit_crs or detected_srid is not None,
            "extent": extent,
            "source_fields": source_fields,
            "target_columns": [
                {
                    "name": col.name,
                    "label": col.label,
                    "data_type": col.data_type,
                    "max_length": col.max_length,
                }
                for col in spec.columns
            ],
            "suggested_mapping": suggested_mapping,
            "sample_rows": sample_rows,
            "warnings": warnings,
            "admin_impact": admin_impact,
        }


def _validate_column_mapping(
    spec: BasemapLayerSpec,
    raw_mapping: Any,
    source_field_names: set[str],
) -> dict[str, str]:
    if raw_mapping is None or raw_mapping == "":
        return {}
    if isinstance(raw_mapping, str):
        try:
            raw_mapping = json.loads(raw_mapping)
        except json.JSONDecodeError as exc:
            raise ValidationError({"column_mapping": "Định dạng JSON của column_mapping không hợp lệ."}) from exc
    if not isinstance(raw_mapping, dict):
        raise ValidationError({"column_mapping": "column_mapping phải là đối tượng JSON."})

    valid_target_cols = {col.name for col in spec.columns}
    cleaned: dict[str, str] = {}
    for target_col, source_col in raw_mapping.items():
        if target_col not in valid_target_cols:
            raise ValidationError(
                {"column_mapping": f"Cột đích '{target_col}' không thuộc bảng {spec.db_table}."}
            )
        if source_col is None or str(source_col).strip() == "":
            continue
        source_name = str(source_col).strip()
        if source_name not in source_field_names:
            raise ValidationError(
                {"column_mapping": f"Cột nguồn '{source_name}' không tồn tại trong tệp tải lên."}
            )
        cleaned[target_col] = source_name
    return cleaned


def _build_stage_geom_sql(spec: BasemapLayerSpec) -> str:
    base_expr = "ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(geom_geojson), 4326))"
    if spec.geom_family == "POLYGON":
        return f"ST_Multi(ST_CollectionExtract({base_expr}, 3))"
    if spec.geom_family == "LINE":
        return f"ST_Multi(ST_CollectionExtract({base_expr}, 2))"
    return (
        "CASE "
        f"WHEN ST_GeometryType({base_expr}) = 'ST_Point' THEN {base_expr} "
        f"ELSE ST_GeometryN(ST_CollectionExtract({base_expr}, 1), 1) "
        "END"
    )


def _build_column_extract_sql(col: ColumnSpec, source_col: str | None) -> tuple[str, list[Any]]:
    if not source_col:
        if col.data_type == "smallint":
            return "NULL::smallint", []
        if col.data_type == "float":
            return "NULL::double precision", []
        return "NULL::text", []

    raw_expr = "(props ->> %s)"
    if col.data_type == "smallint":
        sql = (
            f"CASE WHEN NULLIF(BTRIM({raw_expr}), '') ~ '^-?\\d+$' "
            f"AND (BTRIM({raw_expr}))::bigint BETWEEN -32768 AND 32767 "
            f"THEN (BTRIM({raw_expr}))::smallint ELSE NULL END"
        )
        return sql, [source_col, source_col, source_col]
    if col.data_type == "float":
        sql = (
            f"CASE WHEN NULLIF(BTRIM({raw_expr}), '') ~ '^-?\\d+(?:\\.\\d+)?$' "
            f"THEN (BTRIM({raw_expr}))::double precision ELSE NULL END"
        )
        return sql, [source_col, source_col]
    if col.max_length:
        return f"LEFT(NULLIF(BTRIM({raw_expr}), ''), %s)", [source_col, col.max_length]
    return f"NULLIF(BTRIM({raw_expr}), '')", [source_col]


def _import_into_administrative_boundary(
    *,
    stage_table: str,
    spec: BasemapLayerSpec,
    column_mapping: dict[str, str],
    import_mode: str,
) -> tuple[int, int]:
    """Nạp dữ liệu ranh giới hành chính, giữ nguyên gid trùng commune_code và không reset sequence."""
    quoted_table = connection.ops.quote_name(spec.db_table)
    col_names = [col.name for col in spec.columns]
    select_exprs: list[str] = []
    params: list[Any] = []
    for col in spec.columns:
        expr, col_params = _build_column_extract_sql(col, column_mapping.get(col.name))
        select_exprs.append(f"{expr} AS {connection.ops.quote_name(col.name)}")
        params.extend(col_params)

    norm_geom_sql = _build_stage_geom_sql(spec)
    norm_table = f"tmp_bm_norm_{uuid.uuid4().hex[:10]}"

    with connection.cursor() as cursor:
        cursor.execute(f"SELECT COUNT(*)::bigint FROM {stage_table}")
        total_staged = int(cursor.fetchone()[0] or 0)

        existing_code_to_gid: dict[str, int] = {}
        old_seq_val = 1
        if import_mode == BaseLayerImportLog.ImportMode.REPLACE:
            cursor.execute(
                "SELECT nextval(pg_get_serial_sequence('administrative_boundary', 'gid'))"
            )
            old_seq_val = int(cursor.fetchone()[0] or 1)
            cursor.execute(
                f"SELECT gid, commune_code FROM {quoted_table} WHERE commune_code IS NOT NULL AND BTRIM(commune_code) <> ''"
            )
            counts: dict[str, int] = {}
            first_gid: dict[str, int] = {}
            for gid, c_code in cursor.fetchall():
                code_str = str(c_code).strip()
                counts[code_str] = counts.get(code_str, 0) + 1
                first_gid.setdefault(code_str, int(gid))
            existing_code_to_gid = {
                code: gid for code, gid in first_gid.items() if counts.get(code) == 1
            }

        cursor.execute(
            f"""
            CREATE TEMP TABLE {norm_table} ON COMMIT DROP AS
            SELECT
                row_idx,
                {', '.join(select_exprs)},
                {norm_geom_sql} AS norm_geom
            FROM {stage_table}
            WHERE geom_geojson IS NOT NULL AND geom_geojson <> ''
            """,
            params,
        )
        cursor.execute(
            f"""
            DELETE FROM {norm_table}
            WHERE norm_geom IS NULL OR ST_IsEmpty(norm_geom) OR NOT ST_IsValid(norm_geom)
            """
        )
        cursor.execute(f"SELECT COUNT(*)::bigint FROM {norm_table}")
        valid_count = int(cursor.fetchone()[0] or 0)
        if valid_count == 0:
            raise ValidationError(
                {"files": "Không có đối tượng hình học MultiPolygon hợp lệ nào để nạp vào Ranh giới hành chính."}
            )

        if import_mode == BaseLayerImportLog.ImportMode.REPLACE:
            cursor.execute(f"DELETE FROM {quoted_table}")

            # Gán lại gid cũ cho xã/phường khớp duy nhất theo commune_code để giữ liên kết hiện hành,
            # còn lại lấy gid mới tăng dần từ sequence để không bao giờ trùng gid cũ đã gỡ bỏ.
            cursor.execute(f"ALTER TABLE {norm_table} ADD COLUMN target_gid INTEGER")
            if existing_code_to_gid:
                cursor.execute(f"SELECT row_idx, commune_code FROM {norm_table} ORDER BY row_idx")
                used_gids: set[int] = set()
                updates: list[tuple[int, int]] = []
                for row_idx, c_code in cursor.fetchall():
                    if c_code:
                        code_str = str(c_code).strip()
                        matched_gid = existing_code_to_gid.get(code_str)
                        if matched_gid is not None and matched_gid not in used_gids:
                            used_gids.add(matched_gid)
                            updates.append((matched_gid, row_idx))
                if updates:
                    cursor.executemany(
                        f"UPDATE {norm_table} SET target_gid = %s WHERE row_idx = %s",
                        updates,
                    )

            cursor.execute(
                f"""
                UPDATE {norm_table}
                SET target_gid = nextval(pg_get_serial_sequence('administrative_boundary', 'gid'))
                WHERE target_gid IS NULL
                """
            )
            quoted_cols = ", ".join(connection.ops.quote_name(c) for c in col_names)
            cursor.execute(
                f"""
                INSERT INTO {quoted_table} (gid, {quoted_cols}, geom)
                SELECT target_gid, {quoted_cols}, norm_geom
                FROM {norm_table}
                ORDER BY row_idx
                """
            )
            cursor.execute(
                f"""
                SELECT setval(
                    pg_get_serial_sequence('administrative_boundary', 'gid'),
                    GREATEST(
                        %s,
                        COALESCE((SELECT MAX(gid) FROM {quoted_table}), 1)
                    ),
                    true
                )
                """,
                [old_seq_val],
            )
        else:
            quoted_cols = ", ".join(connection.ops.quote_name(c) for c in col_names)
            cursor.execute(
                f"""
                INSERT INTO {quoted_table} ({quoted_cols}, geom)
                SELECT {quoted_cols}, norm_geom
                FROM {norm_table}
                ORDER BY row_idx
                """
            )
        cursor.execute(f"DROP TABLE IF EXISTS {norm_table}")

    skipped = max(total_staged - valid_count, 0)
    return valid_count, skipped


def _import_into_standard_layer(
    *,
    stage_table: str,
    spec: BasemapLayerSpec,
    column_mapping: dict[str, str],
    import_mode: str,
) -> tuple[int, int]:
    quoted_table = connection.ops.quote_name(spec.db_table)
    select_exprs: list[str] = []
    params: list[Any] = []
    for col in spec.columns:
        expr, col_params = _build_column_extract_sql(col, column_mapping.get(col.name))
        select_exprs.append(expr)
        params.extend(col_params)

    norm_geom_sql = _build_stage_geom_sql(spec)
    norm_table = f"tmp_bm_norm_{uuid.uuid4().hex[:10]}"

    with connection.cursor() as cursor:
        cursor.execute(f"SELECT COUNT(*)::bigint FROM {stage_table}")
        total_staged = int(cursor.fetchone()[0] or 0)

        cursor.execute(
            f"""
            CREATE TEMP TABLE {norm_table} ON COMMIT DROP AS
            SELECT
                row_idx,
                {', '.join(f'{expr} AS {connection.ops.quote_name(col.name)}' for expr, col in zip(select_exprs, spec.columns))},
                {norm_geom_sql} AS norm_geom
            FROM {stage_table}
            WHERE geom_geojson IS NOT NULL AND geom_geojson <> ''
            """,
            params,
        )
        cursor.execute(
            f"""
            DELETE FROM {norm_table}
            WHERE norm_geom IS NULL OR ST_IsEmpty(norm_geom) OR NOT ST_IsValid(norm_geom)
            """
        )
        cursor.execute(f"SELECT COUNT(*)::bigint FROM {norm_table}")
        valid_count = int(cursor.fetchone()[0] or 0)
        if valid_count == 0:
            raise ValidationError(
                {"files": f"Không có đối tượng hình học {spec.geometry_type} hợp lệ nào để nạp vào '{spec.name}'."}
            )

        if import_mode == BaseLayerImportLog.ImportMode.REPLACE:
            cursor.execute(f"DELETE FROM {quoted_table}")

        quoted_cols = ", ".join(connection.ops.quote_name(col.name) for col in spec.columns)
        cursor.execute(
            f"""
            INSERT INTO {quoted_table} ({quoted_cols}, geom)
            SELECT {quoted_cols}, norm_geom
            FROM {norm_table}
            ORDER BY row_idx
            """
        )
        cursor.execute(f"DROP TABLE IF EXISTS {norm_table}")

    skipped = max(total_staged - valid_count, 0)
    return valid_count, skipped


def import_basemap_upload(
    *,
    layer_key: str,
    uploaded_files: list[Any],
    performed_by: User,
    import_mode_raw: Any = None,
    data_source_raw: Any = None,
    source_srid_raw: Any = None,
    column_mapping_raw: Any = None,
) -> dict[str, Any]:
    """Nạp dữ liệu nền từ SHP/KML/GeoJSON/CSV qua bảng staging trong transaction nguyên tử."""
    spec = get_basemap_spec(layer_key)
    ensure_base_layer_datasets_initialized()

    import_mode = (
        str(import_mode_raw or BaseLayerImportLog.ImportMode.REPLACE).strip().upper()
    )
    if import_mode not in ALLOWED_IMPORT_MODES:
        raise ValidationError({"import_mode": "Chế độ cập nhật phải là REPLACE hoặc APPEND."})

    data_source = str(data_source_raw or "").strip()
    if len(data_source) > 255:
        raise ValidationError({"data_source": "Nguồn dữ liệu không được vượt quá 255 ký tự."})

    source_srid = parse_optional_int(
        source_srid_raw,
        "source_srid",
        min_value=1000,
        max_value=999999,
        label="Mã EPSG nguồn",
    )

    with _prepare_spatial_source(uploaded_files, spec) as source:
        info = _run_ogrinfo(source)
        layers = info.get("layers") or []
        if not layers:
            raise ValidationError({"files": "Tệp dữ liệu không chứa lớp hình học nào."})

        chosen_layer = max(layers, key=lambda lyr: int(lyr.get("featureCount") or 0))
        layer_name = chosen_layer.get("name") or ""
        geom_fields = chosen_layer.get("geometryFields") or []
        geom_types = [str(gf.get("type") or "") for gf in geom_fields]
        _check_geometry_compatibility(spec, geom_types)

        crs_name, detected_srid = _extract_crs_info(chosen_layer)
        effective_srid = source_srid or detected_srid or 4326
        source_field_names = {
            fld.get("name")
            for fld in (chosen_layer.get("fields") or [])
            if fld.get("name")
        }
        source_field_list = [
            fld.get("name")
            for fld in (chosen_layer.get("fields") or [])
            if fld.get("name")
        ]
        if column_mapping_raw is None or column_mapping_raw == "":
            column_mapping = {
                k: v
                for k, v in _suggest_column_mapping(spec, source_field_list).items()
                if v is not None
            }
        else:
            column_mapping = _validate_column_mapping(spec, column_mapping_raw, source_field_names)

        with tempfile.TemporaryDirectory(prefix="basemap_norm_") as norm_dir:
            norm_path = Path(norm_dir) / "normalized.geojsonl"
            _run_ogr2ogr_geojsonseq(
                source,
                layer_name=layer_name,
                out_path=norm_path,
                source_srid=effective_srid if not source.has_explicit_crs or source_srid else None,
            )

            with transaction.atomic():
                dataset = (
                    BaseLayerDataset.objects.select_for_update()
                    .get(layer_key=spec.layer_key)
                )
                old_snapshot = {
                    "code": dataset.layer_key,
                    "name": dataset.name,
                    "feature_count": dataset.feature_count,
                    "data_source": dataset.data_source,
                    "bbox": dataset.bbox,
                }
                previous_count = int(dataset.feature_count or 0)

                stage_table = f"tmp_bm_stage_{uuid.uuid4().hex[:10]}"
                with connection.cursor() as cursor:
                    cursor.execute(
                        f"""
                        CREATE TEMP TABLE {stage_table} (
                            row_idx INTEGER NOT NULL,
                            geom_geojson TEXT,
                            props JSONB NOT NULL DEFAULT '{{}}'::jsonb
                        ) ON COMMIT DROP
                        """
                    )
                    with cursor.copy(
                        f"COPY {stage_table} (row_idx, geom_geojson, props) FROM STDIN"
                    ) as copy:
                        row_idx = 0
                        with open(norm_path, "r", encoding="utf-8") as gj_file:
                            for line in gj_file:
                                stripped = line.strip()
                                if not stripped:
                                    continue
                                row_idx += 1
                                feat = json.loads(stripped)
                                geom_obj = feat.get("geometry")
                                props_obj = feat.get("properties") or {}
                                geom_str = json.dumps(geom_obj, ensure_ascii=False) if geom_obj else ""
                                props_str = json.dumps(props_obj, ensure_ascii=False)
                                copy.write_row((row_idx, geom_str, props_str))

                if row_idx == 0:
                    raise ValidationError({"files": "Tệp dữ liệu không có đối tượng nào để nạp."})

                if spec.layer_key == "administrative_boundary":
                    imported_count, skipped_count = _import_into_administrative_boundary(
                        stage_table=stage_table,
                        spec=spec,
                        column_mapping=column_mapping,
                        import_mode=import_mode,
                    )
                else:
                    imported_count, skipped_count = _import_into_standard_layer(
                        stage_table=stage_table,
                        spec=spec,
                        column_mapping=column_mapping,
                        import_mode=import_mode,
                    )

                with connection.cursor() as drop_cursor:
                    drop_cursor.execute(f"DROP TABLE IF EXISTS {stage_table}")

                recompute_dataset_stats(dataset, spec, save=False)
                if data_source:
                    dataset.data_source = data_source
                dataset.updated_by = performed_by
                dataset.updated_at = timezone.now()
                dataset.save(
                    update_fields=[
                        "feature_count",
                        "bbox",
                        "data_source",
                        "updated_by",
                        "updated_at",
                    ]
                )

                crs_label = (
                    f"{crs_name} (EPSG:{effective_srid})"
                    if crs_name
                    else f"EPSG:{effective_srid}"
                )
                import_log = BaseLayerImportLog.objects.create(
                    dataset=dataset,
                    import_mode=import_mode,
                    file_format=source.file_format,
                    file_name=source.display_name[:255],
                    file_size_bytes=source.total_size_bytes,
                    data_source=dataset.data_source,
                    source_crs=crs_label[:100],
                    source_feature_count=row_idx,
                    imported_feature_count=imported_count,
                    skipped_feature_count=skipped_count,
                    previous_feature_count=previous_count,
                    column_mapping=column_mapping,
                    warnings=source.warnings,
                    imported_by=performed_by,
                )

                new_snapshot = {
                    "code": dataset.layer_key,
                    "name": dataset.name,
                    "feature_count": dataset.feature_count,
                    "data_source": dataset.data_source,
                    "bbox": dataset.bbox,
                    "import_mode": import_mode,
                    "file_format": source.file_format,
                    "file_name": source.display_name[:255],
                    "imported_feature_count": imported_count,
                    "skipped_feature_count": skipped_count,
                }
                record_audit_log(
                    entity_type=AuditLog.EntityType.BASE_LAYER,
                    entity_id=dataset.id,
                    action=AuditLog.Action.UPDATE,
                    performed_by=performed_by,
                    old_values=old_snapshot,
                    new_values=new_snapshot,
                )

        # Vô hiệu hóa cache tác động vùng ngập ngay sau khi transaction commit
        bump_basemap_cache_version()

        return {
            "dataset": serialize_dataset_summary(dataset, spec, import_log),
            "import_log_id": import_log.id,
            "import_mode": import_mode,
            "file_format": source.file_format,
            "source_feature_count": row_idx,
            "imported_feature_count": imported_count,
            "skipped_feature_count": skipped_count,
            "warnings": source.warnings,
        }
