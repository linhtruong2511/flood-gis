# Handoff - Phiên làm việc gần nhất

## Thời gian: 2026-12-13 (cập nhật)

## Những gì đã thực hiện
- Khởi tạo `.harness/` theo quy trình `harness-init` và cấu hình theo xác nhận của người dùng:
  - Hoàn thiện `docs/architecture.md` (tech stack, sơ đồ `backend/` & `frontend/`, API `/api/v1/`, lệnh Docker backend & local frontend, danh sách vùng hạn chế).
  - Cập nhật `.harness/skills/harness-init/SKILL.md`: Bước 2 hỏi **từng câu một**, hiển thị các phương án kèm lựa chọn `(Recommended)`.
  - Cấu hình `.harness/config.js`: `agent: "agy"`, `workspace: ".."`, `agy.mode: "accept-edits"`, `verify: null`, bổ sung guardrails `permissions` + project constraints (`docker compose -f backend/docker-compose.yml exec -T api ...`, frontend chạy local, off-limits `data/`, `.env`, `backend/app/*/migrations/`, `docs/db.sql`).
  - Tạo `.harness/package.json` và cài `ajv` vào `.harness/node_modules/`; reset `.harness/task_runs.json` về `{"runs": []}`; cập nhật `.gitignore` (`.harness/logs/`, `.harness/node_modules/`).
  - Cập nhật `AGENTS.md` (bổ sung phần tham chiếu `docs/architecture.md` & `.harness/`) và đồng bộ 3 skill từ `.harness/skills/` sang `.agents/skills/`.
  - Tách nhánh `harness-run` để cô lập checkpoint git khỏi `main`.
- Đã kiểm tra trước đó (phiên lập kế hoạch): phân rã 14 task `T001`–`T014` trong `.harness/tasks.json` (tất cả đang `pending`).

## Lưu ý cho phiên tiếp theo
- Trong `.harness/tasks.json`, task `T010` vẫn còn mô tả cũ `"trong container frontend"` trong khi `backend/docker-compose.yml` chỉ có `db` và `api` còn frontend chạy local (`npm --prefix frontend run build`); cân nhắc cập nhật mô tả/human_notes của `T010` trước khi chạy tự động nếu cần.
- Chạy harness từ root repo: `node .harness/run.js --dry-run` hoặc `node .harness/run.js --only T001`.
- Mọi lệnh backend (`python`, `manage.py`) phải chạy qua `docker compose -f backend/docker-compose.yml exec -T api ...`; frontend (`node`, `npm`, `npx`) được phép chạy local theo `AGENTS.md`.
