from datetime import timedelta
import io
import json
from pathlib import Path
import subprocess
import tempfile
import zipfile

from django.contrib.auth import get_user_model
from django.contrib.gis.geos import MultiPolygon, Polygon
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.urls import reverse
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase

from flood.models import AuditLog, FloodNotification, FloodZone
from flood.services.zone_impact_service import get_basemap_cache_version
from users.models import UserAdministrativeUnit
from .models import (
    AdministrativeBoundary,
    BaseLayerDataset,
    BaseLayerImportLog,
    Buildings,
    Pois,
    PoisA,
    Roads,
    Water,
)

User = get_user_model()


class AdminUnitListViewTests(APITestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        existing = connection.introspection.table_names()
        if AdministrativeBoundary._meta.db_table not in existing:
            with connection.schema_editor() as editor:
                editor.create_model(AdministrativeBoundary)

    def setUp(self):
        self.unit_hong_ha = AdministrativeBoundary.objects.create(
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
        self.unit_ba_dinh = AdministrativeBoundary.objects.create(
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

    def test_admin_units_list_public(self):
        url = reverse("basemap-admin-units")
        resp = self.client.get(url)
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        data = resp.json()
        self.assertEqual(len(data), 2)
        self.assertEqual(
            {item["commune_name"] for item in data},
            {"Phường Hồng Hà", "Phường Ba Đình"},
        )
        self.assertIsNone(data[0]["geom_geojson"])

        with_geom = self.client.get(url, {"include_geom": "true"})
        self.assertEqual(with_geom.status_code, status.HTTP_200_OK)
        self.assertIsInstance(with_geom.json()[0]["geom_geojson"], dict)

    def test_admin_units_assigned_only_and_ids_filters(self):
        url = reverse("basemap-admin-units")

        anon_resp = self.client.get(url, {"assigned_only": "true", "include_geom": "true"})
        self.assertEqual(anon_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(anon_resp.json(), [])

        officer = User.objects.create_user(
            username="cb_hongha",
            email="cb_hongha@example.com",
            password="Password123!",
            role=User.Role.OFFICER,
            is_staff=True,
        )
        UserAdministrativeUnit.objects.create(
            user=officer,
            scope_level=UserAdministrativeUnit.ScopeLevel.COMMUNE,
            province_code="101",
            province_name="Thành phố Hà Nội",
            commune_gid=self.unit_hong_ha.gid,
            commune_code=self.unit_hong_ha.commune_code,
            commune_name=self.unit_hong_ha.commune_name,
        )
        self.client.force_authenticate(user=officer)
        officer_resp = self.client.get(url, {"assigned_only": "true", "include_geom": "true"})
        self.assertEqual(officer_resp.status_code, status.HTTP_200_OK)
        officer_data = officer_resp.json()
        self.assertEqual(len(officer_data), 1)
        self.assertEqual(officer_data[0]["id"], self.unit_hong_ha.gid)
        self.assertIsInstance(officer_data[0]["geom_geojson"], dict)

        admin = User.objects.create_user(
            username="admin_basemap",
            email="admin_basemap@example.com",
            password="Password123!",
            role=User.Role.ADMIN,
            is_staff=True,
            is_superuser=True,
        )
        self.client.force_authenticate(user=admin)
        admin_resp = self.client.get(url, {"assigned_only": "true"})
        self.assertEqual(admin_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(len(admin_resp.json()), 2)

        ids_resp = self.client.get(url, {"ids": str(self.unit_ba_dinh.gid)})
        self.assertEqual(ids_resp.status_code, status.HTTP_200_OK)
        self.assertEqual([item["id"] for item in ids_resp.json()], [self.unit_ba_dinh.gid])

        bad_ids_resp = self.client.get(url, {"ids": "invalid"})
        self.assertEqual(bad_ids_resp.status_code, status.HTTP_400_BAD_REQUEST)


class BasemapDatasetManagementTests(APITestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        existing = set(connection.introspection.table_names())
        for model_cls in (
            AdministrativeBoundary,
            Buildings,
            Pois,
            PoisA,
            Roads,
            Water,
        ):
            if model_cls._meta.db_table not in existing:
                with connection.schema_editor() as editor:
                    editor.create_model(model_cls)

    def setUp(self):
        self.admin = User.objects.create_user(
            username="admin_bm",
            email="admin_bm@example.com",
            password="Password123!",
            role=User.Role.ADMIN,
            is_staff=True,
            is_superuser=True,
        )
        self.officer = User.objects.create_user(
            username="officer_bm",
            email="officer_bm@example.com",
            password="Password123!",
            role=User.Role.OFFICER,
            is_staff=True,
        )
        self.unit_old_keep = AdministrativeBoundary.objects.create(
            province_code="01",
            province_name="Thành phố Hà Nội",
            commune_code="00001",
            commune_name="Phường Cũ Giữ Lại",
            population="12000",
            area="2.5",
            geom=MultiPolygon(
                Polygon.from_bbox((105.80, 21.00, 105.82, 21.02)), srid=4326
            ),
        )
        self.unit_old_removed = AdministrativeBoundary.objects.create(
            province_code="01",
            province_name="Thành phố Hà Nội",
            commune_code="00002",
            commune_name="Phường Sáp Nhập",
            population="15000",
            area="3.0",
            geom=MultiPolygon(
                Polygon.from_bbox((105.82, 21.00, 105.84, 21.02)), srid=4326
            ),
        )

    def _build_shapefile_parts(self, geojson_payload: dict) -> dict[str, bytes]:
        with tempfile.TemporaryDirectory() as tmp:
            gj_path = Path(tmp) / "src.geojson"
            shp_dir = Path(tmp) / "shp_out"
            shp_dir.mkdir(parents=True, exist_ok=True)
            gj_path.write_text(json.dumps(geojson_payload, ensure_ascii=False), encoding="utf-8")
            shp_path = shp_dir / "layer.shp"
            subprocess.check_call(
                ["ogr2ogr", "-f", "ESRI Shapefile", "-lco", "ENCODING=UTF-8", str(shp_path), str(gj_path)]
            )
            parts: dict[str, bytes] = {}
            for p in shp_dir.iterdir():
                parts[p.name] = p.read_bytes()
            return parts

    def test_permissions_and_dataset_list_detail_features(self):
        list_url = reverse("basemap-dataset-list")
        self.assertEqual(self.client.get(list_url).status_code, status.HTTP_401_UNAUTHORIZED)

        self.client.force_authenticate(user=self.officer)
        self.assertEqual(self.client.get(list_url).status_code, status.HTTP_403_FORBIDDEN)

        self.client.force_authenticate(user=self.admin)
        resp = self.client.get(list_url)
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        data = resp.json()
        self.assertEqual(len(data), 6)
        adm = next(item for item in data if item["layer_key"] == "administrative_boundary")
        self.assertEqual(adm["feature_count"], 2)
        self.assertIsInstance(adm["bbox"], list)

        detail_url = reverse("basemap-dataset-detail", args=["administrative_boundary"])
        detail_resp = self.client.get(detail_url)
        self.assertEqual(detail_resp.status_code, status.HTTP_200_OK)
        detail_data = detail_resp.json()
        self.assertNotIn("features", detail_data)
        self.assertTrue(len(detail_data["columns"]) > 0)

        features_url = reverse("basemap-dataset-features", args=["administrative_boundary"])
        feat_resp = self.client.get(
            features_url,
            {"bbox": "105.79,20.99,105.815,21.025", "zoom": "13", "limit": "1"},
        )
        self.assertEqual(feat_resp.status_code, status.HTTP_200_OK)
        feat_data = feat_resp.json()
        self.assertEqual(feat_data["type"], "FeatureCollection")
        self.assertEqual(len(feat_data["features"]), 1)
        self.assertEqual(feat_data["meta"]["total_in_bbox"], 1)
        self.assertFalse(feat_data["meta"]["truncated"])

    def test_inspect_and_import_geojson_kml_csv_and_shapefile_variants(self):
        self.client.force_authenticate(user=self.admin)

        # 1. GeoJSON -> roads (REPLACE)
        roads_geojson = {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "properties": {"ten_duong": "Đường Láng", "highway": "primary", "maxspeed": "60"},
                    "geometry": {
                        "type": "LineString",
                        "coordinates": [[105.80, 21.00], [105.81, 21.01]],
                    },
                }
            ],
        }
        gj_file = SimpleUploadedFile(
            "roads_new.geojson",
            json.dumps(roads_geojson).encode("utf-8"),
            content_type="application/geo+json",
        )
        inspect_roads = self.client.post(
            reverse("basemap-dataset-inspect", args=["roads"]),
            {"files": gj_file, "import_mode": "REPLACE"},
            format="multipart",
        )
        self.assertEqual(inspect_roads.status_code, status.HTTP_200_OK)
        inspect_data = inspect_roads.json()
        self.assertEqual(inspect_data["detected_format"], "GEOJSON")
        self.assertEqual(inspect_data["suggested_mapping"]["name"], "ten_duong")
        self.assertEqual(inspect_data["suggested_mapping"]["fclass"], "highway")

        gj_file.seek(0)
        import_roads = self.client.post(
            reverse("basemap-dataset-import", args=["roads"]),
            {
                "files": gj_file,
                "import_mode": "REPLACE",
                "data_source": "OSM 2026",
                "column_mapping": json.dumps(inspect_data["suggested_mapping"]),
            },
            format="multipart",
        )
        self.assertEqual(import_roads.status_code, status.HTTP_200_OK)
        self.assertEqual(Roads.objects.count(), 1)
        self.assertEqual(Roads.objects.first().name, "Đường Láng")
        self.assertEqual(Roads.objects.first().maxspeed, 60)

        # 2. CSV (lat/lon) bị chặn với roads, nhưng hợp lệ với pois (REPLACE rồi APPEND KML)
        csv_bytes = "name,amenity,lat,lon\nBệnh viện X,hospital,21.015,105.812\n".encode("utf-8")
        bad_csv = SimpleUploadedFile("pts.csv", csv_bytes, content_type="text/csv")
        bad_inspect = self.client.post(
            reverse("basemap-dataset-inspect", args=["roads"]),
            {"files": bad_csv},
            format="multipart",
        )
        self.assertEqual(bad_inspect.status_code, status.HTTP_400_BAD_REQUEST)

        good_csv = SimpleUploadedFile("pts.csv", csv_bytes, content_type="text/csv")
        csv_import = self.client.post(
            reverse("basemap-dataset-import", args=["pois"]),
            {"files": good_csv, "import_mode": "REPLACE", "data_source": "CSV khảo sát"},
            format="multipart",
        )
        self.assertEqual(csv_import.status_code, status.HTTP_200_OK)
        self.assertEqual(csv_import.json()["file_format"], "CSV")
        self.assertEqual(Pois.objects.count(), 1)

        # 3. KML -> pois (APPEND)
        kml_content = """<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <Placemark>
      <name>Trường Tiểu học Y</name>
      <Point><coordinates>105.818,21.019,0</coordinates></Point>
    </Placemark>
  </Document>
</kml>""".encode("utf-8")
        kml_file = SimpleUploadedFile("schools.kml", kml_content, content_type="application/vnd.google-earth.kml+xml")
        kml_import = self.client.post(
            reverse("basemap-dataset-import", args=["pois"]),
            {"files": kml_file, "import_mode": "APPEND", "data_source": "KML Sở GD"},
            format="multipart",
        )
        self.assertEqual(kml_import.status_code, status.HTTP_200_OK)
        self.assertEqual(kml_import.json()["file_format"], "KML")
        self.assertEqual(Pois.objects.count(), 2)

        # 4. Shapefile (.zip, bộ tệp nhiều file, và .shp đơn lẻ) -> water
        water_gj = {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "properties": {"name": "Hồ Gươm", "fclass": "water"},
                    "geometry": {
                        "type": "Polygon",
                        "coordinates": [[[105.85, 21.02], [105.855, 21.02], [105.855, 21.03], [105.85, 21.03], [105.85, 21.02]]],
                    },
                }
            ],
        }
        shp_parts = self._build_shapefile_parts(water_gj)

        # 4a. SHP ZIP
        zip_buf = io.BytesIO()
        with zipfile.ZipFile(zip_buf, "w") as zf:
            for fname, content in shp_parts.items():
                zf.writestr(fname, content)
        zip_file = SimpleUploadedFile("water.zip", zip_buf.getvalue(), content_type="application/zip")
        zip_resp = self.client.post(
            reverse("basemap-dataset-import", args=["water"]),
            {"files": zip_file, "import_mode": "REPLACE"},
            format="multipart",
        )
        self.assertEqual(zip_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(zip_resp.json()["file_format"], "SHP_ZIP")
        self.assertEqual(Water.objects.count(), 1)

        # 4b. SHP MULTI (chọn nhiều file lẻ)
        multi_files = [
            SimpleUploadedFile(fname, content)
            for fname, content in shp_parts.items()
            if Path(fname).suffix.lower() in {".shp", ".shx", ".dbf", ".prj", ".cpg"}
        ]
        multi_resp = self.client.post(
            reverse("basemap-dataset-import", args=["water"]),
            {"files": multi_files, "import_mode": "APPEND"},
            format="multipart",
        )
        self.assertEqual(multi_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(multi_resp.json()["file_format"], "SHP_MULTI")
        self.assertEqual(Water.objects.count(), 2)

        # 4c. SHP SINGLE (chỉ file .shp đơn lẻ, có cảnh báo thiếu .dbf)
        single_shp = SimpleUploadedFile("only.shp", shp_parts["layer.shp"])
        single_resp = self.client.post(
            reverse("basemap-dataset-import", args=["water"]),
            {"files": single_shp, "import_mode": "APPEND"},
            format="multipart",
        )
        self.assertEqual(single_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(single_resp.json()["file_format"], "SHP_SINGLE")
        self.assertTrue(any(".dbf" in w for w in single_resp.json()["warnings"]))
        self.assertEqual(Water.objects.count(), 3)

    def test_replace_admin_boundary_preserves_history_and_bumps_cache(self):
        self.client.force_authenticate(user=self.admin)

        # Gán quyền cán bộ & tạo dữ liệu lịch sử vùng ngập + thông báo
        assignment_keep = UserAdministrativeUnit.objects.create(
            user=self.officer,
            scope_level=UserAdministrativeUnit.ScopeLevel.COMMUNE,
            province_code="01",
            province_name="Thành phố Hà Nội",
            commune_gid=self.unit_old_keep.gid,
            commune_code="00001",
            commune_name="Phường Cũ Giữ Lại",
        )
        assignment_removed = UserAdministrativeUnit.objects.create(
            user=self.officer,
            scope_level=UserAdministrativeUnit.ScopeLevel.COMMUNE,
            province_code="01",
            province_name="Thành phố Hà Nội",
            commune_gid=self.unit_old_removed.gid,
            commune_code="00002",
            commune_name="Phường Sáp Nhập",
        )
        now = timezone.now()
        zone = FloodZone.objects.create(
            code="FZ-HIST-001",
            boundary_type=FloodZone.BoundaryType.SURVEYED,
            geom=MultiPolygon(
                Polygon.from_bbox((105.805, 21.005, 105.815, 21.015)), srid=4326
            ),
            started_at=now - timedelta(hours=3),
            ended_at=now - timedelta(hours=1),
            max_depth_cm=35,
            area_ha="10.0000",
            created_by=self.officer,
        )
        notif = FloodNotification.objects.create(
            flood_zone=zone,
            encroached_commune_gid=self.unit_old_removed.gid,
            encroached_commune_code="00002",
            encroached_commune_name="Phường Sáp Nhập",
            encroached_province_name="Thành phố Hà Nội",
            recipient=self.officer,
            reporter=self.admin,
        )

        old_cache_ver = get_basemap_cache_version()
        old_keep_gid = self.unit_old_keep.gid
        old_removed_gid = self.unit_old_removed.gid

        new_adm_geojson = {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "properties": {
                        "province_code": "01",
                        "province_name": "Thành phố Hà Nội",
                        "commune_code": "00001",
                        "commune_name": "Phường Cũ Giữ Lại (Mở rộng)",
                    },
                    "geometry": {
                        "type": "Polygon",
                        "coordinates": [[[105.80, 21.00], [105.825, 21.00], [105.825, 21.02], [105.80, 21.02], [105.80, 21.00]]],
                    },
                },
                {
                    "type": "Feature",
                    "properties": {
                        "province_code": "01",
                        "province_name": "Thành phố Hà Nội",
                        "commune_code": "00099",
                        "commune_name": "Phường Mới Thành Lập",
                    },
                    "geometry": {
                        "type": "Polygon",
                        "coordinates": [[[105.83, 21.00], [105.85, 21.00], [105.85, 21.02], [105.83, 21.02], [105.83, 21.00]]],
                    },
                },
            ],
        }
        gj_file = SimpleUploadedFile(
            "new_admin.geojson",
            json.dumps(new_adm_geojson).encode("utf-8"),
            content_type="application/geo+json",
        )
        resp = self.client.post(
            reverse("basemap-dataset-import", args=["administrative_boundary"]),
            {"files": gj_file, "import_mode": "REPLACE", "data_source": "Nghị quyết 2026"},
            format="multipart",
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)

        # Kiểm tra dữ liệu mới và bảo toàn gid/lịch sử
        kept = AdministrativeBoundary.objects.get(commune_code="00001")
        created_new = AdministrativeBoundary.objects.get(commune_code="00099")
        self.assertEqual(kept.gid, old_keep_gid)
        self.assertNotEqual(created_new.gid, old_removed_gid)
        self.assertGreater(created_new.gid, old_removed_gid)

        # Dữ liệu lịch sử giữa vùng ngập và cán bộ vẫn nguyên vẹn
        self.assertTrue(FloodZone.objects.filter(id=zone.id, created_by=self.officer).exists())
        self.assertTrue(UserAdministrativeUnit.objects.filter(id=assignment_keep.id).exists())
        self.assertTrue(UserAdministrativeUnit.objects.filter(id=assignment_removed.id).exists())
        self.assertTrue(FloodNotification.objects.filter(id=notif.id).exists())

        # AuditLog & cache version
        self.assertTrue(
            AuditLog.objects.filter(
                entity_type=AuditLog.EntityType.BASE_LAYER,
                action=AuditLog.Action.UPDATE,
            ).exists()
        )
        self.assertTrue(BaseLayerImportLog.objects.filter(dataset__layer_key="administrative_boundary").exists())
        self.assertNotEqual(get_basemap_cache_version(), old_cache_ver)
