# Handoff - Phiên làm việc gần nhất

## Thời gian: 2026-12-15 (Quản lý dữ liệu nền cho Quản trị viên)

## Những gì đã thực hiện
- **Backend (`backend/app/basemap/` & `backend/app/flood/`)**:
  - [models.py](backend/app/basemap/models.py) & `migrations/0004_baselayerdataset_baselayerimportlog_and_more.py`: Thêm `BaseLayerDataset` (`base_layer_datasets`) và `BaseLayerImportLog` (`base_layer_import_logs`), đã chạy `migrate basemap`.
  - [services/](backend/app/basemap/services/):
    - `registry.py`: Khai báo 6 bộ dữ liệu nền chuẩn (`administrative_boundary`, `roads`, `buildings`, `pois`, `pois_a`, `water`), schema cột và alias gợi ý mapping.
    - `dataset_service.py`: Khởi tạo/đồng bộ thống kê (`COUNT(*)`, `ST_Extent`), API chi tiết không kèm geometry, và truy vấn viewport (`bbox` + `zoom` + `ST_SimplifyPreserveTopology` + `limit`).
    - `import_service.py`: Tự động nhận diện định dạng (`SHP_ZIP`, `SHP_MULTI`, `SHP_SINGLE`, `KML`, `GEOJSON`, `CSV`), kiểm tra tương thích hình học/CRS, staging `TEMP TABLE` via `ogr2ogr` + `psycopg COPY` trong `transaction.atomic()` cho `REPLACE`/`APPEND`; giữ nguyên dữ liệu lịch sử giữa vùng ngập và cán bộ khi thay thế `administrative_boundary`; ghi `AuditLog` (`BASE_LAYER`).
  - [views.py](backend/app/basemap/views.py) & [urls.py](backend/app/basemap/urls.py): Bổ sung các endpoint `IsAdminRole` (`/api/v1/basemap/datasets/`, `/<layer_key>/`, `/<layer_key>/features/`, `/<layer_key>/inspect/`, `/<layer_key>/import/`).
  - [zone_impact_service.py](backend/app/flood/services/zone_impact_service.py): Bổ sung `get_basemap_cache_version()` và `bump_basemap_cache_version()` gắn vào cache key tác động vùng ngập.
  - [tests.py](backend/app/basemap/tests.py): Bổ sung `BasemapDatasetManagementTests` kiểm thử phân quyền, viewport bbox, 4 định dạng tệp (kèm SHP zip/multi/single) và bảo toàn lịch sử hành chính.
- **Frontend (`frontend/src/`)**:
  - [types/gis.ts](frontend/src/types/gis.ts) & [services/basemapService.ts](frontend/src/services/basemapService.ts): Bổ sung types và client API quản lý dữ liệu nền.
  - [BasemapManagePage.tsx](frontend/src/pages/BasemapManagePage.tsx), [AdminLayout.tsx](frontend/src/components/admin/AdminLayout.tsx), [App.tsx](frontend/src/App.tsx): Trang `/admin-basemaps` dạng bảng danh sách bộ dữ liệu nền.
  - [BasemapDatasetDetailModal.tsx](frontend/src/components/admin/BasemapDatasetDetailModal.tsx): Modal chi tiết không nhúng bản đồ, có nút **"Mở bản đồ dữ liệu"** và **"Cập nhật dữ liệu"**.
  - [BasemapDatasetMapModal.tsx](frontend/src/components/admin/BasemapDatasetMapModal.tsx): Modal bản đồ tải động đối tượng theo viewport (`moveend`/`zoomend`) với `AbortController`.
  - [BasemapImportModal.tsx](frontend/src/components/admin/BasemapImportModal.tsx): Modal nạp/cập nhật cho phép chọn dataset đích, upload `.zip`/nhiều tệp SHP/`.shp` lẻ/`.kml`/`.geojson`/`.csv`, chọn `REPLACE`/`APPEND`, ánh xạ cột và xem trước mẫu.

## Kiểm tra đã chạy
- `docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py check` → Pass (`0 silenced`).
- `docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py test basemap` → Pass (`5 tests in 4.022s - OK`).
- `docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py test basemap flood` → Pass (`55 tests in 31.955s - OK`).
- `npx vite build` (trong `frontend/`) → Pass (`1721 modules transformed`, `built in 6.91s`).
- `npm --prefix frontend run build` (`tsc --noEmit && vite build`) → Không có lỗi ở các file mới/chỉnh sửa của tính năng quản lý dữ liệu nền; riêng `frontend/src/components/map/MapView.tsx` (file dirty từ trước phiên này) còn 4 lỗi TS biến/import chưa dùng (`LocateFixed`, `Shield`, `assignedScopeLabel`, `onFocusAssignedScope`, `setLocalFitScopeSignal`).

## Lưu ý cho phiên sau
- Cần dọn 4 cảnh báo biến chưa dùng trong `frontend/src/components/map/MapView.tsx` (do phần `.map-scope-pill` đã được gỡ trước đó) để `tsc --noEmit` pass toàn repo.
- Sau khi kiểm tra xong, gợi ý commit các thay đổi trước đó và phần quản lý dữ liệu nền theo từng commit rõ ràng.
