from django.contrib import admin
from .models import FloodZone, FloodEvent
# Register your models here.
admin.site.register(FloodZone)
admin.site.register(FloodEvent)
