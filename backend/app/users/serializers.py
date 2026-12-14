import re

from django.contrib.auth.password_validation import validate_password
from rest_framework import serializers
from rest_framework.serializers import ModelSerializer

from core.permissions import get_effective_role
from .models import User, UserAdministrativeUnit
from .services import apply_role_flags, serialize_user_assigned_units

USERNAME_REGEX = re.compile(r"^[A-Za-z0-9._-]+$")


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


class AdminUserCreateSerializer(serializers.Serializer):
    """Serializer tạo tài khoản mới bởi Quản trị viên (FR-11)."""

    username = serializers.CharField(max_length=50, required=True)
    email = serializers.EmailField(required=True)
    first_name = serializers.CharField(max_length=150, required=False, allow_blank=True, default="")
    last_name = serializers.CharField(max_length=150, required=False, allow_blank=True, default="")
    role = serializers.ChoiceField(choices=User.Role.choices, required=True)
    status = serializers.ChoiceField(
        choices=User.Status.choices,
        required=False,
        default=User.Status.ACTIVE,
    )
    password = serializers.CharField(
        write_only=True,
        required=True,
        validators=[validate_password],
    )
    password2 = serializers.CharField(write_only=True, required=True)
    province_codes = serializers.ListField(
        child=serializers.CharField(),
        required=False,
        default=list,
    )
    commune_ids = serializers.ListField(
        child=serializers.IntegerField(),
        required=False,
        default=list,
    )

    def validate_username(self, value: str) -> str:
        cleaned = (value or "").strip()
        if not cleaned:
            raise serializers.ValidationError("Tên đăng nhập không được để trống.")
        if not USERNAME_REGEX.match(cleaned):
            raise serializers.ValidationError(
                "Tên đăng nhập chỉ được chứa chữ cái, chữ số và ký tự ., _, -."
            )
        if User.objects.filter(username=cleaned).exists():
            raise serializers.ValidationError("Tên đăng nhập đã tồn tại.")
        return cleaned

    def validate_email(self, value: str) -> str:
        cleaned = (value or "").strip()
        if User.objects.filter(email=cleaned).exists():
            raise serializers.ValidationError("Email này đã được sử dụng.")
        return cleaned

    def validate(self, attrs):
        if attrs["password"] != attrs["password2"]:
            raise serializers.ValidationError({"password2": "Mật khẩu xác nhận không khớp."})
        return attrs

    def create(self, validated_data):
        validated_data.pop("password2", None)
        validated_data.pop("province_codes", None)
        validated_data.pop("commune_ids", None)
        password = validated_data.pop("password")
        role = validated_data.pop("role")
        status_val = validated_data.pop("status", User.Status.ACTIVE)

        user = User(
            username=validated_data["username"],
            email=validated_data["email"],
            first_name=(validated_data.get("first_name") or "").strip(),
            last_name=(validated_data.get("last_name") or "").strip(),
            status=status_val,
            is_active=(status_val == User.Status.ACTIVE),
        )
        apply_role_flags(user, role)
        user.set_password(password)
        user.save()
        return user


class AdminUserUpdateSerializer(serializers.Serializer):
    """Serializer cập nhật thông tin, vai trò hoặc đặt lại mật khẩu bởi Quản trị viên (FR-11)."""

    email = serializers.EmailField(required=False)
    first_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    last_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    role = serializers.ChoiceField(choices=User.Role.choices, required=False)
    password = serializers.CharField(
        write_only=True,
        required=False,
        allow_blank=True,
        allow_null=True,
    )
    password2 = serializers.CharField(
        write_only=True,
        required=False,
        allow_blank=True,
        allow_null=True,
    )

    def validate_email(self, value: str) -> str:
        cleaned = (value or "").strip()
        qs = User.objects.filter(email=cleaned)
        if self.instance is not None:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("Email này đã được sử dụng.")
        return cleaned

    def validate(self, attrs):
        raw_pw = attrs.get("password")
        raw_pw2 = attrs.get("password2")
        if raw_pw:
            validate_password(raw_pw, user=self.instance)
            if raw_pw2 is not None and raw_pw != raw_pw2:
                raise serializers.ValidationError({"password2": "Mật khẩu xác nhận không khớp."})
        else:
            attrs.pop("password", None)
        attrs.pop("password2", None)
        return attrs

    def update(self, instance: User, validated_data):
        if "email" in validated_data:
            instance.email = validated_data["email"]
        if "first_name" in validated_data:
            instance.first_name = (validated_data["first_name"] or "").strip()
        if "last_name" in validated_data:
            instance.last_name = (validated_data["last_name"] or "").strip()
        if "role" in validated_data:
            apply_role_flags(instance, validated_data["role"])
        password = validated_data.get("password")
        if password:
            instance.set_password(password)
        instance.save()
        return instance