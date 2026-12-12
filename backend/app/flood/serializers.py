from rest_framework import serializers
from .models import FloodZone, FloodEvent

class FloodEventSerializer(serializers.ModelSerializer):
    class Meta: 
        model=FloodEvent
        fields='__all__'
        
class FloodZoneSerializer(serializers.ModelSerializer):
    class Meta: 
        model=FloodZone
        fields='__all__'