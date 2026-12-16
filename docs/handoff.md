# Handoff - Phiên làm việc gần nhất

## Thời gian: 2026-12-16 (Viết tài liệu README, mẫu cấu hình Backend & hướng dẫn backup/restore)

## Những gì đã thực hiện
- **`README.md` (thư mục gốc)**:
  - Tạo mới tài liệu giới thiệu tổng quan hệ thống **Bản đồ ngập lụt thành phố Hà Nội (Flood Map GIS)**, các tính năng chính theo phân quyền (`ADMIN`, `OFFICER`, `CITIZEN`), kiến trúc & công nghệ, cấu trúc thư mục và danh sách tuyến đường giao diện.
  - Bổ sung hướng dẫn cài đặt & khởi chạy chi tiết (tạo `backend/.env` và `frontend/.env`, chạy Docker Compose cho `db` + `api`, chạy Vite dev server trên máy local, các lệnh kiểm tra/test/build).
  - Bổ sung mục **3.1 Phục hồi (Restore)** và **3.2 Tạo bản sao lưu (Backup)** dữ liệu mẫu từ `data/backups/flood_db_20261216_090026.dump` (định dạng `pg_dump -Fc` / `PGDMP`) qua `docker compose cp` + `pg_restore` / `pg_dump`, cùng tùy chọn nạp `docs/db.sql` và `import_floods_shp` (`data/floods/floods_aoi03.shp`).
- **`backend/.env.example`**:
  - Tạo tệp mẫu biến môi trường cho Backend & Docker Compose (`DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_HOST`, `DB_PORT`, `DJANGO_SUPERUSER_USERNAME`, `DJANGO_SUPERUSER_EMAIL`, `DJANGO_SUPERUSER_PASSWORD`), không đụng chạm tới `backend/.env`.
- **`frontend/README.md`**:
  - Cập nhật lại nội dung cho đồng bộ với hệ thống hiện tại (loại bỏ mô tả boilerplate cũ về `app.zip` và 8 lớp basemap cũ, liên kết về `../README.md`).

## Kiểm tra đã chạy
- Kiểm tra `git status` để xác nhận danh sách tệp thay đổi (chỉ gồm tài liệu và `.env.example`, không thay đổi mã nguồn ứng dụng hay dữ liệu).

## Lưu ý cho phiên sau
- Working tree hiện đang có các thay đổi tài liệu chưa commit (`README.md`, `backend/.env.example`, `frontend/README.md`, `docs/handoff.md`). Nên commit trước khi bắt đầu tác vụ mới.
