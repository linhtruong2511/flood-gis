# Handoff - Phiên làm việc gần nhất

## Thời gian: 2026-12-14 (Quản lý vùng ngập FR-02, Phân công đơn vị hành chính BR-09 & Thông báo lấn đơn vị BR-10)

## Những gì đã thực hiện
- **Database & Models (`users/models.py`, `flood/models.py`, migrations)**:
  - Tạo model `UserAdministrativeUnit` (`db_table='user_administrative_units'`, migration `users/migrations/0003_useradministrativeunit.py`) gán phạm vi `PROVINCE` (`province_code`) hoặc `COMMUNE` (`commune_gid` khớp `basemap.AdministrativeBoundary`) cho `OFFICER`.
  - Tạo model `FloodNotification` (`db_table='notifications'`, migration `flood/migrations/0004_floodnotification.py`) lưu thông báo khi vùng ngập lấn sang đơn vị hành chính ngoài phạm vi người nhập.
- **Backend FR-02, Upload ảnh & Thông báo (`backend/app/`)**:
  - Thêm `IsOfficerOrAdminRole` trong [`core/permissions.py`](../backend/app/core/permissions.py), helpers phạm vi đơn vị trong [`users/services.py`](../backend/app/users/services.py) và API `GET/PUT /api/v1/users/<id>/admin-units/` trong [`users/views.py`](../backend/app/users/views.py).
  - Bổ sung `MEDIA_URL`/`MEDIA_ROOT` trong [`config/settings.py`](../backend/app/config/settings.py) và [`config/urls.py`](../backend/app/config/urls.py); proxy `/media` trong [`frontend/vite.config.ts`](../frontend/vite.config.ts).
  - Xây dựng [`flood/zone_management.py`](../backend/app/flood/zone_management.py) thực thi quy trình 6 bước mục 4.2: upload ảnh hiện trường (kiểm tra magic bytes, không phụ thuộc Pillow), chuẩn hóa ranh giới `SURVEYED` / `ESTIMATED` (`<= 1000 m`, buffer `EPSG:3405`), cắt phần ngoài khu vực quản lý (`AdministrativeBoundary`), kiểm tra diện tích `>= 100 m²`, kiểm tra quyền BR-09, cảnh báo `409` cho BR-01 và trùng vùng `>= 50%` BR-07, lưu nguyên tử kèm `AuditLog` (có GeoJSON ranh giới cũ/mới) và tạo `FloodNotification` (BR-10).
  - Mở rộng [`FloodZoneView`](../backend/app/flood/views.py) (`create`, `update`, `cancel`, `restore`, `upload-photo`, `manage-list`, chặn `DELETE` vật lý với `405`) và thêm [`NotificationViewSet`](../backend/app/flood/views.py) tại `/api/v1/flood/notifications/`.
  - Bổ sung `FloodZoneManagementAPITests` trong [`flood/tests.py`](../backend/app/flood/tests.py).
- **Frontend (`frontend/src/`)**:
  - Cập nhật [`AuthContext.tsx`](../frontend/src/context/AuthContext.tsx) (`isOfficer`, `canManageZones`) và nét đứt cho vùng `ESTIMATED` / đã rút trong [`utils/flood.ts`](../frontend/src/utils/flood.ts).
  - Tạo [`FloodZoneEditorDrawer.tsx`](../frontend/src/components/map/FloodZoneEditorDrawer.tsx) + lớp vẽ/kéo thả đỉnh đa giác và tâm/bán kính trong [`MapView.tsx`](../frontend/src/components/map/MapView.tsx) + tích hợp [`MapPage.tsx`](../frontend/src/pages/MapPage.tsx) và nút **Chỉnh sửa** trong [`FloodZoneDetailModal.tsx`](../frontend/src/components/map/FloodZoneDetailModal.tsx).
  - Tạo [`NotificationBell.tsx`](../frontend/src/components/common/NotificationBell.tsx) (gắn trên [`Navbar.tsx`](../frontend/src/components/Navbar.tsx) & [`AdminLayout.tsx`](../frontend/src/components/admin/AdminLayout.tsx)), trang [`FloodZonesManagePage.tsx`](../frontend/src/pages/FloodZonesManagePage.tsx) (`/flood-zones`) và [`AdminUsersPage.tsx`](../frontend/src/pages/AdminUsersPage.tsx) (`/admin-users`).

## Kiểm tra đã chạy
- `docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py check` → Pass (0 issues).
- `docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py test flood users` → **48/48 tests pass**.
- `npm --prefix frontend run build` (`tsc --noEmit && vite build`) → Pass.

## Lưu ý cho phiên sau
- Trước khi tạo vùng ngập bằng tài khoản `OFFICER`, Admin cần gán đơn vị hành chính (tỉnh hoặc xã) cho tài khoản đó tại `/admin-users` (tài khoản `ADMIN` có toàn quyền mặc định).
- Route `/` trong `App.tsx` hiện vẫn bọc `<ProtectedRoute>` (thuộc phạm vi FR-11 nếu sau này mở cho Người dân xem không cần đăng nhập).
