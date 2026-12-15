from __future__ import annotations

import base64
import io
import json
import textwrap
from typing import Any

import matplotlib

matplotlib.use("Agg")

from matplotlib.collections import LineCollection
from matplotlib.patches import FancyBboxPatch, Patch, PathPatch, Polygon as MplPolygon, Rectangle
from matplotlib.path import Path
import matplotlib.pyplot as plt
from matplotlib.lines import Line2D
import numpy as np

from django.contrib.gis.geos import Point
from django.db import connection
from django.db.models import Prefetch

from core.utils import parse_datetime_bound
from flood.models import FinalizedReport, FloodZone, FloodZoneVersion
from .report_service import REPORT_TYPE_LABELS, _find_matching_zone_ids
from .zone_service import resolve_zone_peak_snapshot

# Bảng màu chuẩn khớp với FRONTEND (FLOOD_SEVERITY_STYLES)
SEVERITY_STYLE_MAP: dict[str, dict[str, str]] = {
    "LIGHT": {"label": "Nhẹ (< 15 cm)", "edge": "#0284c7", "fill": "#38bdf8"},
    "MODERATE": {"label": "Trung bình (15–30 cm)", "edge": "#ca8a04", "fill": "#facc15"},
    "SEVERE": {"label": "Nặng (30–50 cm)", "edge": "#ea580c", "fill": "#f97316"},
    "EXTREME": {"label": "Rất nặng (≥ 50 cm)", "edge": "#b91c1c", "fill": "#ef4444"},
}

STANDARD_SCALE_DENOMINATORS = (
    500,
    1000,
    2000,
    2500,
    5000,
    10000,
    15000,
    20000,
    25000,
    50000,
    75000,
    100000,
    150000,
    200000,
    250000,
    500000,
    1000000,
    2000000,
    5000000,
)

NICE_SCALE_BAR_METERS = (
    50,
    100,
    200,
    250,
    500,
    1000,
    2000,
    2500,
    5000,
    10000,
    20000,
    25000,
    50000,
    100000,
)

# Mặc định khu vực Hà Nội trên EPSG:3405 nếu CSDL chưa có ranh giới
DEFAULT_FALLBACK_BBOX_3405 = (575000.0, 2315000.0, 595000.0, 2330000.0)


def _configure_matplotlib_fonts() -> None:
    """Ưu tiên Liberation Serif / DejaVu Serif để hiển thị chuẩn tiếng Việt."""
    plt.rcParams["font.family"] = "serif"
    plt.rcParams["font.serif"] = [
        "Liberation Serif",
        "DejaVu Serif",
        "Times New Roman",
        "serif",
    ]
    plt.rcParams["axes.unicode_minus"] = False


def _ring_signed_area(coords: list[list[float]]) -> float:
    if len(coords) < 3:
        return 0.0
    xs = [pt[0] for pt in coords]
    ys = [pt[1] for pt in coords]
    return 0.5 * sum(
        xs[i] * ys[(i + 1) % len(coords)] - xs[(i + 1) % len(coords)] * ys[i]
        for i in range(len(coords))
    )


def _orient_ring(coords: list[list[float]], *, ccw: bool) -> list[list[float]]:
    if not coords:
        return coords
    pts = list(coords)
    if pts[0] != pts[-1]:
        pts.append(pts[0])
    area = _ring_signed_area(pts)
    if (ccw and area < 0) or (not ccw and area > 0):
        pts.reverse()
    return pts


def _polygon_rings_to_path(rings: list[list[list[float]]]) -> Path | None:
    if not rings:
        return None
    sub_paths: list[Path] = []
    for idx, ring in enumerate(rings):
        if len(ring) < 3:
            continue
        oriented = _orient_ring(ring, ccw=(idx == 0))
        vertices = np.asarray(oriented, dtype=float)[:, :2]
        codes = np.full(len(vertices), Path.LINETO, dtype=np.uint8)
        codes[0] = Path.MOVETO
        codes[-1] = Path.CLOSEPOLY
        sub_paths.append(Path(vertices, codes))
    if not sub_paths:
        return None
    return Path.make_compound_path(*sub_paths)


def _geojson_to_paths(geojson_obj: dict[str, Any] | None) -> list[Path]:
    """Chuyển GeoJSON Polygon/MultiPolygon sang danh sách matplotlib Path (hỗ trợ lỗ rỗng)."""
    if not isinstance(geojson_obj, dict):
        return []
    gtype = geojson_obj.get("type")
    coords = geojson_obj.get("coordinates") or []
    paths: list[Path] = []
    if gtype == "Polygon":
        p = _polygon_rings_to_path(coords)
        if p is not None:
            paths.append(p)
    elif gtype == "MultiPolygon":
        for poly_coords in coords:
            p = _polygon_rings_to_path(poly_coords)
            if p is not None:
                paths.append(p)
    elif gtype == "GeometryCollection":
        for sub in geojson_obj.get("geometries") or []:
            paths.extend(_geojson_to_paths(sub))
    return paths


def _geojson_to_line_arrays(geojson_obj: dict[str, Any] | None) -> list[np.ndarray]:
    """Chuyển GeoJSON LineString/MultiLineString sang mảng tọa độ 2D cho LineCollection."""
    if not isinstance(geojson_obj, dict):
        return []
    gtype = geojson_obj.get("type")
    coords = geojson_obj.get("coordinates") or []
    lines: list[np.ndarray] = []
    if gtype == "LineString" and len(coords) >= 2:
        lines.append(np.asarray(coords, dtype=float)[:, :2])
    elif gtype == "MultiLineString":
        for line in coords:
            if len(line) >= 2:
                lines.append(np.asarray(line, dtype=float)[:, :2])
    elif gtype == "GeometryCollection":
        for sub in geojson_obj.get("geometries") or []:
            lines.extend(_geojson_to_line_arrays(sub))
    return lines


def _plot_geojson_polygons(
    ax,
    geojson_obj: dict[str, Any] | None,
    *,
    facecolor: str,
    edgecolor: str,
    linewidth: float = 0.8,
    alpha: float = 1.0,
    linestyle: str = "-",
    hatch: str | None = None,
    zorder: int = 2,
) -> None:
    for path in _geojson_to_paths(geojson_obj):
        patch = PathPatch(
            path,
            facecolor=facecolor,
            edgecolor=edgecolor,
            linewidth=linewidth,
            alpha=alpha,
            linestyle=linestyle,
            hatch=hatch,
            zorder=zorder,
        )
        ax.add_patch(patch)


def _format_dms(decimal_deg: float, *, is_lat: bool, include_seconds: bool) -> str:
    hemi = ("B" if decimal_deg >= 0 else "N") if is_lat else ("Đ" if decimal_deg >= 0 else "T")
    val = abs(decimal_deg)
    d = int(val)
    rem = (val - d) * 60.0
    m = int(rem)
    if include_seconds:
        s = int(round((rem - m) * 60.0))
        if s >= 60:
            s -= 60
            m += 1
        if m >= 60:
            m -= 60
            d += 1
        return f"{d}°{m:02d}'{s:02d}\"{hemi}"
    m_round = int(round(rem))
    if m_round >= 60:
        m_round -= 60
        d += 1
    return f"{d}°{m_round:02d}'{hemi}"


def _format_scale_denominator(denom: int) -> str:
    return f"1 : {denom:,}".replace(",", ".")


def _choose_nice_scale(extent_width_m: float, physical_width_m: float = 0.155) -> str:
    raw = max(extent_width_m, 100.0) / physical_width_m
    denom = min(STANDARD_SCALE_DENOMINATORS, key=lambda cand: abs(cand - raw))
    return _format_scale_denominator(denom)


def _expand_extent(
    bbox: tuple[float, float, float, float],
    *,
    padding_ratio: float = 0.07,
    min_aspect: float = 0.88,
    max_aspect: float = 1.38,
) -> tuple[tuple[float, float, float, float], float]:
    """Mở rộng bounding box cân đối quanh vùng dữ liệu và trả về (extent, map_aspect)."""
    xmin, ymin, xmax, ymax = bbox
    width = max(xmax - xmin, 400.0)
    height = max(ymax - ymin, 300.0)
    cx = (xmin + xmax) * 0.5
    cy = (ymin + ymax) * 0.5

    width *= 1.0 + 2.0 * padding_ratio
    height *= 1.0 + 2.0 * padding_ratio

    raw_aspect = width / height
    target_aspect = min(max_aspect, max(min_aspect, raw_aspect))
    if raw_aspect < target_aspect:
        width = height * target_aspect
    elif raw_aspect > target_aspect:
        height = width / target_aspect

    return (
        (
            cx - width * 0.5,
            cy - height * 0.5,
            cx + width * 0.5,
            cy + height * 0.5,
        ),
        target_aspect,
    )


def _resolve_area_title_phrase(
    scope_features: list[dict[str, Any]],
    params_display: dict[str, Any],
) -> str:
    """Rút gọn tên địa bàn ngắn gọn cho tiêu đề bản đồ hành chính."""
    if scope_features:
        provinces = sorted(
            {
                (item.get("province_name") or "").strip()
                for item in scope_features
                if (item.get("province_name") or "").strip()
            }
        )
        communes = sorted(
            {
                (item.get("commune_name") or "").strip()
                for item in scope_features
                if (item.get("commune_name") or "").strip()
            }
        )
        if len(communes) == 1 and provinces:
            return f"{communes[0]}, {provinces[0]}"
        if len(communes) <= 2 and provinces:
            return f"{', '.join(communes)} ({provinces[0]})"
        if len(provinces) == 1:
            return provinces[0]
        if len(provinces) > 1:
            return ", ".join(provinces[:3]) + ("..." if len(provinces) > 3 else "")

    scope_summary = str(params_display.get("scope_summary") or "").strip()
    if scope_summary and "(" in scope_summary:
        # VD: "62 xã/phường (Phường Bạch Mai (Thành phố Hà Nội), ...)" -> ưu tiên tên địa bàn
        return "KHU VỰC THỐNG KÊ"
    return scope_summary or "KHU VỰC QUẢN LÝ"


def _fetch_repeated_overlap_geoms(
    *,
    zone_ids: list[int],
    min_events: int,
    scope_commune_ids: list[int] | None,
    peak_wkt_pairs: list[tuple[int, str]] | None = None,
) -> list[dict[str, Any]]:
    """Truy vấn các đa giác bị ngập lặp lại >= min_events đợt (hỗ trợ cả Hiện trạng & Đỉnh lũ)."""
    if not zone_ids:
        return []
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
        if peak_wkt_pairs is not None:
            peak_ids = [p[0] for p in peak_wkt_pairs]
            peak_wkts = [p[1] for p in peak_wkt_pairs]
            source_cte = """
                peak_geoms AS (
                    SELECT t.zone_id, ST_GeomFromText(t.peak_wkt, 4326) AS g4326
                    FROM UNNEST(%s::bigint[], %s::text[]) AS t(zone_id, peak_wkt)
                ),
            """
            from_clause = """
                FROM flood_zones fz
                JOIN peak_geoms pg ON pg.zone_id = fz.id
                WHERE fz.id = ANY(%s)
            """
            geom_expr = "pg.g4326"
            source_params: list[Any] = [peak_ids, peak_wkts, zone_ids]
        else:
            source_cte = ""
            from_clause = """
                FROM flood_zones fz
                WHERE fz.id = ANY(%s)
            """
            geom_expr = "fz.geom"
            source_params = [zone_ids]

        params: list[Any] = (
            [scope_commune_ids, *source_params, min_events - 1, min_events]
            if scope_commune_ids is not None
            else [*source_params, min_events - 1, min_events]
        )
        cursor.execute(
            f"""
            WITH {scope_cte}
            {source_cte}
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
                                    ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Transform({geom_expr}, 3405)))),
                                    (SELECT geom_3405 FROM scope_geom)
                                )
                            ELSE
                                ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Transform({geom_expr}, 3405))))
                        END
                    ) AS geom_3405
                {from_clause}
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
            )
            SELECT ST_AsGeoJSON(f.face_geom)
            FROM faces f
            JOIN candidate_buckets cb
              ON cb.geom_3405 && f.face_geom
             AND ST_Contains(cb.geom_3405, ST_PointOnSurface(f.face_geom))
            WHERE ST_Area(f.face_geom) > 1.0
            GROUP BY f.face_geom
            HAVING COUNT(cb.bucket_key) >= %s
            """,
            params,
        )
        return [json.loads(row[0]) for row in cursor.fetchall() if row[0]]


def _draw_north_arrow(ax, *, map_aspect: float = 1.15) -> None:
    """Vẽ mũi tên hướng Bắc ('B') trong hộp nền trắng mờ ở góc trên phải."""
    box_h = 0.135
    box_w = box_h * 0.56 / max(map_aspect, 0.7)
    x1 = 0.976
    y1 = 0.972
    x0 = x1 - box_w
    y0 = y1 - box_h
    cx = (x0 + x1) * 0.5

    box = FancyBboxPatch(
        (x0, y0),
        box_w,
        box_h,
        boxstyle="round,pad=0.004,rounding_size=0.008",
        transform=ax.transAxes,
        facecolor="#ffffff",
        edgecolor="#334155",
        linewidth=0.75,
        alpha=0.90,
        zorder=15,
    )
    ax.add_patch(box)

    top_y = y0 + box_h * 0.72
    base_y = y0 + box_h * 0.14
    notch_y = y0 + box_h * 0.28
    half_w = box_w * 0.25

    tip_left = np.array([[cx, top_y], [cx - half_w, base_y], [cx, notch_y]])
    tip_right = np.array([[cx, top_y], [cx + half_w, base_y], [cx, notch_y]])
    ax.add_patch(
        MplPolygon(
            tip_left,
            closed=True,
            transform=ax.transAxes,
            facecolor="#0f172a",
            edgecolor="#0f172a",
            linewidth=0.65,
            zorder=16,
        )
    )
    ax.add_patch(
        MplPolygon(
            tip_right,
            closed=True,
            transform=ax.transAxes,
            facecolor="#ffffff",
            edgecolor="#0f172a",
            linewidth=0.65,
            zorder=16,
        )
    )
    ax.text(
        cx,
        y0 + box_h * 0.87,
        "B",
        transform=ax.transAxes,
        ha="center",
        va="center",
        fontsize=8.8,
        fontweight="bold",
        color="#0f172a",
        zorder=17,
    )


def _draw_scale_bar(ax, *, extent_width_m: float, scale_text: str) -> None:
    """Vẽ thanh tỷ lệ đoạn đen-trắng và tỷ lệ số ở góc dưới trái bản đồ."""
    target_m = extent_width_m * 0.24
    bar_m = min(NICE_SCALE_BAR_METERS, key=lambda cand: abs(cand - target_m))
    bar_frac = max(0.14, min(0.32, bar_m / extent_width_m))

    pad_x = 0.026
    pad_y = 0.030
    box_w = max(bar_frac + 0.06, 0.23)
    box_h = 0.102

    bg = FancyBboxPatch(
        (pad_x - 0.010, pad_y - 0.010),
        box_w,
        box_h,
        boxstyle="round,pad=0.004,rounding_size=0.006",
        transform=ax.transAxes,
        facecolor="#ffffff",
        edgecolor="#334155",
        linewidth=0.7,
        alpha=0.90,
        zorder=15,
    )
    ax.add_patch(bg)

    ax.text(
        pad_x,
        pad_y + 0.062,
        f"Tỷ lệ {scale_text}",
        transform=ax.transAxes,
        ha="left",
        va="bottom",
        fontsize=7.6,
        fontweight="bold",
        color="#0f172a",
        zorder=16,
    )

    seg_count = 4
    seg_w = bar_frac / seg_count
    bar_y = pad_y + 0.028
    bar_h = 0.018
    for idx in range(seg_count):
        fill = "#0f172a" if idx % 2 == 0 else "#ffffff"
        rect = Rectangle(
            (pad_x + idx * seg_w, bar_y),
            seg_w,
            bar_h,
            transform=ax.transAxes,
            facecolor=fill,
            edgecolor="#0f172a",
            linewidth=0.65,
            zorder=16,
        )
        ax.add_patch(rect)

    unit = "km" if bar_m >= 1000 else "m"
    end_val = bar_m / 1000.0 if bar_m >= 1000 else float(bar_m)
    mid_val = end_val * 0.5
    mid_label = f"{mid_val:g}"
    end_label = f"{end_val:g} {unit}"

    for pos_x, lbl in (
        (pad_x, "0"),
        (pad_x + bar_frac * 0.5, mid_label),
        (pad_x + bar_frac, end_label),
    ):
        ax.text(
            pos_x,
            pad_y + 0.002,
            lbl,
            transform=ax.transAxes,
            ha="center",
            va="bottom",
            fontsize=6.6,
            color="#0f172a",
            zorder=16,
        )


def _draw_wgs84_graticule_and_neatline(
    ax,
    *,
    xmin: float,
    ymin: float,
    xmax: float,
    ymax: float,
) -> None:
    """Vẽ khung bản đồ nét đôi và lưới tọa độ kinh tuyến - vĩ tuyến WGS 84 ở 4 cạnh."""
    span_x = xmax - xmin
    span_y = ymax - ymin

    # Kiểm tra độ rộng kinh/vĩ độ để quyết định hiển thị đến giây hay phút
    sw = Point(xmin, ymin, srid=3405).transform(4326, clone=True)
    ne = Point(xmax, ymax, srid=3405).transform(4326, clone=True)
    include_seconds = (abs(ne.x - sw.x) < 0.25) or (abs(ne.y - sw.y) < 0.25)

    fracs = (0.16, 0.39, 0.61, 0.84)
    xticks_3405 = [xmin + f * span_x for f in fracs]
    yticks_3405 = [ymin + f * span_y for f in fracs]

    xlabels = []
    ymid = (ymin + ymax) * 0.5
    for x in xticks_3405:
        wgs = Point(x, ymid, srid=3405).transform(4326, clone=True)
        xlabels.append(_format_dms(wgs.x, is_lat=False, include_seconds=include_seconds))

    ylabels = []
    xmid = (xmin + xmax) * 0.5
    for y in yticks_3405:
        wgs = Point(xmid, y, srid=3405).transform(4326, clone=True)
        ylabels.append(_format_dms(wgs.y, is_lat=True, include_seconds=include_seconds))

    ax.set_xticks(xticks_3405)
    ax.set_xticklabels(xlabels, fontsize=7.0, color="#1e293b")
    ax.set_yticks(yticks_3405)
    ax.set_yticklabels(ylabels, fontsize=7.0, color="#1e293b")

    ax.tick_params(
        axis="both",
        which="both",
        top=True,
        bottom=True,
        left=True,
        right=True,
        labeltop=True,
        labelbottom=True,
        labelleft=True,
        labelright=True,
        direction="out",
        length=4,
        width=0.8,
        pad=3,
        color="#1e293b",
    )
    for lbl in ax.get_yticklabels():
        lbl.set_rotation(90)
        lbl.set_verticalalignment("center")

    ax.grid(
        True,
        which="major",
        linestyle=":",
        linewidth=0.55,
        color="#64748b",
        alpha=0.45,
        zorder=1,
    )

    # Khung trong mảnh
    for spine in ax.spines.values():
        spine.set_linewidth(0.85)
        spine.set_edgecolor("#0f172a")


def _resolve_peak_features_for_zones(
    zone_ids: list[int],
) -> tuple[list[dict[str, Any]], list[tuple[int, str]], bool]:
    """Lấy danh sách hình học Đỉnh lũ (Phương án 2A) cho tập zone_ids trên EPSG:3405."""
    if not zone_ids:
        return [], [], False

    zones = list(
        FloodZone.objects.filter(id__in=zone_ids)
        .prefetch_related(
            Prefetch(
                "versions",
                queryset=FloodZoneVersion.objects.order_by("version_number", "id"),
            )
        )
        .order_by("id")
    )
    if not zones:
        return [], [], False

    peak_meta: list[tuple[FloodZone, dict[str, Any]]] = []
    peak_wkt_pairs: list[tuple[int, str]] = []
    has_peak_difference = False
    for z in zones:
        peak = resolve_zone_peak_snapshot(z, list(z.versions.all()))
        if not peak.get("is_same_as_current"):
            has_peak_difference = True
        if peak.get("geom") is not None:
            peak_meta.append((z, peak))
            peak_wkt_pairs.append((z.id, peak["geom"].wkt))

    if not peak_wkt_pairs:
        return [], [], has_peak_difference

    peak_ids = [p[0] for p in peak_wkt_pairs]
    peak_wkts = [p[1] for p in peak_wkt_pairs]
    meta_by_id = {z.id: (z, peak) for z, peak in peak_meta}
    peak_features: list[dict[str, Any]] = []

    with connection.cursor() as cursor:
        cursor.execute(
            """
            SELECT
                t.zone_id,
                ST_AsGeoJSON(ST_MakeValid(ST_Transform(ST_GeomFromText(t.peak_wkt, 4326), 3405))),
                ST_X(ST_PointOnSurface(ST_MakeValid(ST_Transform(ST_GeomFromText(t.peak_wkt, 4326), 3405)))),
                ST_Y(ST_PointOnSurface(ST_MakeValid(ST_Transform(ST_GeomFromText(t.peak_wkt, 4326), 3405))))
            FROM UNNEST(%s::bigint[], %s::text[]) AS t(zone_id, peak_wkt)
            ORDER BY t.zone_id
            """,
            [peak_ids, peak_wkts],
        )
        for zid, gj, lx, ly in cursor.fetchall():
            if not gj or zid not in meta_by_id:
                continue
            z, peak = meta_by_id[zid]
            peak_features.append(
                {
                    "id": zid,
                    "code": z.code,
                    "severity_level": peak.get("severity_level") or "LIGHT",
                    "max_depth_cm": peak.get("max_depth_cm"),
                    "geojson": json.loads(gj),
                    "label_xy": (float(lx), float(ly)) if lx is not None and ly is not None else None,
                }
            )

    return peak_features, peak_wkt_pairs, has_peak_difference


def _load_report_map_context(
    report: FinalizedReport,
    *,
    show_water: bool,
    show_roads: bool,
    include_peak: bool = False,
) -> dict[str, Any]:
    """Truy vấn dữ liệu nền dùng chung + vùng ngập hiện tại (và đỉnh lũ nếu cần) trên EPSG:3405."""
    params = report.parameters if isinstance(report.parameters, dict) else {}
    snapshot = report.result_snapshot if isinstance(report.result_snapshot, dict) else {}
    params_display = snapshot.get("parameters_display") or {}
    summary = snapshot.get("summary") or {}

    scope_commune_ids = params.get("scope_commune_ids")
    if not isinstance(scope_commune_ids, list) or not scope_commune_ids:
        scope_commune_ids = None

    date_from = parse_datetime_bound(params.get("date_from"), "date_from", is_end=False)
    date_to = parse_datetime_bound(params.get("date_to"), "date_to", is_end=True)

    zone_ids = _find_matching_zone_ids(
        {
            "flood_event_id": params.get("flood_event_id"),
            "date_from": date_from,
            "date_to": date_to,
            "scope_commune_ids": scope_commune_ids,
        }
    )
    zone_count = len(zone_ids)

    raw_snapshot_zones = summary.get("total_zones")
    snapshot_zone_count = int(raw_snapshot_zones) if raw_snapshot_zones is not None else None
    data_drift_warning: str | None = None
    if snapshot_zone_count is not None and zone_count != snapshot_zone_count:
        data_drift_warning = (
            f"Dữ liệu vùng ngập hiện tại ({zone_count} vùng) khác với thời điểm chốt báo cáo "
            f"({snapshot_zone_count} vùng). Bản đồ phản ánh hiện trạng dữ liệu mới nhất."
        )

    existing_tables = set(connection.introspection.table_names())
    has_admin_table = "administrative_boundary" in existing_tables
    has_water_table = "water" in existing_tables
    has_roads_table = "roads" in existing_tables

    scope_features: list[dict[str, Any]] = []
    current_zone_features: list[dict[str, Any]] = []
    peak_zone_features: list[dict[str, Any]] = []
    peak_wkt_pairs: list[tuple[int, str]] = []
    has_peak_difference = False

    if include_peak and zone_ids:
        peak_zone_features, peak_wkt_pairs, has_peak_difference = _resolve_peak_features_for_zones(
            zone_ids
        )

    with connection.cursor() as cursor:
        if has_admin_table and scope_commune_ids is not None:
            cursor.execute(
                """
                SELECT
                    ab.gid,
                    ab.commune_name,
                    ab.province_code,
                    ab.province_name,
                    ST_AsGeoJSON(ST_MakeValid(ST_Transform(ab.geom, 3405))),
                    ST_X(ST_PointOnSurface(ST_MakeValid(ST_Transform(ab.geom, 3405)))),
                    ST_Y(ST_PointOnSurface(ST_MakeValid(ST_Transform(ab.geom, 3405))))
                FROM administrative_boundary ab
                WHERE ab.gid = ANY(%s) AND ab.geom IS NOT NULL
                """,
                [scope_commune_ids],
            )
            for gid, cname, pcode, pname, gj, lx, ly in cursor.fetchall():
                if gj:
                    scope_features.append(
                        {
                            "gid": gid,
                            "commune_name": cname or "",
                            "province_code": pcode or "",
                            "province_name": pname or "",
                            "geojson": json.loads(gj),
                            "label_xy": (float(lx), float(ly)) if lx is not None and ly is not None else None,
                        }
                    )

        if zone_ids:
            cursor.execute(
                """
                SELECT
                    fz.id,
                    fz.code,
                    fz.severity_level,
                    fz.max_depth_cm,
                    ST_AsGeoJSON(ST_MakeValid(ST_Transform(fz.geom, 3405))),
                    ST_X(ST_PointOnSurface(ST_MakeValid(ST_Transform(fz.geom, 3405)))),
                    ST_Y(ST_PointOnSurface(ST_MakeValid(ST_Transform(fz.geom, 3405))))
                FROM flood_zones fz
                WHERE fz.id = ANY(%s) AND fz.geom IS NOT NULL
                ORDER BY fz.id
                """,
                [zone_ids],
            )
            for zid, zcode, sev, depth, gj, lx, ly in cursor.fetchall():
                if gj:
                    current_zone_features.append(
                        {
                            "id": zid,
                            "code": zcode,
                            "severity_level": sev or "LIGHT",
                            "max_depth_cm": depth,
                            "geojson": json.loads(gj),
                            "label_xy": (float(lx), float(ly)) if lx is not None and ly is not None else None,
                        }
                    )

        # Tính bounding box gốc trên EPSG:3405 (dùng chung cho Hiện tại & Đỉnh lũ để tỷ lệ khớp 1:1)
        bbox: tuple[float, float, float, float] | None = None
        if scope_features and scope_commune_ids is not None:
            cursor.execute(
                """
                SELECT
                    ST_XMin(ext), ST_YMin(ext), ST_XMax(ext), ST_YMax(ext)
                FROM (
                    SELECT ST_Extent(ST_MakeValid(ST_Transform(ab.geom, 3405))) AS ext
                    FROM administrative_boundary ab
                    WHERE ab.gid = ANY(%s) AND ab.geom IS NOT NULL
                ) q
                """,
                [scope_commune_ids],
            )
            row = cursor.fetchone()
            if row and all(v is not None for v in row):
                bbox = tuple(float(v) for v in row)  # type: ignore[assignment]
        if bbox is None and (current_zone_features or peak_zone_features):
            if peak_wkt_pairs:
                p_ids = [p[0] for p in peak_wkt_pairs]
                p_wkts = [p[1] for p in peak_wkt_pairs]
                cursor.execute(
                    """
                    WITH all_geoms AS (
                        SELECT ST_MakeValid(ST_Transform(fz.geom, 3405)) AS g3405
                        FROM flood_zones fz
                        WHERE fz.id = ANY(%s) AND fz.geom IS NOT NULL
                        UNION ALL
                        SELECT ST_MakeValid(ST_Transform(ST_GeomFromText(t.peak_wkt, 4326), 3405)) AS g3405
                        FROM UNNEST(%s::bigint[], %s::text[]) AS t(zone_id, peak_wkt)
                    )
                    SELECT ST_XMin(ext), ST_YMin(ext), ST_XMax(ext), ST_YMax(ext)
                    FROM (SELECT ST_Extent(g3405) AS ext FROM all_geoms) q
                    """,
                    [zone_ids, p_ids, p_wkts],
                )
            else:
                cursor.execute(
                    """
                    SELECT
                        ST_XMin(ext), ST_YMin(ext), ST_XMax(ext), ST_YMax(ext)
                    FROM (
                        SELECT ST_Extent(ST_MakeValid(ST_Transform(fz.geom, 3405))) AS ext
                        FROM flood_zones fz
                        WHERE fz.id = ANY(%s) AND fz.geom IS NOT NULL
                    ) q
                    """,
                    [zone_ids],
                )
            row = cursor.fetchone()
            if row and all(v is not None for v in row):
                bbox = tuple(float(v) for v in row)  # type: ignore[assignment]
        if bbox is None and has_admin_table:
            cursor.execute(
                """
                SELECT
                    ST_XMin(ext), ST_YMin(ext), ST_XMax(ext), ST_YMax(ext)
                FROM (
                    SELECT ST_Extent(ST_MakeValid(ST_Transform(ab.geom, 3405))) AS ext
                    FROM administrative_boundary ab
                    WHERE ab.geom IS NOT NULL
                ) q
                """
            )
            row = cursor.fetchone()
            if row and all(v is not None for v in row):
                bbox = tuple(float(v) for v in row)  # type: ignore[assignment]
        if bbox is None:
            bbox = DEFAULT_FALLBACK_BBOX_3405

        (xmin, ymin, xmax, ymax), map_aspect = _expand_extent(
            bbox, padding_ratio=0.07, min_aspect=0.88, max_aspect=1.38
        )

        context_features: list[dict[str, Any]] = []
        province_borders: list[dict[str, Any]] = []
        water_geoms: list[dict[str, Any]] = []
        major_road_geoms: list[dict[str, Any]] = []
        minor_road_geoms: list[dict[str, Any]] = []

        if has_admin_table:
            cursor.execute(
                """
                WITH env AS (
                    SELECT ST_MakeEnvelope(%s, %s, %s, %s, 3405) AS g3405,
                           ST_Transform(ST_MakeEnvelope(%s, %s, %s, %s, 3405), 4326) AS g4326
                )
                SELECT
                    ab.gid,
                    ab.commune_name,
                    ab.province_code,
                    ST_AsGeoJSON(
                        ST_Intersection(ST_MakeValid(ST_Transform(ab.geom, 3405)), env.g3405)
                    ),
                    ST_X(ST_PointOnSurface(ST_MakeValid(ST_Transform(ab.geom, 3405)))),
                    ST_Y(ST_PointOnSurface(ST_MakeValid(ST_Transform(ab.geom, 3405))))
                FROM administrative_boundary ab, env
                WHERE ab.geom IS NOT NULL
                  AND ab.geom && env.g4326
                  AND (%s::bigint[] IS NULL OR NOT (ab.gid = ANY(%s::bigint[])))
                  AND ST_Intersects(ST_MakeValid(ST_Transform(ab.geom, 3405)), env.g3405)
                """,
                [xmin, ymin, xmax, ymax, xmin, ymin, xmax, ymax, scope_commune_ids, scope_commune_ids],
            )
            for gid, cname, pcode, gj, lx, ly in cursor.fetchall():
                if gj:
                    context_features.append(
                        {
                            "gid": gid,
                            "commune_name": cname or "",
                            "province_code": pcode or "",
                            "geojson": json.loads(gj),
                            "label_xy": (float(lx), float(ly)) if lx is not None and ly is not None else None,
                        }
                    )

            cursor.execute(
                """
                WITH env AS (
                    SELECT ST_MakeEnvelope(%s, %s, %s, %s, 3405) AS g3405,
                           ST_Transform(ST_MakeEnvelope(%s, %s, %s, %s, 3405), 4326) AS g4326
                )
                SELECT ST_AsGeoJSON(
                    ST_Intersection(
                        ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_Transform(ab.geom, 3405)))),
                        (SELECT g3405 FROM env)
                    )
                )
                FROM administrative_boundary ab, env
                WHERE ab.geom IS NOT NULL
                  AND ab.geom && env.g4326
                  AND ST_Intersects(ST_MakeValid(ST_Transform(ab.geom, 3405)), env.g3405)
                GROUP BY COALESCE(NULLIF(TRIM(ab.province_code), ''), ab.province_name, '')
                """,
                [xmin, ymin, xmax, ymax, xmin, ymin, xmax, ymax],
            )
            province_borders = [json.loads(r[0]) for r in cursor.fetchall() if r[0]]

        if show_water and has_water_table:
            cursor.execute(
                """
                WITH env AS (
                    SELECT ST_MakeEnvelope(%s, %s, %s, %s, 3405) AS g3405,
                           ST_Transform(ST_MakeEnvelope(%s, %s, %s, %s, 3405), 4326) AS g4326
                )
                SELECT ST_AsGeoJSON(
                    ST_Intersection(ST_MakeValid(ST_Transform(w.geom, 3405)), env.g3405)
                )
                FROM water w, env
                WHERE w.geom IS NOT NULL
                  AND w.geom && env.g4326
                  AND ST_Intersects(ST_MakeValid(ST_Transform(w.geom, 3405)), env.g3405)
                LIMIT 600
                """,
                [xmin, ymin, xmax, ymax, xmin, ymin, xmax, ymax],
            )
            water_geoms = [json.loads(r[0]) for r in cursor.fetchall() if r[0]]

        if show_roads and has_roads_table:
            cursor.execute(
                """
                WITH env AS (
                    SELECT ST_MakeEnvelope(%s, %s, %s, %s, 3405) AS g3405,
                           ST_Transform(ST_MakeEnvelope(%s, %s, %s, %s, 3405), 4326) AS g4326
                )
                SELECT
                    r.fclass,
                    ST_AsGeoJSON(
                        ST_Intersection(ST_Transform(r.geom, 3405), env.g3405)
                    )
                FROM roads r, env
                WHERE r.geom IS NOT NULL
                  AND r.geom && env.g4326
                  AND r.fclass IN ('motorway', 'trunk', 'primary', 'secondary', 'tertiary')
                  AND ST_Intersects(ST_Transform(r.geom, 3405), env.g3405)
                LIMIT 800
                """,
                [xmin, ymin, xmax, ymax, xmin, ymin, xmax, ymax],
            )
            for _, gj in cursor.fetchall():
                if gj:
                    major_road_geoms.append(json.loads(gj))

            if len(major_road_geoms) < 30:
                cursor.execute(
                    """
                    WITH env AS (
                        SELECT ST_MakeEnvelope(%s, %s, %s, %s, 3405) AS g3405,
                               ST_Transform(ST_MakeEnvelope(%s, %s, %s, %s, 3405), 4326) AS g4326
                    )
                    SELECT ST_AsGeoJSON(
                        ST_Intersection(ST_Transform(r.geom, 3405), env.g3405)
                    )
                    FROM roads r, env
                    WHERE r.geom IS NOT NULL
                      AND r.geom && env.g4326
                      AND r.fclass IN ('residential', 'unclassified', 'service')
                      AND ST_Intersects(ST_Transform(r.geom, 3405), env.g3405)
                    LIMIT 300
                    """,
                    [xmin, ymin, xmax, ymax, xmin, ymin, xmax, ymax],
                )
                for (gj,) in cursor.fetchall():
                    if gj:
                        minor_road_geoms.append(json.loads(gj))

    is_repeated_report = report.report_type == FinalizedReport.ReportType.REPEATED_FLOOD
    repeated_min_events = int(params.get("repeated_min_events") or 2)
    current_repeated_geoms: list[dict[str, Any]] = []
    peak_repeated_geoms: list[dict[str, Any]] = []
    if is_repeated_report and zone_ids:
        current_repeated_geoms = _fetch_repeated_overlap_geoms(
            zone_ids=zone_ids,
            min_events=repeated_min_events,
            scope_commune_ids=scope_commune_ids,
        )
        if include_peak and peak_wkt_pairs:
            peak_repeated_geoms = _fetch_repeated_overlap_geoms(
                zone_ids=zone_ids,
                min_events=repeated_min_events,
                scope_commune_ids=scope_commune_ids,
                peak_wkt_pairs=peak_wkt_pairs,
            )

    return {
        "report": report,
        "params_display": params_display,
        "zone_count": zone_count,
        "snapshot_zone_count": snapshot_zone_count,
        "data_drift_warning": data_drift_warning,
        "scope_features": scope_features,
        "current_zone_features": current_zone_features,
        "peak_zone_features": peak_zone_features,
        "has_peak_difference": has_peak_difference,
        "context_features": context_features,
        "province_borders": province_borders,
        "water_geoms": water_geoms,
        "major_road_geoms": major_road_geoms,
        "minor_road_geoms": minor_road_geoms,
        "is_repeated_report": is_repeated_report,
        "repeated_min_events": repeated_min_events,
        "current_repeated_geoms": current_repeated_geoms,
        "peak_repeated_geoms": peak_repeated_geoms,
        "extent": (xmin, ymin, xmax, ymax),
        "map_aspect": map_aspect,
    }


def _draw_map_from_context(
    ctx: dict[str, Any],
    *,
    map_mode: str,
    show_water: bool,
    show_roads: bool,
    show_labels: bool,
    show_zone_labels: bool,
    map_title: str | None,
) -> dict[str, Any]:
    """Kết xuất ảnh PNG 300 DPI từ context nền đã tải (dùng chung cho CURRENT và PEAK)."""
    _configure_matplotlib_fonts()

    report: FinalizedReport = ctx["report"]
    params_display = ctx["params_display"]
    zone_count: int = ctx["zone_count"]
    snapshot_zone_count: int | None = ctx["snapshot_zone_count"]
    scope_features = ctx["scope_features"]
    context_features = ctx["context_features"]
    province_borders = ctx["province_borders"]
    water_geoms = ctx["water_geoms"]
    major_road_geoms = ctx["major_road_geoms"]
    minor_road_geoms = ctx["minor_road_geoms"]
    is_repeated_report: bool = ctx["is_repeated_report"]
    repeated_min_events: int = ctx["repeated_min_events"]
    xmin, ymin, xmax, ymax = ctx["extent"]
    map_aspect: float = ctx["map_aspect"]

    is_peak_mode = str(map_mode).upper() == "PEAK"
    zone_features = ctx["peak_zone_features"] if is_peak_mode else ctx["current_zone_features"]
    repeated_geoms = ctx["peak_repeated_geoms"] if is_peak_mode else ctx["current_repeated_geoms"]

    custom_title = (map_title or "").strip()
    if custom_title:
        resolved_title = (
            f"{custom_title} (THỜI ĐIỂM ĐỈNH LŨ)" if is_peak_mode else custom_title
        )
    else:
        area_phrase = _resolve_area_title_phrase(scope_features, params_display)
        resolved_title = (
            f"BẢN ĐỒ NGẬP LỤT THỜI ĐIỂM ĐỈNH LŨ TRÊN ĐỊA BÀN {area_phrase.upper()}"
            if is_peak_mode
            else f"BẢN ĐỒ HIỆN TRẠNG NGẬP LỤT TRÊN ĐỊA BÀN {area_phrase.upper()}"
        )
    wrapped_title = textwrap.fill(resolved_title, width=58)
    title_lines_count = wrapped_title.count("\n") + 1

    fig_w_in = 7.6
    ax_w_frac = 0.80
    ax_w_in = fig_w_in * ax_w_frac
    ax_h_in = ax_w_in / map_aspect
    top_pad_in = 0.72 + (title_lines_count - 1) * 0.22
    bottom_pad_in = 1.56
    fig_h_in = top_pad_in + ax_h_in + bottom_pad_in

    ax_x0 = (1.0 - ax_w_frac) * 0.5
    ax_y0 = bottom_pad_in / fig_h_in
    ax_h_frac = ax_h_in / fig_h_in

    fig = plt.figure(figsize=(fig_w_in, fig_h_in), dpi=300, facecolor="#ffffff")
    ax = fig.add_axes([ax_x0, ax_y0, ax_w_frac, ax_h_frac], facecolor="#f8fafc")
    ax.set_xlim(xmin, xmax)
    ax.set_ylim(ymin, ymax)
    ax.set_aspect("equal", adjustable="box")

    # 1. Nền hành chính lân cận
    for ctx_unit in context_features:
        _plot_geojson_polygons(
            ax,
            ctx_unit["geojson"],
            facecolor="#f1f5f9",
            edgecolor="#cbd5e1",
            linewidth=0.65,
            linestyle="-",
            zorder=1,
        )

    # 2. Phạm vi đơn vị báo cáo (nếu có scope)
    for sc in scope_features:
        _plot_geojson_polygons(
            ax,
            sc["geojson"],
            facecolor="#ffffff",
            edgecolor="#475569",
            linewidth=0.95,
            linestyle="--",
            zorder=2,
        )

    # 3. Thủy hệ
    if show_water:
        for wg in water_geoms:
            _plot_geojson_polygons(
                ax,
                wg,
                facecolor="#bae6fd",
                edgecolor="#38bdf8",
                linewidth=0.6,
                alpha=0.9,
                zorder=3,
            )

    # 4. Giao thông
    if show_roads:
        minor_lines = [arr for gj in minor_road_geoms for arr in _geojson_to_line_arrays(gj)]
        if minor_lines:
            ax.add_collection(
                LineCollection(
                    minor_lines,
                    colors="#cbd5e1",
                    linewidths=0.55,
                    alpha=0.85,
                    zorder=4,
                )
            )
        major_lines = [arr for gj in major_road_geoms for arr in _geojson_to_line_arrays(gj)]
        if major_lines:
            ax.add_collection(
                LineCollection(
                    major_lines,
                    colors="#94a3b8",
                    linewidths=1.0,
                    alpha=0.9,
                    zorder=4,
                )
            )

    # 5. Ranh giới tỉnh/thành phố nhấn nhẹ
    for pgeom in province_borders:
        _plot_geojson_polygons(
            ax,
            pgeom,
            facecolor="none",
            edgecolor="#1e293b",
            linewidth=1.15,
            linestyle="-.",
            zorder=5,
        )

    # 6. Các vùng ngập theo mức độ
    zone_alpha = 0.35 if is_repeated_report else 0.72
    for zf in zone_features:
        style = SEVERITY_STYLE_MAP.get(zf["severity_level"], SEVERITY_STYLE_MAP["LIGHT"])
        _plot_geojson_polygons(
            ax,
            zf["geojson"],
            facecolor=style["fill"],
            edgecolor=style["edge"],
            linewidth=1.0,
            alpha=zone_alpha,
            zorder=6,
        )

    # 7. Vùng ngập lặp lại (nếu là REPEATED_FLOOD)
    if is_repeated_report:
        for rgeom in repeated_geoms:
            _plot_geojson_polygons(
                ax,
                rgeom,
                facecolor="#9333ea",
                edgecolor="#581c87",
                linewidth=1.4,
                alpha=0.72,
                hatch="///",
                zorder=7,
            )

    # 8. Nhãn tên xã/phường
    if show_labels:
        placed_points: list[tuple[float, float]] = []
        min_dist_sq = ((xmax - xmin) * 0.085) ** 2
        label_candidates = scope_features + context_features
        for item in label_candidates:
            xy = item.get("label_xy")
            name = (item.get("commune_name") or "").strip()
            if not xy or not name:
                continue
            lx, ly = xy
            if not (xmin + 0.09 * (xmax - xmin) <= lx <= xmax - 0.09 * (xmax - xmin)):
                continue
            if not (ymin + 0.09 * (ymax - ymin) <= ly <= ymax - 0.09 * (ymax - ymin)):
                continue
            if any((lx - px) ** 2 + (ly - py) ** 2 < min_dist_sq for px, py in placed_points):
                continue
            placed_points.append((lx, ly))
            is_scope = item in scope_features
            ax.text(
                lx,
                ly,
                name,
                ha="center",
                va="center",
                fontsize=7.2 if is_scope else 6.4,
                fontweight="bold" if is_scope else "normal",
                color="#0f172a" if is_scope else "#475569",
                clip_on=True,
                bbox={
                    "boxstyle": "round,pad=0.15",
                    "facecolor": "#ffffff",
                    "edgecolor": "none",
                    "alpha": 0.72,
                },
                zorder=10,
            )
            if len(placed_points) >= 22:
                break

    # 9. Nhãn mã vùng ngập (tùy chọn)
    if show_zone_labels and zone_features:
        for zf in zone_features[:35]:
            xy = zf.get("label_xy")
            if not xy:
                continue
            lx, ly = xy
            if not (xmin <= lx <= xmax and ymin <= ly <= ymax):
                continue
            ax.text(
                lx,
                ly,
                f"{zf['code']}\n({zf['max_depth_cm']} cm)",
                ha="center",
                va="center",
                fontsize=6.0,
                fontweight="bold",
                color="#0f172a",
                bbox={
                    "boxstyle": "round,pad=0.15",
                    "facecolor": "#fffbeb",
                    "edgecolor": "#94a3b8",
                    "linewidth": 0.5,
                    "alpha": 0.85,
                },
                zorder=11,
            )

    # Ghi chú nếu không còn vùng ngập hiệu lực
    if zone_count == 0:
        ax.text(
            0.5,
            0.5,
            "Không có vùng ngập hiệu lực trên dữ liệu bản đồ hiện tại",
            transform=ax.transAxes,
            ha="center",
            va="center",
            fontsize=8.5,
            fontweight="bold",
            color="#475569",
            bbox={
                "boxstyle": "round,pad=0.4",
                "facecolor": "#ffffff",
                "edgecolor": "#94a3b8",
                "alpha": 0.92,
            },
            zorder=14,
        )

    # 10. Lưới tọa độ WGS 84, Mũi tên Bắc, Thanh tỷ lệ
    extent_width_m = xmax - xmin
    scale_text = _choose_nice_scale(extent_width_m)
    _draw_wgs84_graticule_and_neatline(ax, xmin=xmin, ymin=ymin, xmax=xmax, ymax=ymax)
    _draw_north_arrow(ax, map_aspect=map_aspect)
    _draw_scale_bar(ax, extent_width_m=extent_width_m, scale_text=scale_text)

    # 11. Khung ngoài nét đôi bám đối xứng tuyệt đối theo vị trí thực của ax
    ax_pos = ax.get_position()
    pad_lr = 0.36 / fig_w_in
    pad_tb = 0.29 / fig_h_in
    outer_x0 = ax_pos.x0 - pad_lr
    outer_y0 = ax_pos.y0 - pad_tb
    outer_w = ax_pos.width + 2.0 * pad_lr
    outer_h = ax_pos.height + 2.0 * pad_tb
    outer_frame = Rectangle(
        (outer_x0, outer_y0),
        outer_w,
        outer_h,
        transform=fig.transFigure,
        facecolor="none",
        edgecolor="#0f172a",
        linewidth=1.45,
        zorder=20,
    )
    fig.add_artist(outer_frame)

    # 12. Tiêu đề bản đồ duy nhất phía trên (không có dòng phụ dài)
    title_y = outer_y0 + outer_h + (0.13 / fig_h_in) + (title_lines_count - 1) * (0.18 / fig_h_in)
    fig.text(
        0.5,
        min(0.985, title_y + 0.015),
        wrapped_title,
        ha="center",
        va="bottom" if title_lines_count == 1 else "center",
        fontsize=10.6,
        fontweight="bold",
        color="#0f172a",
        linespacing=1.25,
    )

    # 13. Bảng chú giải (Legend) bên dưới khung bản đồ
    legend_handles: list[Any] = [
        Line2D([0], [0], color="#1e293b", lw=1.2, ls="-.", label="Ranh giới tỉnh/TP"),
        Line2D([0], [0], color="#475569", lw=0.95, ls="--", label="Phạm vi báo cáo"),
        Patch(facecolor="#f1f5f9", edgecolor="#cbd5e1", lw=0.7, label="Đơn vị lân cận"),
    ]
    for key in ("LIGHT", "MODERATE", "SEVERE", "EXTREME"):
        st = SEVERITY_STYLE_MAP[key]
        legend_handles.append(
            Patch(
                facecolor=st["fill"],
                edgecolor=st["edge"],
                lw=0.9,
                alpha=0.75,
                label=f"Ngập {st['label']}",
            )
        )
    if is_repeated_report:
        legend_handles.append(
            Patch(
                facecolor="#9333ea",
                edgecolor="#581c87",
                lw=1.1,
                alpha=0.75,
                hatch="///",
                label=f"Ngập lặp lại (≥ {repeated_min_events} đợt)",
            )
        )
    if show_water:
        legend_handles.append(
            Patch(facecolor="#bae6fd", edgecolor="#38bdf8", lw=0.7, label="Thủy hệ")
        )
    if show_roads:
        legend_handles.append(
            Line2D([0], [0], color="#94a3b8", lw=1.2, label="Giao thông chính")
        )

    legend = fig.legend(
        handles=legend_handles,
        loc="upper center",
        bbox_to_anchor=(0.5, outer_y0 - (0.10 / fig_h_in)),
        ncol=4,
        frameon=True,
        facecolor="#ffffff",
        edgecolor="#94a3b8",
        fontsize=6.8,
        title="CHÚ GIẢI",
        title_fontsize=7.3,
        handlelength=1.7,
        columnspacing=1.1,
        borderpad=0.45,
    )
    legend.get_title().set_fontweight("bold")

    # 14. Dòng thông tin hệ quy chiếu & nguồn ở chân bản đồ
    footer_text = (
        "Hệ quy chiếu: VN-2000 / UTM Zone 48N (EPSG:3405) — Lưới tọa độ WGS 84  |  "
        f"Nguồn: Hệ thống GIS Quản lý Ngập lụt • Mã báo cáo: {report.code} (v{report.version_number})"
    )
    fig.text(
        0.5,
        0.016,
        footer_text,
        ha="center",
        va="bottom",
        fontsize=6.5,
        color="#334155",
    )

    buf = io.BytesIO()
    fig.savefig(buf, format="png", dpi=300)
    plt.close(fig)

    png_bytes = buf.getvalue()
    encoded = base64.b64encode(png_bytes).decode("ascii")
    return {
        "png_bytes": png_bytes,
        "image_data_url": f"data:image/png;base64,{encoded}",
        "scale_text": scale_text,
        "zone_count": zone_count,
        "snapshot_zone_count": snapshot_zone_count,
        "data_drift_warning": ctx["data_drift_warning"],
        "has_peak_difference": ctx["has_peak_difference"],
    }


def render_report_map(
    report: FinalizedReport,
    *,
    show_water: bool = True,
    show_roads: bool = True,
    show_labels: bool = True,
    show_zone_labels: bool = False,
    map_title: str | None = None,
    map_mode: str = "CURRENT",
) -> dict[str, Any]:
    """Dựng ảnh bản đồ PNG 300 DPI chuẩn quy chuẩn nhà nước cho Hiện tại hoặc Đỉnh lũ."""
    is_peak = str(map_mode).upper() == "PEAK"
    ctx = _load_report_map_context(
        report,
        show_water=show_water,
        show_roads=show_roads,
        include_peak=is_peak,
    )
    return _draw_map_from_context(
        ctx,
        map_mode="PEAK" if is_peak else "CURRENT",
        show_water=show_water,
        show_roads=show_roads,
        show_labels=show_labels,
        show_zone_labels=show_zone_labels,
        map_title=map_title,
    )


def render_report_maps_bundle(
    report: FinalizedReport,
    *,
    show_water: bool = True,
    show_roads: bool = True,
    show_labels: bool = True,
    show_zone_labels: bool = False,
    map_title: str | None = None,
) -> dict[str, Any]:
    """Dựng đồng thời Bản đồ hiện trạng và Bản đồ thời điểm đỉnh lũ dùng chung nền & tỷ lệ."""
    ctx = _load_report_map_context(
        report,
        show_water=show_water,
        show_roads=show_roads,
        include_peak=True,
    )
    current_map = _draw_map_from_context(
        ctx,
        map_mode="CURRENT",
        show_water=show_water,
        show_roads=show_roads,
        show_labels=show_labels,
        show_zone_labels=show_zone_labels,
        map_title=map_title,
    )
    peak_map = _draw_map_from_context(
        ctx,
        map_mode="PEAK",
        show_water=show_water,
        show_roads=show_roads,
        show_labels=show_labels,
        show_zone_labels=show_zone_labels,
        map_title=map_title,
    )
    return {
        "current": current_map,
        "peak": peak_map,
        "has_peak_difference": ctx["has_peak_difference"],
    }
