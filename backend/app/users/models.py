from django.core.validators import RegexValidator
from django.contrib.gis.db import models
from django.db.models import Q
from django.contrib.auth.models import AbstractUser


# Create your models here.
class User(AbstractUser):
    class Role(models.TextChoices):
        ADMIN = "ADMIN", "Admin"
        OFFICER = "OFFICER", "Officer"
        CITIZEN = "CITIZEN", "Citizen"

    class Status(models.TextChoices):
        ACTIVE = "ACTIVE", "Active"
        LOCKED = "LOCKED", "Locked"

    id = models.BigAutoField(primary_key=True)
    role = models.CharField(max_length=20, choices=Role.choices, default=Role.CITIZEN)
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.ACTIVE
    )

    # Quan hệ đơn vị hành chính phụ trách được quản lý qua UserAdministrativeUnit

    class Meta:
        db_table = "users"
        constraints = [
            models.CheckConstraint(
                condition=Q(username__regex=r"^[A-Za-z0-9._-]+$"),
                name="chk_users_username_regex",
            ),
            models.CheckConstraint(
                condition=models.Q(role__in=["ADMIN", "OFFICER", "CITIZEN"]),
                name="chk_users_role",
            ),
            models.CheckConstraint(
                condition=Q(status__in=["ACTIVE", "LOCKED"]),
                name="chk_users_status",
            ),
        ]

    def __str__(self):
        return f"{self.username} ({self.role})"


class UserAdministrativeUnit(models.Model):
    """Phân công đơn vị hành chính (cấp tỉnh hoặc cấp xã) cho Cán bộ (BR-09, BR-10)."""

    class ScopeLevel(models.TextChoices):
        PROVINCE = "PROVINCE", "Province"
        COMMUNE = "COMMUNE", "Commune"

    id = models.BigAutoField(primary_key=True)
    user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name="assigned_admin_units",
    )
    scope_level = models.CharField(max_length=20, choices=ScopeLevel.choices)
    province_code = models.CharField(max_length=50, null=True, blank=True)
    province_name = models.CharField(max_length=254, null=True, blank=True)
    commune_gid = models.BigIntegerField(null=True, blank=True)
    commune_code = models.CharField(max_length=30, null=True, blank=True)
    commune_name = models.CharField(max_length=254, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "user_administrative_units"
        indexes = [
            models.Index(fields=["user", "scope_level"], name="idx_uau_user_scope"),
            models.Index(fields=["province_code"], name="idx_uau_province_code"),
            models.Index(fields=["commune_gid"], name="idx_uau_commune_gid"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(scope_level__in=["PROVINCE", "COMMUNE"]),
                name="chk_uau_scope_level",
            ),
            models.CheckConstraint(
                condition=(
                    (Q(scope_level="PROVINCE") & Q(province_code__isnull=False) & ~Q(province_code=""))
                    | (Q(scope_level="COMMUNE") & Q(commune_gid__isnull=False))
                ),
                name="chk_uau_scope_target",
            ),
            models.UniqueConstraint(
                fields=["user", "province_code"],
                condition=Q(scope_level="PROVINCE"),
                name="uq_uau_user_province",
            ),
            models.UniqueConstraint(
                fields=["user", "commune_gid"],
                condition=Q(scope_level="COMMUNE"),
                name="uq_uau_user_commune",
            ),
        ]

    def __str__(self):
        if self.scope_level == self.ScopeLevel.PROVINCE:
            return f"{self.user_id} -> PROVINCE:{self.province_code}"
        return f"{self.user_id} -> COMMUNE:{self.commune_gid}"
