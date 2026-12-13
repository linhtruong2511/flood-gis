## Quy tắc: 
1. Không được tự ý sửa code, trước khi thực hiện phải đưa ra các phương án, phân tích rủi ro, kết quả sau khi thực hiện
2. Mọi lệnh chạy, test, cài đặt của dự án phải thực hiện trong Docker, KHÔNG chạy trực tiếp trên máy local.

### Lệnh bị cấm trên máy local (chỉ áp dụng với backend)
`python`, `pip`, `conda`, `pytest`, `django-admin`, `psql`

### Cách chạy đúng
Cú pháp: `docker compose exec -T <service> <lệnh>`

| Việc cần làm | Lệnh |
|---|---|
| Kiểm tra Django | `docker compose exec -T <service> python manage.py check` |
| Chạy test | `docker compose exec -T <service> python manage.py test` |
| Tạo migration | `docker compose exec -T <service> python manage.py makemigrations` |
| Áp dụng migration | `docker compose exec -T <service> python manage.py migrate` |
| Xem log | `docker compose logs --tail=100 <service>` |

### Lưu ý
- Trước khi chạy lệnh, kiểm tra container bằng `docker compose ps`.
- Nếu container chưa chạy hoặc Docker bị lỗi: dừng lại và báo cho tôi, không chuyển sang chạy trên local.
- Cần thêm thư viện: đề xuất sửa `requirements.txt` hoặc `package.json`, chờ tôi đồng ý rồi mới build lại image.
- Phải hỏi trước khi chạy `migrate`, `docker compose down -v`, `docker system prune`.
- Được phép chạy trên local: `git status`, `git diff`, `docker compose`, và các lệnh chỉ đọc file.

3. Trước khi debug, hãy kiểm tra trạng thái git, xem các thay đổi trong quá khứ.
4. Nếu working tree dirty, hãy nhắc và gợi ý commit message trước và sau khi thực hiện viết code mới
5. Trước khi trả lời, hãy phân tích nội dung của `docs/architecture.md`, `docs/handoff.md`, `docs/memory.md`, giữ tính nhất quán của hệ thống
5. Trong mỗi phiên làm việc, cập nhật thông tin phiên làm việc gần nhất vào `docs/handoff.md` để lưu trữ nội dung cho phiên sau. Đối với các quyết định quan trọng, ảnh hưởng tới luồng dữ liệu, kiến trúc hệ thống về sau thì sẽ lưu vào `docs/memory.md`.

## Harness & Kiến trúc (`.harness/`)
- Kiến trúc tổng thể và quy ước API/runtime được ghi tại `docs/architecture.md`.
- Task runner tự động nằm tại `.harness/` (`tasks.json`, `config.js`, `run.js`); bộ skill vận hành nằm tại `.harness/skills/` (`harness-init`, `harness-write-tasks`, `harness-troubleshoot`, đồng bộ với `.agents/skills/`).
- Vùng hạn chế khi agent tự động chạy (không tự ý sửa): `data/`, `.env`, `backend/.env`, `frontend/.env`, `backend/app/*/migrations/`, `docs/db.sql`.
- Lệnh Docker cho backend từ root cần chỉ rõ compose file: `docker compose -f backend/docker-compose.yml exec -T api ...`; frontend được phép chạy local (`npm --prefix frontend ...`).
