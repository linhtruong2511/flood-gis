# Handoff - Phiên làm việc gần nhất

## Thời gian: 2026-12-14 (Triển khai UC009–UC012: Quản lý đợt ngập, phân quyền vai trò & bảng `audit_logs`)

## Những gì đã thực hiện
- **Phân quyền & xác thực (`backend/app/core/permissions.py`, `backend/app/users/`)**:
  - Ánh xạ đồng nhất vai trò giữa cờ chuẩn Django (`is_superuser`, `is_staff`) và `User.role`: `is_superuser` hoặc `role='ADMIN'` → `ADMIN`; `is_staff` hoặc `role='OFFICER'` → `OFFICER`; còn lại → `CITIZEN` (`get_effective_role`, `IsAdminRole`).
  - Thay `obtain_auth_token` bằng `login_view` (`POST /api/v1/users/login`) kiểm tra tài khoản không bị khóa (`status='ACTIVE'`), trả về `token` kèm object `user` (`id`, `username`, `email`, `role`, `status`, `is_staff`, `is_superuser`).
  - Bổ sung `GET /api/v1/users/me` (`me_view`) để Frontend đồng bộ vai trò khi tải lại trang; khóa `UserViewSet` với `IsAdminRole`.
- **Bảng nhật ký thao tác (`audit_logs`) & Audit Helper**:
  - Thêm model `AuditLog` (`db_table='audit_logs'`) trong [`backend/app/flood/models.py`](../backend/app/flood/models.py) theo thiết kế [`docs/db.sql`](db.sql), tạo và áp dụng migration `flood/migrations/0003_auditlog.py`.
  - Tạo [`backend/app/flood/audit.py`](../backend/app/flood/audit.py) ghi nhật ký `CREATE`, `UPDATE`, `HIDE`, `UNHIDE`, `DELETE` cho `FLOOD_EVENT` kèm `old_values`, `new_values`, `performed_by`.
- **API Quản lý đợt ngập (`backend/app/flood/serializers.py`, `views.py`, `search.py`, `export.py`)**:
  - `GET /api/v1/flood/event/`: giữ mặc định chỉ trả đợt `VISIBLE`; khi `include_hidden=true` và là `ADMIN` trả cả đợt `HIDDEN` kèm `zone_count`, `has_zones`, `total_area_ha`.
  - `POST /api/v1/flood/event/` (`UC010`): chỉ `ADMIN`, tự sinh `code` duy nhất nếu không truyền (`<TYPE>-<YYYYMMDD>-<SEQ>`), kiểm tra `name`, `event_type`, `started_at <= now`, `ended_at > started_at` và `ended_at <= now`.
  - `PUT`/`PATCH /api/v1/flood/event/<id>/` (`UC011`): chỉ `ADMIN`, kiểm tra vùng ngập chưa hủy có thời gian nằm ngoài khoảng thời gian mới của đợt; nếu có và chưa xác nhận `confirm_out_of_range=true` thì trả HTTP `409` (`ZONES_OUT_OF_EVENT_RANGE`) kèm danh sách `out_of_range_zones`.
  - `DELETE /api/v1/flood/event/<id>/`, `POST .../hide/`, `POST .../unhide/` (`UC012`): chặn xóa và trả HTTP `409` (`EVENT_HAS_ZONES`, `can_hide=true`) nếu đợt đã có vùng ngập; ẩn/hiện lại đợt ngập và ghi nhật ký.
  - Khi đợt ngập ở trạng thái `HIDDEN`, người dùng không phải `ADMIN` không thể xem/tìm kiếm/xuất các vùng ngập thuộc đợt đó (`FloodZoneView`, `search.py`, `export.py`).
- **Frontend (`frontend/src/`)**:
  - Cập nhật [`AuthContext.tsx`](../frontend/src/context/AuthContext.tsx), [`authService.ts`](../frontend/src/services/authService.ts), [`floodService.ts`](../frontend/src/services/floodService.ts), [`types/gis.ts`](../frontend/src/types/gis.ts), [`config/flood.ts`](../frontend/src/config/flood.ts), [`utils/format.ts`](../frontend/src/utils/format.ts).
  - Bổ sung nút **"Quản lý đợt ngập"** trên [`Navbar.tsx`](../frontend/src/components/Navbar.tsx) (chỉ hiện với Admin) dẫn tới [`FloodEventsPage.tsx`](../frontend/src/pages/FloodEventsPage.tsx) (`/flood-events`) và [`FloodEventFormModal.tsx`](../frontend/src/components/flood/FloodEventFormModal.tsx) đáp ứng `UC009`–`UC012`.

## Kiểm tra đã chạy
- `docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py check` → Pass (0 issues).
- `docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py test flood users` → **41/41 tests pass**.
- `npm --prefix frontend run build` (`tsc --noEmit && vite build`) → Pass.

## Lưu ý cho phiên sau
- Working tree hiện chứa các thay đổi cho UC009–UC012 (và `docs/tasks.md`) chưa commit; nên review `git status` và commit trước khi làm tính năng tiếp theo (ví dụ UC008 hoặc Quản lý vùng ngập FR-02).
