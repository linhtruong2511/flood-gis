# 4.1. Quy tắc nghiệp vụ

> Thuộc mục **4. Quy tắc nghiệp vụ và quy trình xử lý dữ liệu** — xem thêm [Quy trình xử lý dữ liệu](data-processing-rule.md).

## BR-01. Thời gian ngập

- Bắt buộc có thời điểm bắt đầu, không được ở tương lai. Thời điểm kết thúc phải sau thời điểm bắt đầu. Để trống nghĩa là đang ngập.
- Thời gian ngập (giờ) = kết thúc − bắt đầu. Nếu đang ngập thì tính đến thời điểm hiện tại.
- Nếu vùng ngập thuộc một đợt ngập mà thời gian nằm ngoài thời gian của đợt thì hệ thống cảnh báo.

## BR-02. Độ sâu

- Đơn vị cm, số nguyên, lớn hơn 0 và tối đa 300 (đề xuất).
- Độ sâu lớn nhất là bắt buộc. Độ sâu trung bình có thể để trống, nếu có thì không được lớn hơn độ sâu lớn nhất.
- Mở rộng (Could): cho nhập nhiều điểm đo độ sâu bên trong vùng, khi đó độ sâu lớn nhất và trung bình được tính từ các điểm đo.

## BR-03. Mức ngập

Mức ngập xét theo độ sâu lớn nhất của vùng.

| Mức | Độ sâu lớn nhất (cm) | Ý nghĩa với giao thông |
| --- | --- | --- |
| Nhẹ | dưới 15 | Đi lại được, chậm |
| Trung bình | 15 đến dưới 30 | Xe máy khó đi |
| Nặng | 30 đến dưới 50 | Xe máy dễ chết máy, ô tô con khó đi |
| Rất nặng | từ 50 trở lên | Không nên lưu thông |

## BR-04. Ranh giới vùng ngập

- Ranh giới là đa giác khép kín, không tự cắt. Một vùng ngập có thể gồm nhiều mảnh rời nhau.
- Diện tích tối thiểu 100 m² (đề xuất).
- Vùng nằm hoàn toàn ngoài khu vực quản lý thì bị từ chối. Phần vượt ra ngoài thì bị cắt bỏ, kèm thông báo.
- Có hai loại ranh giới. Đo đạc: đa giác vẽ tay hoặc nhập từ file. Ước tính: vòng tròn quanh một điểm với bán kính nhập tay, dùng khi chưa khảo sát được. Vùng ước tính được đánh dấu và nên thay bằng ranh giới đo đạc khi có.
- Diện tích và khoảng cách tính bằng đơn vị thật trên mặt đất (m, m², ha), không tính theo độ kinh vĩ.

## BR-05. Khu vực và đối tượng bị ảnh hưởng

- Đơn vị hành chính bị ngập nếu giao với vùng ngập. Diện tích ngập của đơn vị là diện tích phần giao. Tỷ lệ bị ngập = diện tích phần giao / diện tích đơn vị. Một vùng ngập có thể thuộc nhiều xã.
- Đường: chiều dài ngập chỉ tính phần nằm trong vùng ngập.
- Công trình bị ngập nếu nằm trong hoặc chạm vào vùng ngập. Nếu người dùng chọn khoảng lân cận, công trình nằm trong khoảng đó được liệt kê riêng là "gần vùng ngập".
- Khi xét nhiều vùng ngập cùng lúc, gộp các vùng trước rồi mới đo, đếm. Mỗi đối tượng chỉ được đếm một lần, diện tích chồng nhau không cộng hai lần.
- Vùng ngập đã hủy không được tính.

## BR-06. Tọa độ

- Tọa độ lưu theo một hệ thống nhất. Dữ liệu theo hệ khác (ví dụ VN-2000) được chuyển đổi khi lưu.
- Đơn vị hành chính của vùng ngập do hệ thống tự xác định từ ranh giới, không nhập tay.

## BR-07. Trùng vùng

- Vùng mới chồng từ 50% diện tích trở lên (đề xuất) với một vùng khác có thời gian ngập giao nhau thì hệ thống cảnh báo người tạo vùng, vì có thể đây là cùng một lần ngập. Người tạo xác nhận đây là lần ngập mới (lưu thành vùng mới) hay chỉ là vùng cũ (cập nhật vùng cũ). Tỷ lệ 50% tính trên diện tích của vùng mới.

## BR-08. Ẩn và hủy

- Đợt ngập đã có vùng ngập chỉ được ẩn, không xóa.
- Vùng ngập nhập sai được đánh dấu hủy: không hiện trên bản đồ, không tính vào thống kê, nhưng vẫn giữ trong lịch sử. Quản trị viên khôi phục được.

## BR-09. Phân quyền theo vai trò và đơn vị

- Chỉ quản trị viên mới có quyền tạo mới đợt ngập mới
- Cán bộ chỉ được phép xem và lựa chọn vùng ngập từ danh sách các đợt ngập sẵn có
- Cán bộ được giao một hoặc nhiều đơn vị hành chính, ở cấp tỉnh hoặc xã. Đơn vị cấp tỉnh bao gồm các xã trực thuộc.
- Cán bộ chỉ thêm vùng ngập và nhập vùng từ file khi vùng có ít nhất một phần nằm trong các đơn vị được giao; khi sửa hoặc hủy mềm vùng ngập, chỉ người tạo vùng ngập (`created_by`) mới có quyền thực hiện (áp dụng cho cả Quản trị viên và Cán bộ; Cán bộ đồng thời vẫn phải thuộc phạm vi đơn vị được giao). Vùng không có phần nào nằm trong các đơn vị được giao thì bị từ chối.
- Quản trị viên vẫn có quyền khôi phục vùng ngập đã hủy theo BR-08.
- Người dân xem bản đồ, tra cứu, xem chi tiết và khu vực bị ảnh hưởng không cần đăng nhập. Xuất dữ liệu thì phải đăng nhập tài khoản.

## BR-10. Thông báo giữa các đơn vị

- Vùng ngập lấn sang đơn vị hành chính không nằm trong các đơn vị được giao cho người nhập vẫn được lưu.
- Hệ thống gửi thông báo tới các cán bộ có phạm vi bao gồm đơn vị bị lấn sang, trực tiếp hoặc qua đơn vị cấp trên (ví dụ cán bộ cấp tỉnh). Thông báo nêu vùng ngập, đơn vị bị lấn sang, người nhập và thời điểm.
- Thông báo được tạo khi thêm vùng, nhập vùng từ file, hoặc khi sửa ranh giới làm vùng lấn sang thêm đơn vị khác.
- Người nhận xem được danh sách thông báo và đánh dấu đã đọc (UC025). Thông báo được ghi cùng lúc với việc lưu vùng, nên không có vùng đã lưu mà thiếu thông báo.

## BR-11. Báo cáo chốt theo phiên bản

- Báo cáo thiệt hại (FR-07) hiển thị trên màn hình được tính khi xem, không lưu. Chỉ khi Cán bộ hoặc Quản trị viên chốt thì kết quả mới được lưu.
- Mỗi lần chốt tạo một phiên bản mới (1, 2, 3...) cho cùng loại báo cáo và cùng tham số. Phiên bản gồm: loại báo cáo, tham số, kết quả, người chốt, thời điểm chốt.
- Phiên bản đã chốt không sửa, không xóa. Muốn thay đổi số liệu thì chốt phiên bản mới.
- Phiên bản được xem lại và xuất file (FR-09); số liệu giữ nguyên dù vùng ngập hoặc dữ liệu nền thay đổi sau đó.
- Cán bộ và Quản trị viên được xem các phiên bản đã chốt (đề xuất).
