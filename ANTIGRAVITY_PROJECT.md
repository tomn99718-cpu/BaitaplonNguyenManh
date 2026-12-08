# Dự án: Nguyễn Mạnh HUCESUPPORTER — Hệ thống Chia sẻ Tài liệu Bảo mật Chỉ Xem

Tài liệu này đóng vai trò là **Project Context / Handover Spec** để các AI Agent trong **Antigravity** nắm rõ toàn bộ kiến trúc, trạng thái hiện tại, cơ sở dữ liệu Supabase và quy tắc phát triển của dự án ngay khi mở workspace.

---

## 1. Tổng quan & Mục tiêu dự án

- **Tên ứng dụng:** `Nguyễn Mạnh HUCESUPPORTER`
- **Nhận diện thương hiệu:** Giao diện nền trắng sáng hiện đại (`#ffffff`), tích hợp logo vector **Trường Đại học Xây dựng (HUCE)** (`#0054a6`) tại Favicon, Cổng khách hàng, Trang đăng nhập Admin, Header Admin và Trình xem tài liệu.
- **Chức năng cốt lõi:** Cho phép Quản trị viên tải lên tài liệu `.pdf` và `.docx` (tệp nhẹ tới 50MB đẩy trực tiếp lên Supabase Storage, tệp nặng >50MB tới 500MB+ dùng IndexedDB hoặc Cloud Direct URL), phân quyền truy cập theo từng Gmail khách hàng, giới hạn số lượt xem / số thiết bị / ngày hết hạn / mã PIN, và bảo vệ nội dung khi xem trực tuyến bằng **10 lớp bảo mật**.
- **Môi trường triển khai hiện tại:** Ứng dụng web tĩnh 1 tệp duy nhất (`index.html` — xuất phát từ `docshield.html`), chạy trên **GitHub Pages** (kho `BaitaplonNguyenManh`) kết nối **Supabase** (Database + Storage).

---

## 2. Kiến trúc kỹ thuật (Tech Stack)

Toàn bộ giao diện, CSS và JavaScript hiện nằm gọn trong 1 tệp `index.html` (Single-File Architecture):

- **UI / Styling:** Tailwind CSS (CDN), Google Fonts (`Inter`), Lucide Icons.
- **Xử lý tài liệu:**
  - `PDF.js v3.11.174`: Kết xuất từng trang PDF trực tiếp lên `<canvas>` theo yêu cầu (On-Demand Rendering), tự động tính toán độ phân giải cao (tới giới hạn an toàn 3600px) để chữ không vỡ nét khi phóng to 300%.
  - `Mammoth.js v1.6.0`: Chuyển đổi `.docx` sang HTML chỉ đọc ngay trên trình duyệt.
- **Lưu trữ & Đồng bộ:**
  - **Supabase JS v2:** Đồng bộ bảng metadata tài liệu (`docshield_docs`), nhật ký bảo mật (`docshield_logs`) và tệp nhị phân trong Storage Bucket (`docshield-files`).
  - **IndexedDB (`DocShieldVaultDB`):** Kho nhị phân cục bộ hỗ trợ tệp lớn >50MB tới 500MB+.
- **Bảo mật xác thực Admin:** Hàm băm `sha256()` thuần JavaScript (không lưu mật khẩu plaintext, phiên đăng nhập lưu ở `sessionStorage`).

---

## 3. Ba luồng giao diện & Định tuyến (Routing)

Ứng dụng phân tách hoàn toàn 3 luồng bằng URL Query / Hash trong hàm `routeView()`:

1. **Luồng 1 — Cổng mặc định (`/`):** `#view-portal`
   - Khách hàng dán mã tài liệu hoặc đường dẫn chia sẻ để mở cổng xác thực.
   - Có nút chuyển sang đăng nhập Quản trị viên.
2. **Luồng 2 — Bảng điều khiển Quản trị (`#admin`):** `#view-admin-login` & `#view-admin-dashboard`
   - Email quản trị mặc định: `hucesupporter@gmail.com` (đổi được trong Tab 4, mật khẩu kiểm tra bằng mã băm SHA-256).
   - Gồm 4 tab chính:
     - **Tab 1 (`Kho tài liệu & Chia sẻ`):** Tải lên PDF/Word, xem trước, xóa, copy link khách, mở modal `Quyền & Gmail` (cấp quyền Gmail, chọn số lần xem, số thiết bị, hạn dùng, mã PIN, nút `Gửi qua Gmail` mở sẵn trình soạn thư, nút `Thu hồi` và `Kill-switch`).
     - **Tab 2 (`Điều khiển 10 Lớp Bảo Mật`):** Bật/tắt từng lớp bảo mật và đồng bộ lên Supabase.
     - **Tab 3 (`Nhật ký bảo mật`):** Lọc theo mức độ (`Thông tin`, `Cảnh báo`, `Vi phạm`), xuất báo cáo `CSV` / `JSON`.
     - **Tab 4 (`Đám mây (Supabase) & Cài đặt Admin`):** Nhập Project URL, Publishable/Anon Key, Storage Bucket; kiểm tra kết nối; nút **`Xuất index.html gắn sẵn Supabase`**; đổi email/mật khẩu Admin; mã SQL khởi tạo 1-chạm.
3. **Luồng 3 — Cổng khách hàng & Trình xem bảo mật (`?doc=...`, `?share=...`, `#doc=...`, `#share=...`):** `#view-client-gate` & `#secure-viewer`
   - Hỗ trợ tự động nạp cấu hình Supabase từ tham số `?sb=...` nếu `DEFAULT_SUPABASE_URL` chưa được gắn cứng.
   - Kiểm tra đồng bộ theo thời gian thực từ Supabase: Gmail hợp lệ, chưa bị thu hồi, chưa hết hạn, đúng mã PIN, chưa vượt giới hạn thiết bị (`CLIENT_DEVICE_ID`), chưa hết lượt xem → tăng `viewsUsed` → mở trình xem toàn màn hình.

---

## 4. Trạng thái các tính năng đã hoàn thiện

### A. 10 Lớp Bảo Mật (`DEFAULT_LAYERS`)
1. **Lớp 1 (`blockDownload`):** Render `<canvas>`, loại bỏ nút tải, tự động `URL.revokeObjectURL()` khi đóng trình xem.
2. **Lớp 2 (`blockPrint`):** Ghi đè `window.print()`, chặn `Ctrl+P`/`Cmd+P`, ẩn toàn trang qua `@media print`.
3. **Lớp 3 (`blockCopy`):** CSS `user-select: none`, chặn chuột phải, kéo thả, `copy`/`cut`, `Ctrl+C/X/A/S/U`.
4. **Lớp 4 (`watermark`):** Khắc Watermark đậm (Gmail + Device ID + Lượt xem + Thời gian thực) trực tiếp lên từng pixel ảnh PDF (`bakeWatermarkOnPdfCanvas`) + 2 thanh truy vết đầu/cuối trang + lưới Watermark HTML + thẻ `Forensic Floater` di chuyển ngẫu nhiên.
5. **Lớp 5 (`deviceLimit`):** Ràng buộc theo mã thiết bị cục bộ `DEV-XXXXXX`.
6. **Lớp 6 (`instantRevoke`):** Thu hồi từng Gmail hoặc khóa khẩn cấp toàn bộ (`Kill-switch`).
7. **Lớp 7 (`antiScreenshot`):** Màn chắn đen `Blackout Shield` khi nhấn `PrintScreen`, mất tiêu điểm cửa sổ (`blur`), chuyển tab (`visibilitychange`) + Rèm `Spotlight`.
8. **Lớp 8 (`antiRecording`):** `Strict Focus Lock` (chuột rời vùng xem tự che đen) + phát hiện mở DevTools (`F12`, chênh lệch kích thước cửa sổ).
9. **Lớp 9 (`viewLimit`):** Đếm lượt xem thật trên Supabase và khóa khi hết lượt.
10. **Lớp 10 (`mobileShield`):** Chống chụp màn hình di động trên web:
    - Chế độ **"Chạm & giữ 1 ngón tay để đọc"** (`#mobile-touch-shield`), nhấc tay ra che đen tức thì trong 0ms.
    - Chặn cử chỉ **vuốt 3 ngón tay** chụp màn hình trên Android → kích hoạt `Blackout Shield` và ghi nhật ký vi phạm.

### B. Trình xem tài liệu & UI/UX hiện tại
- **Bảng điều khiển Zoom nổi (`#zoom-control-dock`):**
  - Thanh trượt mượt `50%` → `300%`, nút `-`/`+`, các mức phóng nhanh (`50%`, `75%`, `100%`, `125%`, `150%`, `200%`, `250%`, `300%`), chế độ **`Vừa rộng`**, **`Vừa trang`**, nút thu gọn/mở rộng.
  - Hỗ trợ chụm 2 ngón (pinch-to-zoom) trên di động, `Ctrl + Cuộn chuột` và phím tắt `+`, `-`, `0` trên máy tính.
- **Tối giản giao diện cho khách hàng:**
  - Đã gỡ bỏ hoàn toàn thanh trạng thái *"On-Demand Canvas..."*.
  - Đã ẩn hoàn toàn cụm 3 nút **`Rèm bảo mật`**, **`Chống quay`**, **`Rèm Mobile`** (`#admin-viewer-security-controls`) khi khách hàng xem tài liệu (chỉ hiển thị khi Quản trị viên bấm **`Xem trước`**).
- **Nhận diện thương hiệu:** Toàn bộ ứng dụng sử dụng nền trắng sáng, chữ xám đậm dễ đọc và logo vector HUCE (`<symbol id="huce-brand-logo">`).

---

## 5. Cấu hình Supabase & Mã SQL chuẩn

- **Project URL hiện tại:** `https://nkobwbhkuqnqhojkdhnw.supabase.co`
- **Storage Bucket:** `docshield-files` (Public Read/Upload/Update/Delete)
- **Khóa kết nối trên frontend:** Chỉ sử dụng **Publishable key** (`sb_publishable_...`) hoặc **Anon Public Key**. *Tuyệt đối không đưa `service_role` key hay mật khẩu database lên mã nguồn công khai.*

### Schema & RLS Policy chuẩn (đã khắc phục lỗi `42501`)

```sql
-- 1. Bảng tài liệu & phân quyền Gmail
create table if not exists public.docshield_docs (
  id text primary key,
  title text not null,
  type text not null,
  source text not null,
  cloud_url text,
  storage_path text,
  size_label text,
  permissions jsonb default '{}'::jsonb,
  layers jsonb default '[]'::jsonb,
  created_at timestamptz default now()
);

-- 2. Bảng nhật ký bảo mật
create table if not exists public.docshield_logs (
  id text primary key,
  email text,
  device_id text,
  doc_title text,
  severity text,
  detail text,
  created_at timestamptz default now()
);

-- 3. RLS Policy cho ứng dụng web tĩnh (GitHub Pages)
alter table public.docshield_docs enable row level security;
drop policy if exists "DocShield Docs Full Access" on public.docshield_docs;
create policy "DocShield Docs Full Access" on public.docshield_docs
  for all to public using (true) with check (true);

alter table public.docshield_logs enable row level security;
drop policy if exists "DocShield Logs Full Access" on public.docshield_logs;
create policy "DocShield Logs Full Access" on public.docshield_logs
  for all to public using (true) with check (true);

grant usage on schema public to anon, authenticated;
grant all privileges on table public.docshield_docs to anon, authenticated;
grant all privileges on table public.docshield_logs to anon, authenticated;
notify pgrst, 'reload schema';

-- 4. Storage Bucket & Policy
insert into storage.buckets (id, name, public)
values ('docshield-files', 'docshield-files', true)
on conflict (id) do update set public = true;

drop policy if exists "DocShield Public Read" on storage.objects;
create policy "DocShield Public Read" on storage.objects
  for select to anon, authenticated using (bucket_id = 'docshield-files');

drop policy if exists "DocShield Public Upload" on storage.objects;
create policy "DocShield Public Upload" on storage.objects
  for insert to anon, authenticated with check (bucket_id = 'docshield-files');

drop policy if exists "DocShield Public Update" on storage.objects;
create policy "DocShield Public Update" on storage.objects
  for update to anon, authenticated using (bucket_id = 'docshield-files');

drop policy if exists "DocShield Public Delete" on storage.objects;
create policy "DocShield Public Delete" on storage.objects
  for delete to anon, authenticated using (bucket_id = 'docshield-files');
```

---

## 6. Quy tắc làm việc cho AI Agent trong Antigravity

Khi chỉnh sửa hoặc nâng cấp dự án này trong Antigravity, vui lòng tuân thủ các nguyên tắc sau:

1. **Bảo toàn thương hiệu & giao diện:**
   - Giữ nguyên tên **`Nguyễn Mạnh HUCESUPPORTER`**, logo vector **Đại học Xây dựng (HUCE)** (`#huce-brand-logo`) và giao diện **nền trắng sáng**.
   - Các màn chắn bảo mật (`#blackout-shield`, `#spotlight-overlay`, `#mobile-touch-shield`) phải giữ nền tối/đen để che tuyệt đối nội dung tài liệu.
2. **Bảo toàn trải nghiệm khách hàng tối giản:**
   - Không hiển thị lại thanh trạng thái kỹ thuật (*On-Demand Canvas...*) và không hiển thị cụm nút bật/tắt bảo mật (`#admin-viewer-security-controls`) khi `activeViewerUser.isAdminPreview === false`.
3. **Không làm giảm cấp bảo mật:**
   - Không lưu mật khẩu Admin dưới dạng plaintext.
   - Không thêm nút Download/Print vào trình xem PDF/Word.
   - Mọi chỉnh sửa Zoom/Cuộn trang trên di động không được xung đột với cơ chế chạm giữ (`mobile-touch-shield`) và phát hiện 3 ngón tay.
4. **Tính tương thích triển khai:**
   - Nếu vẫn giữ mô hình GitHub Pages tĩnh, ưu tiên giữ kiến trúc gọn nhẹ (`index.html` hoặc build ra `dist/index.html` sạch) và đảm bảo các hàm Supabase (`upsertDocToSupabase`, `fetchDocFromSupabase`, `syncFromSupabase`) hoạt động đồng bộ.
   - Kiểm tra kỹ không để sót ký tự markdown thừa (` ```html `) ở đầu/cuối tệp `index.html`.
5. **Ngôn ngữ giao diện:** 100% tiếng Việt tự nhiên, rõ ràng.

---

## 7. Định hướng nâng cấp tiếp theo (Đã hoàn thành toàn bộ v2.0)

- [x] **Bảo mật Backend thực thụ (Supabase Auth + Edge Functions + Signed URLs):**
  - Đã xây dựng Edge Function `supabase/functions/docshield-signed-url/index.ts` cấp **Signed URL ngắn hạn 60 giây** cho Private Bucket `docshield-files`.
  - Đã tích hợp xác thực Gmail khách hàng bằng **mã OTP 6 số gửi về Email thật** (`sendClientEmailOtp`, `verifyClientEmailOtp`) tại Cổng khách hàng và tùy chọn bật/tắt theo từng quyền hoặc toàn cục ở Tab 4.
  - Đã bổ sung kịch bản SQL siết chặt RLS Policy theo JWT của Admin & Khách hàng (`supabase/migrations/20261208000000_private_signed_url_rls.sql`).
- [x] **Đóng gói Ứng dụng Di động chặn chụp màn hình cấp hệ điều hành (Android):**
  - Đã tích hợp **Capacitor v6** (`android/`) với App ID `vn.edu.huce.supporter.docshield` và bật cứng cờ `WindowManager.LayoutParams.FLAG_SECURE` tại `MainActivity.java` (`onCreate` & `onResume`) để phím cứng chụp/quay màn hình trên Android ra ảnh đen 100%.
- [x] **Nâng cấp trải nghiệm đọc tài liệu dài (nhiều trang như BTL 80+ trang):**
  - Đã thêm chế độ **Cuộn liên tục nhiều trang (Virtual Scroll với `IntersectionObserver` tự động giải phóng canvas xa tránh tràn RAM)** song song với chế độ **Xem từng trang**.
  - Đã thêm ngăn kéo **Trang thu nhỏ (Thumbnails) & Mục lục (PDF Outline)** bên trái và **tự động lưu / khôi phục trang đang đọc dở** theo từng Gmail khách hàng.
- [x] **Tách cấu trúc dự án chuẩn (Vite + TypeScript + Single-File Build):**
  - Đã tách mã nguồn thành các module sạch trong `src/` (`types.ts`, `auth.ts`, `vault.ts`, `supabase.ts`, `securityLayers.ts`, `pdfViewer.ts`, `adminPanel.ts`, `main.ts`, `styles.css`).
  - Tích hợp `vite-plugin-singlefile` để `npm run build` xuất ra duy nhất 1 tệp `dist/index.html` tự chạy độc lập và cấu hình sẵn `.github/workflows/deploy-pages.yml` tự động build & deploy lên GitHub Pages.

---

## 8. Gợi ý cách bắt đầu nhanh trong Antigravity

1. Tạo thư mục dự án trên máy (ví dụ: `hucesupporter-docshield/`), đặt chung 2 tệp:
   - `index.html` (tải từ tệp `docshield.html` hiện tại, nhớ xóa dòng ```` ```html ```` ở dòng đầu và ```` ``` ```` ở dòng cuối nếu có).
   - `ANTIGRAVITY_PROJECT.md` (chính tệp này — bạn cũng có thể đổi tên thành `GEMINI.md` để Antigravity tự động đọc làm quy tắc dự án).
2. Mở thư mục đó bằng **Antigravity** và bắt đầu bằng một trong các câu lệnh mẫu sau:
   - *"Đọc `@ANTIGRAVITY_PROJECT.md` và kiểm tra toàn bộ `index.html`, dọn lỗi cú pháp nếu có rồi chạy server local để tôi kiểm thử."*
   - *"Dựa theo `@ANTIGRAVITY_PROJECT.md`, hãy nâng cấp bucket Supabase sang Private + Signed URL và thêm xác thực OTP qua email cho khách hàng."*
   - *"Dựa theo `@ANTIGRAVITY_PROJECT.md`, hãy đóng gói dự án này bằng Capacitor thành app Android có bật `FLAG_SECURE` để chặn 100% chụp màn hình bằng phím cứng."*