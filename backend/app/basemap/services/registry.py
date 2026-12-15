from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from django.db import models

from basemap.models import (
    AdministrativeBoundary,
    Buildings,
    Pois,
    PoisA,
    Roads,
    Water,
)

GeomFamily = Literal["POLYGON", "LINE", "POINT"]


@dataclass(frozen=True)
class ColumnSpec:
    name: str
    label: str
    data_type: Literal["text", "smallint", "float"] = "text"
    max_length: int | None = None
    aliases: tuple[str, ...] = ()


@dataclass(frozen=True)
class BasemapLayerSpec:
    layer_key: str
    name: str
    description: str
    model: type[models.Model]
    db_table: str
    geometry_type: str
    geom_family: GeomFamily
    default_source: str
    breakdown_field: str
    breakdown_label: str
    columns: tuple[ColumnSpec, ...]
    viewport_default_limit: int = 800
    viewport_max_limit: int = 1500


BASEMAP_SPECS: tuple[BasemapLayerSpec, ...] = (
    BasemapLayerSpec(
        layer_key="administrative_boundary",
        name="Ranh giới hành chính",
        description="Ranh giới tỉnh/thành phố và xã/phường phục vụ phân quyền, thống kê và cắt vùng ngập.",
        model=AdministrativeBoundary,
        db_table="administrative_boundary",
        geometry_type="MultiPolygon",
        geom_family="POLYGON",
        default_source="Cục Đo đạc, Bản đồ và Thông tin địa lý",
        breakdown_field="province_name",
        breakdown_label="Tỉnh / Thành phố",
        columns=(
            ColumnSpec(
                name="province_code",
                label="Mã tỉnh",
                max_length=254,
                aliases=("ma_tinh", "province_c", "matinh", "adm1_pcode", "pcode_1"),
            ),
            ColumnSpec(
                name="province_name",
                label="Tên tỉnh / thành phố",
                max_length=254,
                aliases=("ten_tinh", "tinh", "province", "tentinh", "adm1_vi", "adm1_en"),
            ),
            ColumnSpec(
                name="commune_code",
                label="Mã xã / phường",
                max_length=15,
                aliases=("ma_xa", "commune_c", "maxa", "adm3_pcode", "adm2_pcode", "ward_code"),
            ),
            ColumnSpec(
                name="commune_name",
                label="Tên xã / phường",
                max_length=254,
                aliases=("ten_xa", "xa", "phuong", "commune", "tenxa", "ward_name", "name"),
            ),
            ColumnSpec(
                name="population",
                label="Dân số",
                max_length=254,
                aliases=("dan_so", "danso", "pop"),
            ),
            ColumnSpec(
                name="area",
                label="Diện tích (thuộc tính)",
                max_length=254,
                aliases=("dien_tich", "dientich", "area_km2", "area_ha"),
            ),
            ColumnSpec(
                name="note",
                label="Ghi chú",
                max_length=254,
                aliases=("ghi_chu", "ghichu", "remark", "description"),
            ),
        ),
        viewport_default_limit=500,
        viewport_max_limit=1000,
    ),
    BasemapLayerSpec(
        layer_key="roads",
        name="Mạng lưới giao thông",
        description="Các tuyến đường bộ phục vụ phân tích tuyến đường bị ngập và cảnh báo đường trên cao.",
        model=Roads,
        db_table="roads",
        geometry_type="MultiLineString",
        geom_family="LINE",
        default_source="OpenStreetMap (OSM)",
        breakdown_field="fclass",
        breakdown_label="Loại đường",
        columns=(
            ColumnSpec(name="osm_id", label="OSM ID", max_length=12, aliases=("osmid", "id_osm")),
            ColumnSpec(name="code", label="Mã phân loại", data_type="smallint", aliases=("ma", "type_code")),
            ColumnSpec(name="fclass", label="Loại đường (fclass)", max_length=28, aliases=("highway", "road_type", "loai")),
            ColumnSpec(name="name", label="Tên đường", max_length=100, aliases=("ten", "ten_duong", "street")),
            ColumnSpec(name="ref", label="Số hiệu tuyến", max_length=20, aliases=("so_hieu", "route_ref")),
            ColumnSpec(name="oneway", label="Một chiều", max_length=1, aliases=("mot_chieu",)),
            ColumnSpec(name="maxspeed", label="Tốc độ tối đa", data_type="smallint", aliases=("toc_do", "speed")),
            ColumnSpec(name="layer", label="Cao độ tầng (layer)", data_type="float", aliases=("z_order", "tang")),
            ColumnSpec(name="bridge", label="Cầu (T/F)", max_length=1, aliases=("cau", "is_bridge")),
            ColumnSpec(name="tunnel", label="Hầm (T/F)", max_length=1, aliases=("ham", "is_tunnel")),
        ),
        viewport_default_limit=800,
        viewport_max_limit=1500,
    ),
    BasemapLayerSpec(
        layer_key="buildings",
        name="Công trình / Tòa nhà",
        description="Dữ liệu đa giác công trình, nhà ở, trường học, bệnh viện để đánh giá thiệt hại.",
        model=Buildings,
        db_table="buildings",
        geometry_type="MultiPolygon",
        geom_family="POLYGON",
        default_source="OpenStreetMap (OSM)",
        breakdown_field="fclass",
        breakdown_label="Loại công trình",
        columns=(
            ColumnSpec(name="osm_id", label="OSM ID", max_length=12, aliases=("osmid", "id_osm")),
            ColumnSpec(name="code", label="Mã phân loại", data_type="smallint", aliases=("ma",)),
            ColumnSpec(name="fclass", label="Loại công trình (fclass)", max_length=28, aliases=("building", "loai")),
            ColumnSpec(name="name", label="Tên công trình", max_length=100, aliases=("ten", "ten_cong_trinh")),
            ColumnSpec(name="type", label="Kiểu chi tiết", max_length=20, aliases=("kieu", "subtype")),
        ),
        viewport_default_limit=800,
        viewport_max_limit=1500,
    ),
    BasemapLayerSpec(
        layer_key="pois",
        name="Địa điểm POI (Điểm)",
        description="Các địa điểm quan trọng dạng điểm (trường học, bệnh viện, cơ quan, chợ...).",
        model=Pois,
        db_table="poins",
        geometry_type="Point",
        geom_family="POINT",
        default_source="OpenStreetMap (OSM)",
        breakdown_field="fclass",
        breakdown_label="Loại địa điểm",
        columns=(
            ColumnSpec(name="osm_id", label="OSM ID", max_length=12, aliases=("osmid", "id_osm")),
            ColumnSpec(name="code", label="Mã phân loại", data_type="smallint", aliases=("ma",)),
            ColumnSpec(name="fclass", label="Loại địa điểm (fclass)", max_length=28, aliases=("amenity", "category", "loai", "type")),
            ColumnSpec(name="name", label="Tên địa điểm", max_length=100, aliases=("ten", "ten_dia_diem", "title")),
        ),
        viewport_default_limit=800,
        viewport_max_limit=1500,
    ),
    BasemapLayerSpec(
        layer_key="pois_a",
        name="Địa điểm POI (Vùng)",
        description="Khuôn viên các địa điểm quan trọng dạng đa giác (khuôn viên trường học, bệnh viện, công viên...).",
        model=PoisA,
        db_table="poins_a",
        geometry_type="MultiPolygon",
        geom_family="POLYGON",
        default_source="OpenStreetMap (OSM)",
        breakdown_field="fclass",
        breakdown_label="Loại khu vực",
        columns=(
            ColumnSpec(name="osm_id", label="OSM ID", max_length=12, aliases=("osmid", "id_osm")),
            ColumnSpec(name="code", label="Mã phân loại", data_type="smallint", aliases=("ma",)),
            ColumnSpec(name="fclass", label="Loại khu vực (fclass)", max_length=28, aliases=("amenity", "category", "loai", "type")),
            ColumnSpec(name="name", label="Tên khu vực", max_length=100, aliases=("ten", "ten_khu_vuc", "title")),
        ),
        viewport_default_limit=800,
        viewport_max_limit=1500,
    ),
    BasemapLayerSpec(
        layer_key="water",
        name="Mặt nước / Thủy văn",
        description="Sông, hồ, kênh rạch và vùng mặt nước phục vụ tham chiếu bản đồ ngập.",
        model=Water,
        db_table="water",
        geometry_type="MultiPolygon",
        geom_family="POLYGON",
        default_source="OpenStreetMap (OSM)",
        breakdown_field="fclass",
        breakdown_label="Loại mặt nước",
        columns=(
            ColumnSpec(name="osm_id", label="OSM ID", max_length=12, aliases=("osmid", "id_osm")),
            ColumnSpec(name="code", label="Mã phân loại", data_type="smallint", aliases=("ma",)),
            ColumnSpec(name="fclass", label="Loại mặt nước (fclass)", max_length=28, aliases=("natural", "water", "loai", "type")),
            ColumnSpec(name="name", label="Tên sông / hồ", max_length=100, aliases=("ten", "ten_song_ho")),
        ),
        viewport_default_limit=800,
        viewport_max_limit=1500,
    ),
)

BASEMAP_REGISTRY: dict[str, BasemapLayerSpec] = {
    spec.layer_key: spec for spec in BASEMAP_SPECS
}


def get_basemap_spec(layer_key: str) -> BasemapLayerSpec:
    """Tra cứu cấu hình bộ dữ liệu nền theo layer_key."""
    spec = BASEMAP_REGISTRY.get(layer_key)
    if spec is None:
        from rest_framework.exceptions import NotFound

        raise NotFound(f"Không tìm thấy bộ dữ liệu nền '{layer_key}'.")
    return spec
