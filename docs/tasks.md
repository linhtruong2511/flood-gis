Mã Use case	UC007	Tên Usecase	Xuất dữ liệu
Tác nhân	Người dân, Cán bộ, Quản trị viên (theo use case gốc UC005, UC006, UC008)
Mô tả	Tác nhân xuất kết quả tra cứu, kết quả khu vực bị ảnh hưởng hoặc bảng thống kê (kể cả phiên bản báo cáo đã chốt) ra file, giữ nguyên bộ lọc đang dùng (FR-09). Use case mở rộng (extend) của UC005, UC006 và UC008.
Sự kiện kích hoạt	Kích vào nút “Xuất dữ liệu” trên màn hình kết quả của UC005, UC006 hoặc UC008.
Tiền điều kiện	Tác nhân đang có kết quả hiển thị ở một trong các use case gốc và đã đăng nhập thành công (Người dân chưa đăng nhập xử lý theo luồng 1a).
Luồng sự kiện chính (Thành công)	STT	Tác nhân	Hệ thống
	1	Kích nút “Xuất dữ liệu”	Hiển thị hộp chọn định dạng file: GeoJSON, Shapefile (.zip), KML, CSV.
	2	Chọn định dạng (*), kích nút “Xuất”	Tạo file từ kết quả hiện tại, giữ nguyên bộ lọc đang dùng. File CSV được mã hóa để mở bằng Excel không lỗi font tiếng Việt.
	3		Tải file về máy của tác nhân.
Luồng sự kiện thay thế	STT	Tác nhân	Hệ thống
	1a	Kích nút “Xuất dữ liệu” khi chưa đăng nhập (Người dân)	Hiển thị màn hình đăng nhập (UC001); đăng nhập thành công thì quay lại màn hình kết quả với bộ lọc cũ và tiếp tục bước 1.
	1b		Kết quả là bảng thống kê (không có dữ liệu không gian): chỉ cho phép chọn định dạng CSV.
	1c		Kết quả rỗng: thông báo “Không có dữ liệu để xuất”.
Hậu điều kiện	File được tải về máy tác nhân. Dữ liệu trên hệ thống không thay đổi.
*Dữ liệu đầu vào gồm các trường dữ liệu sau:
STT	Trường dữ liệu	Mô tả	Bắt buộc	Điều kiện hợp lệ	Ví dụ
1	Định dạng file	Radio button	Có	GeoJSON, Shapefile (.zip), KML, CSV.	CSV
