# This is an auto-generated Django model module.
# You'll have to do the following manually to clean this up:
#   * Rearrange models' order
#   * Make sure each model has one field with primary_key=True
#   * Make sure each ForeignKey and OneToOneField has `on_delete` set to the desired behavior
#   * Remove `managed = False` lines if you wish to allow Django to create, modify, and delete the table
# Feel free to rename the models, but don't rename db_table values or field names.
from django.contrib.gis.db import models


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