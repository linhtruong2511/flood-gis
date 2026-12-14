from django.urls import include, path
from flood import views
from rest_framework.routers import DefaultRouter

router = DefaultRouter()
router.register(r"event", views.FloodEventView)
router.register(r"zone", views.FloodZoneView)
urlpatterns = [
    path("admin-units/", views.AdminUnitListView.as_view(), name="flood-admin-units"),
    path("", include(router.urls)),
]