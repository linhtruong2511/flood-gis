Mã Use case	UC006	Tên Usecase	Tra cứu vùng ngập
Tác nhân	Người dân, Cán bộ, Quản trị viên
Mô tả	Tác nhân tìm các vùng ngập thỏa một hoặc nhiều điều kiện lọc kết hợp; mọi tiêu chí nằm trong một chức năng duy nhất (FR-03).
Sự kiện kích hoạt	Kích vào chức năng “Tra cứu vùng ngập” trên giao diện.
Tiền điều kiện	Không yêu cầu đăng nhập: Người dân xem được khi chưa có tài khoản.
Luồng sự kiện chính (Thành công)	STT	Tác nhân	Hệ thống
	1	Chọn chức năng “Tra cứu vùng ngập”	Hiển thị giao diện tra cứu gồm các tiêu chí lọc và bản đồ.
	2	Nhập một hoặc nhiều tiêu chí lọc (*)	Kiểm tra các tiêu chí đã nhập có hợp lệ hay không.
	3	(Tùy chọn) Chọn vùng không gian: vẽ một vùng trên bản đồ, hoặc chọn vị trí hiện tại / một điểm trên bản đồ và nhập bán kính R	Hiển thị vùng tìm kiếm trên bản đồ.
	4	Kích nút “Tra cứu”	Tìm các vùng ngập có phần giao với vùng không gian hoặc đơn vị hành chính đã chọn và thỏa các điều kiện còn lại. Vùng ngập đã hủy không được tính.
	5		Hiển thị danh sách: mã, đợt ngập, các xã bị ngập, diện tích (ha), độ sâu lớn nhất, mức ngập, thời gian, trạng thái; có sắp xếp, phân trang; đồng thời làm nổi bật các vùng trên bản đồ.
Luồng sự kiện thay thế	STT	Tác nhân	Hệ thống
	2a		Khoảng thời gian hoặc khoảng độ sâu không hợp lệ (giá trị “từ” lớn hơn giá trị “đến”): thông báo lỗi.
	3a		Vùng vẽ không hợp lệ (tự cắt, chưa khép kín): thông báo và yêu cầu vẽ lại.
	3b		Không nhập bán kính: dùng bán kính mặc định 500 m.
	3c		Bán kính vượt quá 5 km: thông báo “Bán kính tối đa là 5 km”.
	4a		Không có kết quả: thông báo “Không tìm thấy vùng ngập phù hợp”.
	5a	Kích vào một vùng trong danh sách	Làm nổi bật và phóng tới vùng đó trên bản đồ.
	5b	Kích nút “Xuất dữ liệu”	Chuyển sang UC007 Xuất dữ liệu, giữ nguyên bộ lọc đang dùng.
Hậu điều kiện	Dữ liệu trên hệ thống không thay đổi.
