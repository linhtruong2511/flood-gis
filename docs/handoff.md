# Handoff - Phiên làm việc gần nhất

## Thời gian: 2026-12-14 (cập nhật)

## Những gì đã thực hiện
- Xử lý bài toán giao cắt 2D nhầm đối tượng cầu/đường trên cao trong API `/api/v1/flood/zone/<id>/impact/` (theo Phương án A):
  - Cập nhật [`backend/app/flood/services.py`](backend/app/flood/services.py): loại trừ cầu (`exclude(bridge="T")`) trong `_get_affected_roads`, thêm cờ cảnh báo `is_elevated_warning` (`layer > 0`), trường `layer` trên từng item đường, trường `summary.elevated_warning_roads`, và nâng prefix cache key lên `flood_zone_impact:v2:`.
  - Bổ sung unit test `test_impact_excludes_bridges_and_flags_elevated_layer_roads` trong [`backend/app/flood/tests.py`](backend/app/flood/tests.py).
  - Cập nhật [`frontend/src/types/gis.ts`](frontend/src/types/gis.ts), [`frontend/src/components/map/FloodZoneDetailModal.tsx`](frontend/src/components/map/FloodZoneDetailModal.tsx), và [`frontend/src/index.css`](frontend/src/index.css) để hiển thị banner cảnh báo khi `elevated_warning_roads > 0` và badge `Trên cao (layer X) · Chưa chắc ngập` cho từng tuyến đường có `layer > 0` (cũng hỗ trợ hiển thị `Một chiều` cho cả `oneway === 'F'` và `'T'`).
- Kiểm tra lại vùng lũ `FZ-AOI03-0457`: đã loại bỏ `Cầu Nhật Tân` và `Cầu Nhật Tân (Làn xe máy)` (`total_affected_roads` còn 6 tuyến `track`, `806.75 m`).
- Đã chạy kiểm tra backend (`manage.py check`, `manage.py test flood` — 23 tests pass) trong Docker và `npm --prefix frontend run build` (`tsc --noEmit && vite build`) thành công.
- Chạy xong **Baseline `T001`–`T008`** qua `.harness` trên nhánh `harness-run` (toàn bộ `T001`–`T008` đã `done` ở attempt 1; `T009` đã bị ngắt ở giây thứ 12 trước khi chỉnh sửa file để nâng cấp harness).
- Nâng cấp `.harness/` theo kiến trúc **Portable + Code-Only + Automated Sensors**:
  - Tạo [`.harness/sensors.js`](.harness/sensors.js) (độc lập dự án) hỗ trợ `off_limits`, `diff_sanity`, và `command` sensors kích hoạt theo thay đổi file (`when.paths`), `task.sensors`, hoặc `always`, phân biệt `onFail: "retry"` (đẩy lỗi về `buildRetryPrompt` cho agent sửa lại) và `onFail: "block"` (dừng báo người dùng khi thiếu hạ tầng như Docker).
  - Cập nhật [`.harness/snapshot.js`](.harness/snapshot.js) nhận `ignorePatterns` từ `config.snapshot.ignore` (`node_modules`, `.git`, `__pycache__`, `dist`, `.harness/logs/`).
  - Cập nhật [`.harness/agy-cli.js`](.harness/agy-cli.js) và [`.harness/claude-cli.js`](.harness/claude-cli.js) hỗ trợ `setOverrides({ model, effort })` theo từng task, kiểm tra `forbiddenTools`, và ghi `usage`.
  - Cập nhật [`.harness/run.js`](.harness/run.js), [`.harness/system.md`](.harness/system.md), [`.harness/schemas/tasks.schema.json`](.harness/schemas/tasks.schema.json), [`.harness/schemas/agent-output.schema.json`](.harness/schemas/agent-output.schema.json) theo cơ chế code-only + lưu `usage` và `verify.sensors` vào `.harness/task_runs.json`.
  - Cấu hình rule/sensor riêng cho dự án này trong [`.harness/config.js`](.harness/config.js) và bổ sung `context_files`, `sensors`, `effort` cho `T009`–`T015` trong [`.harness/tasks.json`](.harness/tasks.json).
  - Ghi chú `-w /app/app` cho container `api` trong [`docs/architecture.md`](docs/architecture.md).

## Lưu ý cho phiên tiếp theo
- Kiểm tra kết quả chạy thử `T009` thành công với cấu hình harness mới (`node .harness/run.js --only T009`, commit `64138ba`, thời gian 86s, `commands_run: []`, sensors `off-limits`, `diff-sanity`, `frontend-build` đều `ok`, `in: 53,088` / `out: 13,963` / `cache_read: 93,328` tokens).
- Bổ sung giao diện web local portable cho `.harness/` ([`.harness/ui.js`](.harness/ui.js), [`.harness/ui/index.html`](.harness/ui/index.html), script `npm --prefix .harness run ui` tại `http://127.0.0.1:4310`) để theo dõi tiến độ task, timeline từng bước trong `.jsonl`, token usage, kết quả sensor, git diff và điều khiển runner / `human_notes`.
- Hiện nhánh `harness-run` đang có tiến trình `run.js` chạy bên ngoài từ `T010` trở đi (`T010` đã pass tất cả 5 sensor).
- Đảm bảo Docker services (`db`, `api`) đang chạy trước các task backend `T010`–`T013`.
