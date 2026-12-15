# Handoff - Phiên làm việc gần nhất

## Thời gian: 2026-12-15 (Thay logo hệ thống & favicon Hà Nội)

## Những gì đã thực hiện
- **Tài nguyên tĩnh (`frontend/public/`)**:
  - Tạo [logo-hanoi.png](frontend/public/logo-hanoi.png) (`227×272`, nền trong suốt, cắt gọn lề trắng hai bên từ ảnh gốc) dùng cho toàn bộ UI.
  - Tạo [favicon.png](frontend/public/favicon.png) (`128×128`, tách riêng biểu tượng Khuê Văn Các đặt trên nền trắng bo góc) để giữ độ sắc nét ở kích thước tab trình duyệt.
- **Giao diện & HTML (`frontend/`)**:
  - [index.html](frontend/index.html): Bổ sung `<link rel="icon" type="image/png" href="/favicon.png" />` và `apple-touch-icon`.
  - [Navbar.tsx](frontend/src/components/Navbar.tsx): Gắn `logo-hanoi.png` cạnh tiêu đề hệ thống (gỡ import `MapIcon` thừa).
  - [AdminLayout.tsx](frontend/src/components/admin/AdminLayout.tsx): Thay icon `ShieldCheck` trên topbar quản trị bằng `logo-hanoi.png` đặt trong badge nền trắng bo góc (gỡ import `ShieldCheck` thừa).
  - [LoginPage.tsx](frontend/src/pages/LoginPage.tsx) & [RegisterPage.tsx](frontend/src/pages/RegisterPage.tsx): Thay `MapIcon` trong `.auth-logo` bằng `logo-hanoi.png` (gỡ import `MapIcon` thừa).
  - [index.css](frontend/src/index.css): Bổ sung CSS `.navbar-brand-logo`, `.admin-brand-logo-wrap`, `.admin-brand-logo` và cập nhật kích thước `.auth-logo` (`72×72px`, nền trắng có viền mảnh).

## Kiểm tra đã chạy
- `npm --prefix frontend run build` (`tsc --noEmit && vite build`) → Pass (`1717 modules transformed`, `built in 5.46s`), `frontend/dist/` có đủ `logo-hanoi.png` và `favicon.png`.
- Không thay đổi mã nguồn backend.

## Lưu ý cho phiên sau
- Working tree hiện có thay đổi chưa commit của đợt cập nhật logo & favicon (và các thay đổi trước đó nếu chưa commit).
- Khi kiểm tra trực tiếp trên trình duyệt, nên hard-reload (`Ctrl+F5`) để xóa cache favicon cũ và kiểm tra hiển thị logo trên cả `Navbar` sáng lẫn topbar quản trị tối (`#0f172a`).
