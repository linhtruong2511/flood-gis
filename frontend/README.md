# Flood Map GIS - Frontend Boilerplate (React + TypeScript + Vite + Leaflet)

Boilerplate frontend sử dụng **React 18**, **TypeScript (.ts/.tsx)**, **Vite**, **React Router**, **Axios** và **React Leaflet**, đã cấu hình sẵn để kết nối trực tiếp với Django REST Framework + PostGIS backend (`app.zip`).

## Tính năng có sẵn

- **TypeScript strict mode**: Định nghĩa đầy đủ kiểu dữ liệu trong `src/types/gis.ts` (Auth payloads/responses, GeoJSON FeatureCollection, cấu hình layer Leaflet, state).
- **Xác thực người dùng (DRF TokenAuthentication)**:
  - Đăng nhập (`POST /api/v1/users/login`) — tự động lưu token và đính kèm header `Authorization: Token <token>`.
  - Đăng ký (`POST /api/v1/users/register`) — kiểm tra regex `username` (`^[A-Za-z0-9._-]+$`) và xác nhận mật khẩu (`password2`).
  - Đăng xuất (`POST /api/v1/users/logout`) — thu hồi token trên backend và xóa phiên cục bộ.
  - Bảo vệ tuyến đường bản đồ (`ProtectedRoute`) và tự động chuyển về `/login` khi gặp `401 Unauthorized`.
- **Màn hình bản đồ chính (Leaflet)**:
  - Chuyển đổi 4 bản đồ nền (OpenStreetMap, CartoDB Sáng/Tối, Vệ tinh Esri).
  - Bật/tắt 8 lớp GeoJSON từ `/api/v1/basemap/` (`administrative-boundaries`, `areas-of-interest`, `floods`, `water`, `roads`, `buildings`, `points-polygon`, `points`).
  - Popup hiển thị thuộc tính, nút phóng tới lớp (`fitBounds`) và tùy chọn lọc theo khung nhìn (`in_bbox`).

## Cài đặt và chạy

```bash
npm install
cp .env.example .env
npm run dev
```

Kiểm tra kiểu TypeScript và build production:

```bash
npm run build
```
