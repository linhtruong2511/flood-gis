from decimal import Decimal

from django.contrib.gis.geos import (
    LineString, MultiLineString, MultiPolygon, Point, Polygon,
)
from django.db import connection
from django.test import TestCase
from django.utils import timezone

from basemap.models import Buildings, Pois, PoisA, Roads
from flood.models import FloodZone
from flood.services import get_flood_zone_spatial_impact
from users.models import User


class FloodZoneImpactTest(TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        # Các bảng này là managed = False nên phải tự tạo bảng trong DB test
        existing = connection.introspection.table_names()
        with connection.schema_editor() as editor:
            for model in (Roads, Buildings, Pois, PoisA):
                if model._meta.db_table not in existing:
                    editor.create_model(model)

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

        PoisA.objects.create(osm_id="12", name="Khuon vien", **poin,
                             geom=Point(105.806, 21.006, srid=4326))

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