## ADDED Requirements

### Requirement: Đăng xuất chỉ xong khi máy chủ xác nhận
Mọi nút đăng xuất trên web SHALL chỉ đưa người dùng về trang đăng nhập khi máy chủ xác nhận đã huỷ phiên. Nếu không có xác nhận, giao diện MUST giữ người dùng ở trang hiện tại, báo đăng xuất chưa xong và cho bấm lại.

#### Scenario: Đăng xuất thành công
- **WHEN** người dùng bấm đăng xuất và máy chủ huỷ phiên
- **THEN** web về trang đăng nhập và `GET /api/me` với cookie cũ trả 401

#### Scenario: Máy chủ từ chối đăng xuất
- **WHEN** người dùng bấm đăng xuất và máy chủ trả 403
- **THEN** web vẫn ở trang hiện tại, báo đăng xuất chưa xong và phiên vẫn còn

#### Scenario: Đăng xuất ở khu quản trị platform
- **WHEN** quản trị platform bấm đăng xuất hoặc "Đăng nhập lại" mà yêu cầu đăng xuất thất bại
- **THEN** web không chuyển về trang đăng nhập và báo đăng xuất chưa xong

### Requirement: Báo lỗi luồng tài khoản đúng nguyên nhân
Các trang đăng xuất, quên mật khẩu và xác minh email SHALL phân biệt hai loại lỗi. **Lỗi mạng** là yêu cầu không nhận được phản hồi; khi đó giao diện báo không kết nối được máy chủ. **Máy chủ từ chối** là nhận được mã lỗi; khi đó thông báo MUST NOT nhắc tới mạng. Trang quên mật khẩu MUST vẫn phản hồi giống hệt nhau dù email có tài khoản hay không.

#### Scenario: Mất mạng khi đăng xuất
- **WHEN** người dùng bấm đăng xuất mà trình duyệt không gửi được yêu cầu
- **THEN** web báo không kết nối được máy chủ, kiểm tra mạng rồi thử lại

#### Scenario: Máy chủ từ chối đăng xuất không bị báo là lỗi mạng
- **WHEN** máy chủ trả 403 cho yêu cầu đăng xuất
- **THEN** thông báo không nhắc tới mạng mà hướng dẫn tải lại trang bằng địa chỉ chính thức của ứng dụng

#### Scenario: Quên mật khẩu gặp lỗi máy chủ
- **WHEN** yêu cầu gửi link đặt lại nhận mã lỗi 500
- **THEN** trang báo có lỗi, thử lại sau, không nhắc tới mạng

#### Scenario: Xác minh email khi mất mạng
- **WHEN** người dùng mở link xác minh mà yêu cầu không tới được máy chủ
- **THEN** trang báo không kết nối được máy chủ, có nút thử lại, và không báo link không hợp lệ
