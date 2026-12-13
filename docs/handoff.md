# Handoff - Phiên làm việc gần nhất

## Thời gian: 2026-12-13

## Những gì đã thực hiện
- Phân tích hiện trạng `LayerControlPanel.tsx`, `MapPage.tsx`, `MapView.tsx`, `config/layers.ts` (Frontend) và `backend/app/flood/` (`models.py`, `views.py`, `serializers.py`, `services.py`, `urls.py`, `tests.py`), `backend/app/basemap/urls.py`.
- Lập kế hoạch tổng thể vào `docs/tasks.md`.
- Phân rã chi tiết toàn bộ công việc thành 14 task hợp lệ theo `.harness/schemas/tasks.schema.json` vào `.harness/tasks.json`:
  - **Baseline (`T001`–`T010`)**:
    - `T001`–`T002`: Lọc `FloodEventView` (`status=VISIBLE`, `zone_count`), chuẩn hóa `FloodZoneView` list sang GeoJSON `FeatureCollection` + filter `?flood_event=`, bổ sung test.
    - `T003`–`T009`: Types & `floodService.ts`, dọn `MapPage.tsx`, thay `LayerControlPanel.tsx` bằng danh sách Đợt lũ/Vùng lũ, dùng `LayersControl` của Leaflet chọn basemap, vẽ layer vùng lũ + highlight đợt + popup nút "Xem chi tiết", xây `FloodZoneDetailModal.tsx` và CSS.
    - `T010`: Kiểm tra `manage.py check`, `manage.py test flood` và build frontend trong Docker.
  - **Cải thiện sau baseline (`T011`–`T014`)**:
    - `T011`–`T012`: Tối ưu `impact` (`?include_geom=false|true`, thống kê theo `fclass`, cache theo `(zone.id, updated_at)`).
    - `T013`–`T014`: Overlay đối tượng bị tác động lên bản đồ, tìm kiếm/lọc sidebar, fitBounds cả đợt lũ và legend mức độ ngập.
- Ghi nhận các quyết định luồng dữ liệu & UX vào `docs/memory.md`.

## Lưu ý cho phiên tiếp theo
- Hiện chưa chỉnh sửa code ứng dụng (`backend/` và `frontend/`); mới cập nhật tài liệu kế hoạch và `.harness/tasks.json`.
- Lưu ý cấu hình `.harness/config.js` hiện đang để `workspace: "../src"`, cần kiểm tra/điều chỉnh nếu chạy tự động bằng `.harness/run.js`, hoặc triển khai trực tiếp từng task theo thứ tự từ `T001` -> `T010` (baseline) rồi đến `T011` -> `T014`.
- Mọi lệnh chạy `python`, `npm`, test và build phải chạy qua `docker compose exec -T <service> ...` theo `AGENTS.md`.
