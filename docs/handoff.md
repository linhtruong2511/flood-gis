# Handoff - Phiên làm việc gần nhất

## Thời gian: 2026-12-14 (Trang Quản lý người dùng & Phân quyền đơn vị hợp nhất FR-11)

## Những gì đã thực hiện
- **Backend Quản lý người dùng (`backend/app/users/`)**:
  - Thêm `apply_role_flags`, `serialize_user_audit_snapshot`, `assign_admin_units_to_user` trong [`users/services.py`](../backend/app/users/services.py).
  - Thêm `AdminUserCreateSerializer` và `AdminUserUpdateSerializer` trong [`users/serializers.py`](../backend/app/users/serializers.py) (kiểm tra `username` theo regex, email duy nhất, đồng bộ `role` ↔ `is_staff`/`is_superuser`, hỗ trợ đặt lại mật khẩu và gán đơn vị ban đầu cho `OFFICER`).
  - Mở rộng `UserViewSet` trong [`users/views.py`](../backend/app/users/views.py) (`IsAdminRole`): `create`, `update`/`partial_update`, chặn xóa vật lý (`405`), chặn tự khóa hoặc tự hạ vai trò chính Admin đang đăng nhập, action `POST /api/v1/users/<id>/lock/` và `POST /api/v1/users/<id>/unlock/` (thu hồi `Token` ngay khi khóa hoặc đổi mật khẩu), ghi đầy đủ `AuditLog` (`CREATE`, `UPDATE`, `LOCK`, `UNLOCK`).
  - Bổ sung `AdminUserManagementAPITests` trong [`users/tests.py`](../backend/app/users/tests.py).
- **Frontend Quản lý người dùng hợp nhất (`frontend/src/`)**:
  - Thêm `AdminUserCreatePayload`, `AdminUserUpdatePayload` trong [`types/gis.ts`](../frontend/src/types/gis.ts) và `createAdminUser`, `updateAdminUser`, `lockAdminUser`, `unlockAdminUser` trong [`authService.ts`](../frontend/src/services/authService.ts).
  - Đổi tên mục điều hướng trong [`AdminLayout.tsx`](../frontend/src/components/admin/AdminLayout.tsx) thành **"Quản lý người dùng"** (`/admin-users`) và thêm redirect `/users` → `/admin-users` trong [`App.tsx`](../frontend/src/App.tsx).
  - Nâng cấp [`AdminUsersPage.tsx`](../frontend/src/pages/AdminUsersPage.tsx) thành trang hợp nhất: lọc theo vai trò & trạng thái, thêm tài khoản mới (kèm gán đơn vị ban đầu nếu là `OFFICER`), sửa thông tin/vai trò/đặt lại mật khẩu, khóa/mở khóa tài khoản, và gán đơn vị hành chính (cấp tỉnh/xã).

## Kiểm tra đã chạy
- `docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py check` → Pass (0 issues).
- `docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py test flood users` → **49/49 tests pass**.
- `npm --prefix frontend run build` (`tsc --noEmit && vite build`) → Pass.

## Lưu ý cho phiên sau
- Nếu trình duyệt báo lỗi cache HMR cũ của Vite (ví dụ không tìm thấy export mới từ `authService.ts` hoặc route mới), hãy khởi động lại `npm --prefix frontend run dev` và tải lại cứng trình duyệt (`Ctrl + F5`).
