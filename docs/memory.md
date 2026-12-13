# Quyết định kiến trúc & luồng dữ liệu (Memory)

## 2026-12-13: Tái cấu trúc Map Sidebar sang Đợt lũ & Vùng lũ + Luồng tương tác
- **Sidebar (`frontend/src/components/map/LayerControlPanel.tsx`)**:
  - Gỡ bỏ hoàn toàn phần chọn bản đồ nền (tile selector) và danh sách `BASEMAP_LAYERS` cũ.
  - Thay thế bằng danh sách **Đợt lũ (`FloodEvent`)** và **Vùng lũ (`FloodZone`)** trực thuộc (kèm nhóm cho vùng lũ độc lập `flood_event = null`).
  - Các route `administrative-boundaries`, `areas-of-interest`, `floods` trong `backend/app/basemap/urls.py` hiện đang tắt nên `MapPage.tsx` không tự động gọi các lớp basemap cũ nữa.
- **Chọn bản đồ nền (Basemap)**:
  - Sử dụng `LayersControl` (`LayersControl.BaseLayer`) tích hợp sẵn của `react-leaflet` / Leaflet trong `MapView.tsx` thay cho UI chọn tile ở sidebar.
- **Luồng tương tác Đợt lũ & Vùng lũ**:
  - **Click vào 1 Đợt lũ (Sidebar)**: highlight toàn bộ các vùng lũ thuộc đợt lũ đó trên bản đồ.
  - **Click vào 1 Vùng lũ (Sidebar)**: chỉ zoom (`fitBounds`) và focus tới vùng lũ đó trên bản đồ (không tự mở modal).
  - **Click vào 1 Vùng lũ (Bản đồ)**: mở Leaflet Popup tóm tắt có nút **"Xem chi tiết"**; bấm nút này mới mở Modal thông tin chi tiết (`GET /api/v1/flood/zone/<id>/`) và tác động (`GET /api/v1/flood/zone/<id>/impact/`).
- **Chiến lược triển khai**:
  - Thực hiện **Baseline trước** (`T001`–`T010` trong `.harness/tasks.json`), sau đó **cải thiện dần** phần tối ưu `impact` (`?include_geom`, cache, overlay bản đồ, lọc/tìm kiếm/legend ở `T011`–`T014`).
