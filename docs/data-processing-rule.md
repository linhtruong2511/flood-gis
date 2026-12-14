# 4.2. Quy trình xử lý dữ liệu

> Thuộc mục **4. Quy tắc nghiệp vụ và quy trình xử lý dữ liệu** — xem thêm [Quy tắc nghiệp vụ](business-rule.md) và [Yêu cầu chức năng](function-requirement.md).

Khi một vùng ngập được lưu hoặc sửa (FR-02, FR-08), hệ thống chạy lần lượt:

1. Kiểm tra ranh giới, thời gian, độ sâu (BR-01, BR-02, BR-04, BR-06). Sai thì dừng và báo lỗi.
2. Kiểm tra trùng vùng (BR-07). Nếu trùng thì cảnh báo và chờ người nhập xác nhận đây là lần ngập mới hay vùng cũ.
3. Tính diện tích, thời gian ngập và mức ngập (BR-01, BR-03).
4. Xác định các đơn vị hành chính giao với vùng ngập, diện tích và tỷ lệ ngập của từng đơn vị (BR-05) để kiểm tra quyền (BR-09), xác định đơn vị bị lấn sang cần thông báo (BR-10) và hiển thị cho người nhập; không lưu kết quả.
5. Hiển thị vùng ngập trên bản đồ: trạng thái đang ngập hoặc đã rút của vùng theo thời điểm kết thúc, và các xã đang có ngập, đều lấy trực tiếp từ dữ liệu hiện tại.
6. Nếu vùng lấn sang đơn vị hành chính không thuộc phạm vi người nhập, ghi thông báo cho cán bộ phụ trách đơn vị đó trong cùng giao dịch với việc lưu vùng (BR-10).

Kết quả ảnh hưởng (đơn vị hành chính, đường, công trình bị ngập theo BR-05) không được lưu, ngoại lệ duy nhất là báo cáo do cán bộ chốt (BR-11). Hệ thống tính khi người dùng xem (FR-04, FR-05, FR-07) từ ranh giới vùng ngập và dữ liệu nền hiện tại, nên khi dữ liệu nền được cập nhật (FR-10) không cần tính lại.
