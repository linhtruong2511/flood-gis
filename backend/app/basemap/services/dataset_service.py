from __future__ import annotations

import json
import math
from typing import Any

from django.db import connection
from django.db.models import Count
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from basemap.models import BaseLayerDataset, BaseLayerImportLog
from core.utils import parse_optional_float, parse_optional_int
from .registry import BASEMAP_SPECS, BasemapLayerSpec, get_basemap_spec


def _table_exists(db_table: str) -> bool:
    return db_table in connection.introspection.table_names()


def recompute_dataset_stats(
    dataset: BaseLayerDataset,
    spec: BasemapLayerSpec,
    *,
    save: bool = True,
) -> BaseLayerDataset:
    """Tính lại tổng số đối tượng và Bounding Box thực tế từ PostGIS."""
    if not _table_exists(spec.db_table):
        dataset.feature_count = 0
        dataset.bbox = None
        if save:
            dataset.save(update_fields=["feature_count", "bbox"])
        return dataset

    quoted_table = connection.ops.quote_name(spec.db_table)
    with connection.cursor() as cursor:
        cursor.execute(
            f"""
            SELECT
                COUNT(*)::bigint,
                ST_XMin(ST_Extent(geom)),
                ST_YMin(ST_Extent(geom)),
                ST_XMax(ST_Extent(geom)),
                ST_YMax(ST_Extent(geom))
            FROM {quoted_table}
            """
        )
        row = cursor.fetchone()

    if row is None:
        dataset.feature_count = 0
        dataset.bbox = None
    else:
        dataset.feature_count = int(row[0] or 0)
        if all(val is not None and math.isfinite(float(val)) for val in row[1:5]):
            dataset.bbox = [round(float(val), 6) for val in row[1:5]]
        else:
            dataset.bbox = None

    if save:
        dataset.save(update_fields=["feature_count", "bbox"])
    return dataset


def ensure_base_layer_datasets_initialized() -> list[BaseLayerDataset]:
    """Đảm bảo đủ 6 bản ghi metadata cho các bộ dữ liệu nền và đồng bộ số liệu ban đầu."""
    datasets: list[BaseLayerDataset] = []
    for spec in BASEMAP_SPECS:
        dataset, created = BaseLayerDataset.objects.get_or_create(
            layer_key=spec.layer_key,
            defaults={
                "name": spec.name,
                "description": spec.description,
                "geometry_type": spec.geometry_type,
                "data_source": spec.default_source,
            },
        )
        needs_sync = created or (
            dataset.feature_count == 0
            and dataset.bbox is None
            and dataset.updated_at is None
        )
        if needs_sync:
            recompute_dataset_stats(dataset, spec)
        datasets.append(dataset)
    return datasets


def _serialize_import_log(log: BaseLayerImportLog) -> dict[str, Any]:
    return {
        "id": log.id,
        "import_mode": log.import_mode,
        "file_format": log.file_format,
        "file_name": log.file_name,
        "file_size_bytes": log.file_size_bytes,
        "data_source": log.data_source,
        "source_crs": log.source_crs,
        "source_feature_count": log.source_feature_count,
        "imported_feature_count": log.imported_feature_count,
        "skipped_feature_count": log.skipped_feature_count,
        "previous_feature_count": log.previous_feature_count,
        "column_mapping": log.column_mapping,
        "warnings": log.warnings,
        "imported_by_username": log.imported_by.username if log.imported_by_id else None,
        "imported_at": log.imported_at.isoformat() if log.imported_at else None,
    }


def serialize_dataset_summary(
    dataset: BaseLayerDataset,
    spec: BasemapLayerSpec,
    latest_log: BaseLayerImportLog | None = None,
) -> dict[str, Any]:
    return {
        "id": dataset.id,
        "layer_key": dataset.layer_key,
        "name": dataset.name,
        "description": dataset.description,
        "db_table": spec.db_table,
        "geometry_type": dataset.geometry_type,
        "geom_family": spec.geom_family,
        "data_source": dataset.data_source,
        "feature_count": dataset.feature_count,
        "bbox": dataset.bbox,
        "updated_by_username": dataset.updated_by.username if dataset.updated_by_id else None,
        "updated_at": dataset.updated_at.isoformat() if dataset.updated_at else None,
        "latest_import": _serialize_import_log(latest_log) if latest_log else None,
    }


def list_base_layer_datasets() -> list[dict[str, Any]]:
    """Trả về danh sách 6 bộ dữ liệu nền kèm thông tin lần cập nhật gần nhất."""
    datasets = ensure_base_layer_datasets_initialized()
    dataset_ids = [item.id for item in datasets]
    latest_logs_by_dataset: dict[int, BaseLayerImportLog] = {}
    logs = (
        BaseLayerImportLog.objects.select_related("imported_by")
        .filter(dataset_id__in=dataset_ids)
        .order_by("dataset_id", "-imported_at", "-id")
    )
    for log in logs:
        if log.dataset_id not in latest_logs_by_dataset:
            latest_logs_by_dataset[log.dataset_id] = log

    result: list[dict[str, Any]] = []
    for dataset in datasets:
        spec = get_basemap_spec(dataset.layer_key)
        result.append(
            serialize_dataset_summary(
                dataset,
                spec,
                latest_logs_by_dataset.get(dataset.id),
            )
        )
    return result


def get_base_layer_dataset_detail(layer_key: str) -> dict[str, Any]:
    """Lấy thông tin chi tiết, cấu trúc cột, phân bố danh mục và lịch sử nạp (không kèm geometry)."""
    spec = get_basemap_spec(layer_key)
    ensure_base_layer_datasets_initialized()
    dataset = BaseLayerDataset.objects.select_related("updated_by").get(layer_key=layer_key)

    breakdown: list[dict[str, Any]] = []
    if _table_exists(spec.db_table):
        rows = (
            spec.model.objects.values(spec.breakdown_field)
            .annotate(count=Count("gid"))
            .order_by("-count", spec.breakdown_field)[:15]
        )
        for row in rows:
            raw_val = row.get(spec.breakdown_field)
            breakdown.append(
                {
                    "label": str(raw_val).strip() if raw_val and str(raw_val).strip() else "Chưa phân loại",
                    "count": int(row["count"]),
                }
            )

    recent_logs = list(
        BaseLayerImportLog.objects.select_related("imported_by")
        .filter(dataset=dataset)
        .order_by("-imported_at", "-id")[:15]
    )

    payload = serialize_dataset_summary(
        dataset,
        spec,
        recent_logs[0] if recent_logs else None,
    )
    payload["breakdown_label"] = spec.breakdown_label
    payload["breakdown"] = breakdown
    payload["columns"] = [
        {
            "name": col.name,
            "label": col.label,
            "data_type": col.data_type,
            "max_length": col.max_length,
        }
        for col in spec.columns
    ]
    payload["import_logs"] = [_serialize_import_log(log) for log in recent_logs]
    return payload


def _parse_bbox_param(raw_bbox: str | None, fallback_bbox: list[float] | None) -> list[float]:
    if raw_bbox is None or not raw_bbox.strip():
        if fallback_bbox and len(fallback_bbox) == 4:
            return [float(x) for x in fallback_bbox]
        return [105.60, 20.80, 106.10, 21.30]

    parts = [part.strip() for part in raw_bbox.split(",")]
    if len(parts) != 4:
        raise ValidationError({"bbox": "Tham số bbox phải có dạng minx,miny,maxx,maxy."})
    try:
        minx, miny, maxx, maxy = (float(p) for p in parts)
    except ValueError as exc:
        raise ValidationError({"bbox": "Tọa độ bbox không hợp lệ."}) from exc

    if not all(math.isfinite(val) for val in (minx, miny, maxx, maxy)):
        raise ValidationError({"bbox": "Tọa độ bbox phải là số hữu hạn."})
    if minx >= maxx or miny >= maxy:
        raise ValidationError({"bbox": "Tham số bbox không hợp lệ (min phải nhỏ hơn max)."})
    if minx < -180 or maxx > 180 or miny < -90 or maxy > 90:
        raise ValidationError({"bbox": "Tham số bbox nằm ngoài phạm vi kinh/vĩ độ hợp lệ."})
    return [minx, miny, maxx, maxy]


def _get_simplify_tolerance(geom_family: str, zoom: float | None) -> float:
    if geom_family == "POINT" or zoom is None:
        return 0.0
    if zoom >= 16:
        return 0.0
    if zoom >= 14:
        return 0.00003
    if zoom >= 12:
        return 0.00015
    return 0.0005


def get_base_layer_dataset_features(
    layer_key: str,
    *,
    bbox_raw: str | None = None,
    zoom_raw: Any = None,
    limit_raw: Any = None,
) -> dict[str, Any]:
    """Trả về GeoJSON FeatureCollection trong đúng viewport bbox hiện tại cho Modal bản đồ."""
    spec = get_basemap_spec(layer_key)
    ensure_base_layer_datasets_initialized()
    dataset = BaseLayerDataset.objects.get(layer_key=layer_key)

    bbox = _parse_bbox_param(bbox_raw, dataset.bbox)
    zoom = parse_optional_float(zoom_raw, "zoom", min_value=0.0, max_value=24.0)
    limit = parse_optional_int(
        limit_raw,
        "limit",
        default=spec.viewport_default_limit,
        min_value=1,
        max_value=spec.viewport_max_limit,
        label="Giới hạn đối tượng",
    )
    assert limit is not None

    if not _table_exists(spec.db_table):
        return {
            "type": "FeatureCollection",
            "features": [],
            "meta": {
                "layer_key": spec.layer_key,
                "geometry_type": spec.geometry_type,
                "bbox": bbox,
                "zoom": zoom,
                "limit": limit,
                "total_in_bbox": 0,
                "returned_count": 0,
                "truncated": False,
            },
        }

    quoted_table = connection.ops.quote_name(spec.db_table)
    tolerance = _get_simplify_tolerance(spec.geom_family, zoom)

    if tolerance > 0:
        geom_expr = "COALESCE(ST_SimplifyPreserveTopology(geom, %s), geom)"
        geom_params: list[Any] = [tolerance]
    else:
        geom_expr = "geom"
        geom_params = []

    prop_cols = [col.name for col in spec.columns]
    select_cols = ", ".join(connection.ops.quote_name(col) for col in prop_cols)
    minx, miny, maxx, maxy = bbox

    with connection.cursor() as cursor:
        cursor.execute(
            f"""
            SELECT COUNT(*)::bigint
            FROM {quoted_table}
            WHERE geom IS NOT NULL
              AND geom && ST_MakeEnvelope(%s, %s, %s, %s, 4326)
              AND ST_Intersects(geom, ST_MakeEnvelope(%s, %s, %s, %s, 4326))
            """,
            [minx, miny, maxx, maxy, minx, miny, maxx, maxy],
        )
        total_in_bbox = int(cursor.fetchone()[0] or 0)

        cursor.execute(
            f"""
            SELECT
                gid,
                {select_cols},
                ST_AsGeoJSON({geom_expr}, 6) AS geom_json
            FROM {quoted_table}
            WHERE geom IS NOT NULL
              AND geom && ST_MakeEnvelope(%s, %s, %s, %s, 4326)
              AND ST_Intersects(geom, ST_MakeEnvelope(%s, %s, %s, %s, 4326))
            ORDER BY gid ASC
            LIMIT %s
            """,
            [*geom_params, minx, miny, maxx, maxy, minx, miny, maxx, maxy, limit],
        )
        rows = cursor.fetchall()

    features: list[dict[str, Any]] = []
    for row in rows:
        gid = row[0]
        raw_geom_json = row[-1]
        if not raw_geom_json:
            continue
        props: dict[str, Any] = {"gid": gid}
        for idx, col_name in enumerate(prop_cols, start=1):
            props[col_name] = row[idx]
        features.append(
            {
                "type": "Feature",
                "id": gid,
                "geometry": json.loads(raw_geom_json),
                "properties": props,
            }
        )

    return {
        "type": "FeatureCollection",
        "features": features,
        "meta": {
            "layer_key": spec.layer_key,
            "geometry_type": spec.geometry_type,
            "bbox": bbox,
            "zoom": zoom,
            "limit": limit,
            "total_in_bbox": total_in_bbox,
            "returned_count": len(features),
            "truncated": total_in_bbox > len(features),
        },
    }
