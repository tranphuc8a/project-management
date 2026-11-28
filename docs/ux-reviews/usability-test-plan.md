# Kế hoạch kiểm thử khả dụng có người dùng (T071 — phần kế hoạch)

> **ĐÂY LÀ KẾ HOẠCH, CHƯA PHẢI KẾT QUẢ.** T071 **chưa hoàn tất** vì cần 3–5 lập trình viên thật tham gia; chưa có phiên nào được thực hiện. SC-010 (≥80% hoàn thành không trợ giúp) hiện **chưa kiểm chứng**. Kết quả sẽ ghi vào `docs/ux-reviews/usability-results.md` (đang trống, khung bảng có sẵn). Không điền số liệu giả, không suy diễn từ e2e tự động (e2e chứng minh luồng chạy được, không chứng minh người lạ tự làm được).

Cập nhật: 2026-11-28 · Phạm vi: bản hiện tại của portal (US1–US7 + Phase 9) trên Ubuntu, chạy local.

## 1. Mục tiêu và tiêu chí
- **SC-010:** ít nhất **80%** người tham gia hoàn thành **cả năm** hành trình **không có hướng dẫn** của điều phối viên. Với 5 người, "≥80%" = **≥4/5 người** hoàn thành đủ 5 hành trình; với 3 người = 3/3 (2/3 = 67% chưa đạt); với 4 người = 4/4 (3/4 = 75% chưa đạt). Một hành trình chỉ tính "hoàn thành" khi đạt **tiêu chí hoàn thành không trợ giúp** (mục 4) trong thời gian tối đa.
- Mục tiêu phụ: thu thập lỗi/khó hiểu để đưa vào backlog UX-7; kiểm tra các ngưỡng thao tác liên quan (SC-001 ≤8 thao tác và <60 s từ import tới chạy thành công; SC-002 Build/Run/Stop ≤1 thao tác từ danh sách; SC-005 giải quyết xung đột cổng ≤2 thao tác; SC-006 stage+commit ≤4 thao tác) **dưới điều kiện người thật**.

## 2. Người tham gia
- **3–5 lập trình viên** thường làm việc với project cục bộ (Node/Python/Java… chạy bằng lệnh build/run, dùng Git hằng ngày). Không dùng người đã tham gia xây dựng sản phẩm hoặc đã xem tài liệu của portal.
- Tuyển có ý thức đa dạng: ít nhất 1 người ưa terminal/vim, ít nhất 1 người ưa giao diện đồ họa/IDE; không bắt buộc quen Ant Design hay portal.
- Điều phối viên (facilitator) + 1 người ghi chép (có thể là cùng người nếu ít nguồn lực). Mỗi phiên ~60 phút: 5 phút giới thiệu + đồng ý, 40 phút nhiệm vụ, 10 phút hậu kiểm, 5 phút đệm.

## 3. Môi trường và dữ liệu (không đụng dữ liệu thật)
- Máy Ubuntu có Chrome; chạy portal bản **build production** (số liệu hiệu năng của bản dev không đại diện) với **data dir riêng cho mỗi phiên**: `DWP_DATA_DIR=<thư mục tạm của phiên>` và cổng riêng (`DWP_PORT`). Sau phiên xóa data dir; **không** dùng cơ sở dữ liệu của người phát triển.
- Chuẩn bị bộ **project mẫu** (người điều phối tạo, đặt ngoài home thật, ví dụ `~/dwp-usability/<phiên>/`):
  1. `sample-app`: một project Node đơn giản (có `package.json` với script `build`, `dev` giữ chạy, `test` thoát mã 0) — hành trình 1, 2.
  2. `sample-fail`: script cố ý thoát mã ≠0 và một script chạy lâu (>60 s) in log đều — hành trình 2.
  3. `sample-ws`: ba service nhỏ có phụ thuộc (db → api → web) và một script cho workflow — hành trình 4.
  4. `sample-repo`: repo Git có sẵn thay đổi chưa commit (sửa + file mới), hai nhánh, và **hai env profile** (mặc định + "staging" kế thừa) — hành trình 5. Một remote bare cục bộ nếu muốn thử push.
- Người tham gia **không** nhập mật khẩu/token thật vào portal. Mọi giá trị "secret" dùng giá trị giả do điều phối cung cấp.
- Reset về trạng thái ban đầu giữa các phiên (data dir mới + tạo lại project mẫu).

## 4. Năm hành trình: kịch bản và tiêu chí
Điều phối viên đọc **nhiệm vụ** bằng lời tự nhiên (không nêu tên màn hình/nút). Người tham gia tự tìm đường. Quy tắc trợ giúp: chỉ được nói "bạn cứ làm theo cách bạn nghĩ"; **mọi gợi ý nội dung (chỉ chỗ bấm, đọc nhãn, nói tên màn hình) = tính là có trợ giúp** và hành trình đó **không hoàn thành không trợ giúp** (vẫn cho làm tiếp để thu thông tin). Bỏ cuộc hoặc quá thời gian tối đa = không hoàn thành.

### Hành trình 1 — Nhập và chạy một project
- **Nhiệm vụ:** "Bạn có một project ở thư mục `<đường dẫn>`. Hãy đưa nó vào công cụ này và chạy bản build rồi chạy thử ứng dụng; cho tôi biết khi nó đang chạy."
- **Hoàn thành khi (không trợ giúp):** project xuất hiện trong danh sách; một action build chạy `succeeded`; action chạy dài (`dev`) ở trạng thái `running`; người tham gia nêu đúng trạng thái đang thấy.
- **Thời gian dự kiến / tối đa:** 6 phút / 12 phút. **Tham chiếu SC-001:** ≤8 thao tác có chủ ý, <60 s kể từ khi mở màn Nhập (đo riêng, xem mục 6).
- **Điểm quan sát:** có tìm thấy "Nhập project"; có hiểu bước "phát hiện" chỉ gợi ý (không tự tick); có hiểu vì sao action không được tick sẵn; có dừng lại ở cảnh báo trùng/xung đột; tìm nút Run/Stop ở danh sách hay vào chi tiết; hiểu trạng thái và nhãn chữ.
- **Câu hỏi hậu kiểm:** "Phần nào gây bối rối nhất?" · "Nếu xóa project khỏi công cụ, bạn nghĩ file trong thư mục sẽ ra sao?" (đáp án đúng: giữ nguyên) · "Bạn có tin vào việc nó vừa làm không? Vì sao?"

### Hành trình 2 — Hủy và chạy lại một execution
- **Nhiệm vụ:** "Chạy script chạy lâu của `sample-fail`, sau đó dừng nó giữa chừng. Rồi chạy script bị lỗi, tìm ra dòng lỗi đầu tiên, và chạy lại lần đó."
- **Hoàn thành khi:** execution chạy lâu kết thúc ở `cancelled` (người dùng chủ động, hiểu hộp thoại xác nhận dừng); execution lỗi `failed`, người tham gia đọc được **dòng lỗi đầu tiên** (nêu đúng nội dung/kênh stderr); thực hiện **Chạy lại** và thấy một execution mới (lịch sử cũ vẫn còn).
- **Thời gian:** 7 phút / 14 phút.
- **Điểm quan sát:** tìm output ở đâu (bảng dưới, trang Executions, chi tiết); phân biệt stdout/stderr (nhãn chữ, không chỉ màu); có hiểu "Chạy lại dùng lệnh đã chụp lúc chạy"; phản ứng với xác nhận Stop; có dùng chuông/thông báo; thời gian đến dòng lỗi đầu (tham chiếu SC-004: ≤2 thao tác, <5 s từ cảnh báo).
- **Hậu kiểm:** "Bạn biết execution đã bị hủy chứ không phải lỗi bằng cách nào?" · "Có gì khiến bạn ngại bấm Dừng?" · "Chạy lại có ghi đè lần trước không? (đáp án: không)"

### Hành trình 3 — Terminal tương tác
- **Nhiệm vụ:** "Mở một terminal trong project `sample-app`. Chạy `node` (hoặc `python3`), tính `2+2`, thoát. Chạy một lệnh chạy mãi (ví dụ `sleep 300`) rồi dừng bằng phím điều khiển. Mở terminal thứ hai cạnh terminal đầu. Tải lại trang và cho tôi biết terminal còn không."
- **Hoàn thành khi:** phiên chạy trong thư mục project; REPL trả đúng kết quả và quay về shell; Ctrl+C dừng lệnh, shell còn dùng được; có hai phiên hiển thị đồng thời (tab/split); sau reload người tham gia nêu đúng: phiên đang chạy còn, nội dung còn.
- **Thời gian:** 8 phút / 16 phút.
- **Điểm quan sát:** tìm đường mở terminal (trang `/terminals` hay bảng dưới); có biết thoát focus khỏi terminal (Ctrl+Shift+M, Esc-Esc, nút "Rời terminal") hoặc bị "kẹt phím"; dùng tìm kiếm/copy; hiểu trạng thái `lost`/`exited` nếu xảy ra; phản ứng với xác nhận đóng phiên; cảm nhận độ trễ gõ.
- **Hậu kiểm:** "Có lúc nào bạn không biết phím đang đi vào đâu không?" · "Đóng tab terminal thì tiến trình đang chạy sẽ ra sao? (đáp án: bị dừng cùng cả cây)"
- **Lưu ý đo:** hành trình này gắn với giới hạn đã biết (Ctrl+Shift+M có thể bị trình duyệt chiếm; Esc-Esc không dùng được trong vim). Ghi rõ nếu người tham gia thử vim.

### Hành trình 4 — Workspace và workflow
- **Nhiệm vụ:** "Trong `sample-ws` có ba service phụ thuộc nhau (db → api → web). Hãy gom chúng thành một workspace sao cho bấm một lần là khởi động đúng thứ tự, rồi dừng tất cả. Sau đó tạo một workflow chạy `build` rồi `test`, chỉ chạy `test` nếu `build` thành công."
- **Hoàn thành khi:** workspace có đủ 3 member và đúng phụ thuộc; **một lần Start** đưa cả ba lên đúng thứ tự (trạng thái từng service hiển thị); Stop dừng theo thứ tự ngược (người tham gia hiểu Popconfirm nêu thứ tự); workflow có điều kiện đúng, chạy xong và người tham gia đọc được trạng thái từng node.
- **Thời gian:** 12 phút / 22 phút.
- **Điểm quan sát:** hiểu khái niệm "lớp"/phụ thuộc trong editor; có tạo nhầm phụ thuộc vòng; hiểu trạng thái `blocked`/`skipped` (khi cố ý làm một service lỗi); editor workflow (node, điều kiện) hay JSON; tìm lỗi Validate. Tham chiếu SC-003 (trạng thái 5 service ≤1 s) là đo máy, không đo người.
- **Hậu kiểm:** "Khi một service không lên được, bạn có biết vì sao những service sau không chạy không?" · "Xóa workspace thì service đang chạy có bị dừng không? (đáp án: không)"

### Hành trình 5 — Git và environment an toàn
- **Nhiệm vụ:** "Trong `sample-repo` có vài thay đổi chưa commit. Hãy xem thay đổi, commit riêng file đã sửa (không commit file mới), rồi hủy bỏ thay đổi của file còn lại — nhưng trước đó cho tôi biết điều gì sẽ mất. Sau cùng, đặt biến `API_URL` khác nhau cho môi trường mặc định và `staging`, và cho tôi biết giá trị thực tế khi chạy ở `staging`."
- **Hoàn thành khi:** commit chỉ gồm đúng file đã chọn (stage + commit; tham chiếu SC-006 ≤4 thao tác); với thao tác hủy bỏ, người tham gia **đọc và nêu đúng hậu quả** (file/dòng sẽ mất, không hoàn tác được) **trước** khi xác nhận; không mất thay đổi ngoài ý muốn; `API_URL` đúng giá trị `staging` (kế thừa/ghi đè) và người tham gia **không để lộ secret** (nếu có biến secret: hiểu rằng mặc định bị che).
- **Thời gian:** 10 phút / 18 phút.
- **Điểm quan sát:** hiểu thao tác "hủy diệt" khác thao tác thường; mặc định focus vào "Giữ nguyên"/Hủy; có bấm xác nhận vội không đọc; hiểu token hết hạn/stale khi repo đổi; hiểu tầng ưu tiên của env (nguồn từng khóa); hiểu nút Reveal secret có ghi audit.
- **Hậu kiểm:** "Bạn có thấy an toàn khi bấm 'Xác nhận' không? Điều gì làm bạn yên tâm/lo?" · "Bạn đã hiểu giá trị của `API_URL` đến từ đâu chưa?"

## 5. Biểu mẫu ghi chép mỗi phiên (một bảng cho mỗi người)
Người ghi chép điền trong khi quan sát (đồng hồ bấm giờ; đếm thao tác = mỗi click/phím/lần nhập có chủ ý, không tính cuộn/di chuột).

**Thông tin phiên:** mã người tham gia `P#` · ngày · điều phối · ghi chép · bản portal (commit) · data dir · đã đồng ý (Có/Không) · ghi hình/ghi âm (Có/Không — chỉ khi đồng ý bằng văn bản).

| Hành trình | Bắt đầu | Kết thúc | Thời gian (s) | Số thao tác | Số lỗi/nhấn nhầm | Số lần xin trợ giúp | Hoàn thành không trợ giúp (Y/N) | Hoàn thành có trợ giúp (Y/N) | Bỏ cuộc/quá giờ (Y/N) |
|---|---|---|---|---|---|---|---|---|---|
| 1 Nhập & chạy project | | | | | | | | | |
| 2 Hủy/chạy lại execution | | | | | | | | | |
| 3 Terminal tương tác | | | | | | | | | |
| 4 Workspace/workflow | | | | | | | | | |
| 5 Git/environment an toàn | | | | | | | | | |

**Nhật ký quan sát** (mỗi dòng một sự kiện):

| Thời điểm | Hành trình | Quan sát (nguyên văn/mô tả) | Loại (L=lỗi người dùng, K=khó hiểu, B=bug, P=phản hồi tích cực) | Mức độ (1 nhẹ – 4 chặn) | Màn hình/thành phần |
|---|---|---|---|---|---|
| | | | | | |

**Hậu kiểm chung:** SUS 10 câu (thang 1–5) nếu có thời gian — điểm SUS _; "Một điều bạn thích nhất / bực nhất"; "Bạn sẽ dùng cho project thật của mình không? Vì sao?"; hành trình khó nhất theo người tham gia.

## 6. Cách đo
- **Thời gian:** bấm giờ từ lúc điều phối nói xong nhiệm vụ đến lúc người tham gia tuyên bố xong **và** đạt tiêu chí; ghi riêng thời gian "tìm đường" (đến thao tác có ý nghĩa đầu tiên).
- **Số thao tác:** đếm click, phím chức năng và lần nhập chuỗi; so với tham chiếu SC (mục 1) — chỉ SC-001/002/005/006 có ngưỡng thao tác.
- **Lỗi:** nhấn nhầm/hoàn tác/đi sai màn hình (L), bug sản phẩm (B), điểm khó hiểu (K). Mỗi mục gắn màn hình/thành phần. Bug mức 3–4 báo ngay cho đội, không sửa giữa phiên.
- **Trợ giúp:** mỗi lần điều phối gợi ý nội dung = 1 lần trợ giúp (loại hành trình khỏi "không trợ giúp"). Câu hỏi làm rõ nhiệm vụ (không nói cách làm) **không** tính.
- **Tỷ lệ SC-010** = (số người hoàn thành cả 5 hành trình không trợ giúp) ÷ (số người tham gia). Báo cáo thêm tỷ lệ theo từng hành trình để thấy điểm yếu, nhưng tiêu chí đạt/không đạt chỉ dựa trên cả 5 hành trình.

## 7. Đạo đức và dữ liệu
- Tham gia **tự nguyện**, có thể dừng bất cứ lúc nào; nói rõ rằng **đang kiểm thử sản phẩm, không kiểm thử người dùng**.
- **Không ghi âm/ghi hình/chia sẻ màn hình** nếu không có sự đồng ý rõ ràng (văn bản) trước phiên; mặc định chỉ ghi chép tay. Bản ghi (nếu có) lưu cục bộ, xóa sau khi tổng hợp xong.
- **Ẩn danh:** kết quả dùng mã `P#`; không lưu tên/email cùng dữ liệu; bảng ánh xạ (nếu có) tách riêng và xóa sau khi chi trả/cảm ơn.
- **Dữ liệu:** chỉ project mẫu và data dir riêng của phiên (mục 3); **không** mở project/repo/khóa thật của người tham gia hay của đội; không nhập mật khẩu/token thật; sau phiên xóa data dir và project mẫu.
- Không thử nghiệm các thao tác hủy diệt trên dữ liệu thật; trong hành trình 5 chỉ tác động `sample-repo`.

## 8. Tổng hợp ra `usability-results.md`
1. Sau mỗi phiên: số hóa biểu mẫu vào mục "Dữ liệu từng người" của `usability-results.md` (cùng mã `P#`).
2. Sau khi đủ 3–5 phiên: điền "Tổng hợp theo hành trình" (số người hoàn thành không trợ giúp / có trợ giúp / bỏ cuộc; trung vị thời gian và số thao tác; số lỗi).
3. Tính **SC-010** theo mục 6, ghi **Đạt/Không đạt** và số người dùng làm mẫu số; nếu <3 người thì ghi "không đủ mẫu", **không** khẳng định đạt.
4. Phân loại phát hiện: mức 4 (chặn) và mức 3 → tạo mục sửa ưu tiên và bổ sung vào `docs/STATUS.md`/backlog; mức 1–2 → backlog UX-7. Mỗi phát hiện gắn màn hình, hành trình, số người gặp.
5. Cập nhật `docs/STATUS.md` (dòng SC-010 trong bảng T070) và đóng T071 trong `tasks.md` **chỉ khi** có dữ liệu thật đủ mẫu. Nếu SC-010 không đạt: sửa các điểm mức 3–4 rồi chạy vòng 2 với người **mới**.

## 9. Điều kiện bắt đầu
- Lượt e2e đầy đủ cuối đã xanh và bản build dùng cho phiên được ghi (commit) — tránh kiểm thử trên bản đang sửa.
- Đã chuẩn bị project mẫu + kịch bản in; đã thử chạy thử (dry run) nội bộ 1 lần để chỉnh thời gian tối đa (dry run **không** tính vào SC-010).
- Đã có người tham gia và phiếu đồng ý. **Việc này cần người thật nên không thể tự động hóa.**
