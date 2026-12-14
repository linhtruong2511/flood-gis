from rest_framework.serializers import ModelSerializer
from rest_framework import serializers
from .models import User, UserAdministrativeUnit
from django.contrib.auth.password_validation import validate_password

from core.permissions import get_effective_role
from .services import serialize_user_assigned_units


class UserAdministrativeUnitSerializer(ModelSerializer):
    class Meta:
        model = UserAdministrativeUnit
        fields = (
            "id",
            "scope_level",
            "province_code",
            "province_name",
            "commune_gid",
            "commune_code",
            "commune_name",
            "created_at",
        )


class UserSerializer(ModelSerializer):
    role = serializers.SerializerMethodField()
    assigned_admin_units = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = (
            "id",
            "username",
            "email",
            "first_name",
            "last_name",
            "role",
            "status",
            "is_active",
            "is_staff",
            "is_superuser",
            "date_joined",
            "assigned_admin_units",
        )

    def get_role(self, obj: User) -> str:
        return get_effective_role(obj) or User.Role.CITIZEN

    def get_assigned_admin_units(self, obj: User) -> list[dict]:
        return serialize_user_assigned_units(obj)


class UserProfileSerializer(ModelSerializer):
    """Thông tin tài khoản an toàn trả về sau đăng nhập hoặc /users/me."""

    role = serializers.SerializerMethodField()
    assigned_admin_units = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = (
            "id",
            "username",
            "email",
            "role",
            "status",
            "is_staff",
            "is_superuser",
            "assigned_admin_units",
        )

    def get_role(self, obj: User) -> str:
        return get_effective_role(obj) or User.Role.CITIZEN

    def get_assigned_admin_units(self, obj: User) -> list[dict]:
        return serialize_user_assigned_units(obj)
        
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