# Hướng dẫn triển khai NTPEXION trên Windows với XAMPP (Apache Reverse Proxy)

Tài liệu này hướng dẫn từng bước đưa ứng dụng chạy thực tế trên máy Windows đã cài **XAMPP (Apache)** theo mô hình chuẩn:

- **Node.js + Express** chạy ngầm trên cổng nội bộ **`127.0.0.1:3000`** (không mở trực tiếp ra mạng ngoài).
- **Apache trong XAMPP** đứng phía trước ở cổng **80 / 443**, làm Reverse Proxy chuyển tiếp yêu cầu (kể cả đường dẫn con như `/khaothi` và luồng thông báo thời gian thực SSE) về Node.js.
- **SQLite (`better-sqlite3`)** lưu dữ liệu tại thư mục bền vững bên ngoài thư mục mã nguồn (ví dụ `C:\ntpexion-data\exam_system.db`) để không mất dữ liệu khi cập nhật code.

---

## Mục lục

1. [Cài đặt Node.js 22 trên Windows](#1-cài-đặt-nodejs-22-trên-windows)
2. [Chuẩn bị mã nguồn và biến môi trường `.env`](#2-chuẩn-bị-mã-nguồn-và-biến-môi-trường-env)
3. [Xử lý khi cài `better-sqlite3` trên Windows](#3-xử-lý-khi-cài-better-sqlite3-trên-windows)
4. [Build bản Production & Chạy thử](#4-build-bản-production--chạy-thử)
5. [Cấu hình Apache Reverse Proxy trong XAMPP](#5-cấu-hình-apache-reverse-proxy-trong-xampp)
6. [Chạy nền & Tự khởi động cùng Windows (PM2 hoặc NSSM)](#6-chạy-nền--tự-khởi-động-cùng-windows-pm2-hoặc-nssm)
7. [Sao lưu và Phục hồi dữ liệu SQLite](#7-sao-lưu-và-phục-hồi-dữ-liệu-sqlite)
8. [Xử lý sự cố thường gặp](#8-xử-lý-sự-cố-thường-gặp)

---

## 1. Cài đặt Node.js 22 trên Windows

1. Tải **Node.js 22 LTS (64-bit Windows Installer `.msi`)** tại: https://nodejs.org/
2. Chạy file cài đặt và giữ tùy chọn mặc định (**Add to PATH** được bật sẵn).
3. Mở **Command Prompt (CMD)** hoặc **PowerShell** và kiểm tra:
   ```bat
   node -v
   npm -v
   ```
   Kết quả mong đợi: `v22.x.x` (khuyên dùng đúng nhánh **Node 22 LTS** để `better-sqlite3` tự tải được bản native dựng sẵn, không cần biên dịch C++).

---

## 2. Chuẩn bị mã nguồn và biến môi trường `.env`

1. Đặt thư mục ứng dụng tại nơi cố định trên Windows, ví dụ:
   ```text
   C:\apps\ntpexion
   ```
2. Tạo thư mục dữ liệu bền vững **bên ngoài** thư mục mã nguồn (để khi cập nhật code hoặc xóa `dist/` không ảnh hưởng dữ liệu bài thi, câu hỏi, ảnh, tài liệu):
   ```bat
   mkdir C:\ntpexion-data
   ```
3. Sao chép file `.env.example` thành `.env`:
   ```bat
   cd /d C:\apps\ntpexion
   copy .env.example .env
   ```
4. Sinh chuỗi `SESSION_SECRET` ngẫu nhiên an toàn bằng Node:
   ```bat
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```
5. Mở `.env` bằng Notepad / VS Code và điền các giá trị phù hợp:
   ```env
   NODE_ENV="production"
   PORT="3000"
   HOST="127.0.0.1"

   # Đặt "/khaothi" nếu chạy kiểu http://localhost/khaothi
   # Đặt "/" nếu chạy cả tên miền / VirtualHost riêng
   BASE_PATH="/khaothi"

   # Dán chuỗi random vừa sinh ở bước 4
   SESSION_SECRET="dan_chuoi_ngau_nhien_64_ky_tu_tro_len_vao_day"

   # Đặt file SQLite ở thư mục dữ liệu bền vững ngoài thư mục code
   DB_PATH="C:\ntpexion-data\exam_system.db"

   # Giới hạn tải lên Word/Excel/tài liệu (MB)
   UPLOAD_MAX_MB="15"
   ```
   > **Lưu ý quan trọng:**
   > - Nếu muốn tạo sẵn tài khoản Admin đầu tiên ngay khi server chạy lần đầu, bạn có thể điền `DEFAULT_ADMIN_USERNAME`, `DEFAULT_ADMIN_FULL_NAME`, `DEFAULT_ADMIN_PASSWORD` trong `.env`. Nếu để trống, khi mở web lần đầu hệ thống sẽ hiện màn hình khởi tạo Admin.
   > - Không đặt API key bí mật hay `SESSION_SECRET` thật vào `.env.example` hay mã nguồn frontend.

---

## 3. Xử lý khi cài `better-sqlite3` trên Windows

Chạy cài đặt thư viện:
```bat
cd /d C:\apps\ntpexion
npm install
```

Thông thường trên **Node.js 22 LTS 64-bit**, `better-sqlite3` sẽ tải trực tiếp file `.node` đã biên dịch sẵn (`prebuild-install`) rất nhanh. Nếu gặp lỗi `node-gyp` / `gyp ERR! find VS` / `Cannot find module better_sqlite3.node`:

- **Cách 1 (Khuyến nghị — nhanh nhất):**
  Gỡ phiên bản Node quá mới (như Node 23/25 nightly) hoặc quá cũ, cài lại đúng **Node.js 22 LTS (64-bit)**, rồi chạy:
  ```bat
  rmdir /s /q node_modules
  npm install
  ```
- **Cách 2 (Biên dịch native từ mã nguồn nếu máy không tải được prebuild):**
  1. Cài **Visual Studio Build Tools** (chọn workload **Desktop development with C++** — có MSVC compiler + Windows SDK).
  2. Cài **Python 3** (bật *Add python.exe to PATH*).
  3. Mở **Command Prompt mới** và chạy lại:
     ```bat
     cd /d C:\apps\ntpexion
     npm rebuild better-sqlite3
     ```
  4. Kiểm tra `better-sqlite3` nạp thành công:
     ```bat
     node -e "const DB=require('better-sqlite3'); console.log('SQLite OK', typeof DB);"
     ```

---

## 4. Build bản Production & Chạy thử

Mỗi khi thay đổi code hoặc thay đổi `BASE_PATH` trong `.env`, chạy lệnh build gộp (biên dịch frontend Vite ra `dist\` và server TypeScript ra `dist-server\server.js` bằng `esbuild`):

```bat
cd /d C:\apps\ntpexion
npm run build
```

Sau khi build xong, bạn có thể chạy ứng dụng bằng **Node thuần** (không cần `tsx`) theo một trong hai cách:

- **Cách 1:** Nhấp đúp hoặc chạy `start.bat` (script sẽ kiểm tra Node 22, kiểm tra `node_modules` / `.env` / bản build và khởi động server).
- **Cách 2:** Chạy trực tiếp trong CMD:
  ```bat
  set NODE_ENV=production
  node dist-server\server.js
  ```

Kiểm tra nhanh máy chủ nội bộ đang phản hồi:
- Nếu `BASE_PATH="/khaothi"`: mở PowerShell/CMD kiểm tra `curl http://127.0.0.1:3000/khaothi/api/auth/bootstrap-status`
- Nếu `BASE_PATH="/"`: `curl http://127.0.0.1:3000/api/auth/bootstrap-status`

> **Lưu ý khi triển khai chỉ mang thư mục đã build sang máy khác:** Copy toàn bộ thư mục dự án (trừ `data/` nếu đã dùng `DB_PATH` ngoài), file `.env`, rồi chạy `start.bat` (script sẽ tự gọi `npm install --omit=dev` nếu thiếu `node_modules`).

---

## 5. Cấu hình Apache Reverse Proxy trong XAMPP

### Bước 5.1: Bật các module proxy cần thiết trong Apache

1. Mở file `C:\xampp\apache\conf\httpd.conf` bằng Notepad (chạy quyền Administrator nếu XAMPP nằm trong ổ cần quyền).
2. Tìm và **bỏ dấu `#` ở đầu dòng** cho **5 module** sau:
   ```apache
   LoadModule headers_module modules/mod_headers.so
   LoadModule proxy_module modules/mod_proxy.so
   LoadModule proxy_http_module modules/mod_proxy_http.so
   LoadModule proxy_wstunnel_module modules/mod_proxy_wstunnel.so
   LoadModule rewrite_module modules/mod_rewrite.so
   ```

### Bước 5.2: Thêm cấu hình Reverse Proxy

Bạn có thể xem file mẫu sẵn trong dự án tại **`deploy\apache-xampp.conf`**.

#### Trường hợp 1: Chạy dưới đường dẫn con `http://localhost/khaothi` (hoặc `http://ten-mien-truong/khaothi`)

Đảm bảo `.env` có `BASE_PATH="/khaothi"` và bạn đã chạy `npm run build`. Thêm vào **cuối file** `C:\xampp\apache\conf\httpd.conf`:

```apache
<IfModule mod_proxy.c>
    ProxyRequests Off
    ProxyPreserveHost On
    ProxyTimeout 3600

    RequestHeader set X-Forwarded-Proto "http"
    <IfModule mod_ssl.c>
        RequestHeader set X-Forwarded-Proto "https" env=HTTPS
    </IfModule>

    # Luồng thông báo thời gian thực (SSE): tắt buffering để học sinh nhận chuông báo ngay lập tức
    ProxyPass "/khaothi/api/notifications/stream" "http://127.0.0.1:3000/khaothi/api/notifications/stream" flushpackets=on disablereuse=on timeout=3600
    ProxyPassReverse "/khaothi/api/notifications/stream" "http://127.0.0.1:3000/khaothi/api/notifications/stream"

    # (Tùy chọn WebSocket nếu có)
    ProxyPass "/khaothi/ws" "ws://127.0.0.1:3000/khaothi/ws"
    ProxyPassReverse "/khaothi/ws" "ws://127.0.0.1:3000/khaothi/ws"

    # Toàn bộ API & React SPA
    ProxyPass "/khaothi" "http://127.0.0.1:3000/khaothi" timeout=300
    ProxyPassReverse "/khaothi" "http://127.0.0.1:3000/khaothi"

    <Location "/khaothi/api/notifications/stream">
        SetEnv no-gzip 1
        SetEnv proxy-sendchunked 1
        Header always set Cache-Control "no-cache, no-transform"
        Header always set X-Accel-Buffering "no"
    </Location>
</IfModule>
```

#### Trường hợp 2: Chạy bằng VirtualHost / tên miền riêng (`http://khaothi.local`)

Đảm bảo `.env` có `BASE_PATH="/"` và đã chạy `npm run build`. Mở `C:\xampp\apache\conf\extra\httpd-vhosts.conf` (và bỏ dấu `#` dòng `Include conf/extra/httpd-vhosts.conf` trong `httpd.conf`), dán đoạn **Phương án B** từ `deploy\apache-xampp.conf`.

> Express đã được bật sẵn `app.set('trust proxy', 1)` để đọc đúng IP thật từ `X-Forwarded-For` và nhận diện HTTPS từ `X-Forwarded-Proto` (tự động bật cờ `Secure` trên cookie khi truy cập qua HTTPS).

### Bước 5.3: Lưu, kiểm tra cú pháp và Restart Apache

1. Lưu file `httpd.conf` (và `httpd-vhosts.conf` nếu có sửa).
2. Kiểm tra Apache không bị lỗi cú pháp trước khi restart:
   ```bat
   C:\xampp\apache\bin\httpd.exe -t
   ```
   Nếu thấy **`Syntax OK`** là chuẩn.
3. Mở **XAMPP Control Panel** -> bấm **Stop** rồi **Start** lại **Apache**.
4. Mở trình duyệt truy cập `http://localhost/khaothi` (hoặc tên miền bạn đã cấu hình).

---

## 6. Chạy nền & Tự khởi động cùng Windows (PM2 hoặc NSSM)

> **Quan trọng:** Vì dùng SQLite và luồng SSE trong bộ nhớ Node, chỉ chạy **1 tiến trình duy nhất** (`instances: 1`, không bật cluster mode nhiều worker).

### Phương án 1: Dùng PM2 + `pm2-windows-startup` (khuyên dùng nếu quen Node)

Mở **CMD / PowerShell với quyền Administrator**:
```bat
npm install -g pm2 pm2-windows-startup
pm2-startup install

cd /d C:\apps\ntpexion
pm2 start ecosystem.config.cjs
pm2 save
```

Các lệnh quản lý hằng ngày:
```bat
pm2 status
pm2 logs ntpexion-khaothi
pm2 restart ntpexion-khaothi
```

### Phương án 2: Đăng ký thành Windows Service bằng NSSM (rất ổn định trên Windows Server)

1. Tải **NSSM** (Non-Sucking Service Manager) tại https://nssm.cc/download và giải nén `nssm.exe` (bản `win64`) vào `C:\tools\nssm\nssm.exe`.
2. Mở **CMD với quyền Administrator** và chạy:
   ```bat
   C:\tools\nssm\nssm.exe install NTPEXION "C:\Program Files\nodejs\node.exe" "C:\apps\ntpexion\dist-server\server.js"
   C:\tools\nssm\nssm.exe set NTPEXION AppDirectory "C:\apps\ntpexion"
   C:\tools\nssm\nssm.exe set NTPEXION AppEnvironmentExtra NODE_ENV=production
   C:\tools\nssm\nssm.exe set NTPEXION AppStdout "C:\ntpexion-data\logs\stdout.log"
   C:\tools\nssm\nssm.exe set NTPEXION AppStderr "C:\ntpexion-data\logs\stderr.log"
   C:\tools\nssm\nssm.exe set NTPEXION AppRotateFiles 1
   C:\tools\nssm\nssm.exe set NTPEXION Start SERVICE_AUTO_START
   mkdir C:\ntpexion-data\logs
   C:\tools\nssm\nssm.exe start NTPEXION
   ```
   Kiểm tra dịch vụ trong `services.msc` (tên `NTPEXION`), hoặc dừng/khởi động lại bằng:
   ```bat
   C:\tools\nssm\nssm.exe restart NTPEXION
   ```

---

## 7. Sao lưu và Phục hồi dữ liệu SQLite

Tất cả dữ liệu (tài khoản, lớp học, ngân hàng câu hỏi, đề thi, bài làm, thông báo) nằm trong `DB_PATH` (ví dụ `C:\ntpexion-data\exam_system.db`) và các tệp đính kèm/ảnh nằm cùng thư mục `C:\ntpexion-data\uploads`.

### Cách 1: Ngay trong giao diện Web (khuyên dùng)
1. Đăng nhập tài khoản **Quản trị viên (Admin)** -> vào mục **Sao lưu & Dữ liệu** trên thanh bên.
2. Bấm **Tạo bản sao lưu ngay** hoặc **Tải xuống file `.db`** (hệ thống dùng `sqlite.backup()` nên an toàn tuyệt đối kể cả khi học sinh đang thi), và có thể bật **Sao lưu tự động theo lịch**.
3. Có thể tải lên tệp `.db` cũ tại đây để **Phục hồi** (hệ thống tự tạo bản `pre-restore-*.db` phòng hờ trước khi ghi đè).

### Cách 2: Sao lưu / phục hồi thủ công trên Windows
Vì SQLite bật chế độ WAL (`exam_system.db`, `exam_system.db-wal`, `exam_system.db-shm`):
- **Khi sao lưu thủ công:** Nên tạm dừng service Node (`pm2 stop ntpexion-khaothi` hoặc `nssm stop NTPEXION`), copy toàn bộ thư mục `C:\ntpexion-data\` (bao gồm `exam_system.db`, `-wal`, `-shm`, `uploads\`) sang ổ đĩa khác / NAS, rồi bật lại Node.
- **Khi chuyển code sang phiên bản mới:** Chỉ thay mã nguồn trong `C:\apps\ntpexion`, giữ nguyên `.env` và thư mục `C:\ntpexion-data\` -> toàn bộ dữ liệu cũ giữ nguyên 100%.

---

## 8. Xử lý sự cố thường gặp

### 1) Lỗi xung đột cổng `3000` (`EADDRINUSE: address already in use 127.0.0.1:3000`)
- Kiểm tra tiến trình đang chiếm cổng 3000 trong CMD:
  ```bat
  netstat -ano | findstr :3000
  ```
- Xem PID ở cột cuối cùng và kiểm tra tên tiến trình:
  ```bat
  tasklist /FI "PID eq <PID>"
  ```
- Nếu là tiến trình Node cũ bị treo: tắt bằng `taskkill /PID <PID> /F` (hoặc dùng `pm2 restart`). Nếu cổng 3000 đang dùng cho app khác, đổi `PORT="3005"` trong `.env` **và** sửa tương ứng `127.0.0.1:3005` trong cấu hình `ProxyPass` của Apache rồi restart cả Node lẫn Apache.

### 2) Lỗi `better-sqlite3` (`was compiled against a different Node.js version` hoặc thiếu `.node`)
- Đảm bảo cài đúng **Node.js 22 LTS 64-bit** và chỉ dùng 1 bản Node duy nhất trong hệ thống (`where node`).
- Chạy `npm rebuild better-sqlite3` (hoặc cài Visual Studio Build Tools C++ + Python rồi chạy lại `npm install`).

### 3) Truy cập Apache bị lỗi `502 Bad Gateway` hoặc `503 Service Unavailable`
- Kiểm tra tiến trình Node đã chạy chưa (`pm2 status` hoặc truy cập nội bộ `http://127.0.0.1:3000/khaothi/api/auth/bootstrap-status`).
- Kiểm tra `PORT` và `BASE_PATH` trong `.env` có khớp với `ProxyPass` trong `httpd.conf` hay không.
- Đảm bảo đã bỏ dấu `#` cho `mod_proxy.so` và `mod_proxy_http.so` trong `httpd.conf` rồi restart Apache.
- Xem log lỗi Apache tại: `C:\xampp\apache\logs\error.log`.

### 4) Thông báo thời gian thực (chuông học sinh) không tự bật ngay mà phải F5
- Kiểm tra trong `httpd.conf`: rule `ProxyPass "/khaothi/api/notifications/stream" ... flushpackets=on disablereuse=on timeout=3600` phải đặt **TRƯỚC** rule `ProxyPass "/khaothi" ...` (Apache khớp theo thứ tự từ trên xuống).
- Đảm bảo trong `<Location "/khaothi/api/notifications/stream">` đã có `SetEnv no-gzip 1` để Apache không nén/đệm luồng `text/event-stream`.
- Mở DevTools (F12) -> tab **Network** -> lọc `stream`: trạng thái phải là `200` (`text/event-stream`) và không bị ngắt ngay lập tức.

### 5) Vào trang con (như `/khaothi/lop/12`) hoặc F5 bị màn hình trắng / lỗi tải file `.js`/`.css`
- Kiểm tra bạn đã đặt đúng `BASE_PATH="/khaothi"` trong `.env` **trước khi** chạy `npm run build` (nếu đổi `BASE_PATH` sau khi build mà chưa build lại, trình duyệt sẽ tìm file JS ở `/assets/...` thay vì `/khaothi/assets/...`).
- Kiểm tra tường lửa Windows / phần mềm diệt virus không chặn kết nối nội bộ `127.0.0.1:3000` giữa Apache và Node.
