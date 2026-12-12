from django.contrib.gis.db import models


class AdministrativeBoundary(models.Model):
    gid = models.AutoField(primary_key=True)
    province_name = models.CharField(max_length=254, blank=True, null=True)
    province_code = models.CharField(max_length=254, blank=True, null=True)
    commune_name = models.CharField(max_length=254, blank=True, null=True)
    commune_code = models.CharField(max_length=15, blank=True, null=True)
    population = models.CharField(max_length=254, blank=True, null=True)
    area = models.CharField(max_length=254, blank=True, null=True)
    note = models.CharField(max_length=254, blank=True, null=True)
    geom = models.MultiPolygonField(srid=0, blank=True, null=True)

    class Meta:
        managed = False
        db_table = 'administrative_boundary'


class AreaOfInterest(models.Model):
    gid = models.AutoField(primary_key=True)
    emsr_id = models.CharField(max_length=254, blank=True, null=True)
    glide_no = models.CharField(max_length=254, blank=True, null=True)
    area_id = models.CharField(max_length=254, blank=True, null=True)
    locality = models.CharField(max_length=254, blank=True, null=True)
    map_type = models.CharField(max_length=254, blank=True, null=True)
    geom = models.MultiPolygonField(srid=0, blank=True, null=True)

    class Meta:
        managed = False
        db_table = 'area_of_interest'


class BuildingAoi03(models.Model):
    gid = models.AutoField(primary_key=True)
    osm_id = models.CharField(max_length=12, blank=True, null=True)
    code = models.SmallIntegerField(blank=True, null=True)
    fclass = models.CharField(max_length=28, blank=True, null=True)
    name = models.CharField(max_length=100, blank=True, null=True)
    type = models.CharField(max_length=20, blank=True, null=True)
    geom = models.MultiPolygonField(srid=0, blank=True, null=True)

    class Meta:
        managed = False
        db_table = 'building_aoi03'


class FloodsAoi03(models.Model):
    gid = models.AutoField(primary_key=True)
    area = models.FloatField(blank=True, null=True)
    source = models.CharField(max_length=50, blank=True, null=True)
    start_time = models.DateField(blank=True, null=True)
    end_time = models.DateField(blank=True, null=True)
    avg_depth = models.DecimalField(blank=True, null=True, max_digits=10, decimal_places=2)
    region_id = models.CharField(max_length=50, blank=True, null=True)
    reg_name = models.CharField(max_length=50, blank=True, null=True)
    geom = models.MultiPolygonField(srid=0, blank=True, null=True)

    class Meta:
        managed = False
        db_table = 'floods_aoi03'


class PoinsAAoi03(models.Model):
    gid = models.AutoField(primary_key=True)
    osm_id = models.CharField(max_length=12, blank=True, null=True)
    code = models.SmallIntegerField(blank=True, null=True)
    fclass = models.CharField(max_length=28, blank=True, null=True)
    name = models.CharField(max_length=100, blank=True, null=True)
    geom = models.MultiPolygonField(srid=0, blank=True, null=True)

    class Meta:
        managed = False
        db_table = 'poins_a_aoi03'


class PoinsAoi03(models.Model):
    gid = models.AutoField(primary_key=True)
    osm_id = models.CharField(max_length=12, blank=True, null=True)
    code = models.SmallIntegerField(blank=True, null=True)
    fclass = models.CharField(max_length=28, blank=True, null=True)
    name = models.CharField(max_length=100, blank=True, null=True)
    geom = models.PointField(srid=0, blank=True, null=True)

    class Meta:
        managed = False
        db_table = 'poins_aoi03'


class RoadsAoi03(models.Model):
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
    geom = models.MultiLineStringField(srid=0, blank=True, null=True)

    class Meta:
        managed = False
        db_table = 'roads_aoi03'


class WaterAoi03(models.Model):
    gid = models.AutoField(primary_key=True)
    osm_id = models.CharField(max_length=12, blank=True, null=True)
    code = models.SmallIntegerField(blank=True, null=True)
    fclass = models.CharField(max_length=28, blank=True, null=True)
    name = models.CharField(max_length=100, blank=True, null=True)
    geom = models.MultiPolygonField(srid=0, blank=True, null=True)

    class Meta:
        managed = False
        db_table = 'water_aoi03'
