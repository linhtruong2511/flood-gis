from django.contrib.gis.geos import MultiPolygon, Polygon
from django.db import connection
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from .models import AdministrativeBoundary


class AdminUnitListViewTests(APITestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        existing = connection.introspection.table_names()
        if AdministrativeBoundary._meta.db_table not in existing:
            with connection.schema_editor() as editor:
                editor.create_model(AdministrativeBoundary)

    def setUp(self):
        AdministrativeBoundary.objects.create(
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
        AdministrativeBoundary.objects.create(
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
