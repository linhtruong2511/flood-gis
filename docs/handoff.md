# Handoff - Phiên làm việc gần nhất

## Thời gian: 2026-12-15 (Làm sạch thuật ngữ kỹ thuật phần mềm trên UI & thông báo API)

## Những gì đã thực hiện
- **Frontend UI (`frontend/src/components/`, `frontend/src/pages/`, `frontend/src/config/`, `frontend/src/utils/`)**:
  - Gỡ bỏ toàn bộ mã đặc tả nội bộ (`UC005`, `UC006`, `UC007`, `BR-01`, `BR-03`, `BR-04`, `BR-05`, `BR-07`, `BR-08`, `BR-09`, `BR-11`, `FR-02`, `FR-11`) khỏi nhãn, tiêu đề, mô tả và tooltip tại `FloodEventFormModal.tsx`, `AffectedAreaPanel.tsx`, `FloodZoneDetailModal.tsx`, `FloodZoneEditorDrawer.tsx`, `SearchResultsBottomPanel.tsx`, `MonthlyFloodChart.tsx`, `ReportResultView.tsx`, `AdminUsersPage.tsx`, `AuditLogsPage.tsx`, `FloodEventsPage.tsx`, `FloodZonesManagePage.tsx`, `MapPage.tsx`, `ReportsPage.tsx`.
  - Thay thế thuật ngữ kỹ thuật phần mềm bằng tiếng Việt tự nhiên:
    - `hủy mềm` → `hủy` (`FloodZonesManagePage.tsx`).
    - `phiên bản bất biến` → `phiên bản cố định` (`ReportsPage.tsx`, `ReportResultView.tsx`).
    - `POI` / `POI Polygon` / `POI Points` / `OSM ID` → `Địa điểm tiện ích` / `Tiện ích` / `Dạng điểm` / `Dạng vùng` / `Mã đối tượng` (`AffectedAreaPanel.tsx`, `FloodZoneDetailModal.tsx`, `ReportResultView.tsx`, `utils/export.ts`, `utils/format.ts`, `config/layers.ts`).
    - `by_fclass` → bỏ khỏi nhãn `Bảng thống kê theo loại hình` (`utils/export.ts`); `ID` → `Mã số` / `Mã #...` (`config/flood.ts`, `AuditLogsPage.tsx`).
    - Đơn giản hóa mô tả định dạng xuất dữ liệu (`ExportDataModal.tsx`), bỏ `(RFC 7946, UTF-8)`, `(UTF-8 BOM...)`, `(UTF-8)`.
    - Gỡ bỏ nút `Xem JSON gốc` / `Ẩn JSON gốc`, khung hiển thị `old_values`/`new_values` dạng JSON thô, chữ `snapshot` và hậu tố `(VISIBLE)`/`(HIDDEN)` trong `AuditLogDetailModal.tsx`.
- **Backend API thông báo người dùng (`backend/app/flood/services/zone_service.py`, `backend/app/flood/views.py`, `backend/app/users/views.py`)**:
  - Gỡ bỏ các mã `(BR-01)`, `(BR-02)`, `(BR-04)`, `(BR-07)`, `(BR-08)`, `(BR-09)`, `(FR-11)`, `(SURVEYED / ESTIMATED)` khỏi thông báo lỗi/cảnh báo trả về UI; đổi `xóa vật lý` → `xóa vĩnh viễn`. Giữ nguyên comment/docstring nội bộ và các mã lỗi `code` cho logic xử lý.

## Kiểm tra đã chạy
- `docker compose -f backend/docker-compose.yml ps` → `flood_api` & `flood_db` Up.
- `docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py check` → `System check identified no issues (0 silenced).`
- `docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py test flood users` → `Ran 53 tests in 28.221s` (`OK`).
- `npm --prefix frontend run build` (`tsc --noEmit && vite build`) → Pass (`1717 modules transformed`, `built in 5.82s`).

## Lưu ý cho phiên sau
- Working tree hiện có thay đổi chưa commit của đợt làm sạch thuật ngữ UI & thông báo API (Frontend, Backend và `docs/handoff.md`).
- Có thể kiểm tra nhanh giao diện thực tế tại `/`, `/flood-zones`, `/flood-events`, `/reports`, `/audit-logs`, `/admin-users` để xác nhận câu chữ hiển thị tự nhiên, vừa khung bố cục.
