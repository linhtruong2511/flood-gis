# Handoff - Phiên làm việc gần nhất

## Thời gian: 2026-12-14 (cập nhật UC005)

## Những gì đã thực hiện
- Chuyển khối điều khiển lớp tác động bản đồ từ [`FloodZoneDetailModal.tsx`](frontend/src/components/map/FloodZoneDetailModal.tsx) sang tính năng **UC005 - Xác định khu vực bị ảnh hưởng** theo Phương án 1:
  - **Backend ([`backend/app/flood/services.py`](backend/app/flood/services.py), [`backend/app/flood/views.py`](backend/app/flood/views.py), [`backend/app/flood/tests.py`](backend/app/flood/tests.py))**:
    - Mở rộng `GET /api/v1/flood/zone/<id>/impact/` hỗ trợ query param `buffer_m` (`0` đến `5000` m), tính `nearby_buildings` và `nearby_pois` kèm `distance_m` tới ranh giới vùng ngập bằng PostGIS `Distance(..., zone_geo_3405)`.
    - Bổ sung `geom_geojson` cho `affected_pois` và `buffer_geojson` khi `include_geom=true`; nâng prefix cache key lên `flood_zone_impact:v3:`.
    - Bổ sung 2 unit test (`test_impact_buffer_m_returns_nearby_facilities_with_distance_and_poi_geom`, `test_impact_invalid_buffer_m_returns_400`); toàn bộ `manage.py check` và `manage.py test flood` (25 tests) đã pass trong Docker.
  - **Frontend ([`AffectedAreaPanel.tsx`](frontend/src/components/map/AffectedAreaPanel.tsx), [`FloodZoneDetailModal.tsx`](frontend/src/components/map/FloodZoneDetailModal.tsx), [`MapPage.tsx`](frontend/src/pages/MapPage.tsx), [`MapView.tsx`](frontend/src/components/map/MapView.tsx), [`floodService.ts`](frontend/src/services/floodService.ts), [`gis.ts`](frontend/src/types/gis.ts), [`index.css`](frontend/src/index.css))**:
    - Gắn nút **"Khu vực bị ảnh hưởng"** lên header của `FloodZoneDetailModal.tsx` và gỡ bỏ khối `.flood-impact-map-controls` / chế độ `isMinimized` khỏi modal.
    - Khi bấm **"Khu vực bị ảnh hưởng"**, modal chi tiết ẩn đi và mở `AffectedAreaPanel` ở bên phải bản đồ với ô input khoảng lân cận (m, có validate lỗi nhập âm/sai định dạng), các checkbox chọn đối tượng (`Đường ngập`, `Công trình ngập`, `Địa điểm POI`, `Lân cận`), thông báo lớp `Đơn vị hành chính` chưa có dữ liệu nền, và đồng bộ tô nổi bật đối tượng + vòng đệm buffer lên `MapView.tsx`.
    - Chạy `npm --prefix frontend run build` (`tsc --noEmit && vite build`) thành công.

## Lưu ý cho phiên tiếp theo
- Chú ý dữ liệu lớp `Đơn vị hành chính` (`administrative_units`) hiện chưa bật model/API trong `backend/app/basemap/`; nếu kích hoạt về sau cần bổ sung thống kê diện tích/tỷ lệ ngập theo đơn vị hành chính vào `services.py` và `AffectedAreaPanel.tsx`.
- Kiểm tra trực quan trên trình duyệt tại `http://localhost:5173` với một vùng lũ thực tế để xác nhận trải nghiệm responsive và vòng đệm buffer.
