# Handoff - Phiên làm việc gần nhất

## Thời gian: 2026-12-14 (UC006: Tra cứu vùng ngập đa tiêu chí & Bottom Panel)

## Những gì đã thực hiện
- **Backend (`backend/app/flood/`)**:
  - **[`backend/app/core/utils.py`](backend/app/core/utils.py)** & **[`backend/app/flood/search.py`](backend/app/flood/search.py)**: Hợp nhất các hàm parse đầu vào dùng chung (`parse_optional_int`, `parse_optional_float`, `parse_datetime_bound`) vào `core/utils.py` để dùng cho cả query param (GET) và JSON body (POST), giữ tương thích `parse_non_negative_*`.
  - **[`backend/app/flood/search.py`](backend/app/flood/search.py)**: Cài đặt `search_flood_zones` xử lý tra cứu đa tiêu chí UC006 (từ khóa `q` khớp mã vùng, ghi chú, đợt lũ và tên/mã xã; lọc theo đợt lũ, mức ngập, trạng thái, khoảng độ sâu, khoảng thời gian, ĐVHC; lọc không gian bằng đa giác GeoJSON kiểm tra khép kín/tự cắt và điểm + bán kính trên `EPSG:3405` mặc định 500 m, tối đa 5 km), phân trang/sắp xếp, tổng hợp `communes`, `events_summary`, `admin_units_summary`, `matched_geojson` và `search_area_geojson`.
  - **[`backend/app/basemap/views.py`](backend/app/basemap/views.py)**, **[`basemap/urls.py`](backend/app/basemap/urls.py)**, **[`basemap/tests.py`](backend/app/basemap/tests.py)**: Thêm `AdminUnitListView` tại `GET /api/v1/basemap/admin-units/` (`AllowAny`) kèm test danh mục ĐVHC.
  - **[`backend/app/flood/views.py`](backend/app/flood/views.py)**, **[`serializers.py`](backend/app/flood/serializers.py)**, **[`urls.py`](backend/app/flood/urls.py)**:
    - Mở rộng `FloodEventView` & `FloodEventSerializer` thêm `total_area_ha`.
    - Hỗ trợ `?standalone=true` trên `FloodZoneView` và thêm action `POST /api/v1/flood/zone/search/` (`AllowAny`).
  - **[`backend/app/flood/tests.py`](backend/app/flood/tests.py)**: Bổ sung `FloodZoneSearchTests` kiểm tra lọc kết hợp, `total_area_ha`, `admin-units`, bán kính mặc định 500 m / tối đa 5 km, đa giác hợp lệ / tự cắt, khoảng thời gian/độ sâu không hợp lệ, sắp xếp và phân trang.
- **Frontend (`frontend/src/`)**:
  - **[`frontend/src/types/gis.ts`](frontend/src/types/gis.ts)**, **[`config/flood.ts`](frontend/src/config/flood.ts)**, **[`config/mapStyles.ts`](frontend/src/config/mapStyles.ts)**, **[`services/basemapService.ts`](frontend/src/services/basemapService.ts)**, **[`services/floodService.ts`](frontend/src/services/floodService.ts)**, **[`utils/geometry.ts`](frontend/src/utils/geometry.ts)**, **[`utils/leaflet.ts`](frontend/src/utils/leaflet.ts)**, **[`utils/error.ts`](frontend/src/utils/error.ts)**: Thêm type UC006, `SEARCH_QUICK_PRESETS`, style vùng tìm kiếm, `fetchAdminUnits` (qua `basemapService`), `searchFloodZones`, kiểm tra đa giác tự cắt và `fitMapToBbox`.
  - **[`frontend/src/components/map/LayerControlPanel.tsx`](frontend/src/components/map/LayerControlPanel.tsx)**: Tái cấu trúc thành 2 tab (`Danh sách` và `Tra cứu`). Tab `Danh sách` hiển thị danh sách Đợt lũ kèm tổng diện tích và sắp xếp (`Mới nhất` / `Diện tích lớn nhất`). Tab `Tra cứu` có các chip Quick Search điền thẳng vào input, form đa tiêu chí, và điều khiển vẽ vùng / chọn điểm + GPS + bán kính.
  - **[`frontend/src/components/map/SearchResultsBottomPanel.tsx`](frontend/src/components/map/SearchResultsBottomPanel.tsx)**: Panel đáy đẩy bản đồ lên với 3 tab (`Vùng lũ`, `Đợt lũ`, `Đơn vị hành chính`), sắp xếp cột, phân trang, nút `"Xuất dữ liệu"` báo chưa triển khai (UC007), nút thu gọn/đóng và click row để highlight + `fitBounds`.
  - **[`frontend/src/components/map/MapView.tsx`](frontend/src/components/map/MapView.tsx)**, **[`FloodZonesLayer.tsx`](frontend/src/components/map/FloodZonesLayer.tsx)**, **[`pages/MapPage.tsx`](frontend/src/pages/MapPage.tsx)**, **[`index.css`](frontend/src/index.css)**: Khởi tạo bản đồ trống (chưa chọn đợt nào), hiển thị riêng vùng ngập của đợt đang active hoặc kết quả tra cứu, lớp vẽ đa giác/vòng tròn trực tiếp trên Leaflet, và bố cục đẩy bản đồ lên khi mở Bottom Panel.

## Kiểm tra đã chạy
- `docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py check` -> pass.
- `docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py test flood` -> pass 32/32 tests.
- `npm --prefix frontend run build` (`tsc --noEmit && vite build`) -> pass (built in 7.07s).

## Lưu ý cho phiên tiếp theo
- Working tree đang có các thay đổi UC006 chưa commit; nên kiểm tra trực quan trên trình duyệt (`http://localhost:5173`) rồi commit trước khi chuyển sang **UC007: Xuất dữ liệu**.
