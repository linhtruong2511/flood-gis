from rest_framework.serializers import ModelSerializer
from rest_framework import serializers
from .models import User
from django.contrib.auth.password_validation import validate_password

from core.permissions import get_effective_role


class UserSerializer(ModelSerializer):
    class Meta:
        model = User
        fields = "__all__"


class UserProfileSerializer(ModelSerializer):
    """Thông tin tài khoản an toàn trả về sau đăng nhập hoặc /users/me."""

    role = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ("id", "username", "email", "role", "status", "is_staff", "is_superuser")

    def get_role(self, obj: User) -> str:
        return get_effective_role(obj) or User.Role.CITIZEN
        
class RegisterSerializer(ModelSerializer):
    email = serializers.EmailField(required=True)
    password = serializers.CharField(
        write_only=True,
        required=True,
        validators=[validate_password]
    )
    password2 = serializers.CharField(write_only=True, required=True)
    class Meta:
        model = User
        fields = ('username', 'email', 'password', 'password2')
    def validate_email(self, value):
        if User.objects.filter(email=value).exists():
            raise serializers.ValidationError("Email này đã được sử dụng!")
        return value
    def validate(self, attrs):
        if attrs['password'] != attrs['password2']:
            raise serializers.ValidationError("Mật khẩu không khớp")
        return attrs
    def create(self, validated_data):
        validated_data.pop('password2')
        user = User.objects.create_user(**validated_data)
        return user