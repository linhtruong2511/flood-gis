from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views import (
    AdminUnitListView,
    BasemapDatasetDetailView,
    BasemapDatasetFeaturesView,
    BasemapDatasetImportView,
    BasemapDatasetInspectView,
    BasemapDatasetListView,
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
    path("datasets/", BasemapDatasetListView.as_view(), name="basemap-dataset-list"),
    path(
        "datasets/<str:layer_key>/",
        BasemapDatasetDetailView.as_view(),
        name="basemap-dataset-detail",
    ),
    path(
        "datasets/<str:layer_key>/features/",
        BasemapDatasetFeaturesView.as_view(),
        name="basemap-dataset-features",
    ),
    path(
        "datasets/<str:layer_key>/inspect/",
        BasemapDatasetInspectView.as_view(),
        name="basemap-dataset-inspect",
    ),
    path(
        "datasets/<str:layer_key>/import/",
        BasemapDatasetImportView.as_view(),
        name="basemap-dataset-import",
    ),
    path("", include(router.urls)),
]