# Handoff - Phiên làm việc gần nhất

## Thời gian: 2026-12-15 (Quản lý phiên bản ranh giới vùng ngập theo thời gian & Báo cáo Đỉnh lũ / Hiện tại + Bản đồ đỉnh lũ)

## Những gì đã thực hiện
- **Database & Models (`backend/app/flood/`)**:
  - `models.py` & `migrations/0007_floodzoneversion.py`: Bổ sung bảng `flood_zone_versions` (`FloodZoneVersion`) lưu snapshot ranh giới (`MultiPolygonField` SRID 4326), tâm/bán kính, độ sâu, diện tích, `recorded_at`, `change_note`, `is_baseline`, `created_by`. Không backfill dữ liệu cũ từ `audit_logs`; các vùng hiện có bắt đầu chưa có version nào. Đã chạy `makemigrations` và `migrate` trong Docker.
- **Backend Services, Serializers & API (`backend/app/flood/`)**:
  - `services/zone_service.py`, `serializers.py`, `views.py`:
    - Hỗ trợ 2 chế độ lưu khi cập nhật vùng ngập: `save_mode="NORMAL"` (chỉ cập nhật bảng `flood_zones`, không tạo version) và `save_mode="VERSION"` (nếu chưa có version nào sẽ tự chụp trạng thái trước khi sửa làm `v1` `is_baseline=True` và lưu trạng thái mới làm `v2`, các lần sau tăng `v3, v4...`; hỗ trợ `recorded_at` và `change_note`). Giữ nguyên phân quyền chỉ người tạo vùng ngập mới được sửa.
    - Bổ sung `resolve_zone_peak_snapshot` / `pick_peak_zone_candidate` theo tiêu chí 2A (ưu tiên `area_ha` lớn nhất -> `max_depth_cm` cao nhất -> mốc mới nhất) và `GET /api/v1/flood/zone/<id>/history/` trả timeline từ cũ nhất đến hiện tại.
    - Bổ sung `version_count` trên `FloodZoneDetailSerializer`.
  - `services/report_service.py`, `export.py`: Giữ nguyên các bảng thống kê chính tính trên `flood_zones` hiện hành, đồng thời bổ sung `compute_peak_vs_current_overview` trả `peak_overview` (trong `preview`, `finalize` `result_snapshot` và xuất CSV báo cáo).
  - `services/report_map_service.py`, `services/report_document_service.py`, `services/report_word_service.py`, `views.py`: Bổ sung `render_report_maps_bundle` dựng đồng thời Bản đồ Hiện trạng và Bản đồ Thời điểm Đỉnh lũ trên cùng hệ tọa độ/khung tỷ lệ (`render-map/` trả thêm `peak_map`), và nhúng cả khối tổng quan Đỉnh lũ–Hiện tại cùng 2 bản đồ vào file Word (`.docx`) chuẩn NĐ 30/2020/NĐ-CP.
  - `tests.py`: Cập nhật assertion số ảnh bản đồ trong `FinalizedReportDocumentAndWordTests` và bổ sung `FloodZoneVersioningAndPeakReportTests`.
- **Frontend (`frontend/src/`)**:
  - `types/gis.ts`, `services/floodService.ts`, `config/mapStyles.ts`, `utils/export.ts`, `index.css`: Bổ sung types, API `fetchFloodZoneHistory`, style đối chiếu ranh giới cũ/hiện tại.
  - `components/map/FloodZoneHistoryPanel.tsx` & `FloodZoneDetailModal.tsx` & `MapPage.tsx` & `MapView.tsx`: Thêm nút **"Lịch sử ranh giới"** trong modal chi tiết vùng ngập; mở drawer lịch sử cạnh bản đồ (cùng cơ chế cô lập vùng như `"Khu vực bị ảnh hưởng"`), hiển thị các mốc theo thời gian từ trên xuống dưới kèm viền nét đứt ranh giới hiện tại để đối chiếu.
  - `components/map/FloodZoneEditorDrawer.tsx`: Bổ sung 2 chế độ lưu (**Chỉnh sửa thông thường** vs **Lưu phiên bản mới** với `recorded_at`, `change_note`), hộp **Đối chiếu ranh giới cũ** vẽ chồng viền tím nét đứt lên bản đồ và nút **"Nạp ranh giới này vào bản nháp"**.
  - `components/reports/ReportResultView.tsx`, `AdministrativeReportPreview.tsx`, `FinalizedReportWordModal.tsx`, `pages/ReportsPage.tsx`: Hiển thị khối **Tổng quan vùng ngập: Đỉnh lũ và Hiện tại** và cả **Bản đồ đỉnh lũ** + **Bản đồ hiện trạng** trong xem trước và in.

## Kiểm tra đã chạy
- `docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py check` → Pass (`0 silenced`).
- `docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py test flood` → Pass (`Ran 56 tests in 38.993s - OK`).
- `npm --prefix frontend run build` (`tsc --noEmit && vite build`) → Pass (0 lỗi TypeScript, `1725 modules transformed`, `built in 5.83s`).

## Lưu ý cho phiên sau
- Working tree hiện đang có các thay đổi chưa commit của tính năng lịch sử phiên bản vùng ngập & báo cáo Đỉnh lũ / Hiện tại (kèm dọn 4 cảnh báo biến/import thừa tại `MapView.tsx`). Nên commit trước khi bắt đầu tính năng tiếp theo.
