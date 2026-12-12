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

    # Quan hệ N-N thông qua bảng trung gian user_administrative_units
    # administrative_units = models.ManyToManyField(
    #     AdministrativeUnit,
    #     through='UserAdministrativeUnit',
    #     related_name='users',
    # )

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
