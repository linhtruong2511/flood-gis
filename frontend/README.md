# Flood Map GIS - Frontend (React + TypeScript + Vite + Leaflet)

Giao diện WebGIS cho **Hệ thống Bản đồ Ngập lụt Thành phố Hà Nội**, xây dựng bằng **React 18**, **TypeScript**, **Vite**, **React Router**, **Axios** và **Leaflet / React Leaflet**.

## Chức năng chính

- **Xác thực & phân quyền (`src/context/AuthContext.tsx`)**:
  - Đăng nhập (`/login`), đăng ký tài khoản người dân (`/register`), đăng xuất qua DRF `TokenAuthentication` (`Authorization: Token <key>`).
  - Phân luồng giao diện theo vai trò `ADMIN`, `OFFICER`, `CITIZEN` và tự động chuyển hướng `/login` khi gặp `401 Unauthorized`.
- **Bản đồ & nghiệp vụ vùng ngập (`/`, `/flood-zones`)**:
  - Hiển thị vùng ngập trên 4 bản đồ nền (OpenStreetMap, CartoDB Sáng/Tối, Vệ tinh Esri), khoanh vùng phạm vi phụ trách cho cán bộ `OFFICER`.
  - Danh sách đợt ngập, tra cứu đa tiêu chí & không gian (vẽ đa giác hoặc điểm/GPS + bán kính), xem chi tiết vùng ngập, phân tích khu vực bị ảnh hưởng, đối chiếu & nạp lại lịch sử phiên bản ranh giới, xuất dữ liệu (`GeoJSON`, `Shapefile .zip`, `KML`, `CSV`).
- **Thống kê, báo cáo & văn bản hành chính (`/reports`)**:
  - Lập báo cáo theo đơn vị hành chính, đợt ngập, ngập lặp lại, xu hướng theo tháng; xem đối chiếu Đỉnh lũ/Hiện tại, chốt phiên bản, xem bản đồ chuyên đề 300 DPI, in A4 và xuất Word (`.docx`).
- **Khu vực quản trị (`/flood-events`, `/admin-basemaps`, `/admin-users`, `/audit-logs`)**:
  - Quản lý đợt ngập, nạp/kiểm tra 6 lớp dữ liệu nền, quản lý tài khoản & phân quyền đơn vị hành chính, tra cứu nhật ký thao tác.

## Cài đặt và chạy

> Xem hướng dẫn chạy đầy đủ cả Backend (Docker) + Database + Restore dữ liệu mẫu tại [`README.md`](../README.md) ở thư mục gốc.

```bash
npm install
cp .env.example .env
npm run dev
```

Mặc định ứng dụng chạy tại `http://localhost:5173` và proxy `/api`, `/media` tới `http://127.0.0.1:8000` (cấu hình trong `vite.config.ts` qua `VITE_BACKEND_TARGET`).

Kiểm tra kiểu TypeScript và build production:

```bash
npm run build
```
