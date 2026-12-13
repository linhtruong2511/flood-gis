# Handoff - Phiên làm việc gần nhất

## Thời gian: 2026-12-13 (cập nhật)

## Những gì đã thực hiện
- Phân rã lại toàn bộ kế hoạch từ [docs/tasks.md](docs/tasks.md) vào [.harness/tasks.json](.harness/tasks.json) theo Phương án 1 gồm **15 task nguyên tử (`T001`–`T015`)**, sắp xếp từ **Baseline (`T001`–`T010`)** đến **Cải tiến (`T011`–`T015`)**:
  - **Baseline Backend (`T001`–`T003`)**: tách riêng `FloodEventView`, `FloodZoneView` (`FloodZoneListGeoSerializer`, `?flood_event=<id>`, `AllowAny` nhất quán cho `list`/`retrieve`/`impact`), và unit tests trong `backend/app/flood/tests.py`.
  - **Baseline Frontend (`T004`–`T009`)**: sắp xếp thứ tự để `npm --prefix frontend run build` (`tsc --noEmit && vite build`) pass độc lập sau mỗi task (`types/gis.ts` + `floodService.ts` → `FloodZonesLayer.tsx` → `FloodZoneDetailModal.tsx` → `MapView.tsx` với `LayersControl` → `LayerControlPanel.tsx` + `MapPage.tsx` → `index.css`).
  - **Baseline QA (`T010`)**: cập nhật đúng quy ước chạy Docker cho backend (`docker compose -f backend/docker-compose.yml exec -T api ...`) và chạy local cho frontend (`npm --prefix frontend run build`).
  - **Cải tiến (`T011`–`T015`)**: `?include_geom` + `limit/offset` (`T011`), nhóm/ưu tiên `fclass` (`T012`), cache Django `LocMemCache` theo `(zone.id, updated_at, ...)` (`T013`), modal nhẹ + lazy overlay bản đồ (`T014`), tìm kiếm/lọc + `fitBounds` đợt lũ + Legend (`T015`).
- Xác nhận schema [.harness/tasks.json](.harness/tasks.json) bằng `node .harness/run.js --dry-run` (chưa thực thi runner theo yêu cầu người dùng).

## Lưu ý cho phiên tiếp theo
- Chạy harness khi sẵn sàng từ root repo: `node .harness/run.js --dry-run` hoặc `node .harness/run.js --only T001` (hoặc chạy toàn bộ theo thứ tự).
- Mọi lệnh backend (`python`, `manage.py`) phải chạy qua `docker compose -f backend/docker-compose.yml exec -T api ...`; frontend (`node`, `npm`, `npx`) chạy trực tiếp trên máy local theo `AGENTS.md`.
