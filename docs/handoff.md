# Handoff - Phiên làm việc gần nhất

## Thời gian: 2026-12-14 (Chuẩn hóa Markdown tài liệu đặc tả nghiệp vụ & yêu cầu chức năng)

## Những gì đã thực hiện
- Chuẩn hóa định dạng GitHub Flavored Markdown (GFM) cho 3 file tài liệu mới trong `docs/` (giữ nguyên toàn bộ câu chữ đặc tả, tách tiêu đề `#` độc lập theo Phương án 1, thay ký tự bullet/tab Word thành danh sách chuẩn, chuyển bảng phân loại `BR-03` thành bảng Markdown, thêm liên kết chéo):
  - **[`docs/business-rule.md`](business-rule.md)**: Tiêu đề `# 4.1. Quy tắc nghiệp vụ`, các mục `## BR-01` đến `## BR-11`, bảng GFM cho `BR-03`.
  - **[`docs/data-processing-rule.md`](data-processing-rule.md)**: Tiêu đề `# 4.2. Quy trình xử lý dữ liệu`, danh sách đánh số `1.`–`6.` chuẩn Markdown.
  - **[`docs/function-requirement.md`](function-requirement.md)**: Tiêu đề `# Yêu cầu chức năng (Functional Requirements)`, các mục `## FR-01` đến `## FR-11`, chuẩn hóa nhãn in đậm (`- **Mục tiêu:**`, `- **Đầu vào:**`, ...) và danh sách lồng cấp 2 khoảng trắng (`  - ...`).

## Kiểm tra đã chạy
- Rà soát lại nội dung 3 file tài liệu sau khi format và kiểm tra `git status` (không chỉnh sửa mã nguồn backend/frontend nên không chạy lại build/test ứng dụng).

## Lưu ý từ phiên trước (UC007 & UC008)
- UC007 (Xuất dữ liệu tra cứu & chi tiết vùng ngập) đã được commit tại `fe82b22` (`35/35` backend tests & frontend build pass ở phiên trước).
- Mục **UC008 (Báo cáo thống kê đã chốt)** trong [`docs/tasks.md`](tasks.md) chưa triển khai; khi làm UC008 có thể tái sử dụng `ExportDataModal` ở chế độ `allowSpatialFormats={false}`.
- Working tree hiện còn 3 file tài liệu vừa format ở trạng thái untracked (`docs/business-rule.md`, `docs/data-processing-rule.md`, `docs/function-requirement.md`) cùng cập nhật tại [`docs/handoff.md`](handoff.md) chưa commit.
