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
from .models import User, UserAdministrativeUnit
from .serializers import RegisterSerializer, UserProfileSerializer, UserSerializer
from .services import serialize_user_assigned_units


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

        raw_province_codes = request.data.get("province_codes") or []
        raw_commune_ids = request.data.get("commune_ids") or []
        if not isinstance(raw_province_codes, list) or not isinstance(raw_commune_ids, list):
            raise ValidationError(
                {"detail": "province_codes và commune_ids phải là danh sách."}
            )

        province_codes = list(
            dict.fromkeys(
                str(code).strip() for code in raw_province_codes if str(code).strip()
            )
        )
        commune_ids: list[int] = []
        for raw_id in raw_commune_ids:
            try:
                parsed = int(raw_id)
            except (TypeError, ValueError) as exc:
                raise ValidationError(
                    {"commune_ids": f"ID đơn vị xã/phường không hợp lệ: {raw_id}."}
                ) from exc
            if parsed not in commune_ids:
                commune_ids.append(parsed)

        province_map: dict[str, str | None] = {}
        if province_codes:
            rows = AdministrativeBoundary.objects.filter(
                province_code__in=province_codes
            ).values("province_code", "province_name")
            for row in rows:
                p_code = row["province_code"]
                if p_code and p_code not in province_map:
                    province_map[p_code] = row["province_name"]
            missing_provinces = [c for c in province_codes if c not in province_map]
            if missing_provinces:
                raise ValidationError(
                    {
                        "province_codes": f"Không tìm thấy mã tỉnh: {', '.join(missing_provinces)}."
                    }
                )

        commune_map: dict[int, AdministrativeBoundary] = {}
        if commune_ids:
            communes = AdministrativeBoundary.objects.filter(gid__in=commune_ids).defer("geom")
            commune_map = {unit.gid: unit for unit in communes}
            missing_communes = [str(cid) for cid in commune_ids if cid not in commune_map]
            if missing_communes:
                raise ValidationError(
                    {
                        "commune_ids": f"Không tìm thấy đơn vị hành chính ID: {', '.join(missing_communes)}."
                    }
                )

        with transaction.atomic():
            old_units = serialize_user_assigned_units(target_user)
            target_user.assigned_admin_units.all().delete()

            new_records: list[UserAdministrativeUnit] = []
            for p_code in province_codes:
                new_records.append(
                    UserAdministrativeUnit(
                        user=target_user,
                        scope_level=UserAdministrativeUnit.ScopeLevel.PROVINCE,
                        province_code=p_code,
                        province_name=province_map.get(p_code),
                    )
                )
            for gid in commune_ids:
                unit = commune_map[gid]
                new_records.append(
                    UserAdministrativeUnit(
                        user=target_user,
                        scope_level=UserAdministrativeUnit.ScopeLevel.COMMUNE,
                        province_code=unit.province_code,
                        province_name=unit.province_name,
                        commune_gid=unit.gid,
                        commune_code=unit.commune_code,
                        commune_name=unit.commune_name,
                    )
                )
            if new_records:
                UserAdministrativeUnit.objects.bulk_create(new_records)

            updated_units = serialize_user_assigned_units(target_user)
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
    

        