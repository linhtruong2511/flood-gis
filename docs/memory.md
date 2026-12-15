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
  - Thực hiện **Baseline trước** (`T001`–`T010` trong `.harness/tasks.json`), sau đó **cải thiện dần** phần tối ưu `impact` (`?include_geom`, nhóm/ưu tiên `fclass`, cache `LocMemCache`, overlay bản đồ, lọc/tìm kiếm/legend ở `T011`–`T015`).

## 2026-12-13: Quy ước môi trường & Harness (`.harness/`)
- **Môi trường thực thi**:
  - **Backend** (`backend/`): chạy bắt buộc qua Docker (`docker compose -f backend/docker-compose.yml exec -T api ...`).
  - **Frontend** (`frontend/`) & **Harness** (`.harness/`): được phép chạy trực tiếp trên máy local (`node`, `npm`, `npx`).
- **Cấu hình Harness**:
  - Sử dụng `agent: "agy"` (`mode: "accept-edits"`), `workspace: ".."`, `verify: null`.
  - Cô lập git checkpoint trên nhánh `harness-run` (không chạy checkpoint trực tiếp lên `main`).
  - Các đường dẫn off-limits không tự ý chỉnh sửa: `data/`, `.env`, `backend/.env`, `frontend/.env`, `backend/app/*/migrations/`, `docs/db.sql`.
  - **Kiến trúc Portable + Code-Only + Sensors (2026-12-13)**:
    - Core runner (`.harness/run.js`, `sensors.js`, `snapshot.js`, `agy-cli.js`, `claude-cli.js`, `system.md`) hoàn toàn độc lập với dự án; toàn bộ luật dự án (`offLimits`, `snapshot.ignore`, `sensors`, `buildPrompt`) nằm trong `.harness/config.js` và `.harness/tasks.json`.
    - Agent chạy ở chế độ `codeOnly: true` (chỉ đọc/tạo/sửa mã nguồn, không chạy lệnh terminal); sau khi agent trả JSON `done`, `.harness/sensors.js` tự động chạy các sensor độc lập (`off-limits`, `diff-sanity`, `docker-api-up`, `backend-check`, `backend-test`, `frontend-build`). Nếu sensor lỗi, harness tự đẩy `feedback` qua `buildRetryPrompt` cho agent sửa lại (`--resume`) cho đến khi pass mới commit `done`.
    - Giao diện theo dõi & điều khiển local (`.harness/ui.js` + `.harness/ui/index.html`, chạy qua `npm --prefix .harness run ui` tại `http://127.0.0.1:4310`) đọc trực tiếp `config.js`, `tasks.json`, `task_runs.json`, `logs/*.jsonl` (hỗ trợ cả chế độ chạy từ UI lẫn theo dõi realtime tiến trình `run.js` chạy ở terminal ngoài).

## 2026-12-14: Loại trừ cầu và cảnh báo đường trên cao (`layer > 0`) trong Impact API
- **Quy tắc lọc & cảnh báo đường bộ (`backend/app/flood/services.py`)**:
  - Do phép giao cắt PostGIS `geom__intersects` tính trên mặt phẳng 2D dễ bắt nhầm các cây cầu vượt sông (như Cầu Nhật Tân khi bãi bồi sông Hồng ngập), `_get_affected_roads` mặc định loại trừ các đoạn có `bridge="T"`.
  - Các đoạn còn lại (`bridge != "T"`) nhưng có `layer > 0` (đường trên cao không gắn cờ cầu, đường dẫn, hoặc OSM gắn `layer > 0`) vẫn được giữ trong `affected_roads` nhưng gắn thêm `layer` và `is_elevated_warning=True`, đồng thời đếm tổng vào `summary.elevated_warning_roads` để Frontend (`FloodZoneDetailModal.tsx`) hiển thị banner và badge cảnh báo kiểm tra thực tế.
  - Prefix cache key của `get_flood_zone_spatial_impact` được nâng lên `flood_zone_impact:v3:` (hỗ trợ `buffer_m`).

## 2026-12-14: Tách tính năng UC005 (Xác định khu vực bị ảnh hưởng) ra panel cạnh bản đồ
- **Luồng tương tác UC004 → UC005**:
  - `FloodZoneDetailModal.tsx` (UC004) chỉ giữ thông tin chi tiết vùng lũ và bảng thống kê/danh sách tác động; gắn nút **"Khu vực bị ảnh hưởng"** lên header modal.
  - Khi bấm **"Khu vực bị ảnh hưởng"**, `MapPage.tsx` chuyển `zoneWorkflowMode` sang `'affected'` để ẩn modal chi tiết (giữ nguyên `zoneId`) và mở `AffectedAreaPanel.tsx` bên phải `.map-layout` cạnh `MapView`.
  - Khi `AffectedAreaPanel` active, `MapPage.tsx` truyền `isolatedZoneId` sang `MapView.tsx` để ẩn các vùng lũ khác và chỉ hiển thị vùng lũ đang phân tích.
  - `AffectedAreaPanel.tsx` đảm nhiệm toàn bộ điều khiển lớp overlay bản đồ (`Đường ngập`, `Công trình ngập`, `Địa điểm POI`, `Lân cận`), ô nhập khoảng lân cận `buffer_m` (m, tối đa 5000 m), và cho phép click từng dòng đối tượng (từng feature đơn lẻ) để phóng to/căn khung bản đồ (`fitBounds` / `setView` cho `Point`) vào đúng feature đó.
- **Tách tiện ích parse query params (`backend/app/core/utils.py`)**:
  - Các hàm parse/validate query parameter (`parse_bool_query_param`, `parse_non_negative_int_param`, `parse_non_negative_float_param`) được đặt tập trung trong `backend/app/core/utils.py` thay vì viết trực tiếp trong `views.py`.
- **Mở rộng API `/api/v1/flood/zone/<id>/impact/`**:
  - Hỗ trợ query param tùy chọn `buffer_m` (`>= 0`, `<= 5000`), tính `nearby_buildings` và `nearby_pois` bằng PostGIS `Distance(..., zone_geo_3405)` (loại trừ đối tượng đã giao cắt vùng ngập), đồng thời trả thêm `geom_geojson` cho `affected_pois` và `buffer_geojson` khi `include_geom=true`.

## 2026-12-14: Tích hợp Đơn vị hành chính (`administrative_boundary`) vào Impact API & Map Overlay
- **Nguồn dữ liệu đơn vị hành chính**:
  - Sử dụng bảng `administrative_boundary` (64 đơn vị xã/phường, SRID 4326, cột tiếng Anh) thông qua model `basemap.AdministrativeBoundary` (`managed = False`) cho tính năng Chi tiết vùng ngập (UC004) và Khu vực bị ảnh hưởng (UC005).
  - Không dùng cột chuỗi `area` để tính diện tích/tỷ lệ ngập; toàn bộ diện tích đơn vị hành chính (`commune_area_ha`), diện tích bị ngập (`flooded_area_ha`, `flooded_area_m2`) và tỷ lệ ngập (`flooded_ratio_pct`) được tính trực tiếp bằng PostGIS trên hệ tọa độ phẳng `EPSG:3405`.
- **Chiến lược truy vấn & hiển thị hình học (`include_geom=true`)**:
  - Tính toán được gom vào `get_flood_zone_spatial_impact` (`backend/app/flood/services.py`) thay vì `FloodZoneDetailSerializer` để giữ tốc độ phản hồi nhanh cho `GET /api/v1/flood/zone/<id>/`; prefix cache key nâng lên `flood_zone_impact:v4:`.
  - Khi `include_geom=true`, backend trả cả `flooded_part_geojson` (`ST_Intersection`) và `unflooded_part_geojson` (`ST_Difference`) để Leaflet (`MapView.tsx`) vẽ tách biệt: phần diện tích bị ngập tô nổi bật kèm nhãn diện tích/tỷ lệ cố định (`admin-flooded-label`), còn phần ranh giới không ngập tô mờ hơn bên dưới.

## 2026-12-14: Quy ước tổ chức `frontend/src/config/` và `frontend/src/utils/`
- **Ranh giới trách nhiệm**:
  - `frontend/src/config/`: chứa các hằng số tĩnh, cấu hình bản đồ, bảng nhãn/màu domain (`layers.ts`, `flood.ts`, `mapStyles.ts`, `validation.ts`). Không dùng thư mục `frontend/src/core/`.
  - `frontend/src/utils/`: chứa các hàm tiện ích dùng chung (`format.ts`, `flood.ts`, `error.ts`, `leaflet.ts`); `utils` có thể import constants từ `config/` theo chiều phụ thuộc một chiều (`pages/components -> utils -> config`).
  - Các component không còn export chéo hằng số/style domain (đã tách `FLOOD_SEVERITY_STYLES`, `getFloodZoneStyle`, `FloodEventLookup` khỏi `FloodZonesLayer.tsx`).

## 2026-12-14: Triển khai UC006 (Tra cứu vùng ngập đa tiêu chí) & Tái cấu trúc Danh sách / Bottom Panel
- **Backend (`backend/app/flood/search.py`, `views.py`, `serializers.py`, `urls.py`)**:
  - `FloodEventView` bổ sung annotate `total_area_ha` (tổng diện tích các vùng lũ chưa hủy) phục vụ sắp xếp đợt lũ theo diện tích ảnh hưởng lớn nhất.
  - Bổ sung `POST /api/v1/flood/zone/search/` (`AllowAny`): lọc đa tiêu chí kết hợp (`q`, `flood_event_ids`, `include_standalone`, `severities`, `status`, `date_from`/`date_to` theo giao thoa thời gian, `depth_min`/`depth_max`, `admin_unit_ids`/`commune_codes`) và lọc không gian (`POLYGON` kiểm tra khép kín + `GEOSGeometry.valid`, `POINT_RADIUS` buffer `EPSG:3405` mặc định 500 m, tối đa 5000 m); dùng một truy vấn PostGIS `ST_Intersects` + `ST_Relate(..., '2********')` gắn danh sách `communes`, tổng hợp `events_summary` và `admin_units_summary`, trả `matched_geojson`, `search_area_geojson` và kết quả phân trang.
  - Bổ sung `GET /api/v1/basemap/admin-units/` (`AllowAny` trong `basemap/views.py`) cung cấp danh mục 64 đơn vị hành chính từ `basemap.AdministrativeBoundary`.
- **Frontend (`LayerControlPanel.tsx`, `SearchResultsBottomPanel.tsx`, `MapPage.tsx`, `MapView.tsx`)**:
  - **Sidebar 2 tab (`Danh sách` | `Tra cứu`)**:
    - Tab `Danh sách` không còn render cây vùng lũ trong sidebar; chỉ liệt kê đợt lũ kèm tổng diện tích và sắp xếp (`Mới nhất` / `Diện tích lớn nhất`). Mặc định khi mới mở bản đồ không active đợt nào; khi click một đợt lũ mới hiển thị vùng ngập của đợt đó lên bản đồ và mở Bottom Panel.
    - Tab `Tra cứu` (UC006) cung cấp chip **Quick Search** (điền trực tiếp giá trị vào các input, chờ người dùng bấm **Tra cứu**), đầy đủ bộ lọc đa tiêu chí và công cụ vẽ đa giác / chọn điểm (hoặc GPS) + bán kính bằng Leaflet thuần.
  - **Bottom Panel (`SearchResultsBottomPanel.tsx`)**: Đặt trong `.map-stage-column` (flex-column) để đẩy `MapView` lên trên kèm `layoutSignal` gọi `map.invalidateSize()`; luôn hiển thị 3 tab (`Vùng lũ`, `Đợt lũ`, `Đơn vị hành chính`), có sắp xếp, phân trang, nút `"Xuất dữ liệu"` (hiển thị thông báo chưa triển khai cho UC007), và sự kiện click từng dòng để highlight + `fitBounds` trên bản đồ. Tự động thu gọn khi chuyển sang panel UC005 (`AffectedAreaPanel.tsx`).


## 2026-12-14: Kiến trúc UC007 (Xuất dữ liệu tra cứu & chi tiết vùng ngập)
- **Backend (`backend/app/flood/export.py`, `views.py`, `search.py`)**:
  - Bổ sung 2 endpoint `POST /api/v1/flood/zone/export/` và `POST /api/v1/flood/zone/<id>/export/` yêu cầu `IsAuthenticated` (khác với `search`/`retrieve`/`impact` đang mở `AllowAny`).
  - Dùng `ogr2ogr` (GDAL 3.10.3 có sẵn trong container `flood_api`) + thư viện chuẩn Python (`csv` với `utf-8-sig` BOM, `zipfile`, `xml.etree.ElementTree`) để không cần thêm gói phụ thuộc mới.
  - Quy ước xử lý Shapefile & dữ liệu đa lớp:
    - Tách hình học hỗn hợp (`GeometryCollection`) về đúng họ `Polygon`/`LineString`/`Point` và ánh xạ tên trường `<= 10` ký tự riêng cho Shapefile (kèm `-lco ENCODING=UTF-8` và `.cpg`).
    - Khi xuất toàn bộ chi tiết vùng ngập (`scope="all"`), Shapefile đóng gói nhiều layer `.shp` độc lập trong cùng một `.zip` (`flood_zone`, `affected_admin_units`, `affected_roads`, `affected_buildings`, `affected_pois_points`, `affected_pois_polygons`, cùng `nearby_*` nếu `buffer_m > 0`), KML gộp nhiều `<Folder>`, còn CSV xuất bảng tổng hợp hợp nhất.
  - Quy ước bảng thống kê (Luồng 1b UC007): các mục `target="events"`, `target="admin_units"` (từ `SearchResultsBottomPanel`) và `scope="summary_by_fclass"` (từ chi tiết vùng ngập) chỉ cho phép xuất `CSV`.
- **Frontend (`ExportDataModal.tsx`, `useZoneDetailExport.ts`, `utils/export.ts`, `MapPage.tsx`)**:
  - Lưu snapshot bộ lọc & ngữ cảnh (`PendingExportSnapshot`) vào `sessionStorage` trước khi xuất / khi chưa đăng nhập để phục vụ luồng 1a (chuyển `/login` rồi khôi phục bộ lọc và mở lại modal xuất khi đăng nhập xong).

## 2026-12-14: Quy ước vai trò Django, Ẩn đợt ngập & `audit_logs` (UC009–UC012)
- **Ánh xạ vai trò (`backend/app/core/permissions.py`)**:
  - Kết hợp đồng thời cờ chuẩn của Django (`is_superuser`, `is_staff`) với `User.role`: `is_superuser=True` hoặc `role='ADMIN'` tương đương `ADMIN` (Quản lý); `is_staff=True` hoặc `role='OFFICER'` tương đương `OFFICER` (Cán bộ); còn lại là `CITIZEN` (Người dân).
  - `POST /api/v1/users/login` trả thêm `user` (bao gồm `role` đã quy đổi) và `GET /api/v1/users/me` cung cấp thông tin user cho Frontend (`AuthContext.isAdmin`).
- **Quy tắc ẩn đợt ngập (`FloodEvent.Status.HIDDEN`)**:
  - Khi đợt ngập bị ẩn (`HIDDEN`), chỉ `ADMIN` xem được đợt ngập qua `?include_hidden=true` và xem/tìm kiếm được các vùng ngập thuộc đợt đó; các vai trò khác (`OFFICER`, `CITIZEN`, khách chưa đăng nhập) không tìm kiếm hay xem được vùng ngập thuộc đợt đã ẩn (`FloodZoneView`, `search.py`, `export.py`).
- **Mã đợt ngập & Thời gian (`BR-01`)**:
  - `FloodEvent.code` được tự động sinh duy nhất (`<TYPE>-<YYYYMMDD>-<SEQ>`) nếu không truyền từ client.
  - Cả `started_at` và `ended_at` (nếu có) đều không được ở tương lai; `ended_at` phải lớn hơn `started_at`.
  - Khi sửa thời gian đợt ngập làm vùng ngập chưa hủy (`is_cancelled=False`) nằm ngoài khoảng mới, API trả HTTP `409` (`ZONES_OUT_OF_EVENT_RANGE`) kèm danh sách vùng lệch để người dùng chọn quay lại sửa hoặc xác nhận `confirm_out_of_range=true`.
- **Bảng nhật ký `audit_logs` (`FR-11`)**:
  - Model `flood.AuditLog` (`db_table='audit_logs'`, migration `flood/migrations/0003_auditlog.py`) ghi lại `CREATE`, `UPDATE`, `HIDE`, `UNHIDE`, `DELETE` kèm `old_values`, `new_values` trong cùng transaction.
  - Endpoint `GET /api/v1/flood/audit-logs/` (phân trang, lọc `entity_type`, `action`, `q`, `date_from`, `date_to`) và `GET /api/v1/flood/audit-logs/export/` (xuất CSV `utf-8-sig`) đều giới hạn quyền `IsAdminRole`.
- **Tách Layout Quản trị (`frontend/src/components/admin/AdminLayout.tsx`)**:
  - Các trang dành riêng cho Admin (`/flood-events`, `/audit-logs`, `/admin-users`) sử dụng `AdminLayout` (topbar quản trị + sidebar điều hướng riêng), không dùng chung `Navbar` của giao diện bản đồ người dùng thường.

## 2026-12-14: Kiến trúc Quản lý vùng ngập (FR-02), Phân quyền đơn vị (BR-09) & Thông báo lấn đơn vị (BR-10)
- **Phân quyền đơn vị hành chính (`users.UserAdministrativeUnit` -> `user_administrative_units`)**:
  - Do dữ liệu nền hành chính thực tế dùng bảng `administrative_boundary` (`basemap.AdministrativeBoundary`, `managed = False`) thay cho bảng `administrative_units`, phân quyền đơn vị lưu trực tiếp `scope_level` (`PROVINCE` theo `province_code`, hoặc `COMMUNE` theo `commune_gid` tham chiếu `AdministrativeBoundary.gid`).
  - `ADMIN` có toàn quyền trên mọi đơn vị thuộc khu vực quản lý; `OFFICER` bắt buộc phải có ít nhất một phần vùng ngập giao với các xã được giao (trực tiếp hoặc qua tỉnh) khi tạo, sửa hoặc hủy vùng ngập.
- **Chuẩn hóa ranh giới & Upload ảnh (`backend/app/flood/zone_management.py`)**:
  - Ranh giới `ESTIMATED` giới hạn bán kính tối đa `1000 m` (tạo buffer tròn trên `EPSG:3405`, `quad_segs=32`). Cả `SURVEYED` và `ESTIMATED` đều được cắt phần vượt ngoài hợp của `AdministrativeBoundary` trên `EPSG:3405` và yêu cầu diện tích tối thiểu `100 m²` (`0.0100 ha`).
  - Ảnh hiện trường được upload lên `MEDIA_ROOT/flood_zones/photos/` qua `POST /api/v1/flood/zone/upload-photo/` với kiểm tra phần mở rộng, giới hạn 5 MB và magic bytes đầu file (không cần `Pillow`).
  - Quy trình lưu/sửa dùng cơ chế xác nhận 2 bước `HTTP 409` cho `ZONE_OUT_OF_EVENT_RANGE` (BR-01) và `DUPLICATE_FLOOD_ZONE` (trùng `>= 50%` diện tích giao thời gian theo BR-07, cho phép chọn lưu vùng mới hoặc cập nhật thẳng vào một vùng cũ).
  - Hủy vùng ngập thực hiện hủy mềm qua `POST /api/v1/flood/zone/<id>/cancel/` (chặn `DELETE` vật lý với `405`), chỉ `ADMIN` được khôi phục qua `POST /api/v1/flood/zone/<id>/restore/`. Mọi thao tác ghi `AuditLog` kèm GeoJSON ranh giới cũ/mới; `FloodZone.updated_at` tự động vô hiệu hóa cache `get_flood_zone_spatial_impact`.
  - Thông báo `FloodNotification` (`notifications`) được ghi nguyên tử khi `OFFICER` tạo vùng mới lấn sang xã ngoài phạm vi hoặc sửa ranh giới làm lấn sang thêm xã mới.

## 2026-12-14: Quản lý tài khoản Admin hợp nhất (`backend/app/users/` & `/admin-users`)
- **Đồng bộ vai trò & bảo vệ tài khoản (`users/services.py`, `users/views.py`)**:
  - Khi Admin tạo hoặc đổi vai trò user qua `UserViewSet`, `apply_role_flags` đồng bộ đồng thời `role`, `is_staff`, `is_superuser` để khớp với `get_effective_role`. Nếu hạ vai trò khỏi `OFFICER`, các bản ghi `UserAdministrativeUnit` cũ của user đó được xóa sạch.
  - Chặn xóa cứng (`DELETE` trả `405`, chỉ cho phép `lock`/`unlock`), chặn Admin tự khóa hoặc tự hạ quyền chính mình, và xóa ngay DRF `Token` khi khóa tài khoản hoặc đặt lại mật khẩu. Toàn bộ thao tác ghi `AuditLog` (`CREATE`, `UPDATE`, `LOCK`, `UNLOCK`).
- **Giao diện hợp nhất**: Trang `/admin-users` ([`AdminUsersPage.tsx`](../frontend/src/pages/AdminUsersPage.tsx)) gộp chung Quản lý người dùng và Phân quyền đơn vị hành chính trên cùng một bảng.

## 2026-12-15: Tổ chức `backend/app/flood/services/` thành package & chuẩn hóa `core/utils.py`
- **Package `backend/app/flood/services/`**:
  - Chuyển `flood/services.py` và `flood/zone_management.py` thành package `flood/services/` gồm 4 module theo domain: `zone_impact_service.py` (tính toán tác động không gian PostGIS + cache `flood_zone_impact:v4:`), `zone_service.py` (CRUD, cắt ranh giới, upload ảnh, hủy/khôi phục, `manage_list`), `event_service.py` (CRUD, ẩn/hiện, kiểm tra BR-01 `find_out_of_range_zones`), và `notification_service.py` (danh sách & đánh dấu đã đọc thông báo).
  - Re-export public API qua `flood/services/__init__.py` để giữ đường dẫn import `flood.services` thống nhất cho `views.py`, `search.py`, `export.py`.
  - `flood/views.py` chỉ xử lý HTTP request/response, phân quyền, serializer và ánh xạ ngoại lệ nghiệp vụ (`ZoneWorkflowConflict`, `EventWorkflowConflict`) sang HTTP `409`; phần `audit` tiếp tục dùng `flood/audit.py` (`list_audit_logs`, `filter_audit_logs_queryset`, `export_audit_logs_csv`).
- **Tiện ích dùng chung (`backend/app/core/utils.py`)**:
  - Tập trung `parse_bool_flag`, `parse_optional_int` (hỗ trợ `required`, `max_value`, `allow_integer_float`), `parse_optional_float`, `parse_iso_datetime`, `parse_pagination_params`, `paginate_items` (dùng `Paginator.count`) và `generate_unique_dated_code` để tránh viết trùng lặp giữa các app/service.

## 2026-12-15: Siết quyền sửa/hủy vùng ngập theo người tạo (`created_by`)
- **Quy tắc phân quyền sửa/hủy (`backend/app/flood/services/zone_service.py`)**:
  - Áp dụng kiểm tra tập trung trong `_get_zone_manage_denial_reason` / `can_user_edit_zone` / `_ensure_user_can_manage_zone`: chỉ người tạo vùng ngập (`zone.created_by_id == user.id`) mới được phép **chỉnh sửa (`PUT`/`PATCH`)** hoặc **hủy mềm (`POST /cancel/`)** vùng ngập đó, áp dụng cho **cả `ADMIN` và `OFFICER`**.
  - `OFFICER` đồng thời vẫn phải có ít nhất một phần vùng ngập giao với `allowed_gids` theo BR-09 khi tạo, sửa và hủy; thao tác khôi phục vùng đã hủy (`restore_flood_zone`) giữ nguyên quyền `ADMIN` theo BR-08.
- **Đồng bộ API & UI**:
  - `_find_duplicate_zones` dùng `can_user_edit_zone` để gán `can_update`; `FloodZoneDetailSerializer` và `list_managed_flood_zones` trả thêm cờ `can_edit` (với `context={"request": request}` được truyền đầy đủ từ `FloodZoneView`).
  - Frontend (`FloodZonesManagePage.tsx`, `FloodZoneDetailModal.tsx`, `MapPage.tsx`, `FloodZoneEditorDrawer.tsx`) dựa vào `can_edit` / `created_by` để ẩn hoặc chặn nút Sửa/Hủy đối với vùng không do người dùng hiện tại tạo.

## 2026-12-15: Kiến trúc Thống kê, Báo cáo thiệt hại (UC008, FR-07, BR-11)
- **Model & Migration (`flood.FinalizedReport` -> `finalized_reports`, `0005_finalizedreport.py`)**:
  - Lưu trữ bất biến các phiên bản báo cáo đã chốt (`BY_ADMIN_UNIT`, `BY_FLOOD_EVENT`, `REPEATED_FLOOD`, `MONTHLY_TREND`) kèm `parameters`, `parameters_hash` (SHA-256 canonical JSON), `version_number` (`1, 2, 3...`), `result_snapshot` và `finalized_by`/`finalized_at`.
  - Khi chốt (`POST /api/v1/flood/reports/finalize/`), tính toán lại trong `transaction.atomic()` (khóa `pg_advisory_xact_lock` + `select_for_update`), lưu phiên bản mới và ghi `AuditLog` (`FINALIZED_REPORT` / `FINALIZE`). Không cho phép sửa/xóa phiên bản đã chốt; xem lại (`GET /finalized/<id>/`) và xuất CSV (`POST /finalized/<id>/export/`) đọc trực tiếp từ `result_snapshot`.
- **Quy tắc dữ liệu & Phân quyền báo cáo (`backend/app/flood/services/report_service.py`)**:
  - Chỉ tính các vùng ngập chưa hủy (`is_cancelled=False`) và thuộc đợt ngập `VISIBLE` (hoặc vùng độc lập `flood_event IS NULL`), không tính đợt `HIDDEN` kể cả với `ADMIN` để giữ đồng nhất `parameters_hash`.
  - Áp dụng `BR-05`: gộp vùng (`ST_UnaryUnion` trên `EPSG:3405`) trước khi đo diện tích, độ dài đường (loại trừ `bridge='T'`) và đếm công trình; phần chồng nhau không cộng hai lần. Với `REPEATED_FLOOD`, gộp theo từng `flood_event_id` trước rồi phân rã đa giác (`ST_Boundary` + `ST_Polygonize` + `ST_PointOnSurface`) để lấy diện tích ngập từ `N` đợt trở lên.
  - `OFFICER` chỉ được lập báo cáo ở cấp `COMMUNE` (Xã/Phường) trong phạm vi `get_user_allowed_commune_gids` (chặn `admin_level="PROVINCE"` bằng `403` và chỉ hiện bộ lọc `Tỉnh / Thành phố` trên UI khi phạm vi được giao có từ 2 tỉnh trở lên), đồng thời chỉ xem phiên bản đã chốt cấp `COMMUNE` thuộc phạm vi (hoặc do chính mình chốt); `ADMIN` xem và lập ở cả cấp `COMMUNE` và `PROVINCE` trên toàn bộ đơn vị.
- **Giao diện & Xuất dữ liệu (`ReportsPage.tsx`, `MonthlyFloodChart.tsx`, `export.py`)**:
  - Tuyến `/reports` dùng `AdminLayout` cho `ADMIN` và `Navbar` cho `OFFICER` (tương tự `/flood-zones`), gồm 2 tab `"Lập báo cáo"` và `"Phiên bản đã chốt"`.
  - Biểu đồ `MONTHLY_TREND` vẽ bằng SVG thuần không thêm thư viện ngoài; xuất bảng thống kê dùng CSV UTF-8 BOM qua `ExportDataModal` (UC007).

## 2026-12-15: Hiển thị phạm vi phân công trên bản đồ & kiểm tra hình học thời gian thực cho Cán bộ
- **API ranh giới phân công (`GET /api/v1/basemap/admin-units/`)**:
  - `AdminUnitListView` (`backend/app/basemap/views.py`) hỗ trợ thêm `assigned_only=true` (lọc theo `get_user_allowed_commune_gids(request.user)`) và `ids=...` để frontend tải đúng GeoJSON ranh giới đơn vị phụ trách của `OFFICER` mà không phải tải toàn bộ 64 đơn vị.
- **UX bản đồ & Giữ nguyên BR-09 / BR-10 (`MapView.tsx`, `MapPage.tsx`, `FloodZoneEditorDrawer.tsx`, `utils/geometry.ts`)**:
  - Khi `OFFICER` đăng nhập, bản đồ tự động căn khung và vẽ đường viền nét đứt ranh giới đơn vị phụ trách kèm nút **"Về phạm vi"** trên `.map-scope-pill`; khi mở trình biên tập vùng ngập, bật lớp mặt nạ làm mờ vùng ngoài (`fillRule: 'evenodd'`).
  - `FloodZoneEditorDrawer` kiểm tra hình học đang vẽ (`SURVEYED` và `ESTIMATED`) theo thời gian thực: chặn lưu khi nằm hoàn toàn ngoài phạm vi (`OUTSIDE`) hoặc chưa gán đơn vị (`NO_ASSIGNMENTS`), và chỉ cảnh báo vàng khi lấn sang phường bên cạnh (`ENCROACHING`) để vẫn bảo toàn luồng thông báo lấn đơn vị theo BR-10.

## 2026-12-15: Quản lý dữ liệu nền cho Quản trị viên (`/admin-basemaps` & `backend/app/basemap/`)
- **Quản lý 6 bộ dữ liệu nền chuẩn (`basemap.BaseLayerDataset`, `basemap.BaseLayerImportLog`, migration `0004`)**:
  - Theo dõi metadata (`data_source`, `feature_count`, `bbox`, `updated_by`, `updated_at`) và lịch sử nạp cho 6 bảng nền thực tế (`administrative_boundary`, `roads`, `buildings`, `poins`, `poins_a`, `water`) thông qua package `backend/app/basemap/services/` (`registry.py`, `dataset_service.py`, `import_service.py`).
  - Hỗ trợ 5 endpoint chỉ dành cho `ADMIN` (`IsAdminRole`): `GET /api/v1/basemap/datasets/`, `GET /api/v1/basemap/datasets/<layer_key>/`, `GET /api/v1/basemap/datasets/<layer_key>/features/` (lọc theo viewport `bbox`, đơn giản hóa hình học theo `zoom` và giới hạn số lượng trả về), `POST /api/v1/basemap/datasets/<layer_key>/inspect/`, `POST /api/v1/basemap/datasets/<layer_key>/import/`.
- **Quy trình nạp file đa định dạng & bảo toàn lịch sử hành chính**:
  - Tự động nhận diện nội dung tệp đầu vào: Shapefile (`.zip`, bộ nhiều tệp `.shp/.shx/.dbf/.prj/.cpg`, hoặc `.shp` đơn lẻ với `SHAPE_RESTORE_SHX=YES`), `KML`, `GeoJSON`, `CSV` (tọa độ `lat`/`lon` chỉ cho phép với lớp điểm `pois`; các lớp đường/đa giác yêu cầu cột `wkt` hoặc `geojson`).
  - Dùng `ogrinfo -json` kiểm tra schema/CRS/mẫu dòng và `ogr2ogr -f GeoJSONSeq -t_srs EPSG:4326 -dim XY -makevalid` kết hợp `psycopg` `COPY` vào `TEMP TABLE` trong `transaction.atomic()` cho cả hai chế độ `REPLACE` và `APPEND`.
  - Khi `REPLACE` bảng `administrative_boundary`, không reset sequence `administrative_boundary_gid_seq` và giữ nguyên `gid` cho các `commune_code` khớp duy nhất, đồng thời không chỉnh sửa hay xóa dữ liệu lịch sử (`flood_zones`, `user_administrative_units`, `notifications`, `finalized_reports`, `audit_logs`).
  - Sau mỗi lần nạp thành công, ghi `AuditLog` (`entity_type='BASE_LAYER'`) và gọi `bump_basemap_cache_version()` (`zone_impact_service.py`) để vô hiệu hóa ngay cache tác động vùng ngập (`flood_zone_impact:v4:bm=<ver>:...`).
- **Giao diện Quản lý dữ liệu nền (`BasemapManagePage.tsx`)**:
  - Bảng danh sách bộ dữ liệu; Modal Chi tiết (`BasemapDatasetDetailModal.tsx`) không nhúng bản đồ mà hiển thị cấu trúc cột, phân bố danh mục, lịch sử nạp và nút **"Mở bản đồ dữ liệu"**; Modal Bản đồ (`BasemapDatasetMapModal.tsx`) tải đối tượng động theo khung nhìn (`bbox` + `zoom`) hiện tại; Modal Nạp dữ liệu (`BasemapImportModal.tsx`) cho chọn dataset đích, chế độ `REPLACE`/`APPEND`, ánh xạ cột và xem trước mẫu.

## 2026-12-15: Kiến trúc Soạn thảo văn bản hành chính, Nhúng bản đồ 300 DPI, In & Xuất Word từ Báo cáo đã chốt
- **Nguyên tắc bất biến số liệu (`BR-11`) & Tách 2 lớp lưu trữ (`0006_reportdocumentprofile_finalizedreportdocument.py`)**:
  - Việc chỉnh sửa trên web chỉ giới hạn ở thông tin hành chính và văn bản diễn giải/nhận xét/kiến nghị (`FinalizedReportDocument`, duy nhất theo `(finalized_report, author)`); toàn bộ bảng số liệu và KPI trong xem trước, bản in và `.docx` đều lấy nguyên bản từ `FinalizedReport.result_snapshot`.
  - Tách thông tin cố định của đơn vị/người ký (`ReportDocumentProfile`, 1-1 theo `User`) khỏi nội dung đặc thù từng văn bản (`doc_number`, `issued_date`, `subject`, `summary_comment`, `recommendations`) để tránh xuất nhầm số hiệu/nhận xét kỳ cũ; hỗ trợ kế thừa chủ động từ `previous_draft` và tự sinh gợi ý nhận xét từ `result_snapshot`.
- **Dựng ảnh bản đồ chuyên đề chuẩn nhà nước (`backend/app/flood/services/report_map_service.py`)**:
  - Thay vì chụp tile OSM/Esri phía trình duyệt (rủi ro CORS, độ phân giải thấp, thiếu chuẩn hành chính), backend dùng `matplotlib` + `GEOSGeometry` vẽ trực tiếp từ PostGIS trên hệ chiếu phẳng Việt Nam `EPSG:3405` ở độ phân giải 300 DPI (cài `fonts-liberation` trong container `api` để hỗ trợ serif tiếng Việt).
  - Bản đồ có đầy đủ: tiêu đề, khung nét đôi, lưới tọa độ kinh-vĩ tuyến `WGS 84`, mũi tên hướng Bắc (`B`), thanh tỷ lệ + tỷ lệ số `1 : N` tính theo kích thước thực tế trên giấy A4, chú giải (`Legend`) đồng bộ `FLOOD_SEVERITY_STYLES`, nguồn & mã chốt; đồng thời đối chiếu số vùng ngập hiện tại với `result_snapshot` để trả `data_drift_warning` khi dữ liệu thay đổi sau thời điểm chốt.
- **Xuất Word NĐ 30/2020/NĐ-CP & In trực tiếp (`report_word_service.py`, `AdministrativeReportPreview.tsx`, `reportPrint.ts`)**:
  - Backend sinh `.docx` bằng `python-docx` chuẩn Nghị định 30/2020/NĐ-CP (A4, lề `20/20/30/15 mm`, `Times New Roman`, ẩn số trang trang 1, bảng DXA không viền, lặp tiêu đề bảng `w:tblHeader`, chống ngắt dòng `w:cantSplit`, hỗ trợ xoay ngang bảng rộng `landscape_table`, nhúng biểu đồ PNG của `MONTHLY_TREND` chuyển từ SVG Canvas phía frontend).
  - Chức năng **In (Print)** dựng tài liệu HTML/CSS độc lập trong `iframe` ẩn từ bản xem trước `AdministrativeReportPreview` chuẩn A4 (không cài thêm LibreOffice vào Docker), bảo đảm đồng nhất giữa Xem trước, Bản in và Word.



## 2026-12-15: Lưu phiên bản ranh giới vùng ngập (`FloodZoneVersion`) & Báo cáo Đỉnh lũ / Hiện tại
- **Tách bảng lịch sử `flood_zone_versions` (`flood/migrations/0007_floodzoneversion.py`)**:
  - Giữ nguyên bảng `flood_zones` làm trạng thái hiện hành mới nhất để toàn bộ luồng tìm kiếm (`search.py`), đánh giá tác động (`zone_impact_service.py`) và bảng chính của 4 loại báo cáo (`report_service.py`) tiếp tục vận hành nhất quán.
  - Không backfill dữ liệu cũ từ `audit_logs`; các vùng ngập chưa chỉnh sửa theo phiên bản có `version_count = 0`.
- **2 chế độ cập nhật vùng ngập (`save_or_update_flood_zone`)**:
  - `save_mode="NORMAL"`: Cập nhật trực tiếp trên `flood_zones`, không ghi vào `flood_zone_versions`.
  - `save_mode="VERSION"`: Chỉ tạo phiên bản khi người dùng bấm lưu ở chế độ này. Ở lần lưu phiên bản đầu tiên (khi `FloodZoneVersion` còn trống), hệ thống tự động chụp trạng thái trước khi sửa làm `v1` (`is_baseline=True`) và lưu trạng thái mới làm `v2` (kèm `recorded_at`, `change_note`); các lần sau tăng `v3, v4...`. Nếu sau đó chỉnh sửa ở chế độ `NORMAL`, API `GET /api/v1/flood/zone/<id>/history/` vẫn giữ các mốc `v1..vn` và bổ sung mục live `"Hiện tại (chỉnh sửa thông thường)"`.
  - Quyền chỉnh sửa vẫn siết chặt theo `created_by` (kèm phạm vi đơn vị hành chính nếu là `OFFICER`).
- **Quy tắc Đỉnh lũ (`2A`) & Báo cáo tổng quan + Bản đồ kép**:
  - Tiêu chí Đỉnh lũ (`resolve_zone_peak_snapshot` / `pick_peak_zone_candidate`): xét trên tập `(các FloodZoneVersion + trạng thái hiện tại trong flood_zones)`, ưu tiên `area_ha` lớn nhất -> `max_depth_cm` cao nhất -> `recorded_at` mới nhất.
  - Báo cáo (`generate_flood_report` & `FinalizedReport.result_snapshot`) bổ sung khối `peak_overview` đối chiếu tổng diện tích ngập gộp Đỉnh lũ vs Hiện tại và bảng chi tiết từng vùng ngập; `render-map/` (`render_report_maps_bundle`) dựng đồng thời Bản đồ Đỉnh lũ và Bản đồ Hiện trạng dùng chung extent/tỷ lệ `EPSG:3405`, và `report_word_service.py` nhúng cả 2 bản đồ cùng bảng đối chiếu vào file `.docx`.
