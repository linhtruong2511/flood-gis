# Kiến trúc hệ thống (Flood Map GIS)

## 1. Tech Stack & Services
- **Backend**: Django 6.1.4, Django REST Framework 3.18.3, `djangorestframework-gis` 1.3.0, PostgreSQL + PostGIS (`postgis/postgis:16-3.4`).
- **Docker Compose** (`backend/docker-compose.yml`, project name `flood`):
  - `db` (container `flood_db`): PostGIS 16-3.4, map port `5433:5432`.
  - `api` (container `flood_api`): Django backend, mount `backend/` vào `/app`, expose port `8000:8000`.
- **Frontend**: React 18.3.1, TypeScript 5.6.3, Vite 5.4.10, Leaflet 1.9.4 + `react-leaflet` 4.2.1, Axios, `react-router-dom` 6.27.0 (`frontend/package.json`).
  - Chạy trực tiếp trên máy local (Vite dev server port `5173`, proxy `/api` → `http://127.0.0.1:8000` qua `frontend/vite.config.ts`).

## 2. Sơ đồ thư mục
- `backend/app/`:
  - `config/`: `settings.py`, `urls.py`, `wsgi.py`, `asgi.py` (prefix `/api/v1/`).
  - `users/`: custom user (`AUTH_USER_MODEL = 'users.User'`), DRF `TokenAuthentication` (`/api/v1/users/login`, `register`, `logout`).
  - `basemap/`: dữ liệu nền OSM/GIS (`buildings`, `points`, `points-polygon`, `roads`, `water`; các route `administrative-boundaries`, `areas-of-interest`, `floods` hiện đang comment trong `basemap/urls.py`).
  - `flood/`: domain cốt lõi — `FloodEvent`, `FloodZone` (PostGIS `MultiPolygonField` SRID 4326, `severity_level` generated column), `services/` (`zone_impact_service.py`, `zone_service.py`, `event_service.py`, `notification_service.py`), `audit.py`, `search.py`, `export.py`, `views.py`, `serializers.py`, `tests.py`, management command `import_floods_shp`.
- `frontend/src/`:
  - `pages/`: `LoginPage.tsx`, `RegisterPage.tsx`, `MapPage.tsx`.
  - `components/`: `Navbar.tsx`, `ProtectedRoute.tsx`, `map/` (`MapView.tsx`, `LayerControlPanel.tsx`, `FloodZonesLayer.tsx`, `FloodZoneDetailModal.tsx`, `AffectedAreaPanel.tsx`, `GeoJsonLayer.tsx`).
  - `services/`: `api.ts` (Axios + header `Token <key>`), `authService.ts`, `basemapService.ts`, `floodService.ts`.
  - `config/`: `layers.ts`, `flood.ts`, `mapStyles.ts`, `validation.ts` (hằng số cấu hình bản đồ, domain flood, style Leaflet, regex validation).
  - `utils/`: `format.ts`, `flood.ts`, `error.ts`, `leaflet.ts` (các hàm tiện ích dùng chung).
  - `types/gis.ts`, `context/AuthContext.tsx`, `index.css`.
- `docs/`: `architecture.md`, `handoff.md`, `memory.md`, `tasks.md`, `db.sql`, `models.txt`.
- `.harness/`: task runner tự động (`run.js`, `config.js`, `tasks.json`, `schemas/`, `skills/`).

## 3. Quy ước API & Luồng dữ liệu
- **Prefix API**: `/api/v1/` (`users/`, `basemap/`, `flood/`).
- **Xác thực**: DRF `TokenAuthentication` (`Authorization: Token <key>` lưu ở `localStorage` phía frontend).
- **Luồng bản đồ & đợt lũ / vùng lũ** (chi tiết xem `docs/memory.md`):
  - `GET /api/v1/flood/event/` — danh sách đợt lũ (`VISIBLE`).
  - `GET /api/v1/flood/zone/` — GeoJSON `FeatureCollection` vùng lũ (`is_cancelled=False`, hỗ trợ `?flood_event=<id>`).
  - `GET /api/v1/flood/zone/<id>/` — chi tiết vùng lũ.
  - `GET /api/v1/flood/zone/<id>/impact/` — thống kê & đối tượng hạ tầng (`Roads`, `Buildings`, `Pois`, `PoisA`) bị ảnh hưởng.
  - Basemap nền dùng `LayersControl` tích hợp của Leaflet/`react-leaflet` với `BASE_TILE_LAYERS` trong `frontend/src/config/layers.ts`.

## 4. Lệnh kiểm tra, test & build
- **Backend (bắt buộc chạy trong Docker từ thư mục gốc repo; `WORKDIR` container là `/app`, `manage.py` nằm ở `/app/app/manage.py`)**:
  - Kiểm tra container: `docker compose -f backend/docker-compose.yml ps`
  - Django check: `docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py check`
  - Chạy test: `docker compose -f backend/docker-compose.yml exec -T -w /app/app api python manage.py test flood`
- **Frontend (chạy local trong `frontend/`)**:
  - Kiểm tra TypeScript & build: `npm --prefix frontend run build` (chạy `tsc --noEmit && vite build`).
  - Dev server: `npm --prefix frontend run dev`.

## 5. Vùng hạn chế (Off-limits) & Ràng buộc
- Không tự ý sửa dữ liệu hoặc tệp cấu hình nhạy cảm: `data/`, `.env`, `backend/.env`, `frontend/.env`, `docs/db.sql`.
- Không tự ý tạo/chỉnh sửa hoặc chạy migration (`backend/app/*/migrations/`, `makemigrations`, `migrate`) khi chưa có sự đồng ý của người dùng.
- Không chạy trực tiếp `python`, `pip`, `conda`, `pytest`, `django-admin`, `psql` trên máy local cho backend (xem `AGENTS.md`).
