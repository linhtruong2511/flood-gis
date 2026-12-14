# Yêu cầu chức năng (Functional Requirements)

> Xem thêm [Quy tắc nghiệp vụ](business-rule.md) và [Quy trình xử lý dữ liệu](data-processing-rule.md).

## FR-01. Quản lý đợt ngập

- **Mục tiêu:** gom các vùng ngập cùng nguyên nhân để xem và thống kê theo từng trận mưa, cơn bão hay đợt triều cường.
- **Đầu vào:** tên đợt (ví dụ "Mưa lớn 14/10/2026"), loại (mưa, bão, triều cường, lũ), thời điểm bắt đầu, thời điểm kết thúc, mô tả.
- **Xử lý:** kiểm tra thời gian (BR-01). Đợt đã có vùng ngập chỉ được ẩn, không xóa (BR-08).
- **Đầu ra:** đợt ngập có trong danh sách để chọn khi tạo vùng ngập và khi lọc.
- **Tiêu chí chấp nhận:** tạo đợt "Bão số 5" và gán 3 vùng ngập vào đó. Lọc theo đợt này thì hiện đúng 3 vùng.

## FR-02. Quản lý vùng ngập

- **Mục tiêu:** ghi nhận ngập ở đâu, lan tới đâu, sâu bao nhiêu và kéo dài bao lâu.
- **Đầu vào:**
  - Ranh giới ngập: vẽ đa giác trên bản đồ. Nếu chưa khảo sát được ranh giới thì chấm một điểm và nhập bán kính ước tính (BR-04).
  - Đợt ngập (tùy chọn).
  - Thời điểm bắt đầu, thời điểm kết thúc (để trống nếu đang ngập).
  - Độ sâu lớn nhất và độ sâu trung bình (cm).
  - Nguồn tin (khảo sát, người dân báo, ảnh chụp, cảm biến), ghi chú, ảnh hiện trường.
- **Xử lý:** kiểm tra ranh giới (BR-04), thời gian (BR-01), độ sâu (BR-02). Cảnh báo nếu trùng với một vùng đã có để người nhập xác nhận đây là lần ngập mới hay vùng cũ (BR-07). Nếu vùng lấn sang đơn vị hành chính khác thì vẫn lưu và thông báo tới cán bộ phụ trách đơn vị đó (BR-10). Tự tính diện tích, thời gian ngập và mức ngập (BR-03). Sau khi lưu, chạy quy trình ở mục 4.2. Khi nước lan rộng hay rút bớt, cán bộ sửa ranh giới và độ sâu. Vùng nhập sai thì hủy, không xóa (BR-08).
- **Đầu ra:** vùng ngập hiện trên bản đồ, kèm danh sách các xã bị ngập do hệ thống tự xác định.
- **Ngoại lệ:** đa giác tự cắt, quá nhỏ hoặc nằm ngoài khu vực quản lý. Cán bộ có vùng không có phần nào nằm trong các đơn vị được giao (BR-09).
- **Tiêu chí chấp nhận:** vẽ một vùng trải qua hai phường A và B, độ sâu lớn nhất 35 cm, ngập từ 18:00 đến 21:30. Hệ thống lưu thành công với mức Nặng, thời gian ngập 3,5 giờ, và liệt kê cả A lẫn B kèm diện tích ngập của từng phường. Nếu cán bộ chỉ được giao phường A thì vùng vẫn được lưu và cán bộ phụ trách phường B nhận được thông báo.

## FR-03. Tra cứu vùng ngập

- **Mục tiêu:** tìm các vùng ngập thỏa điều kiện. Mọi tiêu chí lọc nằm trong một chức năng duy nhất.
- **Đầu vào:** Đợt ngập. Đơn vị hành chính (tỉnh, xã). Khoảng thời gian. Mức ngập hoặc khoảng độ sâu. Trạng thái (đang ngập, đã rút). Tên đường đi qua vùng ngập. Vùng không gian: một vùng vẽ trên bản đồ, hoặc bán kính R mét quanh vị trí hiện tại hay một điểm được chọn.
- **Xử lý:** trả về các vùng ngập có phần giao với vùng không gian hoặc đơn vị hành chính đã chọn và thỏa các điều kiện còn lại. Bán kính mặc định 500 m, tối đa 5 km (đề xuất).
- **Đầu ra:** danh sách gồm mã, đợt ngập, các xã bị ngập, diện tích (ha), độ sâu lớn nhất, mức ngập, thời gian, trạng thái. Có sắp xếp, phân trang, và đồng thời làm nổi bật trên bản đồ.
- **Ngoại lệ:** không có kết quả thì thông báo. Vùng vẽ không hợp lệ thì yêu cầu vẽ lại.
- **Tiêu chí chấp nhận:** lọc "xã A, tháng 10/2026, độ sâu trên 30 cm" thì chỉ trả về các vùng có phần nằm trong xã A, độ sâu lớn nhất trên 30 cm và có ngập trong tháng 10.

## FR-04. Xem chi tiết một vùng ngập

- **Đầu vào:** một vùng ngập được chọn từ bản đồ hoặc danh sách.
- **Đầu ra:** thông tin vùng ngập và ranh giới trên bản đồ. Bảng các xã bị ngập, mỗi xã có diện tích ngập (ha) và tỷ lệ so với diện tích xã. Các lần ngập trước đây có ranh giới chồng lên cùng khu vực. Nút mở danh sách đối tượng bị ảnh hưởng (FR-05).
- **Tiêu chí chấp nhận:** một vùng 12 ha, trong đó 8 ha thuộc xã A (diện tích xã 400 ha) và 4 ha thuộc xã B. Bảng ghi xã A: 8 ha, 2%. Xã B: 4 ha, kèm tỷ lệ tương ứng.

## FR-05. Xác định khu vực bị ảnh hưởng

- **Mục tiêu:** cho biết vùng ngập phủ lên những đơn vị hành chính, đường và công trình nào.
- **Đầu vào:** một vùng ngập, hoặc nhiều vùng theo bộ lọc (ví dụ tất cả vùng đang ngập, hoặc cả một đợt ngập). Có thể nhập thêm khoảng lân cận (m) để xem đối tượng nằm sát vùng ngập.
- **Xử lý:** chồng vùng ngập lên dữ liệu nền theo BR-05, tính khi xem và không lưu kết quả. Nhiều vùng thì gộp lại trước để không đếm trùng.
- **Đầu ra:**
  - Đơn vị hành chính bị ngập: diện tích ngập (ha), tỷ lệ diện tích bị ngập (%).
  - Đoạn đường bị ngập: tên, loại đường, chiều dài nằm trong vùng (m).
  - Công trình bị ngập: trường học, bệnh viện, trụ sở UBND...
  - Nếu có khoảng lân cận: công trình gần vùng ngập, kèm khoảng cách tới ranh giới.
  - Tất cả được tô nổi bật trên bản đồ.
- **Ngoại lệ:** chưa có dữ liệu nền (đường, công trình) thì báo rõ lớp nào còn thiếu.
- **Tiêu chí chấp nhận:** trường học nằm trong ranh giới vùng ngập có trong danh sách "bị ngập". Trường học cách ranh giới 80 m chỉ xuất hiện khi chọn khoảng lân cận từ 80 m trở lên.

## FR-06. Xem bản đồ vùng ngập

- **Hiển thị:** lớp vùng ngập tô màu theo mức ngập, viền khác nhau cho đang ngập và đã rút, vùng có ranh giới ước tính vẽ nét đứt. Lớp ranh giới hành chính, tô đậm các xã đang có ngập. Lớp nền đường và công trình. Có chú giải.
- **Tương tác:** bấm vào vùng thì hiện tóm tắt và đường dẫn sang FR-04. Chọn ngày, khoảng ngày hoặc đợt ngập thì chỉ hiện các vùng ngập trong thời gian đó. Bản đồ tần suất ngập (chồng nhiều đợt) là tùy chọn (Could).
- **Tiêu chí chấp nhận:** chọn ngày 15/10/2026 thì chỉ hiện các vùng có thời gian ngập rơi vào ngày đó, và chỉ các xã chứa những vùng này được tô đậm.

## FR-07. Thống kê, lập báo cáo thiệt hại

- **Đầu vào:** khoảng thời gian hoặc đợt ngập, cấp và đơn vị hành chính.
- **Xử lý:** báo cáo hiển thị trên màn hình được tính khi xem. Cán bộ có thể chốt báo cáo: hệ thống lưu kết quả thành một phiên bản mới, không sửa, không xóa (BR-11). Có thể xem lại và xuất từng phiên bản đã chốt.
- **Đầu ra:**
  - Theo đơn vị hành chính: số vùng ngập, tổng diện tích ngập (ha), tỷ lệ diện tích bị ngập (%), độ sâu lớn nhất, tổng giờ ngập, số vùng theo từng mức.
  - Theo đợt ngập: tổng diện tích ngập, số xã bị ảnh hưởng, số km đường và số công trình bị ngập.
  - Khu vực ngập lặp lại: phần diện tích bị ngập từ N đợt trở lên trong kỳ.
  - Biểu đồ diện tích ngập theo tháng.
- **Tiêu chí chấp nhận:** tổng diện tích ngập của các xã bằng diện tích các vùng ngập sau khi gộp, phần chồng nhau không bị cộng hai lần. Chốt báo cáo tháng 10/2026 của xã A hai lần thì có phiên bản 1 và phiên bản 2; sửa một vùng ngập sau khi chốt thì phiên bản 1 vẫn giữ số liệu cũ.

## FR-08. Nhập vùng ngập từ file

- **Đầu vào:** file GeoJSON, Shapefile nén .zip hoặc KML (ranh giới đo bằng GPS hay vẽ trên Google Earth). File CSV chỉ dùng cho vùng ước tính (tọa độ tâm và bán kính). Có file mẫu để tải về.
- **Xử lý:** đọc hệ tọa độ của file và chuyển về hệ lưu trữ (BR-06). Kiểm tra từng vùng theo BR-01, BR-02, BR-04, BR-07. Cán bộ chỉ nhập vùng có ít nhất một phần nằm trong các đơn vị được giao (BR-09); vùng lấn sang đơn vị khác thì gửi thông báo (BR-10). Cho xem trước trên bản đồ rồi mới nhập. Chỉ nhập các vùng hợp lệ.
- **Đầu ra:** báo cáo số vùng đã nhập, số vùng lỗi và lý do lỗi của từng vùng.
- **Tiêu chí chấp nhận:** file 20 vùng có 2 đa giác tự cắt thì nhập 18 vùng và báo 2 lỗi kèm số thứ tự.

## FR-09. Xuất dữ liệu

- **Đầu vào:** kết quả tra cứu (FR-03), kết quả ảnh hưởng (FR-05) hoặc bảng thống kê (FR-07), kể cả phiên bản báo cáo đã chốt, giữ nguyên bộ lọc đang dùng.
- **Đầu ra:** file GeoJSON, Shapefile (.zip), KML hoặc CSV mở được bằng Excel, tiếng Việt không lỗi font.
- **Điều kiện:** phải đăng nhập tài khoản, kể cả Người dân. Người dân chưa đăng nhập được yêu cầu đăng nhập rồi quay lại kết quả đang xem.

## FR-10. Quản lý dữ liệu nền

- **Nội dung:** nạp và cập nhật các lớp ranh giới hành chính (kèm diện tích từng đơn vị), mạng lưới đường, công trình. Mỗi lớp ghi nguồn và ngày cập nhật.
- **Xử lý:** sau khi cập nhật một lớp, kết quả ảnh hưởng của các vùng ngập liên quan tự phản ánh dữ liệu mới vì được tính khi xem, không lưu (mục 4.2).
- **Tiêu chí chấp nhận:** thêm một trường học mới nằm trong ranh giới một vùng đang ngập, thì FR-05 của vùng đó có trường học này.

## FR-11. Quản lý tài khoản và phân quyền

- **Nội dung:** đăng nhập, đăng xuất, đổi mật khẩu. Quản trị viên tạo và khóa tài khoản, gán vai trò và một hoặc nhiều đơn vị hành chính phụ trách (cấp tỉnh hoặc xã). Người dân xem bản đồ, tra cứu không cần đăng nhập; chỉ cần tài khoản khi xuất dữ liệu (FR-09). Quyền theo BR-09.
- **Nhật ký (Should):** ghi lại ai tạo, sửa, hủy đợt ngập hoặc vùng ngập, vào lúc nào, giá trị cũ và mới (kể cả ranh giới cũ).
- **Tiêu chí chấp nhận:** Người dân xem được bản đồ mà không cần đăng nhập, nhưng không thấy nút tạo, sửa, và gọi trực tiếp chức năng sửa cũng bị từ chối.
