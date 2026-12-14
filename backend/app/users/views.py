from django.db import transaction
from rest_framework.authtoken.models import Token
from rest_framework.authtoken.serializers import AuthTokenSerializer
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework import viewsets, response
from rest_framework import status

from basemap.models import AdministrativeBoundary
from core.permissions import IsAdminRole, get_effective_role, is_active_account
from flood.audit import record_audit_log
from flood.models import AuditLog
from .models import User
from .serializers import (
    AdminUserCreateSerializer,
    AdminUserUpdateSerializer,
    RegisterSerializer,
    UserProfileSerializer,
    UserSerializer,
)
from .services import (
    assign_admin_units_to_user,
    serialize_user_assigned_units,
    serialize_user_audit_snapshot,
)


@api_view(["POST"])
@permission_classes([AllowAny])
def login_view(request):
    serializer = AuthTokenSerializer(data=request.data, context={"request": request})
    serializer.is_valid(raise_exception=True)
    user = serializer.validated_data["user"]
    if not is_active_account(user):
        return response.Response(
            {"detail": "Tài khoản đã bị khóa hoặc chưa kích hoạt."},
            status=status.HTTP_403_FORBIDDEN,
        )
    token, _ = Token.objects.get_or_create(user=user)
    return response.Response(
        {
            "token": token.key,
            "user": UserProfileSerializer(user).data,
        },
        status=status.HTTP_200_OK,
    )


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def me_view(request):
    if not is_active_account(request.user):
        return response.Response(
            {"detail": "Tài khoản đã bị khóa hoặc chưa kích hoạt."},
            status=status.HTTP_403_FORBIDDEN,
        )
    return response.Response(UserProfileSerializer(request.user).data, status=status.HTTP_200_OK)


@api_view(['post'])
@permission_classes([AllowAny])
def register_view(request): 
    serializer = RegisterSerializer(data=request.data)
    if serializer.is_valid():
        user = serializer.save()
        return response.Response({
            'message': "Đăng ký tài khoản thành công"
        }, status=status.HTTP_201_CREATED)
    return response.Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

@api_view(['post'])
@permission_classes([IsAuthenticated])
def logout_view(request):
    request.user.auth_token.delete()
    return response.Response(
        "Đăng xuất thành công",
        status=status.HTTP_200_OK
    )

class UserViewSet(viewsets.ModelViewSet):
    serializer_class = UserSerializer
    queryset = User.objects.prefetch_related("assigned_admin_units").order_by("id")
    permission_classes = [IsAdminRole]

    def get_serializer_class(self):
        if self.action == "create":
            return AdminUserCreateSerializer
        if self.action in ("update", "partial_update"):
            return AdminUserUpdateSerializer
        return UserSerializer

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        province_codes = serializer.validated_data.get("province_codes") or []
        commune_ids = serializer.validated_data.get("commune_ids") or []

        with transaction.atomic():
            new_user = serializer.save()
            if (
                get_effective_role(new_user) == User.Role.OFFICER
                and (province_codes or commune_ids)
            ):
                assign_admin_units_to_user(new_user, province_codes, commune_ids)
            record_audit_log(
                entity_type=AuditLog.EntityType.USER,
                entity_id=new_user.id,
                action=AuditLog.Action.CREATE,
                performed_by=request.user,
                old_values=None,
                new_values=serialize_user_audit_snapshot(new_user),
            )

        refreshed = self.get_queryset().get(pk=new_user.pk)
        return response.Response(
            UserSerializer(refreshed).data,
            status=status.HTTP_201_CREATED,
        )

    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        serializer = self.get_serializer(instance, data=request.data, partial=partial)
        serializer.is_valid(raise_exception=True)

        next_role = serializer.validated_data.get("role")
        if (
            instance.id == request.user.id
            and next_role is not None
            and next_role != User.Role.ADMIN
        ):
            raise ValidationError(
                {"role": "Không thể tự hạ vai trò quản trị viên của chính bạn."}
            )

        password_changed = bool(serializer.validated_data.get("password"))
        with transaction.atomic():
            old_values = serialize_user_audit_snapshot(instance)
            updated = serializer.save()
            if (
                next_role is not None
                and next_role != User.Role.OFFICER
                and updated.assigned_admin_units.exists()
            ):
                updated.assigned_admin_units.all().delete()
            if password_changed:
                Token.objects.filter(user=updated).delete()
            record_audit_log(
                entity_type=AuditLog.EntityType.USER,
                entity_id=updated.id,
                action=AuditLog.Action.UPDATE,
                performed_by=request.user,
                old_values=old_values,
                new_values=serialize_user_audit_snapshot(updated),
            )

        refreshed = self.get_queryset().get(pk=updated.pk)
        return response.Response(UserSerializer(refreshed).data, status=status.HTTP_200_OK)

    def destroy(self, request, *args, **kwargs):
        return response.Response(
            {
                "code": "USER_DELETE_NOT_ALLOWED",
                "detail": "Không được xóa vật lý tài khoản. Vui lòng sử dụng chức năng khóa tài khoản (FR-11).",
            },
            status=status.HTTP_405_METHOD_NOT_ALLOWED,
        )

    @action(detail=True, methods=["post"], url_path="lock")
    def lock_user(self, request, pk=None):
        """Khóa tài khoản và thu hồi token đăng nhập (FR-11)."""
        target = self.get_object()
        if target.id == request.user.id:
            raise ValidationError({"detail": "Không thể tự khóa tài khoản đang đăng nhập."})
        with transaction.atomic():
            if target.status != User.Status.LOCKED or target.is_active:
                old_values = serialize_user_audit_snapshot(target)
                target.status = User.Status.LOCKED
                target.is_active = False
                target.save(update_fields=["status", "is_active"])
                Token.objects.filter(user=target).delete()
                record_audit_log(
                    entity_type=AuditLog.EntityType.USER,
                    entity_id=target.id,
                    action=AuditLog.Action.LOCK,
                    performed_by=request.user,
                    old_values=old_values,
                    new_values=serialize_user_audit_snapshot(target),
                )
        refreshed = self.get_queryset().get(pk=target.pk)
        return response.Response(UserSerializer(refreshed).data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="unlock")
    def unlock_user(self, request, pk=None):
        """Mở khóa tài khoản đã bị khóa (FR-11)."""
        target = self.get_object()
        with transaction.atomic():
            if target.status != User.Status.ACTIVE or not target.is_active:
                old_values = serialize_user_audit_snapshot(target)
                target.status = User.Status.ACTIVE
                target.is_active = True
                target.save(update_fields=["status", "is_active"])
                record_audit_log(
                    entity_type=AuditLog.EntityType.USER,
                    entity_id=target.id,
                    action=AuditLog.Action.UNLOCK,
                    performed_by=request.user,
                    old_values=old_values,
                    new_values=serialize_user_audit_snapshot(target),
                )
        refreshed = self.get_queryset().get(pk=target.pk)
        return response.Response(UserSerializer(refreshed).data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["get", "put"], url_path="admin-units")
    def admin_units(self, request, pk=None):
        """Xem hoặc gán danh sách đơn vị hành chính (tỉnh/xã) cho Cán bộ (BR-09, FR-11)."""
        target_user = self.get_object()
        if request.method == "GET":
            return response.Response(
                {
                    "user_id": target_user.id,
                    "username": target_user.username,
                    "role": get_effective_role(target_user),
                    "assigned_admin_units": serialize_user_assigned_units(target_user),
                }
            )

        with transaction.atomic():
            old_units = serialize_user_assigned_units(target_user)
            updated_units = assign_admin_units_to_user(
                target_user,
                request.data.get("province_codes"),
                request.data.get("commune_ids"),
            )
            record_audit_log(
                entity_type=AuditLog.EntityType.USER,
                entity_id=target_user.id,
                action=AuditLog.Action.UPDATE,
                performed_by=request.user,
                old_values={
                    "username": target_user.username,
                    "assigned_admin_units": old_units,
                },
                new_values={
                    "username": target_user.username,
                    "assigned_admin_units": updated_units,
                },
            )

        return response.Response(
            {
                "user_id": target_user.id,
                "username": target_user.username,
                "role": get_effective_role(target_user),
                "assigned_admin_units": updated_units,
            },
            status=status.HTTP_200_OK,
        )
    

        