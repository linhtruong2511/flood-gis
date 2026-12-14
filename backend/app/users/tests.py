from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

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
