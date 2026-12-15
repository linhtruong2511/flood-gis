from django.contrib.auth import get_user_model
from django.contrib.gis.geos import MultiPolygon, Polygon
from django.db import connection
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from users.models import UserAdministrativeUnit
from .models import AdministrativeBoundary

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
