from django.urls import include, path

from rest_framework.routers import DefaultRouter
from .views import UserViewSet, login_view, logout_view, me_view, register_view
router = DefaultRouter()
router.register(r'', UserViewSet, basename='user')

urlpatterns = [
    path('login', login_view, name='api_token_auth'),
    path('me', me_view, name='api_me'),
    path('register', register_view, name='api_register'),
    path('logout', logout_view, name='api_logout'),
    path('', include(router.urls)),
]