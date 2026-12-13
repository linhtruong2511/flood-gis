from rest_framework.viewsets import ModelViewSet
from .models import (
    FloodEvent,
    FloodZone
)
from .serializers import (
    FloodEventSerializer,
    FloodZoneSerializer
)

# Create your views here.
class FloodEventView(ModelViewSet):
    queryset = FloodEvent.objects.all()
    serializer_class = FloodEventSerializer
    
class FloodZoneView(ModelViewSet):
    queryset = FloodZone.objects.all()
    serializer_class = FloodZoneSerializer
    
    def retrieve(self, request, *args, **kwargs):
        
        
        return super().retrieve(request, *args, **kwargs)