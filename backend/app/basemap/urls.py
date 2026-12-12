from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views import (
    AdministrativeBoundaryViewSet,
    AreaOfInterestViewSet,
    BuildingAoi03ViewSet,
    FloodsAoi03ViewSet,
    PoinsAAoi03ViewSet,
    PoinsAoi03ViewSet,
    RoadsAoi03ViewSet,
    WaterAoi03ViewSet,
)

router = DefaultRouter()
router.register(r"administrative-boundaries", AdministrativeBoundaryViewSet, basename="administrative-boundary")
router.register(r"areas-of-interest", AreaOfInterestViewSet, basename="area-of-interest")
router.register(r"buildings", BuildingAoi03ViewSet, basename="building")
router.register(r"floods", FloodsAoi03ViewSet, basename="flood")
router.register(r"points-polygon", PoinsAAoi03ViewSet, basename="point-polygon")
router.register(r"points", PoinsAoi03ViewSet, basename="point")
router.register(r"roads", RoadsAoi03ViewSet, basename="road")
router.register(r"water", WaterAoi03ViewSet, basename="water")

urlpatterns = [
    path("", include(router.urls)),
]