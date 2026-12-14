from django.contrib.gis.geos import MultiPolygon, Polygon
from django.db import connection
from django.urls import reverse
from rest_framework import status
from rest_framework.authtoken.models import Token
from rest_framework.test import APITestCase

from basemap.models import AdministrativeBoundary
from flood.models import AuditLog
from .models import User


class UserAuthAndRoleAPITests(APITestCase):
    def setUp(self):
        self.citizen = User.objects.create_user(
            username="citizen_u",
            email="citizen@example.com",
            password="Password123!",
            role=User.Role.CITIZEN,
        )
        self.officer_staff = User.objects.create_user(
            username="officer_u",
            email="officer@example.com",
            password="Password123!",
            is_staff=True,
        )
        self.admin_superuser = User.objects.create_superuser(
            username="admin_u",
            email="admin@example.com",
            password="Password123!",
        )
        self.locked_user = User.objects.create_user(
            username="locked_u",
            email="locked@example.com",
            password="Password123!",
            status=User.Status.LOCKED,
        )

    def test_login_returns_token_and_effective_role(self):
        url = reverse("api_token_auth")

        resp_admin = self.client.post(
            url, {"username": "admin_u", "password": "Password123!"}, format="json"
        )
        self.assertEqual(resp_admin.status_code, status.HTTP_200_OK)
        self.assertIn("token", resp_admin.json())
        self.assertEqual(resp_admin.json()["user"]["role"], User.Role.ADMIN)

        resp_officer = self.client.post(
            url, {"username": "officer_u", "password": "Password123!"}, format="json"
        )
        self.assertEqual(resp_officer.status_code, status.HTTP_200_OK)
        self.assertEqual(resp_officer.json()["user"]["role"], User.Role.OFFICER)

        resp_locked = self.client.post(
            url, {"username": "locked_u", "password": "Password123!"}, format="json"
        )
        self.assertEqual(resp_locked.status_code, status.HTTP_403_FORBIDDEN)

    def test_me_and_user_list_permissions(self):
        me_url = reverse("api_me")
        users_url = reverse("user-list")

        self.assertEqual(self.client.get(me_url).status_code, status.HTTP_401_UNAUTHORIZED)

        self.client.force_authenticate(user=self.citizen)
        me_resp = self.client.get(me_url)
        self.assertEqual(me_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(me_resp.json()["role"], User.Role.CITIZEN)
        self.assertEqual(self.client.get(users_url).status_code, status.HTTP_403_FORBIDDEN)

        self.client.force_authenticate(user=self.admin_superuser)
        self.assertEqual(self.client.get(users_url).status_code, status.HTTP_200_OK)


class AdminUserManagementAPITests(APITestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        existing = connection.introspection.table_names()
        if AdministrativeBoundary._meta.db_table not in existing:
            with connection.schema_editor() as editor:
                editor.create_model(AdministrativeBoundary)

    def setUp(self):
        self.admin = User.objects.create_superuser(
            username="um_admin",
            email="um_admin@example.com",
            password="Password123!",
        )
        self.commune = AdministrativeBoundary.objects.create(
            province_code="01",
            province_name="Hà Nội",
            commune_code="001",
            commune_name="Phường Trúc Bạch",
            geom=MultiPolygon(Polygon.from_bbox((105.83, 21.04, 105.85, 21.05)), srid=4326),
        )

    def test_create_update_role_lock_unlock_and_audit_logs(self):
        self.client.force_authenticate(user=self.admin)
        list_url = reverse("user-list")

        # Tạo cán bộ kèm gán đơn vị cấp xã ngay lúc tạo
        create_resp = self.client.post(
            list_url,
            {
                "username": "canbo.hanoi",
                "email": "canbo@example.com",
                "first_name": "Nguyễn",
                "last_name": "An",
                "role": "OFFICER",
                "password": "StrongPassword123!",
                "password2": "StrongPassword123!",
                "commune_ids": [self.commune.gid],
            },
            format="json",
        )
        self.assertEqual(create_resp.status_code, status.HTTP_201_CREATED)
        created = create_resp.json()
        self.assertEqual(created["role"], "OFFICER")
        self.assertTrue(created["is_staff"])
        self.assertFalse(created["is_superuser"])
        self.assertEqual(len(created["assigned_admin_units"]), 1)

        officer_id = created["id"]
        officer_obj = User.objects.get(pk=officer_id)
        Token.objects.create(user=officer_obj)

        # Khóa tài khoản -> thu hồi token và chặn đăng nhập
        lock_resp = self.client.post(reverse("user-lock-user", kwargs={"pk": officer_id}))
        self.assertEqual(lock_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(lock_resp.json()["status"], User.Status.LOCKED)
        self.assertFalse(Token.objects.filter(user_id=officer_id).exists())

        # Mở khóa tài khoản
        unlock_resp = self.client.post(reverse("user-unlock-user", kwargs={"pk": officer_id}))
        self.assertEqual(unlock_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(unlock_resp.json()["status"], User.Status.ACTIVE)

        # Hạ vai trò xuống CITIZEN -> đồng bộ tắt is_staff & xóa assigned_admin_units
        detail_url = reverse("user-detail", kwargs={"pk": officer_id})
        update_resp = self.client.patch(
            detail_url,
            {"role": "CITIZEN", "first_name": "Trần"},
            format="json",
        )
        self.assertEqual(update_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(update_resp.json()["role"], "CITIZEN")
        self.assertFalse(update_resp.json()["is_staff"])
        self.assertEqual(update_resp.json()["assigned_admin_units"], [])

        # Không được tự khóa hoặc tự hạ quyền Admin đang đăng nhập; không được xóa cứng
        self.assertEqual(
            self.client.post(reverse("user-lock-user", kwargs={"pk": self.admin.id})).status_code,
            status.HTTP_400_BAD_REQUEST,
        )
        self.assertEqual(
            self.client.patch(
                reverse("user-detail", kwargs={"pk": self.admin.id}),
                {"role": "CITIZEN"},
                format="json",
            ).status_code,
            status.HTTP_400_BAD_REQUEST,
        )
        self.assertEqual(
            self.client.delete(detail_url).status_code,
            status.HTTP_405_METHOD_NOT_ALLOWED,
        )

        # Kiểm tra AuditLog ghi đủ CREATE, LOCK, UNLOCK, UPDATE
        actions = set(
            AuditLog.objects.filter(
                entity_type=AuditLog.EntityType.USER, entity_id=officer_id
            ).values_list("action", flat=True)
        )
        self.assertTrue({"CREATE", "LOCK", "UNLOCK", "UPDATE"}.issubset(actions))
