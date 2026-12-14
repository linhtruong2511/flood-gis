Mã Use case	UC005	Tên Usecase	Xác định khu vực bị ảnh hưởng
Tác nhân	Người dân, Cán bộ, Quản trị viên
Mô tả	Tác nhân xem vùng ngập đang xem phủ lên những đơn vị hành chính, đoạn đường và công trình nào; có thể xem thêm công trình nằm sát vùng ngập (FR-05, BR-05). Use case mở rộng (extend) của UC004.
Sự kiện kích hoạt	Kích vào nút “Khu vực bị ảnh hưởng” trên màn hình chi tiết vùng ngập.
Tiền điều kiện	Tác nhân đang xem chi tiết một vùng ngập (UC004).
Luồng sự kiện chính (Thành công)	STT	Tác nhân	Hệ thống
	1	Kích nút “Khu vực bị ảnh hưởng”	Hiển thị ô nhập khoảng lân cận (không bắt buộc).
	2	Nhập khoảng lân cận (*) hoặc để trống, kích nút “Xác định”	Chồng vùng ngập lên dữ liệu nền theo BR-05. Vùng ngập đã hủy không được tính.
	3		Hiển thị kết quả: đơn vị hành chính bị ngập kèm diện tích ngập (ha) và tỷ lệ diện tích bị ngập (%); đoạn đường bị ngập kèm tên, loại đường, chiều dài nằm trong vùng (m); công trình bị ngập (nằm trong hoặc chạm vào vùng ngập). Tất cả được tô nổi bật trên bản đồ.
	4		Nếu có khoảng lân cận: liệt kê riêng các công trình “gần vùng ngập” kèm khoảng cách tới ranh giới (m).
Luồng sự kiện thay thế	STT	Tác nhân	Hệ thống
	2a		Khoảng lân cận không hợp lệ (không phải số hoặc nhỏ hơn 0): thông báo lỗi, yêu cầu nhập lại.
	3a		Chưa có dữ liệu nền (đường, công trình): thông báo rõ lớp nào còn thiếu, vẫn hiển thị kết quả của các lớp đã có.
	3b		Không có đối tượng nào bị ảnh hưởng ở một lớp: hiển thị “Không có” cho lớp đó.
	3c	Kích nút “Xuất dữ liệu”	Chuyển sang UC007 Xuất dữ liệu với kết quả hiện tại.
Hậu điều kiện	Dữ liệu trên hệ thống không thay đổi.
