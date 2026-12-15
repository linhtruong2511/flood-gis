import base64
import csv
from decimal import Decimal
from datetime import timedelta
import io
import json
from unittest.mock import patch
import xml.etree.ElementTree as ET
import zipfile

from docx import Document as DocxDocument
from docx.enum.section import WD_ORIENT

from django.contrib.gis.geos import (
    LineString, MultiLineString, MultiPolygon, Point, Polygon,
)
from django.core.cache import cache
from django.db import connection
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.urls import reverse
from django.utils import timezone
import shutil
import tempfile
from rest_framework import status
from rest_framework.test import APITestCase

from basemap.models import (
    AdministrativeBoundary,
    Buildings,
    Pois,
    PoisA,
    Roads,
    Water,
)
from flood.models import (
    AuditLog,
    FinalizedReport,
    FinalizedReportDocument,
    FloodEvent,
    FloodNotification,
    FloodZone,
    ReportDocumentProfile,
)
from flood.services import _build_impact_cache_key, get_flood_zone_spatial_impact
from users.models import User, UserAdministrativeUnit


def ensure_basemap_tables():
    """Tạo các bảng basemap (managed=False) trong DB test nếu chưa tồn tại."""
    existing = connection.introspection.table_names()
    with connection.schema_editor() as editor:
        for model in (Roads, Buildings, Pois, PoisA, AdministrativeBoundary):
            if model._meta.db_table not in existing:
                editor.create_model(model)


class FloodZoneImpactTest(TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        ensure_basemap_tables()

    def setUp(self):
        user = User.objects.create(username="tester")

        polygon = Polygon.from_bbox((105.80, 21.00, 105.81, 21.01))
        self.zone = FloodZone.objects.create(
            code="FZ-TEST-001",
            boundary_type=FloodZone.BoundaryType.SURVEYED,
            geom=MultiPolygon(polygon, srid=4326),
            started_at=timezone.now(),
            max_depth_cm=40,
            area_ha=Decimal("115.0000"),
            created_by=user,
        )

        road = dict(code=5111, bridge="F", tunnel="F", fclass="residential",
                    oneway="B", maxspeed=40)
        Roads.objects.create(
            osm_id="1", name="Duong ngap", **road,
            geom=MultiLineString(
                LineString((105.79, 21.005), (105.82, 21.005)), srid=4326),
        )
        Roads.objects.create(
            osm_id="2", name="Duong khong ngap", **road,
            geom=MultiLineString(
                LineString((105.79, 21.05), (105.82, 21.05)), srid=4326),
        )

        poin = dict(code=2001, fclass="school")
        Pois.objects.create(osm_id="10", name="Trong vung", **poin,
                             geom=Point(105.805, 21.005, srid=4326))
        Pois.objects.create(osm_id="11", name="Ngoai vung", **poin,
                             geom=Point(105.85, 21.005, srid=4326))

        PoisA.objects.create(
            osm_id="12",
            name="Khuon vien",
            **poin,
            geom=MultiPolygon(
                Polygon.from_bbox((105.805, 21.005, 105.807, 21.007)), srid=4326
            ),
        )
        PoisA.objects.create(
            osm_id="13",
            name="Khuon vien ngoai vung",
            **poin,
            geom=MultiPolygon(
                Polygon.from_bbox((105.830, 21.005, 105.832, 21.007)), srid=4326
            ),
        )

        # Công trình nằm vắt ngang mép phải: một nửa bị ngập
        for osm_id, name, bbox in (
            ("20", "Nha ngap mot nua", (105.8095, 21.004, 105.8105, 21.005)),
            ("21", "Nha khong ngap", (105.820, 21.004, 105.821, 21.005)),
        ):
            Buildings.objects.create(
                osm_id=osm_id, name=name, code=1500, fclass="building",
                geom=MultiPolygon(Polygon.from_bbox(bbox), srid=4326),
            )

    def test_impact(self):
        result = get_flood_zone_spatial_impact(self.zone)

        self.assertEqual(result["summary"]["total_affected_roads"], 1)
        road = result["affected_roads"][0]
        self.assertEqual(road["name"], "Duong ngap")
        # 0.01 độ kinh tại vĩ độ 21 dài khoảng 1039 m
        self.assertAlmostEqual(road["flooded_length_m"], 1039, delta=5)
        self.assertEqual(road["flooded_segment_geojson"]["type"], "LineString")

        self.assertEqual(result["summary"]["total_affected_buildings"], 1)
        building = result["affected_buildings"][0]
        self.assertEqual(building["name"], "Nha ngap mot nua")
        # Nửa bị ngập khoảng 52 m x 111 m
        self.assertAlmostEqual(building["flooded_area_m2"], 5755, delta=30)

        self.assertCountEqual([p["name"] for p in result["affected_pois"]],
                              ["Trong vung", "Khuon vien"])

    def test_impact_without_geom_skips_geojson_but_keeps_metrics(self):
        with_geom = get_flood_zone_spatial_impact(self.zone, include_geom=True)
        without_geom = get_flood_zone_spatial_impact(self.zone, include_geom=False)

        self.assertEqual(without_geom["summary"], with_geom["summary"])
        self.assertEqual(len(without_geom["affected_roads"]), 1)
        road = without_geom["affected_roads"][0]
        self.assertEqual(road["name"], "Duong ngap")
        self.assertEqual(
            road["flooded_length_m"],
            with_geom["affected_roads"][0]["flooded_length_m"],
        )
        self.assertIsNone(road["flooded_segment_geojson"])

        self.assertEqual(len(without_geom["affected_buildings"]), 1)
        building = without_geom["affected_buildings"][0]
        self.assertEqual(building["name"], "Nha ngap mot nua")
        self.assertEqual(
            building["flooded_area_m2"],
            with_geom["affected_buildings"][0]["flooded_area_m2"],
        )
        self.assertIsNone(building["flooded_part_geojson"])

    def test_impact_pagination_preserves_summary(self):
        Roads.objects.create(
            osm_id="3",
            name="Duong ngap ngan",
            code=5111,
            bridge="F",
            tunnel="F",
            fclass="residential",
            oneway="B",
            maxspeed=40,
            geom=MultiLineString(
                LineString((105.802, 21.002), (105.804, 21.002)), srid=4326
            ),
        )
        Buildings.objects.create(
            osm_id="22",
            name="Nha ngap toan bo",
            code=1500,
            fclass="building",
            geom=MultiPolygon(
                Polygon.from_bbox((105.802, 21.002, 105.804, 21.004)), srid=4326
            ),
        )

        full = get_flood_zone_spatial_impact(self.zone, include_geom=False)
        page1 = get_flood_zone_spatial_impact(
            self.zone, include_geom=False, limit=1, offset=0
        )
        page2 = get_flood_zone_spatial_impact(
            self.zone, include_geom=False, limit=1, offset=1
        )
        empty_page = get_flood_zone_spatial_impact(
            self.zone, include_geom=False, limit=0, offset=0
        )

        self.assertEqual(full["summary"]["total_affected_roads"], 2)
        self.assertEqual(full["summary"]["total_affected_buildings"], 2)
        self.assertEqual(full["summary"]["total_affected_pois"], 2)

        for paged in (page1, page2, empty_page):
            self.assertEqual(paged["summary"], full["summary"])

        self.assertEqual(len(page1["affected_roads"]), 1)
        self.assertEqual(len(page2["affected_roads"]), 1)
        self.assertEqual(
            [r["id"] for r in page1["affected_roads"] + page2["affected_roads"]],
            [r["id"] for r in full["affected_roads"]],
        )
        self.assertEqual(empty_page["affected_roads"], [])
        self.assertEqual(empty_page["affected_buildings"], [])
        self.assertEqual(empty_page["affected_pois"], [])

        with self.assertRaises(ValueError):
            get_flood_zone_spatial_impact(self.zone, offset=-1)
        with self.assertRaises(ValueError):
            get_flood_zone_spatial_impact(self.zone, limit=-1)

    def test_impact_cache_hit_skips_postgis_queries_for_same_params(self):
        cache.clear()
        self.addCleanup(cache.clear)

        with self.assertNumQueries(5):
            first = get_flood_zone_spatial_impact(
                self.zone, include_geom=False, limit=1, offset=0
            )

        with (
            patch("flood.services.zone_impact_service._get_affected_roads") as mock_roads,
            patch("flood.services.zone_impact_service._get_affected_buildings") as mock_buildings,
            patch("flood.services.zone_impact_service._get_affected_pois") as mock_pois,
            patch("flood.services.zone_impact_service._get_affected_admin_units") as mock_admin_units,
            self.assertNumQueries(0),
        ):
            second = get_flood_zone_spatial_impact(
                self.zone, include_geom=False, limit=1, offset=0
            )

        mock_roads.assert_not_called()
        mock_buildings.assert_not_called()
        mock_pois.assert_not_called()
        mock_admin_units.assert_not_called()
        self.assertEqual(second, first)

        # Tham số khác (include_geom=True) phải dùng cache key riêng và chạy lại truy vấn
        with self.assertNumQueries(5):
            with_geom = get_flood_zone_spatial_impact(
                self.zone, include_geom=True, limit=1, offset=0
            )
        self.assertIsNotNone(with_geom["affected_roads"][0]["flooded_segment_geojson"])

    def test_impact_cache_misses_when_zone_updated_at_changes(self):
        cache.clear()
        self.addCleanup(cache.clear)

        old_updated_at = self.zone.updated_at
        old_key = _build_impact_cache_key(
            self.zone.id, old_updated_at, include_geom=False, limit=None, offset=0
        )

        with self.assertNumQueries(5):
            first = get_flood_zone_spatial_impact(self.zone, include_geom=False)

        self.assertEqual(first["summary"]["total_affected_roads"], 1)
        self.assertEqual(first["summary"]["total_affected_buildings"], 1)
        self.assertEqual(first["summary"]["total_affected_pois"], 2)
        self.assertIsNotNone(cache.get(old_key))

        # Mở rộng hình học và lưu lại để updated_at thay đổi -> tự động miss cache cũ
        self.zone.geom = MultiPolygon(
            Polygon.from_bbox((105.80, 21.00, 105.86, 21.06)), srid=4326
        )
        self.zone.save()
        if self.zone.updated_at <= old_updated_at:
            FloodZone.objects.filter(pk=self.zone.pk).update(
                updated_at=old_updated_at + timedelta(seconds=1)
            )
            self.zone.refresh_from_db()

        new_key = _build_impact_cache_key(
            self.zone.id, self.zone.updated_at, include_geom=False, limit=None, offset=0
        )
        self.assertNotEqual(new_key, old_key)

        with self.assertNumQueries(5):
            updated = get_flood_zone_spatial_impact(self.zone, include_geom=False)

        self.assertEqual(updated["summary"]["total_affected_roads"], 2)
        self.assertEqual(updated["summary"]["total_affected_buildings"], 2)
        self.assertEqual(updated["summary"]["total_affected_pois"], 4)
        self.assertIsNotNone(cache.get(new_key))

        with self.assertNumQueries(0):
            cached_updated = get_flood_zone_spatial_impact(
                self.zone, include_geom=False
            )
        self.assertEqual(cached_updated, updated)

    def test_impact_excludes_bridges_and_flags_elevated_layer_roads(self):
        # Cầu (bridge="T") phải bị loại hoàn toàn khỏi kết quả thống kê
        Roads.objects.create(
            osm_id="30",
            name="Cau Nhat Tan",
            code=5112,
            bridge="T",
            tunnel="F",
            layer=2.0,
            fclass="trunk",
            oneway="F",
            maxspeed=80,
            geom=MultiLineString(
                LineString((105.801, 21.006), (105.809, 21.006)), srid=4326
            ),
        )
        # Đường trên cao không gắn cờ cầu (bridge="F", layer > 0) vẫn giữ lại kèm cảnh báo
        Roads.objects.create(
            osm_id="31",
            name="Vanh dai 3 tren cao",
            code=5131,
            bridge="F",
            tunnel="F",
            layer=2.0,
            fclass="motorway_link",
            oneway="F",
            maxspeed=60,
            geom=MultiLineString(
                LineString((105.802, 21.007), (105.805, 21.007)), srid=4326
            ),
        )
        # Hầm (layer < 0) không bị đánh dấu cảnh báo trên cao
        Roads.objects.create(
            osm_id="32",
            name="Ham chui",
            code=5113,
            bridge="F",
            tunnel="T",
            layer=-1.0,
            fclass="primary",
            oneway="F",
            maxspeed=50,
            geom=MultiLineString(
                LineString((105.802, 21.008), (105.804, 21.008)), srid=4326
            ),
        )

        full = get_flood_zone_spatial_impact(self.zone, include_geom=False)
        paged = get_flood_zone_spatial_impact(
            self.zone, include_geom=False, limit=1, offset=0
        )

        road_ids = [r["id"] for r in full["affected_roads"]]
        self.assertNotIn("30", road_ids)
        self.assertNotIn("trunk", full["summary"]["by_fclass"]["roads"])
        self.assertEqual(full["summary"]["total_affected_roads"], 3)
        self.assertEqual(full["summary"]["elevated_warning_roads"], 1)
        self.assertEqual(paged["summary"]["elevated_warning_roads"], 1)

        roads_by_id = {r["id"]: r for r in full["affected_roads"]}
        self.assertTrue(roads_by_id["31"]["is_elevated_warning"])
        self.assertEqual(roads_by_id["31"]["layer"], 2.0)
        self.assertFalse(roads_by_id["32"]["is_elevated_warning"])
        self.assertEqual(roads_by_id["32"]["layer"], -1.0)
        self.assertFalse(roads_by_id["1"]["is_elevated_warning"])


class FloodZoneImpactPriorityAndFclassTest(TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        ensure_basemap_tables()

    def setUp(self):
        user = User.objects.create(username="priority_tester")
        polygon = Polygon.from_bbox((105.80, 21.00, 105.81, 21.01))
        self.zone = FloodZone.objects.create(
            code="FZ-PRIO-001",
            boundary_type=FloodZone.BoundaryType.SURVEYED,
            geom=MultiPolygon(polygon, srid=4326),
            started_at=timezone.now(),
            max_depth_cm=45,
            area_ha=Decimal("115.0000"),
            created_by=user,
        )

        road_base = dict(code=5111, bridge="F", tunnel="F", oneway="B", maxspeed=50)
        # Cố tình tạo đường vô danh residential dài hơn để kiểm tra thứ tự ưu tiên không bị chiều dài lấn át
        Roads.objects.create(
            osm_id="r-anon-long",
            name=None,
            fclass="residential",
            **road_base,
            geom=MultiLineString(
                LineString((105.800, 21.001), (105.809, 21.001)), srid=4326
            ),
        )
        Roads.objects.create(
            osm_id="r-res-named",
            name="Ngo 12",
            fclass="residential",
            **road_base,
            geom=MultiLineString(
                LineString((105.801, 21.002), (105.803, 21.002)), srid=4326
            ),
        )
        Roads.objects.create(
            osm_id="r-pri-anon",
            name="",
            fclass="primary",
            **road_base,
            geom=MultiLineString(
                LineString((105.801, 21.003), (105.804, 21.003)), srid=4326
            ),
        )
        Roads.objects.create(
            osm_id="r-sec-named",
            name="Pho Hue",
            fclass="secondary",
            **road_base,
            geom=MultiLineString(
                LineString((105.801, 21.004), (105.802, 21.004)), srid=4326
            ),
        )
        Roads.objects.create(
            osm_id="r-trunk",
            name="Quoc lo 1A",
            fclass="trunk",
            **road_base,
            geom=MultiLineString(
                LineString((105.801, 21.005), (105.802, 21.005)), srid=4326
            ),
        )
        Roads.objects.create(
            osm_id="r-motorway",
            name="Vanh dai 3",
            fclass="motorway",
            **road_base,
            geom=MultiLineString(
                LineString((105.801, 21.006), (105.802, 21.006)), srid=4326
            ),
        )
        Roads.objects.create(
            osm_id="r-unknown",
            name=None,
            fclass=None,
            **road_base,
            geom=MultiLineString(
                LineString((105.801, 21.007), (105.802, 21.007)), srid=4326
            ),
        )

        # Công trình: vô danh diện tích lớn < có tên thông thường < trọng yếu vô danh < trọng yếu có tên
        Buildings.objects.create(
            osm_id="b-anon-big",
            name=None,
            code=1500,
            fclass="building",
            type="residential",
            geom=MultiPolygon(
                Polygon.from_bbox((105.801, 21.001, 105.805, 21.005)), srid=4326
            ),
        )
        Buildings.objects.create(
            osm_id="b-normal",
            name="Chung cu A",
            code=1500,
            fclass="building",
            type="apartments",
            geom=MultiPolygon(
                Polygon.from_bbox((105.806, 21.001, 105.807, 21.002)), srid=4326
            ),
        )
        Buildings.objects.create(
            osm_id="b-school",
            name="   ",
            code=1500,
            fclass="school",
            type="school",
            geom=MultiPolygon(
                Polygon.from_bbox((105.807, 21.002, 105.808, 21.003)), srid=4326
            ),
        )
        Buildings.objects.create(
            osm_id="b-clinic",
            name="Phong kham khu vuc",
            code=1500,
            fclass="building",
            type="clinic",
            geom=MultiPolygon(
                Polygon.from_bbox((105.808, 21.003, 105.809, 21.004)), srid=4326
            ),
        )
        Buildings.objects.create(
            osm_id="b-hospital",
            name="Benh vien Da khoa",
            code=1500,
            fclass="hospital",
            type="hospital",
            geom=MultiPolygon(
                Polygon.from_bbox((105.808, 21.005, 105.809, 21.006)), srid=4326
            ),
        )

        # POIs trên cả bảng Pois và PoisA
        Pois.objects.create(
            osm_id="p-anon-park",
            name=None,
            code=2000,
            fclass="park",
            geom=Point(105.802, 21.002, srid=4326),
        )
        Pois.objects.create(
            osm_id="p-named-park",
            name="Cong vien Thong Nhat",
            code=2000,
            fclass="park",
            geom=Point(105.803, 21.003, srid=4326),
        )
        Pois.objects.create(
            osm_id="p-police",
            name=None,
            code=2001,
            fclass="police",
            geom=Point(105.804, 21.004, srid=4326),
        )
        Pois.objects.create(
            osm_id="p-kinder",
            name="Mam non Hoa Mai",
            code=2002,
            fclass="kindergarten",
            geom=Point(105.805, 21.005, srid=4326),
        )
        Pois.objects.create(
            osm_id="p-fire",
            name="PCCC Quan 1",
            code=2003,
            fclass="fire_station",
            geom=Point(105.806, 21.006, srid=4326),
        )
        PoisA.objects.create(
            osm_id="pa-hospital",
            name="Benh vien Trung uong",
            code=2004,
            fclass="hospital",
            geom=MultiPolygon(
                Polygon.from_bbox((105.806, 21.007, 105.807, 21.008)), srid=4326
            ),
        )
        PoisA.objects.create(
            osm_id="pa-unknown",
            name=None,
            code=2005,
            fclass="",
            geom=MultiPolygon(
                Polygon.from_bbox((105.804, 21.007, 105.805, 21.008)), srid=4326
            ),
        )

    def test_priority_ordering_for_roads_buildings_and_pois(self):
        result = get_flood_zone_spatial_impact(self.zone, include_geom=False)

        self.assertEqual(
            [r["id"] for r in result["affected_roads"]],
            [
                "r-motorway",
                "r-trunk",
                "r-sec-named",
                "r-pri-anon",
                "r-res-named",
                "r-anon-long",
                "r-unknown",
            ],
        )

        self.assertEqual(
            [b["id"] for b in result["affected_buildings"]],
            [
                "b-hospital",
                "b-clinic",
                "b-school",
                "b-normal",
                "b-anon-big",
            ],
        )

        self.assertEqual(
            [p["id"] for p in result["affected_pois"]],
            [
                "pa-hospital",
                "p-fire",
                "p-kinder",
                "p-police",
                "p-named-park",
                "p-anon-park",
                "pa-unknown",
            ],
        )

    def test_summary_by_fclass_groups_counts_and_metrics_across_pagination(self):
        full = get_flood_zone_spatial_impact(self.zone, include_geom=False)
        paged = get_flood_zone_spatial_impact(
            self.zone, include_geom=False, limit=2, offset=1
        )

        self.assertEqual(paged["summary"], full["summary"])

        by_fclass = full["summary"]["by_fclass"]
        self.assertEqual(set(by_fclass.keys()), {"roads", "buildings", "pois"})

        self.assertEqual(by_fclass["roads"]["motorway"]["count"], 1)
        self.assertEqual(by_fclass["roads"]["trunk"]["count"], 1)
        self.assertEqual(by_fclass["roads"]["primary"]["count"], 1)
        self.assertEqual(by_fclass["roads"]["secondary"]["count"], 1)
        self.assertEqual(by_fclass["roads"]["residential"]["count"], 2)
        self.assertEqual(by_fclass["roads"]["unknown"]["count"], 1)
        self.assertEqual(
            sum(group["count"] for group in by_fclass["roads"].values()),
            full["summary"]["total_affected_roads"],
        )
        for group in by_fclass["roads"].values():
            self.assertGreater(group["total_length_m"], 0)

        self.assertEqual(by_fclass["buildings"]["hospital"]["count"], 1)
        self.assertEqual(by_fclass["buildings"]["school"]["count"], 1)
        self.assertEqual(by_fclass["buildings"]["building"]["count"], 3)
        self.assertEqual(
            sum(group["count"] for group in by_fclass["buildings"].values()),
            full["summary"]["total_affected_buildings"],
        )
        for group in by_fclass["buildings"].values():
            self.assertGreater(group["total_area_m2"], 0)

        self.assertEqual(
            by_fclass["pois"],
            {
                "hospital": {"count": 1},
                "fire_station": {"count": 1},
                "police": {"count": 1},
                "kindergarten": {"count": 1},
                "park": {"count": 2},
                "unknown": {"count": 1},
            },
        )


class FloodZoneDetailAPITest(APITestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        ensure_basemap_tables()

    def setUp(self):
        self.user = User.objects.create(username="reporter01")
        now = timezone.now()
        polygon = Polygon.from_bbox((105.80, 21.00, 105.81, 21.01))
        self.geom = MultiPolygon(polygon, srid=4326)

        self.visible_event = FloodEvent.objects.create(
            code="FE-2026-01",
            name="Mua lon Ha Noi",
            event_type=FloodEvent.EventType.RAIN,
            started_at=now - timedelta(hours=2),
            status=FloodEvent.Status.VISIBLE,
            created_by=self.user,
        )
        self.hidden_event = FloodEvent.objects.create(
            code="FE-2026-02",
            name="Su kien an",
            event_type=FloodEvent.EventType.FLOOD,
            started_at=now - timedelta(hours=3),
            status=FloodEvent.Status.HIDDEN,
            created_by=self.user,
        )

        self.active_zone = FloodZone.objects.create(
            code="FZ-API-001",
            flood_event=self.visible_event,
            boundary_type=FloodZone.BoundaryType.ESTIMATED,
            center_point=Point(105.805, 21.005, srid=4326),
            estimated_radius_m=Decimal("500.00"),
            geom=self.geom,
            started_at=now - timedelta(hours=1),
            max_depth_cm=35,
            avg_depth_cm=20,
            area_ha=Decimal("115.0000"),
            data_source=FloodZone.DataSource.SURVEY,
            note="Ngap sau tai nga tu",
            photos=["https://example.com/p1.jpg"],
            created_by=self.user,
        )
        self.standalone_ended_zone = FloodZone.objects.create(
            code="FZ-API-002",
            flood_event=None,
            boundary_type=FloodZone.BoundaryType.SURVEYED,
            geom=self.geom,
            started_at=now - timedelta(hours=5),
            ended_at=now - timedelta(hours=1),
            max_depth_cm=12,
            area_ha=Decimal("25.0000"),
            created_by=self.user,
        )
        self.cancelled_zone = FloodZone.objects.create(
            code="FZ-API-003",
            flood_event=self.visible_event,
            boundary_type=FloodZone.BoundaryType.SURVEYED,
            geom=self.geom,
            started_at=now - timedelta(hours=1),
            max_depth_cm=20,
            area_ha=Decimal("10.0000"),
            created_by=self.user,
            is_cancelled=True,
        )
        self.hidden_event_zone = FloodZone.objects.create(
            code="FZ-API-004",
            flood_event=self.hidden_event,
            boundary_type=FloodZone.BoundaryType.SURVEYED,
            geom=self.geom,
            started_at=now - timedelta(hours=1),
            max_depth_cm=20,
            area_ha=Decimal("10.0000"),
            created_by=self.user,
        )

        Roads.objects.create(
            osm_id="101",
            name="Pho Hue",
            code=5111,
            bridge="F",
            tunnel="F",
            fclass="primary",
            oneway="B",
            maxspeed=50,
            geom=MultiLineString(
                LineString((105.79, 21.005), (105.82, 21.005)), srid=4326
            ),
        )

    def test_retrieve_active_zone_returns_geojson_feature(self):
        url = reverse("floodzone-detail", kwargs={"pk": self.active_zone.pk})
        response = self.client.get(url)

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        data = response.json()
        self.assertEqual(data["type"], "Feature")
        self.assertEqual(data["id"], self.active_zone.pk)
        self.assertEqual(data["geometry"]["type"], "MultiPolygon")

        props = data["properties"]
        self.assertEqual(props["code"], "FZ-API-001")
        self.assertTrue(props["is_active"])
        self.assertEqual(props["severity_level"], "SEVERE")
        self.assertEqual(props["center_point"]["type"], "Point")
        self.assertEqual(props["flood_event"]["code"], "FE-2026-01")
        self.assertEqual(props["flood_event"]["name"], "Mua lon Ha Noi")
        self.assertEqual(props["created_by"], {"id": self.user.pk, "username": "reporter01"})
        self.assertEqual(props["photos"], ["https://example.com/p1.jpg"])

    def test_retrieve_standalone_ended_zone(self):
        url = reverse("floodzone-detail", kwargs={"pk": self.standalone_ended_zone.pk})
        response = self.client.get(url)

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        props = response.json()["properties"]
        self.assertIsNone(props["flood_event"])
        self.assertIsNone(props["center_point"])
        self.assertFalse(props["is_active"])

    def test_retrieve_cancelled_or_hidden_event_zone_returns_404(self):
        for zone in (self.cancelled_zone, self.hidden_event_zone):
            url = reverse("floodzone-detail", kwargs={"pk": zone.pk})
            response = self.client.get(url)
            self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_impact_endpoint_returns_spatial_impact_for_visible_zone(self):
        url = reverse("floodzone-impact", kwargs={"pk": self.active_zone.pk})
        response = self.client.get(url)

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        data = response.json()
        self.assertEqual(data["summary"]["total_affected_roads"], 1)
        self.assertEqual(data["affected_roads"][0]["name"], "Pho Hue")
        self.assertIsNone(data["affected_roads"][0]["flooded_segment_geojson"])
        self.assertIn("affected_buildings", data)
        self.assertIn("affected_pois", data)

    def test_impact_endpoint_returns_404_for_cancelled_or_hidden_event_zone(self):
        for zone in (self.cancelled_zone, self.hidden_event_zone):
            url = reverse("floodzone-impact", kwargs={"pk": zone.pk})
            response = self.client.get(url)
            self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)


def _create_test_zone(user, code, geom, started_at, **overrides):
    """Tạo nhanh FloodZone hợp lệ phục vụ test API danh sách."""
    defaults = {
        "boundary_type": FloodZone.BoundaryType.SURVEYED,
        "geom": geom,
        "started_at": started_at,
        "max_depth_cm": 25,
        "area_ha": Decimal("15.0000"),
        "created_by": user,
    }
    defaults.update(overrides)
    return FloodZone.objects.create(code=code, **defaults)


class FloodEventAPITest(APITestCase):
    def setUp(self):
        self.user = User.objects.create(username="event_tester")
        now = timezone.now()
        self.geom = MultiPolygon(
            Polygon.from_bbox((105.80, 21.00, 105.81, 21.01)), srid=4326
        )

        self.older_visible = FloodEvent.objects.create(
            code="FE-LIST-OLD",
            name="Dot lu cu",
            event_type=FloodEvent.EventType.RAIN,
            started_at=now - timedelta(hours=5),
            status=FloodEvent.Status.VISIBLE,
            created_by=self.user,
        )
        self.newer_visible = FloodEvent.objects.create(
            code="FE-LIST-NEW",
            name="Dot lu moi",
            event_type=FloodEvent.EventType.STORM,
            started_at=now - timedelta(hours=2),
            status=FloodEvent.Status.VISIBLE,
            created_by=self.user,
        )
        self.hidden_event = FloodEvent.objects.create(
            code="FE-LIST-HID",
            name="Dot lu an",
            event_type=FloodEvent.EventType.FLOOD,
            started_at=now - timedelta(hours=1),
            status=FloodEvent.Status.HIDDEN,
            created_by=self.user,
        )

        # newer_visible: 2 vùng hợp lệ (1 đang ngập, 1 đã kết thúc) + 1 vùng đã hủy
        _create_test_zone(
            self.user,
            "FZ-EV-01",
            self.geom,
            now - timedelta(hours=2),
            flood_event=self.newer_visible,
        )
        _create_test_zone(
            self.user,
            "FZ-EV-02",
            self.geom,
            now - timedelta(hours=2),
            ended_at=now - timedelta(hours=1),
            flood_event=self.newer_visible,
        )
        _create_test_zone(
            self.user,
            "FZ-EV-03-CANC",
            self.geom,
            now - timedelta(hours=2),
            flood_event=self.newer_visible,
            is_cancelled=True,
        )

        # older_visible: chỉ có 1 vùng đã hủy -> zone_count phải bằng 0
        _create_test_zone(
            self.user,
            "FZ-EV-04-CANC",
            self.geom,
            now - timedelta(hours=5),
            flood_event=self.older_visible,
            is_cancelled=True,
        )

        # hidden_event: có vùng hợp lệ nhưng đợt lũ HIDDEN nên không được trả về ở list
        _create_test_zone(
            self.user,
            "FZ-EV-05-HID",
            self.geom,
            now - timedelta(hours=1),
            flood_event=self.hidden_event,
        )

    def test_list_events_anonymous_returns_visible_ordered_with_zone_count(self):
        url = reverse("floodevent-list")
        self.assertEqual(url, "/api/v1/flood/event/")

        response = self.client.get(url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)

        data = response.json()
        self.assertEqual(
            [item["code"] for item in data],
            [self.newer_visible.code, self.older_visible.code],
        )
        self.assertEqual(data[0]["zone_count"], 2)
        self.assertEqual(data[1]["zone_count"], 0)

    def test_retrieve_event_anonymous_respects_visible_status(self):
        visible_url = reverse("floodevent-detail", kwargs={"pk": self.newer_visible.pk})
        visible_response = self.client.get(visible_url)
        self.assertEqual(visible_response.status_code, status.HTTP_200_OK)
        self.assertEqual(visible_response.json()["zone_count"], 2)

        hidden_url = reverse("floodevent-detail", kwargs={"pk": self.hidden_event.pk})
        hidden_response = self.client.get(hidden_url)
        self.assertEqual(hidden_response.status_code, status.HTTP_404_NOT_FOUND)


class FloodZoneListAPITest(APITestCase):
    def setUp(self):
        self.user = User.objects.create(username="zone_list_tester")
        now = timezone.now()
        self.geom = MultiPolygon(
            Polygon.from_bbox((105.80, 21.00, 105.81, 21.01)), srid=4326
        )

        self.event_a = FloodEvent.objects.create(
            code="FE-ZL-A",
            name="Dot lu A",
            event_type=FloodEvent.EventType.RAIN,
            started_at=now - timedelta(hours=3),
            status=FloodEvent.Status.VISIBLE,
            created_by=self.user,
        )
        self.event_b = FloodEvent.objects.create(
            code="FE-ZL-B",
            name="Dot lu B",
            event_type=FloodEvent.EventType.FLOOD,
            started_at=now - timedelta(hours=2),
            status=FloodEvent.Status.VISIBLE,
            created_by=self.user,
        )
        self.hidden_event = FloodEvent.objects.create(
            code="FE-ZL-HID",
            name="Dot lu an",
            event_type=FloodEvent.EventType.STORM,
            started_at=now - timedelta(hours=1),
            status=FloodEvent.Status.HIDDEN,
            created_by=self.user,
        )

        self.zone_a_active = _create_test_zone(
            self.user,
            "FZ-ZL-01",
            self.geom,
            now - timedelta(hours=2),
            flood_event=self.event_a,
        )
        self.zone_b_ended = _create_test_zone(
            self.user,
            "FZ-ZL-02",
            self.geom,
            now - timedelta(hours=3),
            ended_at=now - timedelta(minutes=30),
            flood_event=self.event_b,
        )
        self.zone_standalone = _create_test_zone(
            self.user,
            "FZ-ZL-03",
            self.geom,
            now - timedelta(hours=1),
            flood_event=None,
        )
        self.zone_cancelled = _create_test_zone(
            self.user,
            "FZ-ZL-04-CANC",
            self.geom,
            now - timedelta(hours=1),
            flood_event=self.event_a,
            is_cancelled=True,
        )
        self.zone_hidden_event = _create_test_zone(
            self.user,
            "FZ-ZL-05-HID",
            self.geom,
            now - timedelta(hours=1),
            flood_event=self.hidden_event,
        )

    def test_list_zones_anonymous_returns_geojson_feature_collection(self):
        url = reverse("floodzone-list")
        self.assertEqual(url, "/api/v1/flood/zone/")

        response = self.client.get(url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)

        data = response.json()
        self.assertEqual(data["type"], "FeatureCollection")
        self.assertIsInstance(data["features"], list)

        features_by_code = {
            feature["properties"]["code"]: feature for feature in data["features"]
        }
        self.assertEqual(
            set(features_by_code.keys()),
            {
                self.zone_a_active.code,
                self.zone_b_ended.code,
                self.zone_standalone.code,
            },
        )

        for feature in features_by_code.values():
            self.assertEqual(feature["type"], "Feature")
            self.assertEqual(feature["geometry"]["type"], "MultiPolygon")
            self.assertIn("is_active", feature["properties"])

        self.assertTrue(features_by_code[self.zone_a_active.code]["properties"]["is_active"])
        self.assertFalse(features_by_code[self.zone_b_ended.code]["properties"]["is_active"])
        self.assertTrue(features_by_code[self.zone_standalone.code]["properties"]["is_active"])

    def test_list_zones_filter_by_flood_event_anonymous(self):
        url = reverse("floodzone-list")

        response = self.client.get(url, {"flood_event": self.event_a.pk})
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        data = response.json()
        self.assertEqual(data["type"], "FeatureCollection")
        self.assertEqual(
            [feature["properties"]["code"] for feature in data["features"]],
            [self.zone_a_active.code],
        )

        hidden_response = self.client.get(url, {"flood_event": self.hidden_event.pk})
        self.assertEqual(hidden_response.status_code, status.HTTP_200_OK)
        self.assertEqual(hidden_response.json()["type"], "FeatureCollection")
        self.assertEqual(hidden_response.json()["features"], [])


class FloodZoneImpactAPITest(APITestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        ensure_basemap_tables()

    def setUp(self):
        self.user = User.objects.create(username="impact_api_tester")
        now = timezone.now()
        self.geom = MultiPolygon(
            Polygon.from_bbox((105.80, 21.00, 105.81, 21.01)), srid=4326
        )
        self.zone = _create_test_zone(
            self.user,
            "FZ-IMP-001",
            self.geom,
            now - timedelta(hours=1),
        )

        road_defaults = dict(
            code=5111,
            bridge="F",
            tunnel="F",
            fclass="primary",
            oneway="B",
            maxspeed=50,
        )
        for osm_id, name, coords in (
            ("501", "Duong 1", ((105.800, 21.002), (105.809, 21.002))),
            ("502", "Duong 2", ((105.801, 21.004), (105.806, 21.004))),
            ("503", "Duong 3", ((105.802, 21.006), (105.804, 21.006))),
        ):
            Roads.objects.create(
                osm_id=osm_id,
                name=name,
                **road_defaults,
                geom=MultiLineString(LineString(*coords), srid=4326),
            )

        for osm_id, name, bbox in (
            ("601", "Cong trinh 1", (105.801, 21.001, 105.804, 21.003)),
            ("602", "Cong trinh 2", (105.805, 21.001, 105.807, 21.003)),
            ("603", "Cong trinh 3", (105.808, 21.001, 105.809, 21.002)),
        ):
            Buildings.objects.create(
                osm_id=osm_id,
                name=name,
                code=1500,
                fclass="building",
                type="residential",
                geom=MultiPolygon(Polygon.from_bbox(bbox), srid=4326),
            )

        Pois.objects.create(
            osm_id="701",
            name="Truong hoc",
            code=2001,
            fclass="school",
            geom=Point(105.805, 21.005, srid=4326),
        )
        Pois.objects.create(
            osm_id="702",
            name="Benh vien",
            code=2002,
            fclass="hospital",
            geom=Point(105.806, 21.006, srid=4326),
        )
        PoisA.objects.create(
            osm_id="703",
            name="Cong vien",
            code=2003,
            fclass="park",
            geom=MultiPolygon(
                Polygon.from_bbox((105.802, 21.007, 105.803, 21.008)), srid=4326
            ),
        )

    def test_impact_default_and_include_geom_false_omit_geojson(self):
        url = reverse("floodzone-impact", kwargs={"pk": self.zone.pk})

        default_resp = self.client.get(url)
        false_resp = self.client.get(url, {"include_geom": "false"})

        self.assertEqual(default_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(false_resp.status_code, status.HTTP_200_OK)

        default_data = default_resp.json()
        false_data = false_resp.json()
        self.assertEqual(default_data, false_data)

        summary = default_data["summary"]
        self.assertEqual(summary["total_affected_roads"], 3)
        self.assertEqual(summary["total_affected_buildings"], 3)
        self.assertEqual(summary["total_affected_pois"], 3)
        self.assertGreater(summary["total_flooded_roads_length_m"], 0)
        self.assertGreater(summary["total_flooded_buildings_area_m2"], 0)

        for road in default_data["affected_roads"]:
            self.assertGreater(road["flooded_length_m"], 0)
            self.assertIsNone(road["flooded_segment_geojson"])

        for building in default_data["affected_buildings"]:
            self.assertGreater(building["flooded_area_m2"], 0)
            self.assertIsNone(building["flooded_part_geojson"])

        self.assertCountEqual(
            [p["name"] for p in default_data["affected_pois"]],
            ["Truong hoc", "Benh vien", "Cong vien"],
        )

    def test_impact_include_geom_true_returns_geojson(self):
        url = reverse("floodzone-impact", kwargs={"pk": self.zone.pk})

        light_data = self.client.get(url).json()
        full_resp = self.client.get(url, {"include_geom": "true"})

        self.assertEqual(full_resp.status_code, status.HTTP_200_OK)
        full_data = full_resp.json()
        self.assertEqual(full_data["summary"], light_data["summary"])

        for road in full_data["affected_roads"]:
            self.assertIsInstance(road["flooded_segment_geojson"], dict)
            self.assertIn(
                road["flooded_segment_geojson"]["type"],
                ("LineString", "MultiLineString"),
            )

        for building in full_data["affected_buildings"]:
            self.assertIsInstance(building["flooded_part_geojson"], dict)
            self.assertIn(
                building["flooded_part_geojson"]["type"],
                ("Polygon", "MultiPolygon"),
            )

    def test_impact_pagination_limit_and_offset_preserve_summary(self):
        url = reverse("floodzone-impact", kwargs={"pk": self.zone.pk})
        full_data = self.client.get(url).json()

        page1 = self.client.get(url, {"limit": 2, "offset": 0})
        page2 = self.client.get(url, {"limit": 2, "offset": 2})
        page_geom = self.client.get(
            url, {"include_geom": "true", "limit": 1, "offset": 1}
        )
        zero_limit = self.client.get(url, {"limit": 0})

        for resp in (page1, page2, page_geom, zero_limit):
            self.assertEqual(resp.status_code, status.HTTP_200_OK)
            self.assertEqual(resp.json()["summary"], full_data["summary"])

        p1 = page1.json()
        p2 = page2.json()
        self.assertEqual(len(p1["affected_roads"]), 2)
        self.assertEqual(len(p2["affected_roads"]), 1)
        self.assertEqual(
            [r["id"] for r in p1["affected_roads"] + p2["affected_roads"]],
            [r["id"] for r in full_data["affected_roads"]],
        )
        self.assertEqual(len(p1["affected_buildings"]), 2)
        self.assertEqual(len(p2["affected_buildings"]), 1)
        self.assertEqual(
            [b["id"] for b in p1["affected_buildings"] + p2["affected_buildings"]],
            [b["id"] for b in full_data["affected_buildings"]],
        )
        self.assertEqual(len(p1["affected_pois"]), 2)
        self.assertEqual(len(p2["affected_pois"]), 1)
        self.assertEqual(
            [(p["source"], p["id"]) for p in p1["affected_pois"] + p2["affected_pois"]],
            [(p["source"], p["id"]) for p in full_data["affected_pois"]],
        )

        pg = page_geom.json()
        self.assertEqual(len(pg["affected_roads"]), 1)
        self.assertEqual(pg["affected_roads"][0]["id"], full_data["affected_roads"][1]["id"])
        self.assertIsNotNone(pg["affected_roads"][0]["flooded_segment_geojson"])
        self.assertEqual(len(pg["affected_buildings"]), 1)
        self.assertIsNotNone(pg["affected_buildings"][0]["flooded_part_geojson"])

        zl = zero_limit.json()
        self.assertEqual(zl["affected_roads"], [])
        self.assertEqual(zl["affected_buildings"], [])
        self.assertEqual(zl["affected_pois"], [])

    def test_impact_invalid_query_params_return_400(self):
        url = reverse("floodzone-impact", kwargs={"pk": self.zone.pk})

        for params in (
            {"include_geom": "invalid"},
            {"limit": "-1"},
            {"limit": "abc"},
            {"offset": "-2"},
            {"offset": "xyz"},
        ):
            response = self.client.get(url, params)
            self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_impact_endpoint_includes_by_fclass_and_priority_order(self):
        # Thêm đường vô danh residential dài hơn và POI vô danh để kiểm tra qua HTTP
        Roads.objects.create(
            osm_id="504",
            name=None,
            code=5111,
            bridge="F",
            tunnel="F",
            fclass="residential",
            oneway="B",
            maxspeed=40,
            geom=MultiLineString(
                LineString((105.800, 21.009), (105.810, 21.009)), srid=4326
            ),
        )
        Pois.objects.create(
            osm_id="704",
            name=None,
            code=2004,
            fclass="bench",
            geom=Point(105.803, 21.003, srid=4326),
        )

        url = reverse("floodzone-impact", kwargs={"pk": self.zone.pk})
        response = self.client.get(url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)

        data = response.json()
        by_fclass = data["summary"]["by_fclass"]
        self.assertEqual(by_fclass["roads"]["primary"]["count"], 3)
        self.assertEqual(by_fclass["roads"]["residential"]["count"], 1)
        self.assertEqual(by_fclass["buildings"]["building"]["count"], 3)
        self.assertEqual(
            by_fclass["pois"],
            {
                "hospital": {"count": 1},
                "school": {"count": 1},
                "park": {"count": 1},
                "bench": {"count": 1},
            },
        )

        # Các đường primary có tên phải đứng trước đường residential vô danh dài hơn
        self.assertEqual(data["affected_roads"][-1]["id"], "504")
        # POI ưu tiên hospital -> school -> park -> bench vô danh
        self.assertEqual(
            [p["id"] for p in data["affected_pois"]],
            ["702", "701", "703", "704"],
        )

    def test_impact_endpoint_uses_cache_and_invalidates_on_zone_update(self):
        cache.clear()
        self.addCleanup(cache.clear)

        url = reverse("floodzone-impact", kwargs={"pk": self.zone.pk})
        params = {"include_geom": "false", "limit": 2, "offset": 0}

        first_resp = self.client.get(url, params)
        self.assertEqual(first_resp.status_code, status.HTTP_200_OK)

        with (
            patch("flood.services.zone_impact_service._get_affected_roads") as mock_roads,
            patch("flood.services.zone_impact_service._get_affected_buildings") as mock_buildings,
            patch("flood.services.zone_impact_service._get_affected_pois") as mock_pois,
        ):
            second_resp = self.client.get(url, params)

        self.assertEqual(second_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(second_resp.json(), first_resp.json())
        mock_roads.assert_not_called()
        mock_buildings.assert_not_called()
        mock_pois.assert_not_called()

        Roads.objects.create(
            osm_id="505",
            name="Duong moi",
            code=5111,
            bridge="F",
            tunnel="F",
            fclass="primary",
            oneway="B",
            maxspeed=50,
            geom=MultiLineString(
                LineString((105.801, 21.008), (105.808, 21.008)), srid=4326
            ),
        )
        old_updated_at = self.zone.updated_at
        self.zone.max_depth_cm = 45
        self.zone.save()
        if self.zone.updated_at <= old_updated_at:
            FloodZone.objects.filter(pk=self.zone.pk).update(
                updated_at=old_updated_at + timedelta(seconds=1)
            )

        third_resp = self.client.get(url, params)
        self.assertEqual(third_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(third_resp.json()["summary"]["total_affected_roads"], 4)

    def test_impact_buffer_m_returns_nearby_facilities_with_distance_and_poi_geom(self):
        cache.clear()
        self.addCleanup(cache.clear)

        # Công trình ngoài vùng ngập nhưng nằm sát mép phải (cách ~55 m)
        Buildings.objects.create(
            osm_id="604",
            name="Nha lan can",
            code=1500,
            fclass="school",
            type="public",
            geom=MultiPolygon(
                Polygon.from_bbox((105.8105, 21.004, 105.8110, 21.005)), srid=4326
            ),
        )
        # Công trình nằm rất xa (> 1000 m)
        Buildings.objects.create(
            osm_id="605",
            name="Nha o xa",
            code=1500,
            fclass="residential",
            type="house",
            geom=MultiPolygon(
                Polygon.from_bbox((105.8250, 21.004, 105.8255, 21.005)), srid=4326
            ),
        )
        # POI ngoài vùng ngập cách mép phải ~104 m
        Pois.objects.create(
            osm_id="705",
            name="Tram y te lan can",
            code=2005,
            fclass="clinic",
            geom=Point(105.8110, 21.005, srid=4326),
        )

        url = reverse("floodzone-impact", kwargs={"pk": self.zone.pk})

        # Không truyền buffer_m: không trả đối tượng lân cận
        no_buf_resp = self.client.get(url, {"include_geom": "true"})
        self.assertEqual(no_buf_resp.status_code, status.HTTP_200_OK)
        no_buf_data = no_buf_resp.json()
        self.assertEqual(no_buf_data["summary"]["buffer_m"], 0.0)
        self.assertEqual(no_buf_data["summary"]["total_nearby_buildings"], 0)
        self.assertEqual(no_buf_data["summary"]["total_nearby_pois"], 0)
        self.assertEqual(no_buf_data["nearby_buildings"], [])
        self.assertEqual(no_buf_data["nearby_pois"], [])
        self.assertIsNone(no_buf_data["buffer_geojson"])
        for poi in no_buf_data["affected_pois"]:
            self.assertIsInstance(poi["geom_geojson"], dict)

        # Truyền buffer_m=200: lấy công trình & POI gần ranh giới trong phạm vi 200 m
        buf_resp = self.client.get(url, {"include_geom": "true", "buffer_m": "200"})
        self.assertEqual(buf_resp.status_code, status.HTTP_200_OK)
        buf_data = buf_resp.json()
        self.assertEqual(buf_data["summary"]["buffer_m"], 200.0)
        self.assertEqual(buf_data["summary"]["total_nearby_buildings"], 1)
        self.assertEqual(buf_data["summary"]["total_nearby_pois"], 1)
        self.assertIsInstance(buf_data["buffer_geojson"], dict)

        nearby_b = buf_data["nearby_buildings"][0]
        self.assertEqual(nearby_b["id"], "604")
        self.assertGreater(nearby_b["distance_m"], 0)
        self.assertLessEqual(nearby_b["distance_m"], 200)
        self.assertIsInstance(nearby_b["geom_geojson"], dict)

        nearby_p = buf_data["nearby_pois"][0]
        self.assertEqual(nearby_p["id"], "705")
        self.assertGreater(nearby_p["distance_m"], 0)
        self.assertLessEqual(nearby_p["distance_m"], 200)
        self.assertIsInstance(nearby_p["geom_geojson"], dict)

    def test_impact_invalid_buffer_m_returns_400(self):
        url = reverse("floodzone-impact", kwargs={"pk": self.zone.pk})
        for invalid_val in ("-10", "abc", "5001", "nan", "inf"):
            resp = self.client.get(url, {"buffer_m": invalid_val})
            self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)

    def test_impact_includes_affected_admin_units_with_flooded_and_unflooded_geom(self):
        cache.clear()
        self.addCleanup(cache.clear)

        # self.zone có bbox (105.80, 21.00, 105.81, 21.01)
        # Xã 1: giao một nửa bên trái, còn phần không ngập bên ngoài
        AdministrativeBoundary.objects.create(
            province_code="101",
            province_name="Thành phố Hà Nội",
            commune_code="10101001",
            commune_name="Phường A",
            population="50000",
            area="2.5",
            geom=MultiPolygon(
                Polygon.from_bbox((105.795, 21.000, 105.805, 21.010)), srid=4326
            ),
        )
        # Xã 2: nằm hoàn toàn trong vùng ngập (không còn phần ranh giới không ngập)
        AdministrativeBoundary.objects.create(
            province_code="101",
            province_name="Thành phố Hà Nội",
            commune_code="10101002",
            commune_name="Phường B",
            population="12000",
            area="0.2",
            geom=MultiPolygon(
                Polygon.from_bbox((105.806, 21.002, 105.808, 21.006)), srid=4326
            ),
        )
        # Xã 3: chỉ chạm biên ngoài (không ngập) -> phải bị loại
        AdministrativeBoundary.objects.create(
            province_code="109",
            province_name="Tỉnh Hưng Yên",
            commune_code="10901001",
            commune_name="Xã Chạm Biên",
            population="8000",
            area="1.0",
            geom=MultiPolygon(
                Polygon.from_bbox((105.810, 21.000, 105.820, 21.010)), srid=4326
            ),
        )

        url = reverse("floodzone-impact", kwargs={"pk": self.zone.pk})

        with_geom_resp = self.client.get(url, {"include_geom": "true"})
        self.assertEqual(with_geom_resp.status_code, status.HTTP_200_OK)
        data = with_geom_resp.json()

        self.assertEqual(data["summary"]["total_affected_admin_units"], 2)
        self.assertEqual(data["summary"]["total_affected_provinces"], 1)

        units = data["affected_admin_units"]
        self.assertEqual(len(units), 2)
        # Phường A có diện tích ngập lớn hơn (~50 ha) nên đứng trước Phường B (~8 ha)
        self.assertEqual(units[0]["commune_name"], "Phường A")
        self.assertEqual(units[0]["province_name"], "Thành phố Hà Nội")
        self.assertEqual(units[0]["population"], "50000")
        self.assertAlmostEqual(units[0]["flooded_ratio_pct"], 50.0, delta=1.5)
        self.assertGreater(units[0]["flooded_area_ha"], 0)
        self.assertGreater(units[0]["commune_area_ha"], units[0]["flooded_area_ha"])
        self.assertIsInstance(units[0]["flooded_part_geojson"], dict)
        self.assertIsInstance(units[0]["unflooded_part_geojson"], dict)

        self.assertEqual(units[1]["commune_name"], "Phường B")
        self.assertAlmostEqual(units[1]["flooded_ratio_pct"], 100.0, delta=0.5)
        self.assertIsInstance(units[1]["flooded_part_geojson"], dict)
        self.assertIsNone(units[1]["unflooded_part_geojson"])

        no_geom_resp = self.client.get(url, {"include_geom": "false"})
        self.assertEqual(no_geom_resp.status_code, status.HTTP_200_OK)
        no_geom_data = no_geom_resp.json()
        self.assertEqual(no_geom_data["summary"], data["summary"])
        for u in no_geom_data["affected_admin_units"]:
            self.assertIsNone(u["flooded_part_geojson"])
            self.assertIsNone(u["unflooded_part_geojson"])


class FloodZoneSearchTests(APITestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        ensure_basemap_tables()

    def setUp(self):
        self.user = User.objects.create(username="search_tester")
        now = timezone.now()

        self.event_visible = FloodEvent.objects.create(
            code="EV-2026-01",
            name="Bão số 1",
            event_type=FloodEvent.EventType.STORM,
            started_at=now - timedelta(days=5),
            ended_at=None,
            status=FloodEvent.Status.VISIBLE,
            created_by=self.user,
        )
        self.event_receded = FloodEvent.objects.create(
            code="EV-2025-02",
            name="Mưa lớn lịch sử",
            event_type=FloodEvent.EventType.RAIN,
            started_at=now - timedelta(days=40),
            ended_at=now - timedelta(days=38),
            status=FloodEvent.Status.VISIBLE,
            created_by=self.user,
        )
        self.event_hidden = FloodEvent.objects.create(
            code="EV-HIDDEN",
            name="Đợt ẩn",
            event_type=FloodEvent.EventType.FLOOD,
            started_at=now - timedelta(days=2),
            status=FloodEvent.Status.HIDDEN,
            created_by=self.user,
        )

        self.admin_a = AdministrativeBoundary.objects.create(
            province_code="101",
            province_name="Thành phố Hà Nội",
            commune_code="10101010",
            commune_name="Phường Hồng Hà",
            population="25000",
            area="3.0",
            geom=MultiPolygon(
                Polygon.from_bbox((105.800, 21.000, 105.815, 21.015)), srid=4326
            ),
        )
        self.admin_b = AdministrativeBoundary.objects.create(
            province_code="101",
            province_name="Thành phố Hà Nội",
            commune_code="10101020",
            commune_name="Phường Ba Đình",
            population="30000",
            area="2.0",
            geom=MultiPolygon(
                Polygon.from_bbox((105.820, 21.020, 105.835, 21.035)), srid=4326
            ),
        )

        # Vùng 1: đang ngập, EXTREME (80 cm), nằm trong Phường Hồng Hà
        self.zone_1 = FloodZone.objects.create(
            code="FZ-SEARCH-01",
            flood_event=self.event_visible,
            boundary_type=FloodZone.BoundaryType.SURVEYED,
            geom=MultiPolygon(
                Polygon.from_bbox((105.802, 21.002, 105.808, 21.008)), srid=4326
            ),
            started_at=now - timedelta(days=3),
            ended_at=None,
            max_depth_cm=80,
            area_ha=Decimal("40.0000"),
            created_by=self.user,
        )
        # Vùng 2: đã rút, MODERATE (25 cm), nằm trong Phường Ba Đình
        self.zone_2 = FloodZone.objects.create(
            code="FZ-SEARCH-02",
            flood_event=self.event_receded,
            boundary_type=FloodZone.BoundaryType.SURVEYED,
            geom=MultiPolygon(
                Polygon.from_bbox((105.822, 21.022, 105.828, 21.028)), srid=4326
            ),
            started_at=now - timedelta(days=40),
            ended_at=now - timedelta(days=39),
            max_depth_cm=25,
            area_ha=Decimal("15.5000"),
            created_by=self.user,
        )
        # Vùng 3: đã hủy -> không được trả về
        self.zone_cancelled = FloodZone.objects.create(
            code="FZ-CANCELLED",
            flood_event=self.event_visible,
            boundary_type=FloodZone.BoundaryType.SURVEYED,
            geom=MultiPolygon(
                Polygon.from_bbox((105.802, 21.002, 105.808, 21.008)), srid=4326
            ),
            started_at=now - timedelta(days=1),
            max_depth_cm=90,
            area_ha=Decimal("10.0000"),
            is_cancelled=True,
            created_by=self.user,
        )
        # Vùng 4: thuộc đợt HIDDEN -> không được trả về
        self.zone_hidden = FloodZone.objects.create(
            code="FZ-HIDDEN",
            flood_event=self.event_hidden,
            boundary_type=FloodZone.BoundaryType.SURVEYED,
            geom=MultiPolygon(
                Polygon.from_bbox((105.802, 21.002, 105.808, 21.008)), srid=4326
            ),
            started_at=now - timedelta(days=1),
            max_depth_cm=90,
            area_ha=Decimal("12.0000"),
            created_by=self.user,
        )

    def test_event_list_includes_total_area_ha(self):
        resp = self.client.get(reverse("floodevent-list"))
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        events = {item["code"]: item for item in resp.json()}
        self.assertIn("EV-2026-01", events)
        self.assertEqual(events["EV-2026-01"]["zone_count"], 1)
        self.assertAlmostEqual(float(events["EV-2026-01"]["total_area_ha"]), 40.0, places=2)

    def test_search_combined_filters_and_commune(self):
        url = reverse("floodzone-search")
        resp = self.client.post(
            url,
            {
                "q": "Hồng Hà",
                "severities": ["EXTREME"],
                "status": "ACTIVE",
                "depth_min": 50,
                "depth_max": 120,
                "commune_codes": ["10101010"],
            },
            format="json",
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        data = resp.json()
        self.assertEqual(data["count"], 1)
        self.assertEqual(data["results"][0]["code"], "FZ-SEARCH-01")
        self.assertEqual(data["results"][0]["communes"][0]["commune_name"], "Phường Hồng Hà")
        self.assertEqual(len(data["events_summary"]), 1)
        self.assertEqual(len(data["admin_units_summary"]), 1)
        self.assertEqual(len(data["matched_geojson"]["features"]), 1)

    def test_search_point_radius_default_and_max_validation(self):
        url = reverse("floodzone-search")
        # Không nhập radius_m -> mặc định 500m
        resp = self.client.post(
            url,
            {
                "spatial_mode": "POINT_RADIUS",
                "point": {"lat": 21.005, "lng": 105.805},
            },
            format="json",
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        data = resp.json()
        self.assertEqual(data["applied_radius_m"], 500.0)
        self.assertEqual(data["count"], 1)
        self.assertEqual(data["results"][0]["code"], "FZ-SEARCH-01")
        self.assertIsNotNone(data["search_area_geojson"])

        # Vượt quá 5 km -> 400
        over_resp = self.client.post(
            url,
            {
                "spatial_mode": "POINT_RADIUS",
                "point": {"lat": 21.005, "lng": 105.805},
                "radius_m": 5001,
            },
            format="json",
        )
        self.assertEqual(over_resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("5 km", str(over_resp.json()))

    def test_search_polygon_valid_and_invalid_self_intersecting(self):
        url = reverse("floodzone-search")
        # Đa giác hợp lệ bao quanh zone_2
        valid_poly = {
            "type": "Polygon",
            "coordinates": [[
                [105.821, 21.021],
                [105.829, 21.021],
                [105.829, 21.029],
                [105.821, 21.029],
                [105.821, 21.021],
            ]],
        }
        resp = self.client.post(
            url,
            {"spatial_mode": "POLYGON", "polygon": valid_poly},
            format="json",
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.json()["count"], 1)
        self.assertEqual(resp.json()["results"][0]["code"], "FZ-SEARCH-02")

        # Đa giác tự cắt (bowtie) -> 400
        self_intersecting = {
            "type": "Polygon",
            "coordinates": [[
                [105.80, 21.00],
                [105.82, 21.02],
                [105.82, 21.00],
                [105.80, 21.02],
                [105.80, 21.00],
            ]],
        }
        bad_resp = self.client.post(
            url,
            {"spatial_mode": "POLYGON", "polygon": self_intersecting},
            format="json",
        )
        self.assertEqual(bad_resp.status_code, status.HTTP_400_BAD_REQUEST)

    def test_search_invalid_ranges_and_pagination(self):
        url = reverse("floodzone-search")
        bad_depth = self.client.post(
            url, {"depth_min": 100, "depth_max": 50}, format="json"
        )
        self.assertEqual(bad_depth.status_code, status.HTTP_400_BAD_REQUEST)

        bad_date = self.client.post(
            url,
            {"date_from": "2026-12-10", "date_to": "2026-12-01"},
            format="json",
        )
        self.assertEqual(bad_date.status_code, status.HTTP_400_BAD_REQUEST)

        paged = self.client.post(
            url,
            {"sort_by": "max_depth_cm", "sort_dir": "desc", "page": 1, "page_size": 1},
            format="json",
        )
        self.assertEqual(paged.status_code, status.HTTP_200_OK)
        p_data = paged.json()
        self.assertEqual(p_data["count"], 2)
        self.assertEqual(p_data["total_pages"], 2)
        self.assertEqual(len(p_data["results"]), 1)
        self.assertEqual(p_data["results"][0]["code"], "FZ-SEARCH-01")
        self.assertEqual(len(p_data["matched_zone_ids"]), 2)


class FloodZoneExportTests(APITestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        ensure_basemap_tables()

    def setUp(self):
        cache.clear()
        self.user = User.objects.create_user(
            username="exporter",
            password="Password123!",
            role=User.Role.CITIZEN,
        )
        now = timezone.now()
        self.event = FloodEvent.objects.create(
            code="EV-EXP-01",
            name="Đợt mưa lớn Hồ Gươm",
            event_type=FloodEvent.EventType.RAIN,
            started_at=now - timedelta(days=2),
            status=FloodEvent.Status.VISIBLE,
            created_by=self.user,
        )
        self.zone = FloodZone.objects.create(
            code="FZ-EXP-01",
            flood_event=self.event,
            boundary_type=FloodZone.BoundaryType.SURVEYED,
            geom=MultiPolygon(
                Polygon.from_bbox((105.80, 21.00, 105.81, 21.01)), srid=4326
            ),
            started_at=now - timedelta(hours=10),
            max_depth_cm=65,
            avg_depth_cm=45,
            area_ha=Decimal("115.0000"),
            note="=SUM(1,2) Ngập sâu phố cổ",
            created_by=self.user,
        )
        self.zone_2 = FloodZone.objects.create(
            code="FZ-EXP-02",
            flood_event=None,
            boundary_type=FloodZone.BoundaryType.ESTIMATED,
            center_point=Point(105.835, 21.035, srid=4326),
            estimated_radius_m=Decimal("300.00"),
            geom=MultiPolygon(
                Polygon.from_bbox((105.83, 21.03, 105.84, 21.04)), srid=4326
            ),
            started_at=now - timedelta(hours=5),
            ended_at=now - timedelta(hours=1),
            max_depth_cm=20,
            area_ha=Decimal("25.0000"),
            created_by=self.user,
        )

        AdministrativeBoundary.objects.create(
            province_code="01",
            province_name="Thành phố Hà Nội",
            commune_code="00100",
            commune_name="Phường Hoàn Kiếm",
            population="50000",
            geom=MultiPolygon(
                Polygon.from_bbox((105.79, 20.99, 105.82, 21.02)), srid=4326
            ),
        )
        Roads.objects.create(
            osm_id="9001",
            name="Phố Đinh Tiên Hoàng",
            code=5111,
            bridge="F",
            tunnel="F",
            fclass="primary",
            oneway="B",
            maxspeed=40,
            geom=MultiLineString(
                LineString((105.795, 21.005), (105.815, 21.005)), srid=4326
            ),
        )
        Buildings.objects.create(
            osm_id="9101",
            name="Nhà văn hóa",
            code=1500,
            fclass="public_building",
            type="civic",
            geom=MultiPolygon(
                Polygon.from_bbox((105.802, 21.002, 105.804, 21.004)), srid=4326
            ),
        )
        Buildings.objects.create(
            osm_id="9102",
            name="Trạm y tế lân cận",
            code=1500,
            fclass="clinic",
            type="clinic",
            geom=MultiPolygon(
                Polygon.from_bbox((105.812, 21.002, 105.814, 21.004)), srid=4326
            ),
        )
        Pois.objects.create(
            osm_id="9201",
            name="Trường Tiểu học",
            code=2001,
            fclass="school",
            geom=Point(105.805, 21.005, srid=4326),
        )
        PoisA.objects.create(
            osm_id="9202",
            name="Công viên Thống Nhất",
            code=2002,
            fclass="park",
            geom=MultiPolygon(
                Polygon.from_bbox((105.806, 21.006, 105.808, 21.008)), srid=4326
            ),
        )

    def test_export_requires_authentication(self):
        search_url = reverse("floodzone-export-search")
        detail_url = reverse("floodzone-export-detail", args=[self.zone.id])

        resp1 = self.client.post(
            search_url, {"format": "csv", "target": "zones"}, format="json"
        )
        resp2 = self.client.post(
            detail_url, {"format": "csv", "scope": "zone"}, format="json"
        )
        self.assertEqual(resp1.status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertEqual(resp2.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_export_search_zones_all_four_formats_and_ignores_pagination(self):
        self.client.force_authenticate(user=self.user)
        url = reverse("floodzone-export-search")

        # CSV: có UTF-8 BOM, xuất đủ cả 2 vùng dù page_size=1, chống CSV injection
        csv_resp = self.client.post(
            url,
            {"format": "csv", "target": "zones", "page": 1, "page_size": 1},
            format="json",
        )
        self.assertEqual(csv_resp.status_code, status.HTTP_200_OK)
        self.assertTrue(csv_resp.content.startswith(b"\xef\xbb\xbf"))
        self.assertIn(".csv", csv_resp["Content-Disposition"])
        decoded = csv_resp.content.decode("utf-8-sig")
        rows = list(csv.reader(io.StringIO(decoded)))
        self.assertEqual(len(rows), 3)  # header + 2 zones
        self.assertIn("Phường Hoàn Kiếm", decoded)
        self.assertIn("'=SUM(1,2) Ngập sâu phố cổ", decoded)

        # GeoJSON: lọc theo đợt lũ giữ nguyên filter
        gj_resp = self.client.post(
            url,
            {
                "format": "geojson",
                "target": "zones",
                "flood_event_ids": [self.event.id],
            },
            format="json",
        )
        self.assertEqual(gj_resp.status_code, status.HTTP_200_OK)
        gj = json.loads(gj_resp.content.decode("utf-8"))
        self.assertEqual(gj["type"], "FeatureCollection")
        self.assertEqual(len(gj["features"]), 1)
        self.assertEqual(gj["features"][0]["properties"]["code"], "FZ-EXP-01")

        # Shapefile (.zip): đủ .shp, .shx, .dbf, .prj, .cpg (UTF-8)
        shp_resp = self.client.post(
            url, {"format": "shapefile", "target": "zones"}, format="json"
        )
        self.assertEqual(shp_resp.status_code, status.HTTP_200_OK)
        self.assertIn(".zip", shp_resp["Content-Disposition"])
        with zipfile.ZipFile(io.BytesIO(shp_resp.content), "r") as zf:
            names = set(zf.namelist())
            for ext in ("shp", "shx", "dbf", "prj", "cpg"):
                self.assertIn(f"flood_zones.{ext}", names)
            self.assertEqual(zf.read("flood_zones.cpg").decode("utf-8").strip(), "UTF-8")

        # KML: XML hợp lệ có Placemark và tiếng Việt
        kml_resp = self.client.post(
            url, {"format": "kml", "target": "zones"}, format="json"
        )
        self.assertEqual(kml_resp.status_code, status.HTTP_200_OK)
        root = ET.fromstring(kml_resp.content)
        placemarks = root.findall(".//{http://www.opengis.net/kml/2.2}Placemark")
        self.assertEqual(len(placemarks), 2)

    def test_export_search_tabular_only_csv_and_empty_error(self):
        self.client.force_authenticate(user=self.user)
        url = reverse("floodzone-export-search")

        # Luồng 1b: events và admin_units là bảng thống kê -> từ chối định dạng GIS
        for target in ("events", "admin_units"):
            bad = self.client.post(
                url, {"format": "geojson", "target": target}, format="json"
            )
            self.assertEqual(bad.status_code, status.HTTP_400_BAD_REQUEST)

            ok = self.client.post(
                url, {"format": "csv", "target": target}, format="json"
            )
            self.assertEqual(ok.status_code, status.HTTP_200_OK)
            self.assertTrue(ok.content.startswith(b"\xef\xbb\xbf"))

        # Luồng 1c: kết quả rỗng -> 400 Không có dữ liệu để xuất
        empty = self.client.post(
            url,
            {"format": "csv", "target": "zones", "q": "KHONG_TON_TAI_XYZ"},
            format="json",
        )
        self.assertEqual(empty.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("Không có dữ liệu để xuất", str(empty.json()))

    def test_export_detail_all_scopes_and_formats(self):
        self.client.force_authenticate(user=self.user)
        url = reverse("floodzone-export-detail", args=[self.zone.id])

        # Shapefile gói đầy đủ: tách nhiều layer .shp trong cùng 1 file .zip
        shp_resp = self.client.post(
            url,
            {"format": "shapefile", "scope": "all", "buffer_m": 500},
            format="json",
        )
        self.assertEqual(shp_resp.status_code, status.HTTP_200_OK)
        with zipfile.ZipFile(io.BytesIO(shp_resp.content), "r") as zf:
            names = set(zf.namelist())
            for layer in (
                "flood_zone",
                "affected_admin_units",
                "affected_roads",
                "affected_buildings",
                "affected_pois_points",
                "affected_pois_polygons",
                "nearby_buffer",
                "nearby_buildings",
            ):
                self.assertIn(f"{layer}.shp", names)
                self.assertIn(f"{layer}.cpg", names)

        # KML gói đầy đủ: nhiều Folder
        kml_resp = self.client.post(
            url, {"format": "kml", "scope": "all"}, format="json"
        )
        self.assertEqual(kml_resp.status_code, status.HTTP_200_OK)
        root = ET.fromstring(kml_resp.content)
        folders = root.findall(".//{http://www.opengis.net/kml/2.2}Folder")
        self.assertGreaterEqual(len(folders), 5)

        # CSV gói đầy đủ & bảng thống kê by_fclass (chỉ CSV)
        csv_all = self.client.post(
            url, {"format": "csv", "scope": "all", "buffer_m": 500}, format="json"
        )
        self.assertEqual(csv_all.status_code, status.HTTP_200_OK)
        self.assertIn("Trạm y tế lân cận", csv_all.content.decode("utf-8-sig"))

        bad_fclass = self.client.post(
            url, {"format": "kml", "scope": "summary_by_fclass"}, format="json"
        )
        self.assertEqual(bad_fclass.status_code, status.HTTP_400_BAD_REQUEST)

        ok_fclass = self.client.post(
            url, {"format": "csv", "scope": "summary_by_fclass"}, format="json"
        )
        self.assertEqual(ok_fclass.status_code, status.HTTP_200_OK)
        self.assertIn("primary", ok_fclass.content.decode("utf-8-sig"))

        # nearby khi buffer_m=0 -> rỗng (400)
        empty_nearby = self.client.post(
            url, {"format": "csv", "scope": "nearby", "buffer_m": 0}, format="json"
        )
        self.assertEqual(empty_nearby.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("Không có dữ liệu để xuất", str(empty_nearby.json()))


class FloodEventManagementTests(APITestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        ensure_basemap_tables()

    def setUp(self):
        self.citizen = User.objects.create_user(
            username="ev_citizen", password="Password123!", role=User.Role.CITIZEN
        )
        self.officer = User.objects.create_user(
            username="ev_officer", password="Password123!", is_staff=True
        )
        self.admin = User.objects.create_superuser(
            username="ev_admin", email="ev_admin@example.com", password="Password123!"
        )
        self.geom = MultiPolygon(
            Polygon.from_bbox((105.80, 21.00, 105.81, 21.01)), srid=4326
        )

    def test_permissions_and_include_hidden(self):
        now = timezone.now()
        visible = FloodEvent.objects.create(
            code="EV-VIS-1",
            name="Đợt hiển thị",
            event_type=FloodEvent.EventType.RAIN,
            started_at=now - timedelta(days=3),
            status=FloodEvent.Status.VISIBLE,
            created_by=self.admin,
        )
        hidden = FloodEvent.objects.create(
            code="EV-HID-1",
            name="Đợt đã ẩn",
            event_type=FloodEvent.EventType.STORM,
            started_at=now - timedelta(days=2),
            status=FloodEvent.Status.HIDDEN,
            created_by=self.admin,
        )
        _create_test_zone(
            self.admin,
            "FZ-HID-CHECK",
            self.geom,
            now - timedelta(days=2),
            flood_event=hidden,
        )

        list_url = reverse("floodevent-list")
        payload = {
            "name": "Đợt mới",
            "event_type": FloodEvent.EventType.RAIN,
            "started_at": (now - timedelta(hours=5)).isoformat(),
        }

        # Anonymous, Citizen, Officer không được tạo hoặc xem đợt ẩn
        self.assertEqual(
            self.client.post(list_url, payload, format="json").status_code,
            status.HTTP_401_UNAUTHORIZED,
        )
        for non_admin in (self.citizen, self.officer):
            self.client.force_authenticate(user=non_admin)
            self.assertEqual(
                self.client.post(list_url, payload, format="json").status_code,
                status.HTTP_403_FORBIDDEN,
            )
            resp_list = self.client.get(f"{list_url}?include_hidden=true")
            self.assertEqual([e["id"] for e in resp_list.json()], [visible.id])
            # Người dùng khác admin không thể tìm kiếm hay xem vùng của đợt ẩn
            search_resp = self.client.post(
                reverse("floodzone-search"), {"q": "FZ-HID-CHECK"}, format="json"
            )
            self.assertEqual(search_resp.json()["count"], 0)
            zone_list_resp = self.client.get(reverse("floodzone-list"))
            self.assertEqual(zone_list_resp.json()["features"], [])

        # Admin (superuser) xem được cả đợt ẩn và tìm được vùng của đợt ẩn
        self.client.force_authenticate(user=self.admin)
        admin_list = self.client.get(f"{list_url}?include_hidden=true")
        self.assertEqual(
            {e["id"] for e in admin_list.json()}, {visible.id, hidden.id}
        )
        admin_search = self.client.post(
            reverse("floodzone-search"), {"q": "FZ-HID-CHECK"}, format="json"
        )
        self.assertEqual(admin_search.json()["count"], 1)

    def test_create_flood_event_validations_auto_code_and_audit(self):
        self.client.force_authenticate(user=self.admin)
        url = reverse("floodevent-list")
        now = timezone.now()

        # Thiếu trường bắt buộc (UC010 3a)
        bad_empty = self.client.post(url, {"name": "   "}, format="json")
        self.assertEqual(bad_empty.status_code, status.HTTP_400_BAD_REQUEST)

        # Thời điểm bắt đầu ở tương lai (UC010 3b)
        bad_future_start = self.client.post(
            url,
            {
                "name": "Bão tương lai",
                "event_type": FloodEvent.EventType.STORM,
                "started_at": (now + timedelta(hours=2)).isoformat(),
            },
            format="json",
        )
        self.assertEqual(bad_future_start.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("started_at", bad_future_start.json())

        # Kết thúc <= bắt đầu (UC010 3c)
        bad_end_before = self.client.post(
            url,
            {
                "name": "Mưa sai giờ",
                "event_type": FloodEvent.EventType.RAIN,
                "started_at": (now - timedelta(hours=2)).isoformat(),
                "ended_at": (now - timedelta(hours=3)).isoformat(),
            },
            format="json",
        )
        self.assertEqual(bad_end_before.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("ended_at", bad_end_before.json())

        # Kết thúc ở tương lai
        bad_future_end = self.client.post(
            url,
            {
                "name": "Mưa kết thúc tương lai",
                "event_type": FloodEvent.EventType.RAIN,
                "started_at": (now - timedelta(hours=2)).isoformat(),
                "ended_at": (now + timedelta(hours=2)).isoformat(),
            },
            format="json",
        )
        self.assertEqual(bad_future_end.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("ended_at", bad_future_end.json())

        # Tạo thành công không cần truyền code -> tự sinh code và ghi audit_logs
        ok_resp = self.client.post(
            url,
            {
                "name": "Bão số 5",
                "event_type": FloodEvent.EventType.STORM,
                "started_at": (now - timedelta(days=1)).isoformat(),
                "ended_at": (now - timedelta(hours=4)).isoformat(),
                "description": "Mưa lớn kéo dài",
            },
            format="json",
        )
        self.assertEqual(ok_resp.status_code, status.HTTP_201_CREATED)
        data = ok_resp.json()
        self.assertTrue(data["code"].startswith("STORM-"))
        self.assertEqual(data["status"], FloodEvent.Status.VISIBLE)
        self.assertEqual(data["zone_count"], 0)
        self.assertFalse(data["has_zones"])

        log = AuditLog.objects.filter(
            entity_type=AuditLog.EntityType.FLOOD_EVENT,
            entity_id=data["id"],
            action=AuditLog.Action.CREATE,
        ).first()
        self.assertIsNotNone(log)
        self.assertEqual(log.performed_by_id, self.admin.id)
        self.assertEqual(log.new_values["name"], "Bão số 5")

    def test_update_warns_out_of_range_zones_and_allows_confirm(self):
        self.client.force_authenticate(user=self.admin)
        now = timezone.now()
        event = FloodEvent.objects.create(
            code="EV-UPD-1",
            name="Đợt sửa thời gian",
            event_type=FloodEvent.EventType.FLOOD,
            started_at=now - timedelta(days=5),
            ended_at=now - timedelta(days=1),
            created_by=self.admin,
        )
        zone = _create_test_zone(
            self.admin,
            "FZ-OUT-01",
            self.geom,
            now - timedelta(days=4),
            ended_at=now - timedelta(days=2),
            flood_event=event,
        )

        detail_url = reverse("floodevent-detail", kwargs={"pk": event.pk})
        narrow_payload = {
            "name": "Đợt sửa thời gian (thu hẹp)",
            "event_type": FloodEvent.EventType.FLOOD,
            "started_at": (now - timedelta(days=3)).isoformat(),
            "ended_at": (now - timedelta(days=2, hours=12)).isoformat(),
        }

        warn_resp = self.client.put(detail_url, narrow_payload, format="json")
        self.assertEqual(warn_resp.status_code, status.HTTP_409_CONFLICT)
        warn_data = warn_resp.json()
        self.assertEqual(warn_data["code"], "ZONES_OUT_OF_EVENT_RANGE")
        self.assertEqual([z["code"] for z in warn_data["out_of_range_zones"]], [zone.code])

        # Xác nhận vẫn lưu (UC011 3b)
        confirm_resp = self.client.put(
            detail_url,
            {**narrow_payload, "confirm_out_of_range": True},
            format="json",
        )
        self.assertEqual(confirm_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(
            confirm_resp.json()["name"], "Đợt sửa thời gian (thu hẹp)"
        )
        log = AuditLog.objects.filter(
            entity_type=AuditLog.EntityType.FLOOD_EVENT,
            entity_id=event.id,
            action=AuditLog.Action.UPDATE,
        ).first()
        self.assertIsNotNone(log)
        self.assertEqual(log.old_values["name"], "Đợt sửa thời gian")
        self.assertEqual(log.new_values["name"], "Đợt sửa thời gian (thu hẹp)")

    def test_delete_hide_and_unhide_flood_event(self):
        self.client.force_authenticate(user=self.admin)
        now = timezone.now()

        empty_event = FloodEvent.objects.create(
            code="EV-EMPTY",
            name="Đợt rỗng",
            event_type=FloodEvent.EventType.RAIN,
            started_at=now - timedelta(days=2),
            created_by=self.admin,
        )
        occupied_event = FloodEvent.objects.create(
            code="EV-OCCUPIED",
            name="Đợt có vùng",
            event_type=FloodEvent.EventType.HIGH_TIDE,
            started_at=now - timedelta(days=2),
            created_by=self.admin,
        )
        _create_test_zone(
            self.admin,
            "FZ-OCC-01",
            self.geom,
            now - timedelta(days=1),
            flood_event=occupied_event,
        )

        # Xóa đợt chưa có vùng ngập -> xóa hẳn + ghi audit DELETE
        del_empty = self.client.delete(
            reverse("floodevent-detail", kwargs={"pk": empty_event.pk})
        )
        self.assertEqual(del_empty.status_code, status.HTTP_200_OK)
        self.assertFalse(FloodEvent.objects.filter(pk=empty_event.pk).exists())
        self.assertTrue(
            AuditLog.objects.filter(
                entity_type=AuditLog.EntityType.FLOOD_EVENT,
                entity_id=empty_event.pk,
                action=AuditLog.Action.DELETE,
            ).exists()
        )

        # Xóa đợt đã có vùng ngập -> 409 yêu cầu ẩn (UC012 2a)
        del_occ = self.client.delete(
            reverse("floodevent-detail", kwargs={"pk": occupied_event.pk})
        )
        self.assertEqual(del_occ.status_code, status.HTTP_409_CONFLICT)
        self.assertTrue(del_occ.json()["can_hide"])
        self.assertIn("chỉ có thể ẩn", del_occ.json()["detail"])

        # Đồng ý ẩn (UC012 3a)
        hide_resp = self.client.post(
            reverse("floodevent-hide", kwargs={"pk": occupied_event.pk})
        )
        self.assertEqual(hide_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(hide_resp.json()["status"], FloodEvent.Status.HIDDEN)
        self.assertTrue(
            AuditLog.objects.filter(
                entity_type=AuditLog.EntityType.FLOOD_EVENT,
                entity_id=occupied_event.pk,
                action=AuditLog.Action.HIDE,
            ).exists()
        )

        # Hiện lại (UC012 1a)
        unhide_resp = self.client.post(
            reverse("floodevent-unhide", kwargs={"pk": occupied_event.pk})
        )
        self.assertEqual(unhide_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(unhide_resp.json()["status"], FloodEvent.Status.VISIBLE)
        self.assertTrue(
            AuditLog.objects.filter(
                entity_type=AuditLog.EntityType.FLOOD_EVENT,
                entity_id=occupied_event.pk,
                action=AuditLog.Action.UNHIDE,
            ).exists()
        )


class AuditLogAPITests(APITestCase):
    def setUp(self):
        self.citizen = User.objects.create_user(
            username="audit_citizen", password="Password123!", role=User.Role.CITIZEN
        )
        self.officer = User.objects.create_user(
            username="audit_officer", password="Password123!", is_staff=True
        )
        self.admin = User.objects.create_superuser(
            username="audit_admin",
            email="audit_admin@example.com",
            password="Password123!",
        )
        self.log_create = AuditLog.objects.create(
            entity_type=AuditLog.EntityType.FLOOD_EVENT,
            entity_id=101,
            action=AuditLog.Action.CREATE,
            old_values=None,
            new_values={"id": 101, "code": "STORM-20261014-01", "name": "Bão số 5"},
            performed_by=self.admin,
        )
        self.log_update = AuditLog.objects.create(
            entity_type=AuditLog.EntityType.FLOOD_EVENT,
            entity_id=101,
            action=AuditLog.Action.UPDATE,
            old_values={"id": 101, "code": "STORM-20261014-01", "name": "Bão số 5"},
            new_values={"id": 101, "code": "STORM-20261014-01", "name": "Bão số 5 (mới)"},
            performed_by=self.admin,
        )

    def test_audit_logs_require_admin_role(self):
        list_url = reverse("auditlog-list")
        export_url = reverse("auditlog-export")

        self.assertEqual(self.client.get(list_url).status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertEqual(self.client.get(export_url).status_code, status.HTTP_401_UNAUTHORIZED)

        for non_admin in (self.citizen, self.officer):
            self.client.force_authenticate(user=non_admin)
            self.assertEqual(self.client.get(list_url).status_code, status.HTTP_403_FORBIDDEN)
            self.assertEqual(self.client.get(export_url).status_code, status.HTTP_403_FORBIDDEN)

    def test_list_filter_pagination_and_export_csv(self):
        self.client.force_authenticate(user=self.admin)
        list_url = reverse("auditlog-list")

        resp = self.client.get(list_url, {"page": 1, "page_size": 1})
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        body = resp.json()
        self.assertEqual(body["count"], 2)
        self.assertEqual(body["total_pages"], 2)
        self.assertEqual(len(body["results"]), 1)
        self.assertEqual(body["results"][0]["action"], AuditLog.Action.UPDATE)
        self.assertIn("name", body["results"][0]["changed_fields"])

        # Lọc theo action và từ khóa tiếng Việt
        filtered = self.client.get(
            list_url,
            {"entity_type": "FLOOD_EVENT", "action": "CREATE", "q": "Bão số 5"},
        )
        self.assertEqual(filtered.status_code, status.HTTP_200_OK)
        self.assertEqual(filtered.json()["count"], 1)
        self.assertEqual(filtered.json()["results"][0]["id"], self.log_create.id)

        # Xuất CSV (UTF-8 BOM)
        export_url = reverse("auditlog-export")
        csv_resp = self.client.get(export_url, {"action": "UPDATE"})
        self.assertEqual(csv_resp.status_code, status.HTTP_200_OK)
        self.assertTrue(csv_resp.content.startswith(b"\xef\xbb\xbf"))
        decoded = csv_resp.content.decode("utf-8-sig")
        self.assertIn("Bão số 5 (mới)", decoded)
        self.assertIn("Cập nhật", decoded)

        # Xuất CSV rỗng -> 400
        empty_resp = self.client.get(export_url, {"q": "KHONG_TON_TAI_999"})
        self.assertEqual(empty_resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("Không có dữ liệu", str(empty_resp.json()))


class FloodZoneManagementAPITests(APITestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        ensure_basemap_tables()

    def setUp(self):
        self.media_dir = tempfile.mkdtemp()
        self.addCleanup(lambda: shutil.rmtree(self.media_dir, ignore_errors=True))

        self.admin = User.objects.create_superuser(
            username="fz_admin",
            email="fz_admin@example.com",
            password="Password123!",
        )
        self.officer_a = User.objects.create_user(
            username="fz_officer_a",
            password="Password123!",
            role=User.Role.OFFICER,
        )
        self.officer_b = User.objects.create_user(
            username="fz_officer_b",
            password="Password123!",
            role=User.Role.OFFICER,
        )
        self.officer_prov = User.objects.create_user(
            username="fz_officer_prov",
            password="Password123!",
            role=User.Role.OFFICER,
        )
        self.citizen = User.objects.create_user(
            username="fz_citizen",
            password="Password123!",
            role=User.Role.CITIZEN,
        )

        # Hai phường liền kề thuộc cùng tỉnh HN-01
        self.commune_a = AdministrativeBoundary.objects.create(
            province_code="01",
            province_name="Hà Nội",
            commune_code="001",
            commune_name="Phường A",
            geom=MultiPolygon(Polygon.from_bbox((105.80, 21.00, 105.81, 21.01)), srid=4326),
        )
        self.commune_b = AdministrativeBoundary.objects.create(
            province_code="01",
            province_name="Hà Nội",
            commune_code="002",
            commune_name="Phường B",
            geom=MultiPolygon(Polygon.from_bbox((105.81, 21.00, 105.82, 21.01)), srid=4326),
        )

        UserAdministrativeUnit.objects.create(
            user=self.officer_a,
            scope_level=UserAdministrativeUnit.ScopeLevel.COMMUNE,
            province_code="01",
            province_name="Hà Nội",
            commune_gid=self.commune_a.gid,
            commune_code="001",
            commune_name="Phường A",
        )
        UserAdministrativeUnit.objects.create(
            user=self.officer_b,
            scope_level=UserAdministrativeUnit.ScopeLevel.COMMUNE,
            province_code="01",
            province_name="Hà Nội",
            commune_gid=self.commune_b.gid,
            commune_code="002",
            commune_name="Phường B",
        )
        UserAdministrativeUnit.objects.create(
            user=self.officer_prov,
            scope_level=UserAdministrativeUnit.ScopeLevel.PROVINCE,
            province_code="01",
            province_name="Hà Nội",
        )

        now = timezone.now()
        self.event = FloodEvent.objects.create(
            code="RAIN-20261014-01",
            name="Mưa lớn tháng 10",
            event_type=FloodEvent.EventType.RAIN,
            started_at=now - timedelta(days=2),
            ended_at=now - timedelta(hours=1),
            status=FloodEvent.Status.VISIBLE,
            created_by=self.admin,
        )
        self.hidden_event = FloodEvent.objects.create(
            code="STORM-20261010-01",
            name="Đợt bão ẩn",
            event_type=FloodEvent.EventType.STORM,
            started_at=now - timedelta(days=5),
            ended_at=now - timedelta(days=4),
            status=FloodEvent.Status.HIDDEN,
            created_by=self.admin,
        )

    def _polygon_json(self, minx: float, miny: float, maxx: float, maxy: float) -> dict:
        return {
            "type": "Polygon",
            "coordinates": [
                [
                    [minx, miny],
                    [maxx, miny],
                    [maxx, maxy],
                    [minx, maxy],
                    [minx, miny],
                ]
            ],
        }

    def test_create_zone_spanning_two_communes_and_encroachment_notifications(self):
        """Kiểm tra tiêu chí chấp nhận FR-02 + BR-03 + BR-09 + BR-10."""
        list_url = reverse("floodzone-list")
        now = timezone.now()
        started = now - timedelta(hours=5)
        ended = started + timedelta(hours=3, minutes=30)

        payload = {
            "flood_event_id": self.event.id,
            "boundary_type": "SURVEYED",
            "geom": self._polygon_json(105.804, 21.002, 105.816, 21.008),
            "started_at": started.isoformat(),
            "ended_at": ended.isoformat(),
            "max_depth_cm": 35,
            "avg_depth_cm": 22,
            "data_source": "SURVEY",
            "note": "Ngập qua 2 phường",
        }

        # Người dân hoặc chưa đăng nhập bị từ chối
        self.assertEqual(
            self.client.post(list_url, payload, format="json").status_code,
            status.HTTP_401_UNAUTHORIZED,
        )
        self.client.force_authenticate(user=self.citizen)
        self.assertEqual(
            self.client.post(list_url, payload, format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )

        # Cán bộ phường A vẽ vùng lấn sang phường B -> lưu thành công và gửi thông báo cho B & cấp tỉnh
        self.client.force_authenticate(user=self.officer_a)
        resp = self.client.post(list_url, payload, format="json")
        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        body = resp.json()

        zone_props = body["zone"]["properties"]
        self.assertEqual(zone_props["severity_level"], "SEVERE")
        self.assertFalse(zone_props["is_active"])
        self.assertEqual(len(body["affected_admin_units"]), 2)
        commune_names = {u["commune_name"] for u in body["affected_admin_units"]}
        self.assertEqual(commune_names, {"Phường A", "Phường B"})
        self.assertEqual(body["notifications_sent_count"], 2)

        # Cán bộ A không nhận thông báo; Cán bộ B và Cán bộ tỉnh nhận thông báo
        self.assertEqual(FloodNotification.objects.filter(recipient=self.officer_a).count(), 0)
        self.assertEqual(FloodNotification.objects.filter(recipient=self.officer_b).count(), 1)
        self.assertEqual(FloodNotification.objects.filter(recipient=self.officer_prov).count(), 1)

        # Nhật ký thao tác lưu kèm GeoJSON ranh giới mới
        log = AuditLog.objects.get(
            entity_type=AuditLog.EntityType.FLOOD_ZONE,
            entity_id=body["zone"]["id"],
            action=AuditLog.Action.CREATE,
        )
        self.assertIsNotNone(log.new_values.get("geom"))

        # Cán bộ B xem danh sách thông báo và đánh dấu đã đọc (UC025)
        self.client.force_authenticate(user=self.officer_b)
        notif_resp = self.client.get(reverse("notification-list"))
        self.assertEqual(notif_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(notif_resp.json()["unread_count"], 1)
        notif_id = notif_resp.json()["results"][0]["id"]

        read_resp = self.client.post(reverse("notification-mark-read", kwargs={"pk": notif_id}))
        self.assertEqual(read_resp.status_code, status.HTTP_200_OK)
        self.assertTrue(read_resp.json()["is_read"])

        notif_after = self.client.get(reverse("notification-list")).json()
        self.assertEqual(notif_after["unread_count"], 0)

    def test_officer_outside_scope_rejected_and_clipping_works(self):
        """Kiểm tra BR-04 cắt phần ngoài khu vực quản lý và BR-09 từ chối vùng ngoài đơn vị được giao."""
        list_url = reverse("floodzone-list")
        now = timezone.now()

        # Cán bộ A vẽ hoàn toàn bên Phường B -> 403
        self.client.force_authenticate(user=self.officer_a)
        outside_officer_payload = {
            "boundary_type": "SURVEYED",
            "geom": self._polygon_json(105.812, 21.002, 105.818, 21.008),
            "started_at": (now - timedelta(hours=3)).isoformat(),
            "max_depth_cm": 20,
        }
        resp_forbidden = self.client.post(list_url, outside_officer_payload, format="json")
        self.assertEqual(resp_forbidden.status_code, status.HTTP_403_FORBIDDEN)

        # Vẽ vùng nằm hoàn toàn ngoài khu vực quản lý -> 400
        outside_mgmt_payload = {
            "boundary_type": "SURVEYED",
            "geom": self._polygon_json(106.00, 21.50, 106.01, 21.51),
            "started_at": (now - timedelta(hours=3)).isoformat(),
            "max_depth_cm": 20,
        }
        resp_outside = self.client.post(list_url, outside_mgmt_payload, format="json")
        self.assertEqual(resp_outside.status_code, status.HTTP_400_BAD_REQUEST)

        # Vẽ vùng vượt biên ngoài (105.795..105.805) -> tự động cắt phần ngoài 105.80
        partial_outside_payload = {
            "boundary_type": "SURVEYED",
            "geom": self._polygon_json(105.795, 21.002, 105.805, 21.008),
            "started_at": (now - timedelta(hours=3)).isoformat(),
            "max_depth_cm": 25,
        }
        resp_clipped = self.client.post(list_url, partial_outside_payload, format="json")
        self.assertEqual(resp_clipped.status_code, status.HTTP_201_CREATED)
        self.assertTrue(resp_clipped.json()["was_clipped"])
        self.assertIsNotNone(resp_clipped.json()["clipping_notice"])

    def test_estimated_radius_limit_and_depth_time_validation(self):
        """Kiểm tra vùng ESTIMATED (<= 1000m), BR-01 và BR-02."""
        list_url = reverse("floodzone-list")
        now = timezone.now()
        self.client.force_authenticate(user=self.officer_a)

        # Bán kính > 1000m -> 400
        bad_radius = {
            "boundary_type": "ESTIMATED",
            "center_point": {"lat": 21.005, "lng": 105.805},
            "estimated_radius_m": 1200,
            "started_at": (now - timedelta(hours=2)).isoformat(),
            "max_depth_cm": 20,
        }
        self.assertEqual(
            self.client.post(list_url, bad_radius, format="json").status_code,
            status.HTTP_400_BAD_REQUEST,
        )

        # Bán kính hợp lệ 300m -> 201
        ok_est = {
            "boundary_type": "ESTIMATED",
            "center_point": {"lat": 21.005, "lng": 105.805},
            "estimated_radius_m": 300,
            "started_at": (now - timedelta(hours=2)).isoformat(),
            "max_depth_cm": 55,
            "avg_depth_cm": 35,
        }
        resp_est = self.client.post(list_url, ok_est, format="json")
        self.assertEqual(resp_est.status_code, status.HTTP_201_CREATED)
        self.assertEqual(resp_est.json()["zone"]["properties"]["boundary_type"], "ESTIMATED")
        self.assertEqual(resp_est.json()["zone"]["properties"]["severity_level"], "EXTREME")

        # avg_depth_cm > max_depth_cm -> 400
        bad_depth = dict(ok_est, avg_depth_cm=80, confirm_duplicate_new=True)
        self.assertEqual(
            self.client.post(list_url, bad_depth, format="json").status_code,
            status.HTTP_400_BAD_REQUEST,
        )

        # started_at ở tương lai -> 400
        future_time = dict(
            ok_est,
            started_at=(now + timedelta(hours=2)).isoformat(),
            confirm_duplicate_new=True,
        )
        self.assertEqual(
            self.client.post(list_url, future_time, format="json").status_code,
            status.HTTP_400_BAD_REQUEST,
        )

    def test_event_range_conflict_and_duplicate_overlap_workflow(self):
        """Kiểm tra cảnh báo 409 BR-01 (ngoài thời gian đợt) và BR-07 (trùng >= 50%)."""
        list_url = reverse("floodzone-list")
        now = timezone.now()
        self.client.force_authenticate(user=self.officer_a)

        # Ngoài thời gian đợt (đợt bắt đầu 2 ngày trước, vùng bắt đầu 4 ngày trước) -> 409
        out_range_payload = {
            "flood_event_id": self.event.id,
            "boundary_type": "SURVEYED",
            "geom": self._polygon_json(105.802, 21.002, 105.808, 21.008),
            "started_at": (now - timedelta(days=4)).isoformat(),
            "ended_at": (now - timedelta(days=3)).isoformat(),
            "max_depth_cm": 18,
        }
        resp_409 = self.client.post(list_url, out_range_payload, format="json")
        self.assertEqual(resp_409.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(resp_409.json()["code"], "ZONE_OUT_OF_EVENT_RANGE")

        # Xác nhận vẫn lưu -> 201
        out_range_payload["confirm_out_of_event_range"] = True
        resp_ok = self.client.post(list_url, out_range_payload, format="json")
        self.assertEqual(resp_ok.status_code, status.HTTP_201_CREATED)
        first_zone_id = resp_ok.json()["zone"]["id"]

        # Tạo vùng mới trùng >= 50% và giao thời gian -> 409 DUPLICATE_FLOOD_ZONE
        dup_payload = {
            "boundary_type": "SURVEYED",
            "geom": self._polygon_json(105.8025, 21.0025, 105.808, 21.008),
            "started_at": (now - timedelta(days=4) + timedelta(hours=1)).isoformat(),
            "ended_at": (now - timedelta(days=3)).isoformat(),
            "max_depth_cm": 40,
        }
        resp_dup = self.client.post(list_url, dup_payload, format="json")
        self.assertEqual(resp_dup.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(resp_dup.json()["code"], "DUPLICATE_FLOOD_ZONE")
        self.assertEqual(resp_dup.json()["overlapping_zones"][0]["id"], first_zone_id)
        self.assertTrue(resp_dup.json()["overlapping_zones"][0]["can_update"])

        # Chọn cập nhật vào vùng cũ (PUT) -> 200 & ghi AuditLog UPDATE có geom cũ/mới
        update_url = reverse("floodzone-detail", kwargs={"pk": first_zone_id})
        resp_update = self.client.put(
            update_url,
            {**dup_payload, "confirm_out_of_event_range": True},
            format="json",
        )
        self.assertEqual(resp_update.status_code, status.HTTP_200_OK)
        self.assertEqual(resp_update.json()["zone"]["properties"]["max_depth_cm"], 40)

        upd_log = AuditLog.objects.filter(
            entity_type=AuditLog.EntityType.FLOOD_ZONE,
            entity_id=first_zone_id,
            action=AuditLog.Action.UPDATE,
        ).first()
        self.assertIsNotNone(upd_log)
        self.assertIsNotNone(upd_log.old_values.get("geom"))
        self.assertIsNotNone(upd_log.new_values.get("geom"))

        # Xác nhận lưu thành vùng mới (confirm_duplicate_new=True) -> 201
        dup_payload["confirm_duplicate_new"] = True
        resp_new = self.client.post(list_url, dup_payload, format="json")
        self.assertEqual(resp_new.status_code, status.HTTP_201_CREATED)
        self.assertNotEqual(resp_new.json()["zone"]["id"], first_zone_id)

    def test_cancel_restore_manage_list_and_photo_upload(self):
        """Kiểm tra hủy mềm, khôi phục (chỉ Admin), manage-list, upload ảnh và gán đơn vị."""
        now = timezone.now()
        self.client.force_authenticate(user=self.officer_a)

        # Upload ảnh PNG hợp lệ
        with override_settings(MEDIA_ROOT=self.media_dir):
            png_bytes = (
                b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01"
                b"\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde"
            )
            valid_img = SimpleUploadedFile("hien_truong.png", png_bytes, content_type="image/png")
            up_resp = self.client.post(
                reverse("floodzone-upload-photo"),
                {"file": valid_img},
                format="multipart",
            )
            self.assertEqual(up_resp.status_code, status.HTTP_201_CREATED)
            photo_url = up_resp.json()["url"]
            self.assertTrue(photo_url.startswith("/media/flood_zones/photos/"))

            # File giả mạo nội dung -> 400
            fake_img = SimpleUploadedFile("fake.png", b"not-an-image", content_type="image/png")
            self.assertEqual(
                self.client.post(
                    reverse("floodzone-upload-photo"),
                    {"file": fake_img},
                    format="multipart",
                ).status_code,
                status.HTTP_400_BAD_REQUEST,
            )

        # Tạo vùng kèm ảnh đã upload
        create_resp = self.client.post(
            reverse("floodzone-list"),
            {
                "boundary_type": "SURVEYED",
                "geom": self._polygon_json(105.802, 21.002, 105.808, 21.008),
                "started_at": (now - timedelta(hours=2)).isoformat(),
                "max_depth_cm": 12,
                "photos": [photo_url],
            },
            format="json",
        )
        self.assertEqual(create_resp.status_code, status.HTTP_201_CREATED)
        zone_id = create_resp.json()["zone"]["id"]

        # Hủy mềm (BR-08)
        self.assertEqual(
            self.client.delete(reverse("floodzone-detail", kwargs={"pk": zone_id})).status_code,
            status.HTTP_405_METHOD_NOT_ALLOWED,
        )
        cancel_resp = self.client.post(reverse("floodzone-cancel", kwargs={"pk": zone_id}))
        self.assertEqual(cancel_resp.status_code, status.HTTP_200_OK)
        self.assertTrue(cancel_resp.json()["zone"]["properties"]["is_cancelled"])

        # Officer không được khôi phục -> 403
        self.assertEqual(
            self.client.post(reverse("floodzone-restore", kwargs={"pk": zone_id})).status_code,
            status.HTTP_403_FORBIDDEN,
        )

        # Officer xem được trong manage-list khi lọc CANCELLED
        manage_resp = self.client.get(
            reverse("floodzone-manage-list"), {"status": "CANCELLED"}
        )
        self.assertEqual(manage_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(manage_resp.json()["count"], 1)

        # Admin khôi phục thành công
        self.client.force_authenticate(user=self.admin)
        restore_resp = self.client.post(reverse("floodzone-restore", kwargs={"pk": zone_id}))
        self.assertEqual(restore_resp.status_code, status.HTTP_200_OK)
        self.assertFalse(restore_resp.json()["zone"]["properties"]["is_cancelled"])

        # Admin gán đơn vị hành chính cho user
        assign_url = reverse("user-admin-units", kwargs={"pk": self.citizen.id})
        assign_resp = self.client.put(
            assign_url,
            {"province_codes": ["01"], "commune_ids": [self.commune_a.gid]},
            format="json",
        )
        self.assertEqual(assign_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(len(assign_resp.json()["assigned_admin_units"]), 2)

    def test_only_creator_can_edit_or_cancel_zone_including_admin(self):
        """Chỉ người tạo vùng ngập mới được sửa/hủy vùng ngập (kể cả Admin cũng không sửa vùng của người khác)."""
        list_url = reverse("floodzone-list")
        now = timezone.now()

        # TH1: Admin tạo vùng trong Phường A -> officer_a không được sửa/hủy
        self.client.force_authenticate(user=self.admin)
        admin_zone_resp = self.client.post(
            list_url,
            {
                "boundary_type": "SURVEYED",
                "geom": self._polygon_json(105.802, 21.002, 105.808, 21.008),
                "started_at": (now - timedelta(hours=3)).isoformat(),
                "max_depth_cm": 25,
            },
            format="json",
        )
        self.assertEqual(admin_zone_resp.status_code, status.HTTP_201_CREATED)
        admin_zone_id = admin_zone_resp.json()["zone"]["id"]
        self.assertTrue(admin_zone_resp.json()["zone"]["properties"]["can_edit"])

        self.client.force_authenticate(user=self.officer_a)
        detail_url_admin = reverse("floodzone-detail", kwargs={"pk": admin_zone_id})
        self.assertFalse(self.client.get(detail_url_admin).json()["properties"]["can_edit"])
        self.assertEqual(
            self.client.patch(detail_url_admin, {"max_depth_cm": 30}, format="json").status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self.client.post(reverse("floodzone-cancel", kwargs={"pk": admin_zone_id})).status_code,
            status.HTTP_403_FORBIDDEN,
        )

        # TH2: Officer A tạo vùng lấn sang Phường B -> Officer B và Admin đều không được sửa/hủy
        officer_zone_resp = self.client.post(
            list_url,
            {
                "boundary_type": "SURVEYED",
                "geom": self._polygon_json(105.804, 21.002, 105.816, 21.008),
                "started_at": (now - timedelta(hours=2)).isoformat(),
                "max_depth_cm": 32,
                "confirm_duplicate_new": True,
            },
            format="json",
        )
        self.assertEqual(officer_zone_resp.status_code, status.HTTP_201_CREATED)
        officer_zone_id = officer_zone_resp.json()["zone"]["id"]
        detail_url_officer = reverse("floodzone-detail", kwargs={"pk": officer_zone_id})

        for other_user in (self.officer_b, self.admin):
            self.client.force_authenticate(user=other_user)
            self.assertFalse(
                self.client.get(detail_url_officer).json()["properties"]["can_edit"]
            )
            self.assertEqual(
                self.client.patch(
                    detail_url_officer, {"max_depth_cm": 36}, format="json"
                ).status_code,
                status.HTTP_403_FORBIDDEN,
            )
            self.assertEqual(
                self.client.post(
                    reverse("floodzone-cancel", kwargs={"pk": officer_zone_id})
                ).status_code,
                status.HTTP_403_FORBIDDEN,
            )

        # Kiểm tra can_edit trong manage-list đối với Admin (chỉ True cho vùng của Admin)
        self.client.force_authenticate(user=self.admin)
        manage_items = {
            item["id"]: item
            for item in self.client.get(reverse("floodzone-manage-list")).json()["results"]
        }
        self.assertTrue(manage_items[admin_zone_id]["can_edit"])
        self.assertFalse(manage_items[officer_zone_id]["can_edit"])

        # Kiểm tra cảnh báo trùng vùng BR-07: người khác không thấy can_update=True cho vùng của Officer A
        dup_resp = self.client.post(
            list_url,
            {
                "boundary_type": "SURVEYED",
                "geom": self._polygon_json(105.8045, 21.0025, 105.816, 21.008),
                "started_at": (now - timedelta(hours=2)).isoformat(),
                "max_depth_cm": 38,
            },
            format="json",
        )
        self.assertEqual(dup_resp.status_code, status.HTTP_409_CONFLICT)
        overlap_by_id = {
            item["id"]: item for item in dup_resp.json()["overlapping_zones"]
        }
        self.assertFalse(overlap_by_id[officer_zone_id]["can_update"])

        # Chính Officer A vẫn sửa và hủy được vùng của mình
        self.client.force_authenticate(user=self.officer_a)
        self.assertTrue(self.client.get(detail_url_officer).json()["properties"]["can_edit"])
        self.assertEqual(
            self.client.patch(
                detail_url_officer,
                {"max_depth_cm": 40, "confirm_duplicate_new": True},
                format="json",
            ).status_code,
            status.HTTP_200_OK,
        )
        self.assertEqual(
            self.client.post(
                reverse("floodzone-cancel", kwargs={"pk": officer_zone_id})
            ).status_code,
            status.HTTP_200_OK,
        )


class FloodReportTest(APITestCase):
    """Kiểm thử thống kê, chốt phiên bản báo cáo thiệt hại và xuất CSV (UC008, FR-07, BR-05, BR-11)."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        ensure_basemap_tables()

    def setUp(self):
        self.admin = User.objects.create_user(
            username="rpt_admin",
            email="rpt_admin@example.com",
            password="StrongPassword123!",
            role=User.Role.ADMIN,
            is_staff=True,
            is_superuser=True,
        )
        self.officer_a = User.objects.create_user(
            username="rpt_officer_a",
            email="rpt_officer_a@example.com",
            password="StrongPassword123!",
            role=User.Role.OFFICER,
            is_staff=True,
        )
        self.citizen = User.objects.create_user(
            username="rpt_citizen",
            email="rpt_citizen@example.com",
            password="StrongPassword123!",
            role=User.Role.CITIZEN,
        )

        # Hai xã liền kề thuộc 2 tỉnh khác nhau để test cấp xã & cấp tỉnh
        self.commune_a = AdministrativeBoundary.objects.create(
            province_code="01",
            province_name="Hà Nội",
            commune_code="00001",
            commune_name="Phường A",
            geom=MultiPolygon(Polygon.from_bbox((105.80, 21.00, 105.82, 21.02)), srid=4326),
        )
        self.commune_b = AdministrativeBoundary.objects.create(
            province_code="02",
            province_name="Hà Giang",
            commune_code="00002",
            commune_name="Phường B",
            geom=MultiPolygon(Polygon.from_bbox((105.82, 21.00, 105.84, 21.02)), srid=4326),
        )
        UserAdministrativeUnit.objects.create(
            user=self.officer_a,
            scope_level=UserAdministrativeUnit.ScopeLevel.COMMUNE,
            province_code="01",
            province_name="Hà Nội",
            commune_gid=self.commune_a.gid,
            commune_code="00001",
            commune_name="Phường A",
        )

        # Đường & công trình nằm trong Phường A
        Roads.objects.create(
            osm_id="R1",
            name="Đường Giải Phóng",
            fclass="primary",
            bridge="F",
            tunnel="F",
            oneway="B",
            maxspeed=50,
            geom=MultiLineString(
                LineString((105.802, 21.008), (105.818, 21.008)), srid=4326
            ),
        )
        Roads.objects.create(
            osm_id="R2_BRIDGE",
            name="Cầu Vượt",
            fclass="primary",
            bridge="T",
            tunnel="F",
            oneway="B",
            maxspeed=50,
            geom=MultiLineString(
                LineString((105.802, 21.010), (105.818, 21.010)), srid=4326
            ),
        )
        Buildings.objects.create(
            osm_id="B1",
            name="Trường Tiểu học A",
            fclass="school",
            geom=MultiPolygon(
                Polygon.from_bbox((105.807, 21.007, 105.809, 21.009)), srid=4326
            ),
        )

        now = timezone.now()
        self.event_1 = FloodEvent.objects.create(
            code="RAIN-20261001-01",
            name="Mưa lớn đợt 1",
            event_type=FloodEvent.EventType.RAIN,
            started_at=now - timedelta(days=45),
            ended_at=now - timedelta(days=40),
            status=FloodEvent.Status.VISIBLE,
            created_by=self.admin,
        )
        self.event_2 = FloodEvent.objects.create(
            code="STORM-20261101-01",
            name="Bão đợt 2",
            event_type=FloodEvent.EventType.STORM,
            started_at=now - timedelta(days=15),
            ended_at=now - timedelta(days=10),
            status=FloodEvent.Status.VISIBLE,
            created_by=self.admin,
        )
        self.hidden_event = FloodEvent.objects.create(
            code="HID-20261105-01",
            name="Đợt ẩn",
            event_type=FloodEvent.EventType.FLOOD,
            started_at=now - timedelta(days=12),
            ended_at=now - timedelta(days=11),
            status=FloodEvent.Status.HIDDEN,
            created_by=self.admin,
        )

        # Hai vùng thuộc đợt 1 chồng 50% lên nhau trong Phường A:
        # Z1: [105.802..105.812] x [21.002..21.012]
        # Z2: [105.807..105.817] x [21.002..21.012]
        self.z1 = FloodZone.objects.create(
            code="FZ-RPT-1",
            flood_event=self.event_1,
            boundary_type=FloodZone.BoundaryType.SURVEYED,
            geom=MultiPolygon(
                Polygon.from_bbox((105.802, 21.002, 105.812, 21.012)), srid=4326
            ),
            started_at=now - timedelta(days=44, hours=4),
            ended_at=now - timedelta(days=44),
            max_depth_cm=45,
            area_ha=Decimal("115.0000"),
            created_by=self.admin,
        )
        self.z2 = FloodZone.objects.create(
            code="FZ-RPT-2",
            flood_event=self.event_1,
            boundary_type=FloodZone.BoundaryType.SURVEYED,
            geom=MultiPolygon(
                Polygon.from_bbox((105.807, 21.002, 105.817, 21.012)), srid=4326
            ),
            started_at=now - timedelta(days=43, hours=2),
            ended_at=now - timedelta(days=43),
            max_depth_cm=20,
            area_ha=Decimal("115.0000"),
            created_by=self.admin,
        )
        # Vùng thuộc đợt 2 chồng lên nửa phần giao với đợt 1 tại Phường A + 1 vùng ở Phường B
        self.z3 = FloodZone.objects.create(
            code="FZ-RPT-3",
            flood_event=self.event_2,
            boundary_type=FloodZone.BoundaryType.SURVEYED,
            geom=MultiPolygon(
                Polygon.from_bbox((105.805, 21.004, 105.814, 21.010)), srid=4326
            ),
            started_at=now - timedelta(days=14, hours=3),
            ended_at=now - timedelta(days=14),
            max_depth_cm=60,
            area_ha=Decimal("60.0000"),
            created_by=self.admin,
        )
        self.z4_commune_b = FloodZone.objects.create(
            code="FZ-RPT-4",
            flood_event=self.event_2,
            boundary_type=FloodZone.BoundaryType.SURVEYED,
            geom=MultiPolygon(
                Polygon.from_bbox((105.825, 21.005, 105.835, 21.015)), srid=4326
            ),
            started_at=now - timedelta(days=14, hours=1),
            ended_at=now - timedelta(days=14),
            max_depth_cm=25,
            area_ha=Decimal("115.0000"),
            created_by=self.admin,
        )
        # Vùng đã hủy và vùng thuộc đợt ẩn: đều KHÔNG được tính vào báo cáo
        self.z_cancelled = FloodZone.objects.create(
            code="FZ-RPT-CANCEL",
            flood_event=self.event_1,
            boundary_type=FloodZone.BoundaryType.SURVEYED,
            geom=MultiPolygon(
                Polygon.from_bbox((105.801, 21.014, 105.819, 21.019)), srid=4326
            ),
            started_at=now - timedelta(days=44),
            ended_at=now - timedelta(days=43),
            max_depth_cm=80,
            area_ha=Decimal("100.0000"),
            is_cancelled=True,
            created_by=self.admin,
        )
        self.z_hidden_evt = FloodZone.objects.create(
            code="FZ-RPT-HID",
            flood_event=self.hidden_event,
            boundary_type=FloodZone.BoundaryType.SURVEYED,
            geom=MultiPolygon(
                Polygon.from_bbox((105.801, 21.014, 105.819, 21.019)), srid=4326
            ),
            started_at=now - timedelta(days=12),
            ended_at=now - timedelta(days=11),
            max_depth_cm=90,
            area_ha=Decimal("100.0000"),
            created_by=self.admin,
        )

    def test_permissions_and_validation_flows(self):
        preview_url = reverse("report-preview")

        # Chưa đăng nhập -> 401
        self.assertEqual(
            self.client.post(preview_url, {}, format="json").status_code,
            status.HTTP_401_UNAUTHORIZED,
        )

        # Citizen -> 403
        self.client.force_authenticate(user=self.citizen)
        self.assertEqual(
            self.client.post(
                preview_url,
                {"report_type": "BY_ADMIN_UNIT", "flood_event_id": self.event_1.id},
                format="json",
            ).status_code,
            status.HTTP_403_FORBIDDEN,
        )

        # Luồng 2a: chưa chọn khoảng thời gian hoặc đợt ngập -> 400
        self.client.force_authenticate(user=self.admin)
        resp_2a = self.client.post(
            preview_url, {"report_type": "BY_ADMIN_UNIT"}, format="json"
        )
        self.assertEqual(resp_2a.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("Cần chọn khoảng thời gian hoặc đợt ngập", str(resp_2a.json()))

        # Luồng 2b: REPEATED_FLOOD thiếu N -> 400
        resp_2b = self.client.post(
            preview_url,
            {"report_type": "REPEATED_FLOOD", "flood_event_id": self.event_1.id},
            format="json",
        )
        self.assertEqual(resp_2b.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("N", str(resp_2b.json()))

        # Đợt ngập ẩn bị từ chối kể cả với Admin
        resp_hidden = self.client.post(
            preview_url,
            {"report_type": "BY_ADMIN_UNIT", "flood_event_id": self.hidden_event.id},
            format="json",
        )
        self.assertEqual(resp_hidden.status_code, status.HTTP_400_BAD_REQUEST)

        # Luồng 3a: kỳ không có dữ liệu -> has_data=False + thông báo chuẩn
        resp_3a = self.client.post(
            preview_url,
            {
                "report_type": "BY_ADMIN_UNIT",
                "date_from": "2010-01-01",
                "date_to": "2010-01-31",
            },
            format="json",
        )
        self.assertEqual(resp_3a.status_code, status.HTTP_200_OK)
        self.assertFalse(resp_3a.json()["has_data"])
        self.assertEqual(
            resp_3a.json()["empty_message"],
            "Không có dữ liệu ngập trong kỳ đã chọn.",
        )

    def test_four_report_types_deduplication_and_officer_scope(self):
        preview_url = reverse("report-preview")
        now = timezone.now()
        date_from = (now - timedelta(days=60)).date().isoformat()
        date_to = now.date().isoformat()

        # 1. BY_ADMIN_UNIT (Admin xem cả 2 xã, kiểm tra bỏ vùng hủy & vùng đợt ẩn, và gộp trùng)
        self.client.force_authenticate(user=self.admin)
        resp_evt1 = self.client.post(
            preview_url,
            {
                "report_type": "BY_ADMIN_UNIT",
                "flood_event_id": self.event_1.id,
                "admin_level": "COMMUNE",
            },
            format="json",
        )
        self.assertEqual(resp_evt1.status_code, status.HTTP_200_OK)
        data_evt1 = resp_evt1.json()
        self.assertTrue(data_evt1["has_data"])
        self.assertEqual(len(data_evt1["rows"]), 1)
        row_a = data_evt1["rows"][0]
        self.assertEqual(row_a["unit_id"], self.commune_a.gid)
        self.assertEqual(row_a["zone_count"], 2)  # z1 + z2 (z_cancelled bị bỏ)
        self.assertEqual(row_a["max_depth_cm"], 45)  # không lấy 80 của z_cancelled
        self.assertEqual(row_a["severity_counts"]["SEVERE"], 1)
        self.assertEqual(row_a["severity_counts"]["MODERATE"], 1)
        # Phần chồng nhau không cộng hai lần: union [105.802..105.817]x[21.002..21.012] nhỏ hơn tổng 2 vùng (~230 ha)
        self.assertGreater(row_a["flooded_area_ha"], 150.0)
        self.assertLess(row_a["flooded_area_ha"], 190.0)
        self.assertAlmostEqual(
            row_a["flooded_area_ha"],
            data_evt1["summary"]["total_flooded_area_ha"],
            places=2,
        )

        # Kiểm tra cấp Tỉnh
        resp_prov = self.client.post(
            preview_url,
            {
                "report_type": "BY_ADMIN_UNIT",
                "date_from": date_from,
                "date_to": date_to,
                "admin_level": "PROVINCE",
            },
            format="json",
        )
        self.assertEqual(resp_prov.status_code, status.HTTP_200_OK)
        self.assertEqual(len(resp_prov.json()["rows"]), 2)

        # 2. Officer chỉ được lập báo cáo trên Phường A (cấm chọn Phường B)
        self.client.force_authenticate(user=self.officer_a)
        resp_forbidden_unit = self.client.post(
            preview_url,
            {
                "report_type": "BY_ADMIN_UNIT",
                "date_from": date_from,
                "date_to": date_to,
                "admin_unit_ids": [self.commune_b.gid],
            },
            format="json",
        )
        self.assertEqual(resp_forbidden_unit.status_code, status.HTTP_403_FORBIDDEN)

        resp_forbidden_province_level = self.client.post(
            preview_url,
            {
                "report_type": "BY_ADMIN_UNIT",
                "date_from": date_from,
                "date_to": date_to,
                "admin_level": "PROVINCE",
            },
            format="json",
        )
        self.assertEqual(resp_forbidden_province_level.status_code, status.HTTP_403_FORBIDDEN)

        resp_officer_default = self.client.post(
            preview_url,
            {
                "report_type": "BY_ADMIN_UNIT",
                "date_from": date_from,
                "date_to": date_to,
            },
            format="json",
        )
        self.assertEqual(resp_officer_default.status_code, status.HTTP_200_OK)
        self.assertEqual(len(resp_officer_default.json()["rows"]), 1)
        self.assertEqual(resp_officer_default.json()["rows"][0]["unit_id"], self.commune_a.gid)

        # 3. BY_FLOOD_EVENT: loại trừ cầu (R2_BRIDGE), tính đường R1 & công trình B1 trong đợt 1
        self.client.force_authenticate(user=self.admin)
        resp_by_event = self.client.post(
            preview_url,
            {
                "report_type": "BY_FLOOD_EVENT",
                "date_from": date_from,
                "date_to": date_to,
            },
            format="json",
        )
        self.assertEqual(resp_by_event.status_code, status.HTTP_200_OK)
        event_rows = {r["flood_event_id"]: r for r in resp_by_event.json()["rows"]}
        self.assertNotIn(self.hidden_event.id, event_rows)
        self.assertEqual(event_rows[self.event_1.id]["affected_roads_count"], 1)
        self.assertEqual(event_rows[self.event_1.id]["affected_buildings_count"], 1)
        self.assertGreater(event_rows[self.event_1.id]["flooded_roads_km"], 1.0)
        self.assertEqual(event_rows[self.event_2.id]["affected_communes_count"], 2)

        # 4. REPEATED_FLOOD (N = 2): chỉ vùng chồng giữa event_1 và event_2 mới được tính
        resp_rep = self.client.post(
            preview_url,
            {
                "report_type": "REPEATED_FLOOD",
                "date_from": date_from,
                "date_to": date_to,
                "repeated_min_events": 2,
            },
            format="json",
        )
        self.assertEqual(resp_rep.status_code, status.HTTP_200_OK)
        rep_data = resp_rep.json()
        self.assertTrue(rep_data["has_data"])
        self.assertEqual(rep_data["summary"]["max_overlap_events"], 2)
        self.assertGreater(rep_data["summary"]["total_repeated_area_ha"], 50.0)
        self.assertLess(rep_data["summary"]["total_repeated_area_ha"], 70.0)
        self.assertEqual(len(rep_data["rows"]), 1)
        self.assertEqual(rep_data["rows"][0]["unit_id"], self.commune_a.gid)

        # 5. MONTHLY_TREND
        resp_mon = self.client.post(
            preview_url,
            {
                "report_type": "MONTHLY_TREND",
                "date_from": date_from,
                "date_to": date_to,
            },
            format="json",
        )
        self.assertEqual(resp_mon.status_code, status.HTTP_200_OK)
        mon_data = resp_mon.json()
        self.assertTrue(mon_data["has_data"])
        self.assertGreaterEqual(len(mon_data["rows"]), 2)
        self.assertGreater(mon_data["summary"]["total_union_area_ha"], 0)

    def test_finalize_immutability_audit_and_csv_export(self):
        finalize_url = reverse("report-finalize")
        export_live_url = reverse("report-export-live")
        list_finalized_url = reverse("report-list-finalized")

        payload = {
            "report_type": "BY_ADMIN_UNIT",
            "flood_event_id": self.event_1.id,
            "admin_level": "COMMUNE",
        }

        # Officer A chốt báo cáo v1 trên phạm vi Phường A
        self.client.force_authenticate(user=self.officer_a)
        resp_v1 = self.client.post(finalize_url, payload, format="json")
        self.assertEqual(resp_v1.status_code, status.HTTP_201_CREATED)
        rpt_v1 = resp_v1.json()["report"]
        self.assertEqual(rpt_v1["version_number"], 1)
        v1_area = rpt_v1["result_snapshot"]["rows"][0]["flooded_area_ha"]

        # Ghi nhật ký FINALIZED_REPORT / FINALIZE
        self.assertTrue(
            AuditLog.objects.filter(
                entity_type=AuditLog.EntityType.FINALIZED_REPORT,
                entity_id=rpt_v1["id"],
                action=AuditLog.Action.FINALIZE,
            ).exists()
        )

        # Hủy z2 sau khi chốt v1 -> v1 vẫn giữ nguyên số liệu cũ (BR-11)
        self.z2.is_cancelled = True
        self.z2.save(update_fields=["is_cancelled"])

        detail_url = f"{list_finalized_url}{rpt_v1['id']}/"
        self.assertEqual(
            self.client.delete(detail_url).status_code,
            status.HTTP_405_METHOD_NOT_ALLOWED,
        )
        self.assertEqual(
            self.client.patch(detail_url, {"version_number": 99}, format="json").status_code,
            status.HTTP_405_METHOD_NOT_ALLOWED,
        )

        detail_v1 = self.client.get(detail_url).json()
        self.assertEqual(
            detail_v1["result_snapshot"]["rows"][0]["flooded_area_ha"],
            v1_area,
        )

        # Chốt tiếp với cùng tham số -> tạo v2 với số liệu mới (nhỏ hơn v1 vì đã hủy z2)
        resp_v2 = self.client.post(finalize_url, payload, format="json")
        self.assertEqual(resp_v2.status_code, status.HTTP_201_CREATED)
        rpt_v2 = resp_v2.json()["report"]
        self.assertEqual(rpt_v2["version_number"], 2)
        self.assertEqual(rpt_v2["parameters_hash"], rpt_v1["parameters_hash"])
        self.assertLess(
            rpt_v2["result_snapshot"]["rows"][0]["flooded_area_ha"],
            v1_area,
        )

        # Xuất CSV từ bản đang xem & bản đã chốt v1 (chỉ hỗ trợ CSV)
        bad_fmt = self.client.post(
            export_live_url, {**payload, "format": "geojson"}, format="json"
        )
        self.assertEqual(bad_fmt.status_code, status.HTTP_400_BAD_REQUEST)

        csv_live = self.client.post(
            export_live_url, {**payload, "format": "csv"}, format="json"
        )
        self.assertEqual(csv_live.status_code, status.HTTP_200_OK)
        self.assertTrue(csv_live.content.startswith(b"\xef\xbb\xbf"))
        self.assertIn("Phường A", csv_live.content.decode("utf-8-sig"))

        csv_v1 = self.client.post(
            f"{list_finalized_url}{rpt_v1['id']}/export/",
            {"format": "csv"},
            format="json",
        )
        self.assertEqual(csv_v1.status_code, status.HTTP_200_OK)
        decoded_v1 = csv_v1.content.decode("utf-8-sig")
        self.assertIn(rpt_v1["code"], decoded_v1)
        self.assertIn("v1", decoded_v1)


class FinalizedReportDocumentAndWordTests(APITestCase):
    """Kiểm thử soạn thảo văn bản hành chính, dựng bản đồ chuẩn quy chuẩn và xuất Word (.docx)."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        ensure_basemap_tables()
        existing = connection.introspection.table_names()
        with connection.schema_editor() as editor:
            if Water._meta.db_table not in existing:
                editor.create_model(Water)

    def setUp(self):
        self.admin = User.objects.create_user(
            username="doc_admin",
            email="doc_admin@example.com",
            password="StrongPassword123!",
            role=User.Role.ADMIN,
            is_staff=True,
            is_superuser=True,
        )
        self.officer_a = User.objects.create_user(
            username="doc_officer_a",
            email="doc_officer_a@example.com",
            password="StrongPassword123!",
            role=User.Role.OFFICER,
            is_staff=True,
        )
        self.citizen = User.objects.create_user(
            username="doc_citizen",
            email="doc_citizen@example.com",
            password="StrongPassword123!",
            role=User.Role.CITIZEN,
        )

        self.commune_a = AdministrativeBoundary.objects.create(
            province_code="01",
            province_name="Hà Nội",
            commune_code="00101",
            commune_name="Phường Trúc Bạch",
            geom=MultiPolygon(Polygon.from_bbox((105.82, 21.03, 105.84, 21.05)), srid=4326),
        )
        self.commune_b = AdministrativeBoundary.objects.create(
            province_code="02",
            province_name="Hà Giang",
            commune_code="00201",
            commune_name="Xã B",
            geom=MultiPolygon(Polygon.from_bbox((105.84, 21.03, 105.86, 21.05)), srid=4326),
        )
        UserAdministrativeUnit.objects.create(
            user=self.officer_a,
            scope_level=UserAdministrativeUnit.ScopeLevel.COMMUNE,
            province_code="01",
            province_name="Hà Nội",
            commune_gid=self.commune_a.gid,
            commune_code="00101",
            commune_name="Phường Trúc Bạch",
        )

        Roads.objects.create(
            osm_id="DOC_R1",
            name="Đường Thanh Niên",
            fclass="primary",
            bridge="F",
            tunnel="F",
            oneway="B",
            maxspeed=50,
            geom=MultiLineString(
                LineString((105.822, 21.038), (105.838, 21.038)), srid=4326
            ),
        )
        Water.objects.create(
            osm_id="DOC_W1",
            name="Hồ Trúc Bạch",
            fclass="water",
            geom=MultiPolygon(
                Polygon.from_bbox((105.832, 21.039, 105.837, 21.044)), srid=4326
            ),
        )
        Buildings.objects.create(
            osm_id="DOC_B1",
            name="Trạm bơm A",
            fclass="public",
            geom=MultiPolygon(
                Polygon.from_bbox((105.826, 21.035, 105.828, 21.037)), srid=4326
            ),
        )

        now = timezone.now()
        self.event_1 = FloodEvent.objects.create(
            code="RAIN-20260201-01",
            name="Mưa lớn đầu năm",
            event_type=FloodEvent.EventType.RAIN,
            started_at=now - timedelta(days=40),
            ended_at=now - timedelta(days=35),
            status=FloodEvent.Status.VISIBLE,
            created_by=self.admin,
        )
        self.event_2 = FloodEvent.objects.create(
            code="STORM-20260301-01",
            name="Bão số 1",
            event_type=FloodEvent.EventType.STORM,
            started_at=now - timedelta(days=10),
            ended_at=now - timedelta(days=7),
            status=FloodEvent.Status.VISIBLE,
            created_by=self.admin,
        )

        self.z1 = FloodZone.objects.create(
            code="FZ-DOC-1",
            flood_event=self.event_1,
            boundary_type=FloodZone.BoundaryType.SURVEYED,
            geom=MultiPolygon(
                Polygon.from_bbox((105.822, 21.032, 105.832, 21.042)), srid=4326
            ),
            started_at=now - timedelta(days=39, hours=4),
            ended_at=now - timedelta(days=39),
            max_depth_cm=45,
            area_ha=Decimal("110.0000"),
            created_by=self.admin,
        )
        self.z2 = FloodZone.objects.create(
            code="FZ-DOC-2",
            flood_event=self.event_2,
            boundary_type=FloodZone.BoundaryType.SURVEYED,
            geom=MultiPolygon(
                Polygon.from_bbox((105.826, 21.034, 105.836, 21.044)), srid=4326
            ),
            started_at=now - timedelta(days=9, hours=3),
            ended_at=now - timedelta(days=9),
            max_depth_cm=60,
            area_ha=Decimal("110.0000"),
            created_by=self.admin,
        )
        self.z_b = FloodZone.objects.create(
            code="FZ-DOC-B",
            flood_event=self.event_2,
            boundary_type=FloodZone.BoundaryType.SURVEYED,
            geom=MultiPolygon(
                Polygon.from_bbox((105.844, 21.034, 105.854, 21.044)), srid=4326
            ),
            started_at=now - timedelta(days=9, hours=2),
            ended_at=now - timedelta(days=9),
            max_depth_cm=25,
            area_ha=Decimal("110.0000"),
            created_by=self.admin,
        )

    def _finalize_report(self, user, payload):
        self.client.force_authenticate(user=user)
        resp = self.client.post(reverse("report-finalize"), payload, format="json")
        self.assertEqual(resp.status_code, status.HTTP_201_CREATED, resp.content)
        return resp.json()["report"]

    def _doc_urls(self, report_id: int) -> tuple[str, str, str]:
        base = f"/api/v1/flood/reports/finalized/{report_id}"
        return (
            f"{base}/document-editor/",
            f"{base}/render-map/",
            f"{base}/export-word/",
        )

    def test_document_endpoints_permissions(self):
        date_from = (timezone.now() - timedelta(days=60)).date().isoformat()
        date_to = timezone.now().date().isoformat()
        admin_report_b = self._finalize_report(
            self.admin,
            {
                "report_type": "BY_ADMIN_UNIT",
                "date_from": date_from,
                "date_to": date_to,
                "admin_unit_ids": [self.commune_b.gid],
            },
        )
        officer_report_a = self._finalize_report(
            self.officer_a,
            {
                "report_type": "BY_ADMIN_UNIT",
                "date_from": date_from,
                "date_to": date_to,
            },
        )

        editor_b, map_b, word_b = self._doc_urls(admin_report_b["id"])
        editor_a, map_a, word_a = self._doc_urls(officer_report_a["id"])

        # 1. Chưa đăng nhập -> 401
        self.client.force_authenticate(user=None)
        self.assertEqual(self.client.get(editor_a).status_code, status.HTTP_401_UNAUTHORIZED)

        # 2. CITIZEN -> 403 trên cả 4 endpoint
        self.client.force_authenticate(user=self.citizen)
        self.assertEqual(self.client.get(editor_a).status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.put(editor_a, {}, format="json").status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.post(map_a, {}, format="json").status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.post(word_a, {}, format="json").status_code, status.HTTP_403_FORBIDDEN)

        # 3. OFFICER ngoài phạm vi -> 403 trên report thuộc Xã B
        self.client.force_authenticate(user=self.officer_a)
        self.assertEqual(self.client.get(editor_b).status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.put(editor_b, {}, format="json").status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.post(map_b, {}, format="json").status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.post(word_b, {}, format="json").status_code, status.HTTP_403_FORBIDDEN)

        # 4. OFFICER trong phạm vi & ADMIN truy cập hợp lệ -> 200
        self.assertEqual(self.client.get(editor_a).status_code, status.HTTP_200_OK)
        self.client.force_authenticate(user=self.admin)
        self.assertEqual(self.client.get(editor_b).status_code, status.HTTP_200_OK)
        self.assertEqual(self.client.get(editor_a).status_code, status.HTTP_200_OK)

    def test_document_editor_draft_profile_and_previous_draft(self):
        date_from = (timezone.now() - timedelta(days=60)).date().isoformat()
        date_to = timezone.now().date().isoformat()

        rpt_1 = self._finalize_report(
            self.officer_a,
            {
                "report_type": "BY_ADMIN_UNIT",
                "flood_event_id": self.event_1.id,
            },
        )
        rpt_2 = self._finalize_report(
            self.officer_a,
            {
                "report_type": "BY_FLOOD_EVENT",
                "date_from": date_from,
                "date_to": date_to,
            },
        )

        editor_1, _, _ = self._doc_urls(rpt_1["id"])
        editor_2, _, _ = self._doc_urls(rpt_2["id"])

        self.client.force_authenticate(user=self.officer_a)
        init_res = self.client.get(editor_1)
        self.assertEqual(init_res.status_code, status.HTTP_200_OK)
        init_data = init_res.json()
        self.assertIsNone(init_data["profile"])
        self.assertIsNone(init_data["draft"])
        self.assertIsNone(init_data["previous_draft"])
        for key in (
            "doc_number",
            "issued_date",
            "subject",
            "opening_text",
            "summary_comment",
            "recommendations",
            "recipients_list",
        ):
            self.assertTrue(init_data["suggested_fields"][key])

        payload_1 = {
            "parent_agency": "UBND QUẬN BA ĐÌNH",
            "issuing_agency": "UBND PHƯỜNG TRÚC BẠCH",
            "doc_number": "12/BC-UBND",
            "location_name": "Hà Nội",
            "issued_date": "2026-02-05",
            "doc_title": "BÁO CÁO",
            "subject": "Về tình hình ngập lụt đợt mưa lớn đầu năm",
            "recipient_to": "UBND Quận Ba Đình",
            "opening_text": "Kính gửi UBND Quận báo cáo chi tiết.",
            "summary_comment": "Ngập cục bộ tại một số tuyến đường trũng.",
            "recommendations": "Đề nghị bổ sung trạm bơm dã chiến.",
            "recipients_list": "- Như trên;\n- Lưu: VT.",
            "signer_title": "KT. CHỦ TỊCH\nPHÓ CHỦ TỊCH",
            "signer_name": "Nguyễn Văn A",
            "include_map": True,
            "map_options": {"show_water": True, "show_roads": True, "show_zone_labels": True},
            "landscape_table": False,
            "include_chart": True,
            "save_profile": True,
        }
        put_res = self.client.put(editor_1, payload_1, format="json")
        self.assertEqual(put_res.status_code, status.HTTP_200_OK)
        put_data = put_res.json()
        self.assertEqual(put_data["draft"]["doc_number"], "12/BC-UBND")
        self.assertEqual(put_data["profile"]["issuing_agency"], "UBND PHƯỜNG TRÚC BẠCH")
        self.assertEqual(put_data["profile"]["signer_name"], "Nguyễn Văn A")

        # Mở báo cáo thứ 2 -> profile & previous_draft phải xuất hiện
        res_2 = self.client.get(editor_2)
        self.assertEqual(res_2.status_code, status.HTTP_200_OK)
        data_2 = res_2.json()
        self.assertIsNone(data_2["draft"])
        self.assertEqual(data_2["profile"]["issuing_agency"], "UBND PHƯỜNG TRÚC BẠCH")
        self.assertIsNotNone(data_2["previous_draft"])
        self.assertEqual(data_2["previous_draft"]["source_report_id"], rpt_1["id"])
        self.assertEqual(data_2["previous_draft"]["source_report_code"], rpt_1["code"])
        self.assertEqual(data_2["previous_draft"]["source_version_number"], rpt_1["version_number"])
        self.assertEqual(data_2["previous_draft"]["summary_comment"], payload_1["summary_comment"])

    def test_render_map_standard_layers_and_data_drift_warning(self):
        date_from = (timezone.now() - timedelta(days=60)).date().isoformat()
        date_to = timezone.now().date().isoformat()

        rpt = self._finalize_report(
            self.admin,
            {
                "report_type": "BY_ADMIN_UNIT",
                "date_from": date_from,
                "date_to": date_to,
            },
        )
        _, map_url, _ = self._doc_urls(rpt["id"])

        self.client.force_authenticate(user=self.admin)
        res = self.client.post(
            map_url,
            {
                "show_water": True,
                "show_roads": True,
                "show_labels": True,
                "show_zone_labels": True,
                "map_title": "BẢN ĐỒ HIỆN TRẠNG NGẬP THỬ NGHIỆM",
            },
            format="json",
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        payload = res.json()
        self.assertTrue(payload["image_data_url"].startswith("data:image/png;base64,"))
        raw_png = base64.b64decode(payload["image_data_url"].split(",", 1)[1])
        self.assertTrue(raw_png.startswith(b"\x89PNG\r\n\x1a\n"))
        self.assertRegex(payload["scale_text"], r"^1 : [\d.]+$")
        self.assertEqual(payload["zone_count"], 3)
        self.assertEqual(payload["snapshot_zone_count"], 3)
        self.assertIsNone(payload["data_drift_warning"])

        # Hủy 1 vùng sau khi chốt -> cảnh báo data_drift_warning
        self.z_b.is_cancelled = True
        self.z_b.save(update_fields=["is_cancelled"])
        res_drift = self.client.post(map_url, {}, format="json")
        self.assertEqual(res_drift.status_code, status.HTTP_200_OK)
        drift_data = res_drift.json()
        self.assertEqual(drift_data["zone_count"], 2)
        self.assertEqual(drift_data["snapshot_zone_count"], 3)
        self.assertTrue(drift_data["data_drift_warning"])

        # Hủy toàn bộ vùng còn lại -> vẫn render bản đồ phạm vi sạch sẽ, không crash
        FloodZone.objects.update(is_cancelled=True)
        res_empty = self.client.post(map_url, {}, format="json")
        self.assertEqual(res_empty.status_code, status.HTTP_200_OK)
        self.assertEqual(res_empty.json()["zone_count"], 0)
        self.assertTrue(res_empty.json()["image_data_url"].startswith("data:image/png;base64,"))

    def test_export_word_nd30_portrait_landscape_map_and_chart(self):
        date_from = (timezone.now() - timedelta(days=60)).date().isoformat()
        date_to = timezone.now().date().isoformat()

        # 1. BY_ADMIN_UNIT với landscape_table=True & include_map=True
        rpt_adm = self._finalize_report(
            self.admin,
            {
                "report_type": "BY_ADMIN_UNIT",
                "date_from": date_from,
                "date_to": date_to,
            },
        )
        # Hủy 1 vùng để chứng minh Word vẫn dùng số liệu bất biến từ result_snapshot
        self.z_b.is_cancelled = True
        self.z_b.save(update_fields=["is_cancelled"])

        _, _, word_adm_url = self._doc_urls(rpt_adm["id"])
        self.client.force_authenticate(user=self.admin)

        export_payload = {
            "parent_agency": "UBND THÀNH PHỐ HÀ NỘI",
            "issuing_agency": "SỞ NÔNG NGHIỆP VÀ MÔI TRƯỜNG",
            "doc_number": "99/BC-SNN",
            "location_name": "Hà Nội",
            "issued_date": "2026-02-05",
            "doc_title": "BÁO CÁO",
            "subject": "Kết quả thống kê ngập lụt toàn khu vực",
            "recipient_to": "Ủy ban nhân dân Thành phố",
            "opening_text": "Thực hiện chỉ đạo kiểm tra tình hình ngập lụt.",
            "summary_comment": "Khu vực Phường Trúc Bạch chịu ảnh hưởng rõ rệt.",
            "recommendations": "Tăng cường tiêu thoát nước chủ động.",
            "recipients_list": "- Như trên;\n- Lưu: VT.",
            "signer_title": "GIÁM ĐỐC",
            "signer_name": "Trần Văn B",
            "include_map": True,
            "map_options": {"show_water": True, "show_roads": True, "show_labels": True},
            "landscape_table": True,
            "include_chart": False,
            "save_draft": True,
            "save_profile": True,
        }
        resp = self.client.post(word_adm_url, export_payload, format="json")
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(
            resp["Content-Type"],
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        )
        self.assertIn(f'bao_cao_{rpt_adm["code"]}_v{rpt_adm["version_number"]}.docx', resp["Content-Disposition"])

        doc = DocxDocument(io.BytesIO(resp.content))
        # Section 0: Portrait (khác trang đầu), Section 1: Landscape cho bảng, Section 2: Portrait lại
        self.assertEqual(len(doc.sections), 3)
        self.assertTrue(doc.sections[0].different_first_page_header_footer)
        self.assertEqual(doc.sections[1].orientation, WD_ORIENT.LANDSCAPE)
        self.assertEqual(doc.sections[2].orientation, WD_ORIENT.PORTRAIT)

        all_text = "\n".join(
            [p.text for p in doc.paragraphs]
            + [cell.text for tbl in doc.tables for row in tbl.rows for cell in row.cells]
        )
        self.assertIn("CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM", all_text)
        self.assertIn("Độc lập - Tự do - Hạnh phúc", all_text)
        self.assertIn("Hà Nội, ngày 05 tháng 02 năm 2026", all_text)
        self.assertIn("Kết quả thống kê ngập lụt toàn khu vực", all_text)
        self.assertIn("Phường Trúc Bạch", all_text)
        self.assertIn("Xã B", all_text)  # Vẫn giữ dữ liệu từ snapshot dù z_b đã bị hủy
        self.assertIn("Trần Văn B", all_text)
        self.assertGreaterEqual(len(doc.inline_shapes), 1)

        # Kiểm tra bảng dữ liệu có tblHeader và cantSplit
        data_table = doc.tables[1]
        header_xml = data_table.rows[0]._tr.xml
        self.assertIn("tblHeader", header_xml)
        self.assertIn("cantSplit", header_xml)

        # Kiểm tra save_draft đã lưu DB
        self.assertTrue(
            FinalizedReportDocument.objects.filter(
                finalized_report_id=rpt_adm["id"], author=self.admin
            ).exists()
        )
        self.assertTrue(ReportDocumentProfile.objects.filter(user=self.admin).exists())

        # 2. MONTHLY_TREND với chart_image_base64 + REPEATED_FLOOD
        self.z_b.is_cancelled = False
        self.z_b.save(update_fields=["is_cancelled"])

        rpt_mon = self._finalize_report(
            self.admin,
            {
                "report_type": "MONTHLY_TREND",
                "date_from": date_from,
                "date_to": date_to,
            },
        )
        _, _, word_mon_url = self._doc_urls(rpt_mon["id"])

        # Tạo PNG nhỏ 1x1 hợp lệ qua matplotlib làm chart_image_base64 giả lập
        import matplotlib.pyplot as plt

        fig, ax = plt.subplots(figsize=(2, 1), dpi=72)
        ax.plot([1, 2], [10, 20])
        buf = io.BytesIO()
        fig.savefig(buf, format="png")
        plt.close(fig)
        chart_b64 = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")

        # Base64 lỗi -> 400
        bad_resp = self.client.post(
            word_mon_url,
            {"chart_image_base64": "not-valid-base64!!!"},
            format="json",
        )
        self.assertEqual(bad_resp.status_code, status.HTTP_400_BAD_REQUEST)

        resp_mon = self.client.post(
            word_mon_url,
            {
                "include_map": True,
                "include_chart": True,
                "chart_image_base64": chart_b64,
            },
            format="json",
        )
        self.assertEqual(resp_mon.status_code, status.HTTP_200_OK)
        doc_mon = DocxDocument(io.BytesIO(resp_mon.content))
        self.assertEqual(len(doc_mon.inline_shapes), 3)  # 1 chart + 1 peak map + 1 current map

        # 3. REPEATED_FLOOD map + word
        rpt_rep = self._finalize_report(
            self.admin,
            {
                "report_type": "REPEATED_FLOOD",
                "date_from": date_from,
                "date_to": date_to,
                "repeated_min_events": 2,
            },
        )
        _, map_rep_url, word_rep_url = self._doc_urls(rpt_rep["id"])
        self.assertEqual(self.client.post(map_rep_url, {}, format="json").status_code, status.HTTP_200_OK)
        resp_rep = self.client.post(word_rep_url, {"include_map": True}, format="json")
        self.assertEqual(resp_rep.status_code, status.HTTP_200_OK)
        doc_rep = DocxDocument(io.BytesIO(resp_rep.content))
        self.assertGreaterEqual(len(doc_rep.inline_shapes), 2)  # 1 peak map + 1 current map


class FloodZoneVersioningAndPeakReportTests(APITestCase):
    """Kiểm thử 2 chế độ lưu vùng ngập, lịch sử ranh giới theo thời gian và báo cáo Đỉnh lũ & Hiện tại."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        ensure_basemap_tables()
        existing = connection.introspection.table_names()
        with connection.schema_editor() as editor:
            if Water._meta.db_table not in existing:
                editor.create_model(Water)

    def setUp(self):
        self.officer = User.objects.create_user(
            username="ver_officer",
            email="ver_officer@example.com",
            password="StrongPassword123!",
            role=User.Role.OFFICER,
            is_staff=True,
        )
        self.other_officer = User.objects.create_user(
            username="ver_other_officer",
            email="ver_other@example.com",
            password="StrongPassword123!",
            role=User.Role.OFFICER,
            is_staff=True,
        )
        self.admin = User.objects.create_user(
            username="ver_admin",
            email="ver_admin@example.com",
            password="StrongPassword123!",
            role=User.Role.ADMIN,
            is_staff=True,
            is_superuser=True,
        )
        self.commune = AdministrativeBoundary.objects.create(
            province_code="01",
            province_name="Hà Nội",
            commune_code="00105",
            commune_name="Phường Cầu Giấy",
            geom=MultiPolygon(Polygon.from_bbox((105.78, 21.02, 105.81, 21.05)), srid=4326),
        )
        for u in (self.officer, self.other_officer):
            UserAdministrativeUnit.objects.create(
                user=u,
                scope_level=UserAdministrativeUnit.ScopeLevel.COMMUNE,
                province_code="01",
                province_name="Hà Nội",
                commune_gid=self.commune.gid,
                commune_code="00105",
                commune_name="Phường Cầu Giấy",
            )

        now = timezone.now()
        self.visible_event = FloodEvent.objects.create(
            code="RAIN-20261215-01",
            name="Mưa lớn cuối năm",
            event_type=FloodEvent.EventType.RAIN,
            started_at=now - timedelta(days=2),
            status=FloodEvent.Status.VISIBLE,
            created_by=self.admin,
        )
        self.hidden_event = FloodEvent.objects.create(
            code="RAIN-20261210-01",
            name="Đợt ngập ẩn",
            event_type=FloodEvent.EventType.RAIN,
            started_at=now - timedelta(days=5),
            status=FloodEvent.Status.HIDDEN,
            created_by=self.admin,
        )

        # Vùng ban đầu rộng hơn (0.008 x 0.008 độ)
        self.peak_polygon_geojson = {
            "type": "Polygon",
            "coordinates": [
                [
                    [105.785, 21.028],
                    [105.793, 21.028],
                    [105.793, 21.036],
                    [105.785, 21.036],
                    [105.785, 21.028],
                ]
            ],
        }
        # Vùng sau khi nước rút thu hẹp (0.004 x 0.004 độ)
        self.receded_polygon_geojson = {
            "type": "Polygon",
            "coordinates": [
                [
                    [105.786, 21.029],
                    [105.790, 21.029],
                    [105.790, 21.033],
                    [105.786, 21.033],
                    [105.786, 21.029],
                ]
            ],
        }
        # Vùng sửa thông thường (0.003 x 0.003 độ)
        self.normal_edit_polygon_geojson = {
            "type": "Polygon",
            "coordinates": [
                [
                    [105.786, 21.029],
                    [105.789, 21.029],
                    [105.789, 21.032],
                    [105.786, 21.032],
                    [105.786, 21.029],
                ]
            ],
        }

    def test_two_save_modes_history_and_permissions(self):
        now = timezone.now()
        self.client.force_authenticate(user=self.officer)

        # 1. Tạo vùng mới -> chưa có version nào (theo quy tắc #6)
        create_res = self.client.post(
            "/api/v1/flood/zone/",
            {
                "flood_event_id": self.visible_event.id,
                "boundary_type": "SURVEYED",
                "geom": self.peak_polygon_geojson,
                "started_at": (now - timedelta(hours=10)).isoformat(),
                "max_depth_cm": 55,
                "avg_depth_cm": 35,
            },
            format="json",
        )
        self.assertEqual(create_res.status_code, status.HTTP_201_CREATED, create_res.content)
        zone_id = create_res.json()["zone"]["id"]
        self.assertEqual(create_res.json()["zone"]["properties"]["version_count"], 0)

        hist_0 = self.client.get(f"/api/v1/flood/zone/{zone_id}/history/")
        self.assertEqual(hist_0.status_code, status.HTTP_200_OK)
        self.assertFalse(hist_0.json()["has_versions"])
        self.assertEqual(len(hist_0.json()["items"]), 1)
        self.assertTrue(hist_0.json()["items"][0]["is_current"])
        self.assertTrue(hist_0.json()["items"][0]["is_peak"])

        # 2. Chỉnh sửa thông thường (NORMAL) -> KHÔNG tạo version
        normal_res = self.client.put(
            f"/api/v1/flood/zone/{zone_id}/",
            {
                "flood_event_id": self.visible_event.id,
                "boundary_type": "SURVEYED",
                "geom": self.peak_polygon_geojson,
                "started_at": (now - timedelta(hours=10)).isoformat(),
                "max_depth_cm": 60,
                "note": "Sửa ghi chú thông thường",
                "save_mode": "NORMAL",
            },
            format="json",
        )
        self.assertEqual(normal_res.status_code, status.HTTP_200_OK)
        self.assertIsNone(normal_res.json()["saved_version_number"])
        self.assertEqual(normal_res.json()["zone"]["properties"]["version_count"], 0)

        # 3. Người khác (kể cả Admin hoặc Officer khác) không được sửa
        self.client.force_authenticate(user=self.other_officer)
        deny_other = self.client.put(
            f"/api/v1/flood/zone/{zone_id}/",
            {
                "boundary_type": "SURVEYED",
                "geom": self.receded_polygon_geojson,
                "started_at": (now - timedelta(hours=10)).isoformat(),
                "max_depth_cm": 30,
                "save_mode": "VERSION",
            },
            format="json",
        )
        self.assertEqual(deny_other.status_code, status.HTTP_403_FORBIDDEN)

        self.client.force_authenticate(user=self.admin)
        deny_admin = self.client.put(
            f"/api/v1/flood/zone/{zone_id}/",
            {
                "boundary_type": "SURVEYED",
                "geom": self.receded_polygon_geojson,
                "started_at": (now - timedelta(hours=10)).isoformat(),
                "max_depth_cm": 30,
                "save_mode": "VERSION",
            },
            format="json",
        )
        self.assertEqual(deny_admin.status_code, status.HTTP_403_FORBIDDEN)

        # 4. Người tạo cập nhật nước rút ở chế độ Lưu phiên bản (VERSION) -> tự tạo v1 (baseline) + v2
        self.client.force_authenticate(user=self.officer)
        ver_res = self.client.put(
            f"/api/v1/flood/zone/{zone_id}/",
            {
                "flood_event_id": self.visible_event.id,
                "boundary_type": "SURVEYED",
                "geom": self.receded_polygon_geojson,
                "started_at": (now - timedelta(hours=10)).isoformat(),
                "max_depth_cm": 25,
                "avg_depth_cm": 15,
                "save_mode": "VERSION",
                "recorded_at": (now - timedelta(hours=2)).isoformat(),
                "change_note": "Nước rút một phần",
            },
            format="json",
        )
        self.assertEqual(ver_res.status_code, status.HTTP_200_OK, ver_res.content)
        self.assertEqual(ver_res.json()["saved_version_number"], 2)
        self.assertEqual(ver_res.json()["zone"]["properties"]["version_count"], 2)

        # 5. Sau đó chỉnh sửa thông thường thêm 1 lần nữa -> v1, v2 vẫn nguyên, history có thêm live Current
        normal_after = self.client.put(
            f"/api/v1/flood/zone/{zone_id}/",
            {
                "flood_event_id": self.visible_event.id,
                "boundary_type": "SURVEYED",
                "geom": self.normal_edit_polygon_geojson,
                "started_at": (now - timedelta(hours=10)).isoformat(),
                "max_depth_cm": 20,
                "avg_depth_cm": 10,
                "save_mode": "NORMAL",
            },
            format="json",
        )
        self.assertEqual(normal_after.status_code, status.HTTP_200_OK)

        hist_after = self.client.get(f"/api/v1/flood/zone/{zone_id}/history/")
        self.assertEqual(hist_after.status_code, status.HTTP_200_OK)
        hist_json = hist_after.json()
        self.assertTrue(hist_json["has_versions"])
        self.assertEqual(hist_json["version_count"], 2)
        self.assertEqual(len(hist_json["items"]), 3)  # v1 (baseline) -> v2 -> current live
        self.assertTrue(hist_json["items"][0]["is_baseline"])
        self.assertTrue(hist_json["items"][0]["is_peak"])  # v1 có diện tích lớn nhất (2A)
        self.assertEqual(hist_json["items"][1]["change_note"], "Nước rút một phần")
        self.assertTrue(hist_json["items"][2]["is_current"])
        self.assertLess(hist_json["items"][1]["area_diff_prev_ha"], 0)

        # 6. Vùng thuộc đợt HIDDEN không cho người ngoài xem /history/
        hidden_zone = FloodZone.objects.create(
            code="FZ-HIDDEN-HIST",
            flood_event=self.hidden_event,
            boundary_type=FloodZone.BoundaryType.SURVEYED,
            geom=MultiPolygon(Polygon.from_bbox((105.785, 21.028, 105.79, 21.033)), srid=4326),
            started_at=now - timedelta(days=4),
            max_depth_cm=40,
            area_ha=Decimal("25.0000"),
            created_by=self.admin,
        )
        self.client.force_authenticate(user=None)
        self.assertEqual(
            self.client.get(f"/api/v1/flood/zone/{hidden_zone.id}/history/").status_code,
            status.HTTP_404_NOT_FOUND,
        )

    def test_peak_overview_report_and_dual_maps_in_word(self):
        from docx import Document as DocxDocument

        now = timezone.now()
        self.client.force_authenticate(user=self.officer)
        create_res = self.client.post(
            "/api/v1/flood/zone/",
            {
                "flood_event_id": self.visible_event.id,
                "boundary_type": "SURVEYED",
                "geom": self.peak_polygon_geojson,
                "started_at": (now - timedelta(hours=12)).isoformat(),
                "max_depth_cm": 58,
            },
            format="json",
        )
        self.assertEqual(create_res.status_code, status.HTTP_201_CREATED)
        zone_id = create_res.json()["zone"]["id"]

        # Lưu phiên bản nước rút
        upd_res = self.client.put(
            f"/api/v1/flood/zone/{zone_id}/",
            {
                "flood_event_id": self.visible_event.id,
                "boundary_type": "SURVEYED",
                "geom": self.receded_polygon_geojson,
                "started_at": (now - timedelta(hours=12)).isoformat(),
                "ended_at": (now - timedelta(hours=1)).isoformat(),
                "max_depth_cm": 22,
                "save_mode": "VERSION",
                "change_note": "Nước rút",
            },
            format="json",
        )
        self.assertEqual(upd_res.status_code, status.HTTP_200_OK)

        # Preview report vẫn tính bảng chính theo flood_zones (hiện tại), đồng thời trả peak_overview
        preview_res = self.client.post(
            "/api/v1/flood/reports/preview/",
            {
                "report_type": "BY_ADMIN_UNIT",
                "flood_event_id": self.visible_event.id,
            },
            format="json",
        )
        self.assertEqual(preview_res.status_code, status.HTTP_200_OK, preview_res.content)
        pdata = preview_res.json()
        peak_ov = pdata["peak_overview"]
        self.assertEqual(peak_ov["total_zones"], 1)
        self.assertGreater(peak_ov["peak_total_area_ha"], peak_ov["current_total_area_ha"])
        self.assertEqual(peak_ov["peak_max_depth_cm"], 58)
        self.assertEqual(peak_ov["current_max_depth_cm"], 22)
        self.assertLess(peak_ov["area_change_ha"], 0)
        self.assertEqual(pdata["summary"]["total_flooded_area_ha"], peak_ov["current_total_area_ha"])

        # Finalize report -> render-map trả cả bản đồ hiện tại & peak_map -> export Word nhúng 2 bản đồ
        fin_res = self.client.post(
            "/api/v1/flood/reports/finalize/",
            {
                "report_type": "BY_ADMIN_UNIT",
                "flood_event_id": self.visible_event.id,
            },
            format="json",
        )
        self.assertEqual(fin_res.status_code, status.HTTP_201_CREATED, fin_res.content)
        rpt_id = fin_res.json()["report"]["id"]
        self.assertIn("peak_overview", fin_res.json()["report"]["result_snapshot"])

        map_res = self.client.post(
            f"/api/v1/flood/reports/finalized/{rpt_id}/render-map/",
            {},
            format="json",
        )
        self.assertEqual(map_res.status_code, status.HTTP_200_OK)
        map_json = map_res.json()
        self.assertTrue(map_json["has_peak_difference"])
        self.assertTrue(map_json["peak_map"]["image_data_url"].startswith("data:image/png;base64,"))

        word_res = self.client.post(
            f"/api/v1/flood/reports/finalized/{rpt_id}/export-word/",
            {"include_map": True},
            format="json",
        )
        self.assertEqual(word_res.status_code, status.HTTP_200_OK)
        doc = DocxDocument(io.BytesIO(word_res.content))
        # Phải có 2 ảnh bản đồ (Đỉnh lũ + Hiện trạng)
        self.assertEqual(len(doc.inline_shapes), 2)
        all_text = "\n".join(
            [p.text for p in doc.paragraphs]
            + [cell.text for tbl in doc.tables for row in tbl.rows for cell in row.cells]
        )
        self.assertIn("Đỉnh lũ và Hiện tại", all_text)
        self.assertIn("thời điểm đỉnh lũ", all_text)
        self.assertIn("hiện trạng ngập lụt", all_text)



