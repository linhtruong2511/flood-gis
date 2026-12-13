# Handoff - Phiên làm việc gần nhất

## Thời gian: 2026-12-13 (cập nhật)

## Những gì đã thực hiện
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
- Tiếp theo có thể chạy `node .harness/run.js` từ `T010`–`T015`.
- Đảm bảo Docker services (`db`, `api`) đang chạy trước các task backend `T010`–`T013`.
