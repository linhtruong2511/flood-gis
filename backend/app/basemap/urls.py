from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views import (
    AdminUnitListView,
    BuildingViewSet,
    PoisAViewSet,
    PoisViewSet,
    RoadsViewSet,
    WaterViewSet,
)

router = DefaultRouter()
# router.register(r"administrative-boundaries", AdministrativeBoundaryViewSet, basename="administrative-boundary")
# router.register(r"areas-of-interest", AreaOfInterestViewSet, basename="area-of-interest")
router.register(r"buildings", BuildingViewSet, basename="building")
# router.register(r"floods", FloodsViewSet, basename="flood")
router.register(r"points-polygon", PoisAViewSet, basename="point-polygon")
router.register(r"points", PoisViewSet, basename="point")
router.register(r"roads", RoadsViewSet, basename="road")
router.register(r"water", WaterViewSet, basename="water")

urlpatterns = [
    path("admin-units/", AdminUnitListView.as_view(), name="basemap-admin-units"),
    path("", include(router.urls)),
]