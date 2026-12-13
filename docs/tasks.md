# Kế hoạch triển khai: Quản lý & Hiển thị Đợt lũ / Vùng lũ trên Bản đồ

## 1. Mục tiêu & Luồng tương tác
- Thay thế toàn bộ nội dung cũ trong `frontend/src/components/map/LayerControlPanel.tsx` bằng danh sách **Đợt lũ (`FloodEvent`)** và **Vùng lũ (`FloodZone`)**.
- **Chọn bản đồ nền (Basemap)**: sử dụng `LayersControl` (`LayersControl.BaseLayer`) có sẵn của Leaflet / `react-leaflet` ngay trên bản đồ (`OpenStreetMap`, `CartoDB Sáng`, `CartoDB Tối`, `Vệ tinh Esri`).
- **Click vào 1 Đợt lũ trên sidebar**: highlight toàn bộ các vùng lũ thuộc đợt lũ đó trên bản đồ (làm mờ các vùng không thuộc đợt đang chọn) và mở danh sách các vùng lũ trực thuộc.
- **Click vào 1 Vùng lũ trên sidebar**: tự động zoom (`fitBounds`) và focus tới vùng lũ đó trên bản đồ (chưa mở Modal).
- **Click vào 1 Vùng lũ trên bản đồ**: hiển thị Leaflet Popup tóm tắt thông tin vùng lũ kèm nút **"Xem chi tiết"**.
- **Click "Xem chi tiết" trong Popup**: mở Modal hiển thị thông tin chi tiết vùng lũ và phần tác động không gian *(phương án tối ưu đối tượng bị tác động sẽ chốt thiết kế ở Mục 3)*.

---

## 2. Danh sách Tasks chi tiết

### Giai đoạn 1: Tinh chỉnh Backend (`backend/app/flood`)
- [ ] **BE-01**: Cập nhật `FloodEventView` trong `backend/app/flood/views.py` để chỉ trả về các đợt lũ có `status=FloodEvent.Status.VISIBLE`, sắp xếp theo `-started_at`, kèm `zone_count` (số vùng lũ hợp lệ `is_cancelled=False`).
- [ ] **BE-02**: Tạo `FloodZoneListGeoSerializer` (`GeoFeatureModelSerializer`) trong `backend/app/flood/serializers.py` trả về GeoJSON `FeatureCollection` gọn cho bản đồ (`id`, `code`, `flood_event`, `boundary_type`, `severity_level`, `max_depth_cm`, `avg_depth_cm`, `area_ha`, `started_at`, `ended_at`, `is_active`, `geom`) và gán cho action `list` trong `FloodZoneView`.
- [ ] **BE-03**: Hỗ trợ query param `?flood_event=<id>` trên `FloodZoneView` (tùy chọn lọc theo đợt lũ) và đảm bảo các endpoint công khai cho map (`list`, `retrieve`, `impact`) nhất quán quyền truy cập.
- [ ] **BE-04**: Tối ưu endpoint `GET /api/v1/flood/zone/<id>/impact/` theo phương án đã chọn (xem Mục 3 bên dưới).
- [ ] **BE-05**: Cập nhật & bổ sung unit tests trong `backend/app/flood/tests.py` cho `FloodEventView` và `FloodZoneView` (`list`, `retrieve`, `impact`).

### Giai đoạn 2: Dọn dẹp & Thiết lập Service/State Frontend
- [ ] **FE-01**: Cập nhật `frontend/src/types/gis.ts` bổ sung types cho `FloodEvent`, `FloodZoneProperties`, `FloodZoneFeature`, `FloodZoneCollection`, `FloodZoneDetail`, `FloodZoneImpact`.
- [ ] **FE-02**: Tạo `frontend/src/services/floodService.ts` cung cấp các hàm gọi API:
  - `fetchFloodEvents(signal?)`
  - `fetchFloodZones(floodEventId?, signal?)`
  - `fetchFloodZoneDetail(zoneId, signal?)`
  - `fetchFloodZoneImpact(zoneId, options?, signal?)`
- [ ] **FE-03**: Dọn dẹp `frontend/src/pages/MapPage.tsx`: bỏ state & logic tự động tải `BASEMAP_LAYERS` cũ (tránh gọi nhầm các route đã bị comment ở backend), thay bằng state quản lý đợt lũ & vùng lũ (`floodEvents`, `floodZones`, `selectedEventId`, `focusedZone`, `detailZoneId`).

### Giai đoạn 3: Sidebar Đợt lũ & Vùng lũ (`LayerControlPanel.tsx`)
- [ ] **FE-04**: Xóa toàn bộ nội dung basemap/tile selector hiện tại trong `frontend/src/components/map/LayerControlPanel.tsx`.
- [ ] **FE-05**: Xây dựng giao diện cây/accordion **Đợt lũ & Vùng lũ**:
  - Hiển thị danh sách đợt lũ (tên, mã, loại sự kiện, thời gian, số lượng vùng lũ), kèm nhóm **"Vùng lũ độc lập"** nếu có `FloodZone` với `flood_event = null`.
  - Hỗ trợ nút tải lại dữ liệu và trạng thái loading / lỗi / rỗng.
  - Click vào **Đợt lũ**: chọn/bỏ chọn để highlight cả đợt lũ đó trên bản đồ, đồng thời mở rộng/thu gọn danh sách vùng lũ bên trong.
  - Click vào **Vùng lũ**: chỉ gọi callback zoom (`fitBounds`) và focus tới vùng lũ đó trên bản đồ.
  - Hiển thị badge mức độ ngập (`LIGHT`, `MODERATE`, `SEVERE`, `EXTREME`) và trạng thái (`Đang ngập` / `Đã rút`) cho từng vùng lũ.

### Giai đoạn 4: Bản đồ Leaflet, Basemap Control & Popup (`MapView.tsx`)
- [ ] **FE-06**: Tích hợp `LayersControl` (`LayersControl.BaseLayer`) của `react-leaflet` vào `frontend/src/components/map/MapView.tsx` để chọn bản đồ nền từ `BASE_TILE_LAYERS` ngay trên góc bản đồ.
- [ ] **FE-07**: Xây dựng layer hiển thị GeoJSON `FloodZone` (tách component riêng hoặc nâng cấp `GeoJsonLayer.tsx`):
  - Style polygon theo mức độ ngập (`severity_level`).
  - Khi đang chọn 1 **Đợt lũ** (`selectedEventId`): highlight toàn bộ vùng lũ thuộc đợt đó (viền đậm, độ mờ cao), làm dịu các vùng lũ khác.
  - Khi đang focus 1 **Vùng lũ**: nhấn mạnh viền vùng đang focus và tự động `fitBounds`.
- [ ] **FE-08**: Gắn tương tác click trực tiếp lên polygon vùng lũ trên bản đồ để mở **Leaflet Popup** tóm tắt (mã vùng, đợt lũ, mức độ, độ sâu max, diện tích, trạng thái) kèm nút **"Xem chi tiết"** kích hoạt `onOpenZoneDetail(zoneId)`.

### Giai đoạn 5: Modal Chi tiết Vùng lũ & Tác động (`FloodZoneDetailModal.tsx`)
- [ ] **FE-09**: Tạo `frontend/src/components/map/FloodZoneDetailModal.tsx` gọi `fetchFloodZoneDetail(zoneId)` hiển thị đầy đủ thông tin vùng lũ (mã, đợt lũ, loại ranh giới, bán kính/tâm nếu `ESTIMATED`, độ sâu max/TB, diện tích ha, thời gian bắt đầu/kết thúc, nguồn dữ liệu, người tạo, ghi chú, hình ảnh).
- [ ] **FE-10**: Tích hợp hiển thị các đối tượng bị tác động trong Modal (và tùy chọn overlay trên bản đồ) theo phương án tối ưu được thống nhất ở Mục 3, sử dụng `AbortController` tránh race condition khi đổi vùng nhanh.
- [ ] **FE-11**: Bổ sung CSS cho sidebar đợt lũ/vùng lũ, popup nút xem chi tiết và modal chi tiết trong `frontend/src/index.css`.

### Giai đoạn 6: Kiểm thử & Xác minh (trong Docker)
- [ ] **QA-01**: Kiểm tra trạng thái container bằng `docker compose ps`.
- [ ] **QA-02**: Chạy `docker compose exec -T <backend> python manage.py check` và `python manage.py test flood`.
- [ ] **QA-03**: Chạy kiểm tra TypeScript & build frontend qua container (`npm run build`).

---

## 3. Đề xuất phương án xử lý hiệu quả "Các đối tượng bị tác động" (`impact`)
Hiện tại `get_flood_zone_spatial_impact` trong `backend/app/flood/services.py` truy vấn PostGIS `Intersection` cho toàn bộ `Roads`, `Buildings`, `Pois`, `PoisA` và trả về hết danh sách + GeoJSON hình học cắt được trong 1 response duy nhất. Nếu vùng lũ rộng (nhiều nghìn công trình/đoạn đường), response sẽ rất nặng và chậm.

Các hướng tối ưu có thể kết hợp:
1. **Tách Tóm tắt (Summary) và Hình học (Geometry) theo nhu cầu (`?include_geom=false|true`)**:
   - Khi vừa mở Modal: gọi `/impact/?include_geom=false` (hoặc `/impact/summary/`) để chỉ lấy số liệu tổng hợp (`summary`) + danh sách nhẹ (chỉ gồm thuộc tính: tên, loại `fclass`, chiều dài/diện tích ngập, **không kèm GeoJSON**) có phân trang/top N (vd Top 20 theo mức độ ngập).
   - Khi người dùng bấm **"Hiển thị đối tượng bị tác động trên bản đồ"** (hoặc chuyển tab bản đồ): mới tải GeoJSON các đối tượng bị ảnh hưởng (hoặc giới hạn theo phân loại ưu tiên).
2. **Nhóm / Ưu tiên hiển thị theo mức độ quan trọng**:
   - Trên Backend hoặc Frontend, nhóm theo `fclass` (ví dụ: Bệnh viện, Trường học, Trạm y tế, Đường quốc lộ/chính, Khu dân cư...) để người dùng nhìn thấy ngay đối tượng trọng yếu thay vì cuộn hàng nghìn dòng `building` vô danh (`name=null`).
3. **Cache kết quả Impact theo `(zone_id, zone.updated_at)`**:
   - Dùng cache (Django cache / Redis hoặc lưu snapshot JSON/bảng phụ khi tạo/sửa vùng lũ) vì dữ liệu nền OSM ít thay đổi; lần xem sau trả về gần như tức thì.
4. **Render có kiểm soát trên Leaflet**:
   - Nếu vẽ lên bản đồ: đường ngập (`LineString`) vẽ nhẹ hơn polygon công trình (`Polygon`); với `affected_buildings` và `affected_pois` số lượng lớn nên bật theo checkbox từng lớp (Đường / Công trình / POI) hoặc dùng `preferCanvas` / marker cluster.
