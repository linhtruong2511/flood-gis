# This is an auto-generated Django model module.
# You'll have to do the following manually to clean this up:
#   * Rearrange models' order
#   * Make sure each model has one field with primary_key=True
#   * Make sure each ForeignKey and OneToOneField has `on_delete` set to the desired behavior
#   * Remove `managed = False` lines if you wish to allow Django to create, modify, and delete the table
# Feel free to rename the models, but don't rename db_table values or field names.
from django.contrib.gis.db import models
from django.db.models import Q

from users.models import User


class Buildings(models.Model):
    gid = models.AutoField(primary_key=True)
    osm_id = models.CharField(max_length=12, blank=True, null=True)
    code = models.SmallIntegerField(blank=True, null=True)
    fclass = models.CharField(max_length=28, blank=True, null=True)
    name = models.CharField(max_length=100, blank=True, null=True)
    type = models.CharField(max_length=20, blank=True, null=True)
    geom = models.MultiPolygonField(srid=4326, blank=True, null=True)

    class Meta:
        managed = False
        db_table = 'buildings'


class Pois(models.Model):
    gid = models.AutoField(primary_key=True)
    osm_id = models.CharField(max_length=12, blank=True, null=True)
    code = models.SmallIntegerField(blank=True, null=True)
    fclass = models.CharField(max_length=28, blank=True, null=True)
    name = models.CharField(max_length=100, blank=True, null=True)
    geom = models.PointField(srid=4326, blank=True, null=True)

    class Meta:
        managed = False
        db_table = 'poins'


class PoisA(models.Model):
    gid = models.AutoField(primary_key=True)
    osm_id = models.CharField(max_length=12, blank=True, null=True)
    code = models.SmallIntegerField(blank=True, null=True)
    fclass = models.CharField(max_length=28, blank=True, null=True)
    name = models.CharField(max_length=100, blank=True, null=True)
    geom = models.MultiPolygonField(srid=4326, blank=True, null=True)

    class Meta:
        managed = False
        db_table = 'poins_a'


class Roads(models.Model):
    gid = models.AutoField(primary_key=True)
    osm_id = models.CharField(max_length=12, blank=True, null=True)
    code = models.SmallIntegerField(blank=True, null=True)
    fclass = models.CharField(max_length=28, blank=True, null=True)
    name = models.CharField(max_length=100, blank=True, null=True)
    ref = models.CharField(max_length=20, blank=True, null=True)
    oneway = models.CharField(max_length=1, blank=True, null=True)
    maxspeed = models.SmallIntegerField(blank=True, null=True)
    layer = models.FloatField(blank=True, null=True)
    bridge = models.CharField(max_length=1, blank=True, null=True) 
    tunnel = models.CharField(max_length=1, blank=True, null=True)
    geom = models.MultiLineStringField(srid=4326, blank=True, null=True)

    class Meta:
        managed = False
        db_table = 'roads'


class Water(models.Model):
    gid = models.AutoField(primary_key=True)
    osm_id = models.CharField(max_length=12, blank=True, null=True)
    code = models.SmallIntegerField(blank=True, null=True)
    fclass = models.CharField(max_length=28, blank=True, null=True)
    name = models.CharField(max_length=100, blank=True, null=True)
    geom = models.MultiPolygonField(srid=4326, blank=True, null=True)

    class Meta:
        managed = False
        db_table = 'water'

class AdministrativeBoundary(models.Model):
    gid = models.AutoField(primary_key=True)
    province_name = models.CharField(max_length=254, blank=True, null=True)
    province_code = models.CharField(max_length=254, blank=True, null=True) # Mã tỉnh
    commune_name = models.CharField(max_length=254, blank=True, null=True) 
    commune_code = models.CharField(max_length=15, blank=True, null=True) # Mã xã phường
    population = models.CharField(max_length=254, blank=True, null=True)
    area = models.CharField(max_length=254, blank=True, null=True)
    note = models.CharField(max_length=254, blank=True, null=True)
    geom = models.MultiPolygonField(srid=4326, blank=True, null=True)

    class Meta:
        managed = False
        db_table = 'administrative_boundary'


class BaseLayerDataset(models.Model):
    """Metadata tổng hợp cho từng bộ dữ liệu nền hệ thống (FR-10)."""

    class GeometryType(models.TextChoices):
        MULTIPOLYGON = "MultiPolygon", "MultiPolygon"
        MULTILINESTRING = "MultiLineString", "MultiLineString"
        POINT = "Point", "Point"

    id = models.BigAutoField(primary_key=True)
    layer_key = models.CharField(max_length=40, unique=True)
    name = models.CharField(max_length=150)
    description = models.TextField(blank=True, default="")
    geometry_type = models.CharField(max_length=30, choices=GeometryType.choices)
    data_source = models.CharField(max_length=255, blank=True, default="")
    feature_count = models.BigIntegerField(default=0)
    bbox = models.JSONField(null=True, blank=True)
    updated_by = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        db_column="updated_by",
        related_name="updated_base_layers",
    )
    updated_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "base_layer_datasets"
        ordering = ["id"]
        constraints = [
            models.CheckConstraint(
                condition=Q(
                    geometry_type__in=[
                        "MultiPolygon",
                        "MultiLineString",
                        "Point",
                    ]
                ),
                name="chk_bld_geometry_type",
            ),
            models.CheckConstraint(
                condition=Q(feature_count__gte=0),
                name="chk_bld_feature_count",
            ),
        ]

    def __str__(self):
        return f"{self.layer_key} ({self.name})"


class BaseLayerImportLog(models.Model):
    """Lịch sử các lần quản trị viên nạp/cập nhật dữ liệu nền."""

    class ImportMode(models.TextChoices):
        REPLACE = "REPLACE", "Replace"
        APPEND = "APPEND", "Append"

    id = models.BigAutoField(primary_key=True)
    dataset = models.ForeignKey(
        BaseLayerDataset,
        on_delete=models.CASCADE,
        related_name="import_logs",
    )
    import_mode = models.CharField(max_length=20, choices=ImportMode.choices)
    file_format = models.CharField(max_length=20)
    file_name = models.CharField(max_length=255)
    file_size_bytes = models.BigIntegerField(default=0)
    data_source = models.CharField(max_length=255, blank=True, default="")
    source_crs = models.CharField(max_length=100, blank=True, default="")
    source_feature_count = models.IntegerField(default=0)
    imported_feature_count = models.IntegerField(default=0)
    skipped_feature_count = models.IntegerField(default=0)
    previous_feature_count = models.BigIntegerField(default=0)
    column_mapping = models.JSONField(default=dict)
    warnings = models.JSONField(default=list)
    imported_by = models.ForeignKey(
        User,
        on_delete=models.RESTRICT,
        db_column="imported_by",
        related_name="base_layer_imports",
    )
    imported_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "base_layer_import_logs"
        ordering = ["-imported_at", "-id"]
        indexes = [
            models.Index(
                fields=["dataset", "-imported_at"],
                name="idx_bl_import_dataset_at",
            ),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(import_mode__in=["REPLACE", "APPEND"]),
                name="chk_bl_import_mode",
            ),
        ]

    def __str__(self):
        return f"{self.dataset.layer_key} {self.import_mode} ({self.file_name})"