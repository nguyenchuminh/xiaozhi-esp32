# Xiaozhi ESP32 — Bản cá nhân hóa tiếng Việt

Đây là bản fork cá nhân của [xiaozhi-esp32](https://github.com/78/xiaozhi-esp32) (78/xiaozhi-esp32), một trợ lý AI giọng nói chạy trên ESP32, đã được chỉnh để mặc định dùng **tiếng Việt** ngay khi build. Tài liệu gốc bằng tiếng Anh/Trung/Nhật vẫn còn nguyên trong [README.md](README.md), [README_zh.md](README_zh.md), [README_ja.md](README_ja.md) — file này chỉ ghi lại **những gì đã thay đổi/nên biết cho việc dùng cá nhân**.

## 1. Những gì đã chỉnh trong bản này

- **`main/Kconfig.projbuild`**: đổi `Default Language` từ `LANGUAGE_ZH_CN` sang `LANGUAGE_VI_VN`. Khi chạy `idf.py menuconfig` lần đầu (hoặc build thẳng với sdkconfig mặc định), thiết bị sẽ hiển thị chữ và phát giọng nói tiếng Việt (`main/assets/locales/vi-VN/`) — bộ giọng đọc tiếng Việt (chào mừng, kích hoạt, lỗi SIM, cấu hình Wi-Fi, đếm số...) **đã có sẵn đầy đủ** trong repo gốc, không cần tự thu âm.
- **Git remote**: `origin` gốc trỏ tới `78/xiaozhi-esp32` đã đổi tên thành `upstream` để tránh push nhầm. Nhánh làm việc hiện tại là `vi-personal`. Bạn tự thêm remote riêng của mình khi sẵn sàng đẩy lên GitHub cá nhân (xem mục 5).

Mọi thứ khác (board, giao thức, MCP...) giữ nguyên như upstream — bạn chỉnh tiếp theo nhu cầu phần cứng thực tế.

## 2. Cách build & flash

Có 2 hướng, tùy bạn có muốn cài môi trường dev hay không.

### Cách nhanh (không cần cài ESP-IDF)
Dùng công cụ flash online của tác giả gốc (hướng dẫn trong README.md, mục "Beginner's Firmware Flashing Guide"). Cách này build sẵn theo board bạn chọn — nhưng sẽ dùng **cấu hình ngôn ngữ mặc định của bản build sẵn đó**, chưa chắc là tiếng Việt. Nếu muốn chắc chắn dùng đúng bản đã Việt hóa ở đây, nên build thủ công theo cách dưới.

### Build thủ công (khuyến nghị cho bản cá nhân này)
Yêu cầu: [ESP-IDF v6.0.2](https://github.com/espressif/esp-idf/releases/tag/v6.0.2) trở lên (hoặc VSCode/Cursor + extension ESP-IDF).

```bash
# Kích hoạt môi trường ESP-IDF trước (export.sh / export.ps1 tùy hệ điều hành)
idf.py set-target esp32s3   # đổi theo chip thực tế: esp32, esp32c3, esp32c6, esp32s3, esp32p4...
idf.py menuconfig           # vào "Xiaozhi Assistant" để chọn board, xác nhận Default Language = Vietnamese
idf.py build
idf.py -p COMx flash monitor   # Windows: COM port thực tế, vd COM5
```

Trong `menuconfig`, mục quan trọng cần kiểm tra:
- `Xiaozhi Assistant` → `Default Language` → phải là **Vietnamese** (đã đổi mặc định, chỉ cần xác nhận).
- `Xiaozhi Assistant` → `Target Board` → chọn đúng board phần cứng bạn có.

## 3. Máy chủ (server) — không bắt buộc tự host

Mặc định, firmware trỏ tới server chính thức `xiaozhi.me` (`CONFIG_OTA_URL` trong `main/Kconfig.projbuild`). Người dùng cá nhân **đăng ký tài khoản miễn phí** tại đó là dùng được ngay, không cần tự dựng `xiaozhi-server`. Việc cấu hình **persona/nhân cách AI, giọng đọc TTS, prompt hệ thống** cho tiếng Việt được làm trên web console của tài khoản đó sau khi thiết bị kích hoạt (activation), không nằm trong firmware này.

Nếu sau này muốn tự chủ hoàn toàn (chạy LLM/TTS/ASR riêng, không phụ thuộc server của tác giả), cần dựng thêm dự án backend riêng (không nằm trong repo `xiaozhi-esp32` này) và đổi `CONFIG_OTA_URL` trỏ về server của bạn.

## 4. Giới hạn về "từ đánh thức" (wake word) tiếng Việt

Cần lưu ý một giới hạn kỹ thuật, không phải lỗi có thể sửa bằng code:

- Chế độ **Wakenet mặc định** (`USE_ESP_WAKE_WORD` / `USE_AFE_WAKE_WORD`) dùng mô hình nhận diện từ đánh thức **đã huấn luyện sẵn** của Espressif (ESP-SR), đóng gói cứng trong firmware theo board — không chọn được câu tiếng Việt tùy ý qua `menuconfig`.
- Chế độ **Custom Wake Word** (`USE_CUSTOM_WAKE_WORD`, dùng MultiNet) cho phép đặt từ đánh thức tùy chọn, nhưng mô hình nhận diện âm vị (MultiNet) của ESP-SR hiện chỉ có bản **tiếng Trung (pinyin)** và **tiếng Anh (phonetic)** chính thức — chưa có mô hình âm vị tiếng Việt. Muốn thử nghiệm, phải đánh vần từ đánh thích theo cách phát âm gần đúng bằng ký tự tiếng Anh (ví dụ đặt trong `CUSTOM_WAKE_WORD`), độ chính xác sẽ không cao như tiếng Trung/Anh bản địa.
- Thực tế nên dùng: giữ nguyên từ đánh thức mặc định của board (thường là "Xiaozhi" / "Hi ESP" tùy model), phần **hội thoại và phản hồi giọng nói** vẫn hoàn toàn bằng tiếng Việt nhờ cấu hình `LANGUAGE_VI_VN` + server. Đây là điểm khác giữa "ngôn ngữ giao diện/giọng nói" (đã Việt hóa đầy đủ) và "ngôn ngữ từ đánh thức" (bị giới hạn bởi mô hình DSP có sẵn).

## 5. Khi muốn đẩy lên GitHub cá nhân

Repo này hiện có remote `upstream` trỏ về bản gốc của tác giả. Khi bạn tạo fork/repo riêng trên GitHub:

```bash
git remote add origin https://github.com/<tai-khoan-cua-ban>/xiaozhi-esp32.git
git push -u origin vi-personal
```

Sau đó có thể đồng bộ cập nhật từ bản gốc bất cứ lúc nào bằng:

```bash
git fetch upstream
git merge upstream/main
```

## 6. Việc tiếp theo gợi ý

- Chọn board thực tế bạn sẽ dùng (breadboard DIY, ESP32-S3-BOX-3, M5Stack CoreS3...) và set đúng `Target Board`.
- Nếu build lỗi thiếu component `esp-sr` hoặc submodule, chạy lại `idf.py fullclean` rồi `idf.py build`.
- Đọc thêm [docs/websocket.md](docs/websocket.md) hoặc [docs/mqtt-udp.md](docs/mqtt-udp.md) nếu cần hiểu giao thức kết nối thiết bị ⇄ server.
