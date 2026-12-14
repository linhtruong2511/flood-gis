# Handoff - Phiên làm việc gần nhất

## Thời gian: 2026-12-14 (Layout Admin tách biệt, Trang Audit Log & Xuất CSV nhật ký)

## Những gì đã thực hiện
- **API Nhật ký thao tác (`backend/app/flood/audit.py`, `serializers.py`, `views.py`, `urls.py`, `export.py`)**:
  - Đăng ký `AuditLogViewSet` (`ReadOnlyModelViewSet`, `permission_classes = [IsAdminRole]`) tại `/api/v1/flood/audit-logs/`.
  - Hỗ trợ lọc theo `entity_type`, `action`, `q` (tìm theo tên người thực hiện, ID đối tượng, JSONB `old_values`/`new_values`), `date_from`, `date_to` và phân trang (`page`, `page_size` tối đa 100).
  - Bổ sung `GET /api/v1/flood/audit-logs/export/` xuất file CSV (`utf-8-sig` BOM chuẩn Excel) tái sử dụng `write_csv_bytes` từ [`export.py`](../backend/app/flood/export.py) với cùng bộ lọc hiện tại.
  - Mở rộng [`flood/tests.py`](../backend/app/flood/tests.py) (`AuditLogAPITests`) kiểm tra phân quyền, lọc, phân trang và xuất CSV.
- **Layout Admin riêng & Trang Audit Log (`frontend/src/`)**:
  - Tạo [`AdminLayout.tsx`](../frontend/src/components/admin/AdminLayout.tsx) tách biệt hoàn toàn khỏi `Navbar` người dùng thường (topbar quản trị + sidebar điều hướng giữa `/flood-events`, `/audit-logs` và quay lại `/`).
  - Cập nhật [`Navbar.tsx`](../frontend/src/components/Navbar.tsx) chỉ giữ nút **"Trang quản trị"** cho Admin; chuyển [`FloodEventsPage.tsx`](../frontend/src/pages/FloodEventsPage.tsx) sang dùng `AdminLayout`.
  - Tạo [`AuditLogsPage.tsx`](../frontend/src/pages/AuditLogsPage.tsx) và [`AuditLogDetailModal.tsx`](../frontend/src/components/admin/AuditLogDetailModal.tsx) (bảng danh sách + lọc + phân trang + nút **Xuất CSV** + modal so sánh `Giá trị cũ` vs `Giá trị mới` & JSON gốc), đăng ký route `/audit-logs` trong [`App.tsx`](../frontend/src/App.tsx).

## Kiểm tra đã chạy
- `docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py check` → Pass (0 issues).
- `docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py test flood users` → **43/43 tests pass**.
- `npm --prefix frontend run build` (`tsc --noEmit && vite build`) → Pass.

## Lưu ý cho phiên sau
- Các trang quản trị (`/flood-events`, `/audit-logs`, và các trang quản trị tương lai như tài khoản/dữ liệu nền) dùng chung [`AdminLayout.tsx`](../frontend/src/components/admin/AdminLayout.tsx) thay cho `Navbar`.
