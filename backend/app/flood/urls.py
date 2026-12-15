from django.urls import include, path
from flood import views
from rest_framework.routers import DefaultRouter

router = DefaultRouter()
router.register(r"event", views.FloodEventView)
router.register(r"zone", views.FloodZoneView)
router.register(r"audit-logs", views.AuditLogViewSet, basename="auditlog")
router.register(r"notifications", views.NotificationViewSet, basename="notification")
router.register(r"reports", views.FloodReportViewSet, basename="report")
urlpatterns = [
    path("", include(router.urls)),
]