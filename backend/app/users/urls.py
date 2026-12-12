from django.urls import include, path

from rest_framework.routers import DefaultRouter
from rest_framework.authtoken.views import obtain_auth_token
from .views import UserViewSet, register_view, logout_view
router = DefaultRouter()
router.register(r'', UserViewSet, basename='user')

urlpatterns = [
    path('', include(router.urls)),
    path('login', obtain_auth_token, name='api_token_auth'),
    path('register', register_view, name='api_register'),
    path('logout', logout_view, name='api_logout'),
]