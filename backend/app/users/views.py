from rest_framework.authtoken.models import Token
from rest_framework.authtoken.serializers import AuthTokenSerializer
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework import viewsets, response
from rest_framework import status

from core.permissions import IsAdminRole, is_active_account
from .models import User
from .serializers import RegisterSerializer, UserProfileSerializer, UserSerializer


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
    queryset = User.objects.all()
    permission_classes = [IsAdminRole]
    

        