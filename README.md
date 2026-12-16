# Hệ thống Bản đồ Ngập lụt Thành phố Hà Nội (Flood Map GIS)

Hệ thống WebGIS quản lý, theo dõi, tra cứu, phân tích tác động không gian và lập báo cáo thống kê ngập lụt cho khu vực thành phố Hà Nội, xây dựng trên nền tảng **Django REST Framework + PostGIS** và **React + TypeScript + Leaflet**.

---

## 1. Giới thiệu tổng quan

Phần mềm hỗ trợ ba nhóm người dùng với cơ chế phân quyền theo vai trò và phạm vi đơn vị hành chính:

- **Quản trị viên (`ADMIN`)**: Quản lý toàn bộ hệ thống — đợt ngập, vùng ngập, dữ liệu nền GIS, tài khoản & phân quyền đơn vị hành chính, nhật ký thao tác (`audit_logs`) và thống kê báo cáo ở cả cấp Tỉnh/Thành phố lẫn Xã/Phường.
- **Cán bộ chuyên trách (`OFFICER`)**: Quản lý vùng ngập và lập báo cáo cấp Xã/Phường trong phạm vi các đơn vị hành chính được phân công; nhận thông báo khi có vùng ngập lấn phạm vi đơn vị.
- **Người dân (`CITIZEN`)**: Đăng nhập xem bản đồ ngập lụt, tra cứu vùng ngập đa tiêu chí/không gian, xem chi tiết tác động và xuất dữ liệu.

### Các tính năng chính

- **Bản đồ ngập lụt trực quan (`/`)**:
  - Chuyển đổi 4 lớp bản đồ nền tile (OpenStreetMap, CartoDB Sáng, CartoDB Tối, Vệ tinh Esri).
  - Hiển thị vùng ngập theo mức độ nghiêm trọng, phân biệt ranh giới khảo sát (`SURVEYED`) và ranh giới ước tính (`ESTIMATED`), tự động khoanh vùng phạm vi phụ trách cho cán bộ `OFFICER`.
- **Quản lý đợt ngập & vùng ngập (`/flood-events`, `/flood-zones`)**:
  - Tạo, cập nhật, ẩn/hiện đợt ngập (`FloodEvent`); kiểm tra ràng buộc thời gian.
  - Vẽ đa giác hoặc nhập tâm + bán kính (tối đa `1000 m`), tự động cắt ranh giới theo đơn vị hành chính trên hệ chiếu phẳng `EPSG:3405`, kiểm tra trùng lặp ranh giới (`>= 50%`), tải ảnh hiện trường, hủy mềm và khôi phục vùng ngập.
  - Quản lý **lịch sử phiên bản ranh giới** (`FloodZoneVersion`): hỗ trợ chỉnh sửa thông thường hoặc lưu thành phiên bản mới (`v1, v2...`), đối chiếu ranh giới cũ và nạp lại vào bản nháp.
- **Tra cứu đa tiêu chí & không gian**:
  - Lọc kết hợp theo từ khóa, đợt ngập, đơn vị hành chính, khoảng thời gian, mức độ, độ sâu, trạng thái đang ngập/đã rút, và vùng không gian (vẽ đa giác hoặc chọn điểm/GPS + bán kính tối đa `5000 m`).
- **Phân tích khu vực bị ảnh hưởng**:
  - Giao cắt PostGIS (`EPSG:3405`) xác định diện tích và tỷ lệ ngập theo từng xã/phường, đoạn đường bị ngập (loại trừ cầu `bridge="T"`, cảnh báo đường trên cao `layer > 0`), công trình (`Buildings`), địa điểm (`Pois`, `PoisA`) và vùng lân cận (`buffer_m` tối đa `5000 m`).
- **Thống kê, chốt báo cáo & xuất văn bản hành chính (`/reports`)**:
  - 4 loại báo cáo: theo đơn vị hành chính, theo đợt ngập, khu vực ngập lặp lại và xu hướng theo tháng.
  - Đối chiếu tổng quan **Đỉnh lũ vs Hiện tại** và hỗ trợ **chốt phiên bản báo cáo bất biến** (`FinalizedReport`).
  - Soạn thảo văn bản hành chính, dựng bản đồ chuyên đề 300 DPI (`EPSG:3405`, gồm Bản đồ Hiện trạng và Bản đồ Thời điểm Đỉnh lũ), xem trước/in chuẩn A4 và xuất file Word (`.docx`) theo Nghị định 30/2020/NĐ-CP.
- **Xuất dữ liệu GIS & bảng thống kê**:
  - Hỗ trợ xuất kết quả tra cứu/chi tiết vùng ngập sang **GeoJSON**, **Shapefile (`.zip`)**, **KML** và **CSV** (UTF-8 BOM), cùng xuất CSV cho các bảng thống kê báo cáo và nhật ký thao tác.
- **Quản lý dữ liệu nền & giám sát (`/admin-basemaps`, `/admin-users`, `/audit-logs`)**:
  - Kiểm tra và nạp 6 lớp dữ liệu nền (`administrative_boundary`, `roads`, `buildings`, `poins`, `poins_a`, `water`) từ Shapefile (`.zip`, bộ tệp `.shp/.shx/.dbf/.prj/.cpg`, `.shp`), KML, GeoJSON, CSV.
  - Phân quyền đơn vị hành chính theo cấp Tỉnh hoặc Xã/Phường, khóa/mở khóa tài khoản và theo dõi nhật ký thao tác (`audit_logs`).

---

## 2. Kiến trúc & Công nghệ

| Thành phần | Công nghệ sử dụng | Môi trường chạy |
|---|---|---|
| **Database** | PostgreSQL 16 + PostGIS 3.4 (`postgis/postgis:16-3.4`) | Docker (`flood_db`, cổng `5433:5432`) |
| **Backend API** | Python 3.12, Django 6.1.4, Django REST Framework 3.18.3, `djangorestframework-gis` 1.3.0, `psycopg` 3.3.10, `gdal-bin`, `matplotlib` 3.10.0, `python-docx` 1.1.2 | Docker (`flood_api`, cổng `8000:8000`) |
| **Frontend Web** | React 18.3.1, TypeScript 5.6.3, Vite 5.4.10, Leaflet 1.9.4, `react-leaflet` 4.2.1, Axios, React Router 6 | Máy local (`localhost:5173`, proxy `/api` & `/media` → `127.0.0.1:8000`) |

> **Lưu ý kiến trúc:** Toàn bộ các lệnh Python/Django/PostgreSQL của Backend bắt buộc thực thi bên trong Docker container (`docker compose -f backend/docker-compose.yml ...`), không cài đặt hay chạy trực tiếp trên máy local.

---

## 3. Cấu trúc thư mục

```text
project/
├── backend/
│   ├── app/
│   │   ├── config/          # Settings, root URLs (/api/v1/)
│   │   ├── core/            # Phân quyền (ADMIN/OFFICER/CITIZEN) & tiện ích dùng chung
│   │   ├── users/           # Đăng nhập/đăng ký, token auth, phân quyền đơn vị hành chính
│   │   ├── basemap/         # Dữ liệu nền OSM/hành chính & import dữ liệu nền
│   │   └── flood/           # Đợt ngập, vùng ngập, lịch sử phiên bản, tìm kiếm, impact, báo cáo, export, audit
│   ├── docker-compose.yml   # Định nghĩa service db (PostGIS) và api (Django)
│   ├── Dockerfile
│   ├── entrypoint.sh        # Tự động migrate, tạo superuser (nếu có) và chạy runserver
│   ├── requirements.txt
│   └── .env.example
├── frontend/
│   ├── src/
│   │   ├── config/          # Cấu hình bản đồ nền, domain flood, style Leaflet, validation
│   │   ├── context/         # AuthContext (lưu token & vai trò)
│   │   ├── pages/           # Login, Register, MapPage, FloodEvents, FloodZones, Reports, AdminBasemaps, AdminUsers, AuditLogs
│   │   ├── components/      # Navbar, AdminLayout, bản đồ, modal, drawer biên tập & báo cáo
│   │   ├── services/        # Axios client & API services
│   │   └── utils/           # Tiện ích định dạng, hình học, export, in ấn
│   ├── package.json
│   ├── vite.config.ts
│   └── .env.example
├── data/
│   ├── backups/             # Bản sao lưu PostgreSQL/PostGIS mẫu (*.dump)
│   └── floods/              # Shapefile vùng ngập mẫu (floods_aoi03.shp)
└── docs/                    # Tài liệu kiến trúc, nghiệp vụ, schema SQL và lịch sử phiên làm việc
```

---

## 4. Yêu cầu tiên quyết

- **Docker** và **Docker Compose** (Docker Desktop trên Windows/macOS hoặc Docker Engine + Compose plugin trên Linux).
- **Node.js** (khuyến nghị LTS 18/20+) và **npm** để chạy Frontend trên máy local.
- **Git** (tùy chọn, để clone mã nguồn).

---

## 5. Hướng dẫn cài đặt và chạy phần mềm

Mở terminal tại **thư mục gốc của dự án** (`project/`).

### Bước 1: Tạo tệp cấu hình môi trường (`.env`)

1. **Backend**: Sao chép từ mẫu [`backend/.env.example`](backend/.env.example) sang `backend/.env` và cập nhật mật khẩu/tài khoản quản trị phù hợp:

   ```bash
   # Linux / macOS
   cp backend/.env.example backend/.env
   ```

   ```powershell
   # Windows PowerShell
   Copy-Item backend\.env.example backend\.env
   ```

   Các biến chính trong `backend/.env`:
   - `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_HOST=db`, `DB_PORT=5432`
   - `DJANGO_SUPERUSER_USERNAME`, `DJANGO_SUPERUSER_EMAIL`, `DJANGO_SUPERUSER_PASSWORD` (dùng để `entrypoint.sh` tự tạo tài khoản admin khi khởi động lần đầu).

2. **Frontend**: Sao chép từ [`frontend/.env.example`](frontend/.env.example) sang `frontend/.env`:

   ```bash
   # Linux / macOS
   cp frontend/.env.example frontend/.env
   ```

   ```powershell
   # Windows PowerShell
   Copy-Item frontend\.env.example frontend\.env
   ```

### Bước 2: Khởi chạy Backend & Database bằng Docker Compose

Build và khởi chạy container `flood_db` (PostGIS) và `flood_api` (Django):

```bash
docker compose -f backend/docker-compose.yml up -d --build
```

Kiểm tra trạng thái các container (cả `flood_db` và `flood_api` phải ở trạng thái `Up` / `healthy`):

```bash
docker compose -f backend/docker-compose.yml ps
```

Xem log khởi động nếu cần kiểm tra quá trình `migrate` và tạo superuser:

```bash
docker compose -f backend/docker-compose.yml logs --tail=100 api
```

### Bước 3: Khởi tạo / Phục hồi dữ liệu mẫu vào Database (Khuyến nghị)

Các bảng dữ liệu nền trong `basemap` (`administrative_boundary`, `roads`, `buildings`, `poins`, `poins_a`, `water`) được cấu hình `managed = False` nên `manage.py migrate` của Django không tự tạo schema và dữ liệu nền cho database trống.

Dự án đã đóng gói sẵn bản sao lưu đầy đủ (schema, dữ liệu nền hành chính/hạ tầng Hà Nội, đợt ngập và vùng ngập mẫu) tại [`data/backups/`](data/backups/) (`flood_db_20261216_090026.dump`, định dạng PostgreSQL custom dump `PGDMP`).

#### 3.1. Phục hồi (Restore) dữ liệu mẫu từ `data/backups/`

Thay `<DB_USER>` và `<DB_NAME>` theo giá trị bạn đã đặt trong `backend/.env` (ví dụ `postgres` và `flood_db`). Nên dùng `docker compose cp` để chép file nhị phân `.dump` vào container, tránh lỗi hỏng dữ liệu binary khi redirect trên Windows PowerShell:

```bash
# 1. Tạm dừng container api để giải phóng kết nối tới database
docker compose -f backend/docker-compose.yml stop api

# 2. Chép file backup mẫu vào container db
docker compose -f backend/docker-compose.yml cp data/backups/flood_db_20261216_090026.dump db:/tmp/backup.dump

# 3. Phục hồi vào PostgreSQL / PostGIS
docker compose -f backend/docker-compose.yml exec -T db pg_restore -U <DB_USER> -d <DB_NAME> --clean --if-exists --no-owner --no-privileges /tmp/backup.dump

# 4. Xóa file tạm trong container db và khởi động lại api
docker compose -f backend/docker-compose.yml exec -T db rm -f /tmp/backup.dump
docker compose -f backend/docker-compose.yml start api
```

> **Lưu ý khi restore lần đầu:**
> - Nếu `pg_restore` báo cảnh báo liên quan đến `DROP EXTENSION postgis` (do extension PostGIS mặc định của image đang được sử dụng), bạn có thể bỏ qua nếu phần dữ liệu các bảng bên dưới vẫn được nạp thành công; hoặc chạy riêng trong `flood_db` nếu DB hoàn toàn trống mà chưa có bảng nào bằng cách bỏ cờ `--clean --if-exists`.
> - Sau khi `api` khởi động lại, kiểm tra lại đồng bộ migration:
>   ```bash
>   docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py migrate
>   ```

#### 3.2. Tạo bản sao lưu (Backup) mới vào `data/backups/`

Khi muốn lưu lại trạng thái database hiện tại ra file `.dump` trong `data/backups/`:

```bash
# Tạo file dump nén custom format (-Fc) trong container db
docker compose -f backend/docker-compose.yml exec -T db pg_dump -U <DB_USER> -d <DB_NAME> -Fc -f /tmp/flood_db_backup.dump

# Copy file dump ra thư mục data/backups/ trên máy host
docker compose -f backend/docker-compose.yml cp db:/tmp/flood_db_backup.dump data/backups/flood_db_backup.dump

# Dọn file tạm trong container db
docker compose -f backend/docker-compose.yml exec -T db rm -f /tmp/flood_db_backup.dump
```

#### 3.3. Tùy chọn: Nạp thủ công từ SQL nền và Shapefile vùng ngập

Nếu bạn không dùng file `.dump` mà muốn dựng từ DB trống:
1. Nạp cấu trúc bảng nền từ [`docs/db.sql`](docs/db.sql) vào container `db` (nạp các bảng nền bằng công cụ dữ liệu địa lý hoặc qua trang `/admin-basemaps` sau khi có bảng `administrative_boundary` và tài khoản admin).
2. Nạp thêm dữ liệu vùng ngập mẫu từ [`data/floods/floods_aoi03.shp`](data/floods/floods_aoi03.shp) qua management command (đã được mount tại `/app` trong container `api`, cần copy hoặc trỏ đường dẫn phù hợp trong container; nếu muốn chạy với thư mục `data/`, hãy chép tạm vào `backend/` hoặc mount thêm volume):
   ```bash
   # Ví dụ chạy thử (--dry-run) sau khi đưa file .shp vào trong container api (ví dụ /tmp/floods/)
   docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py import_floods_shp /tmp/floods/floods_aoi03.shp --dry-run
   ```

### Bước 4: Cài đặt và chạy Frontend trên máy local

```bash
npm --prefix frontend install
npm --prefix frontend run dev
```

Mặc định Vite sẽ mở ứng dụng tại:
- **Giao diện Web:** `http://localhost:5173`
- **Backend API:** `http://127.0.0.1:8000/api/v1/`
- **Django Admin:** `http://127.0.0.1:8000/admin/`

> Khi truy cập lần đầu ở `http://localhost:5173`, hãy đăng nhập bằng tài khoản `ADMIN` đã cấu hình (hoặc đăng ký tài khoản người dân mới tại `/register`, hoặc dùng tài khoản có sẵn trong bản backup nếu bạn đã restore từ `data/backups/`).

---

## 6. Các tuyến đường giao diện chính

| Đường dẫn | Chức năng | Quyền truy cập |
|---|---|---|
| `/login`, `/register` | Đăng nhập, đăng ký tài khoản người dân | Công khai |
| `/` | Bản đồ ngập lụt, tra cứu, xem chi tiết & khu vực bị ảnh hưởng | Đã đăng nhập |
| `/flood-zones` | Danh sách & quản lý vùng ngập | `ADMIN`, `OFFICER` |
| `/reports` | Thống kê, lập/chốt báo cáo, soạn văn bản & xuất Word | `ADMIN`, `OFFICER` |
| `/flood-events` | Quản lý đợt ngập | `ADMIN` |
| `/admin-basemaps` | Quản lý và nạp 6 lớp dữ liệu nền GIS | `ADMIN` |
| `/admin-users` | Quản lý người dùng & phân quyền đơn vị hành chính | `ADMIN` |
| `/audit-logs` | Tra cứu và xuất CSV nhật ký thao tác | `ADMIN` |

---

## 7. Lệnh kiểm tra, test và build

### Backend (chạy trong Docker)

```bash
# Kiểm tra cấu hình Django
docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py check

# Chạy toàn bộ unit/integration test của app flood
docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py test flood
```

### Frontend (chạy trên máy local)

```bash
# Kiểm tra TypeScript và build production
npm --prefix frontend run build
```

### Dừng hệ thống

```bash
# Dừng các container (giữ nguyên dữ liệu PostgreSQL volume)
docker compose -f backend/docker-compose.yml down
```

---

## 8. Tài liệu liên quan

- [Kiến trúc hệ thống](docs/architecture.md)
- [Yêu cầu chức năng](docs/function-requirement.md)
- [Quy tắc nghiệp vụ](docs/business-rule.md)
- [Quy trình xử lý dữ liệu](docs/data-processing-rule.md)
- [Quyết định kiến trúc & luồng dữ liệu](docs/memory.md)
