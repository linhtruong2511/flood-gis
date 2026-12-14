i. Quản lý đợt ngập
Mã Use case	UC009 – UC012	Tên Usecase	Quản lý đợt ngập
Tác nhân	Quản trị viên
Mô tả	Thêm, sửa, ẩn hoặc xóa đợt ngập để gom các vùng ngập cùng nguyên nhân (mưa, bão, triều cường, lũ) và thống kê theo từng đợt (FR-01).
Sự kiện kích hoạt	Kích vào chức năng “Quản lý đợt ngập” trên giao diện.
Tiền điều kiện	Tác nhân đã đăng nhập với vai trò Quản trị viên.
	Xem danh sách đợt ngập (UC009)
Luồng sự kiện chính (Thành công)	STT	Tác nhân	Hệ thống
	1	Chọn chức năng “Quản lý đợt ngập”	Hiển thị danh sách đợt ngập: tên, loại, thời điểm bắt đầu, thời điểm kết thúc, số vùng ngập, trạng thái (hiển thị / đã ẩn).
Luồng sự kiện thay thế	STT	Tác nhân	Hệ thống
	1a		Chưa có đợt ngập nào: thông báo “Chưa có đợt ngập”.
	Thêm đợt ngập (UC010)
Luồng sự kiện chính (Thành công)	STT	Tác nhân	Hệ thống
	1	Kích nút “Thêm đợt ngập”	Hiển thị giao diện nhập thông tin đợt ngập.
	2	Nhập các trường dữ liệu (*)	Giao diện thay đổi theo dữ liệu tác nhân nhập.
	3	Kích nút “Lưu”	Kiểm tra thời gian theo BR-01, lưu đợt ngập và thông báo thêm thành công. Đợt mới có trong danh sách để chọn khi tạo vùng ngập và khi lọc.
Luồng sự kiện thay thế	STT	Tác nhân	Hệ thống
	3a		Thiếu tên, loại hoặc thời điểm bắt đầu: thông báo không được để trống.
	3b		Thời điểm bắt đầu ở tương lai: thông báo lỗi.
	3c		Thời điểm kết thúc không sau thời điểm bắt đầu: thông báo lỗi.
	Sửa đợt ngập (UC011)
Luồng sự kiện chính (Thành công)	STT	Tác nhân	Hệ thống
	1	Kích nút “Sửa” ở dòng đợt ngập cần sửa	Hiển thị giao diện chứa thông tin hiện tại của đợt ngập.
	2	Chỉnh sửa các trường dữ liệu (*)	Giao diện thay đổi theo thông tin sửa đổi.
	3	Kích nút “Lưu”	Kiểm tra theo BR-01, lưu thay đổi và thông báo sửa thành công.
Luồng sự kiện thay thế	STT	Tác nhân	Hệ thống
	3a		Dữ liệu không hợp lệ: thông báo như các bước 3a – 3c của UC010.
	3b		Có vùng ngập thuộc đợt mà thời gian nằm ngoài thời gian mới của đợt: cảnh báo, liệt kê các vùng đó (BR-01); tác nhân chọn vẫn lưu hoặc quay lại sửa.
	Ẩn, xóa đợt ngập (UC012)
Luồng sự kiện chính (Thành công)	STT	Tác nhân	Hệ thống
	1	Kích nút “Xóa” ở dòng đợt ngập	Kiểm tra đợt ngập đã có vùng ngập hay chưa (BR-08).
	2		Đợt chưa có vùng ngập: hiển thị thông báo xác nhận xóa.
	3	Xác nhận đồng ý xóa	Xóa đợt ngập và thông báo xóa thành công.
Luồng sự kiện thay thế	STT	Tác nhân	Hệ thống
	1a	Kích nút “Hiện lại” ở đợt đã ẩn	Đợt ngập được hiển thị lại trong danh sách chọn.
	2a		Đợt đã có vùng ngập: thông báo “Đợt ngập đã có vùng ngập, chỉ có thể ẩn” và hỏi tác nhân có muốn ẩn không.
	3a	Đồng ý ẩn	Ẩn đợt ngập: không còn trong danh sách chọn khi tạo vùng ngập; các vùng ngập thuộc đợt vẫn giữ nguyên.
	3b	Không xác nhận đồng ý	Không xóa, không ẩn. Đợt ngập giữ nguyên như trước.
Hậu điều kiện	Dữ liệu đợt ngập được cập nhật trên hệ thống. Thao tác được ghi nhật ký (FR-11).
*Dữ liệu đầu vào gồm các trường dữ liệu sau:
STT	Trường dữ liệu	Mô tả	Bắt buộc	Điều kiện hợp lệ	Ví dụ
1	Tên đợt	Input text field	Có	Không để trống.	Mưa lớn 14/10/2026
2	Loại	Combobox	Có	Mưa / Bão / Triều cường / Lũ.	Bão
3	Thời điểm bắt đầu	Date-time picker	Có	Không ở tương lai (BR-01).	14/10/2026 16:00
4	Thời điểm kết thúc	Date-time picker	Không	Sau thời điểm bắt đầu; để trống nếu đợt chưa kết thúc.	15/10/2026 06:00
5	Mô tả	Input textarea	Không		Mưa lớn kéo dài do bão số 5
