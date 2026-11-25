# 10 — Phase 2 Brief: Project & Environment Management (FR-01, 07, 09, 10)

Áp dụng toàn bộ `docs/09-wave1-brief.md` (quy tắc chung, vitest ổ `C:` HOA, không `npm install`, chỉ sửa vùng sở hữu).

## Điểm nối đã có ở server (đọc `apps/server/src/services.ts`, `routes/index.ts`)
- `Services { db, host, secrets, projects, events }` — thêm field/repo MỚI bằng 1 dòng trong interface + 1 dòng trong `createServices` (Edit nhỏ, đọc lại file trước khi sửa).
- Đăng ký route: thêm 1 import + 1 lời gọi trong `registerApiRoutes` (`routes/index.ts`).
- Storage: thêm export vào `packages/storage/src/index.ts` (1 dòng/đối tượng); contracts: file domain riêng + 1 dòng export.
- Test route dùng `buildApp({...deps, services: createServices(db, config)})` với DB `:memory:` hoặc thư mục tạm; xem `apps/server/test/helpers.ts`.

## Quy ước API (theo docs/04): list có `limit`, `cursor`, `q`, `sort`; body/query validate bằng zod (coerce chuỗi query → number/boolean); lỗi `AppError`; thao tác phá hủy cần `confirm:true` (nếu không → `CONFIRMATION_REQUIRED`). Mọi giá trị secret KHÔNG BAO GIỜ trả về dạng rõ trừ endpoint reveal tường minh; log/error không chứa secret.

## Work packages (3 agent song song, vùng sở hữu tách bạch)

### WP-P — Projects, Actions, Detect, Import, FS browse (FR-01)
Sở hữu: `packages/storage/src/repositories/{project-modules,actions}.ts` (+test), `packages/contracts/src/{actions,detect,fs}.ts`, `apps/server/src/routes/{projects,actions,fs}.ts` + `apps/server/src/modules/projects/**` (+test).
- API: `GET/POST /projects`, `GET/PATCH/DELETE /projects/:id` (xóa KHÔNG xóa file trên đĩa; cần confirm), `POST /projects/:id/favorite|pin|archive`, `GET/POST/PATCH/DELETE /projects/:id/modules`, `GET/POST /projects/:id/actions`, `PATCH/DELETE /actions/:id`, `POST /actions/:id/duplicate` (KHÔNG có run — Phase 3), `POST /projects/detect {path}` (đọc đĩa an toàn → snapshot → `detectProject` của core → gợi ý, KHÔNG ghi gì), `POST /projects/import {path, accept[]}` (tạo project + modules + chỉ các action gợi ý được `accept`, không ghi đè project/action đã có, điền branch/remote qua git CLI bằng host.runner nếu là repo git), `GET /fs/browse?path=` (liệt kê thư mục con để UI chọn thư mục; Windows trả danh sách ổ đĩa khi path rỗng; chỉ tên thư mục, không đọc nội dung file).
- Action = bảng `actions` theo docs/03 (executable, args[], useShell, cwd, envProfileId, envOverrides, port, timeoutMs, execMode, pre/post action ids, success/failure conditions, retry, outputDest, confirm, sortOrder, category). Validate bằng schema zod; dùng `buildCommand` của core để kiểm tính hợp lệ và trả preview lệnh (`GET /actions/:id/preview` hoặc field `commandPreview`).
- Đọc đĩa chỉ qua `host.files` (FileSystemGuard, root = đúng thư mục đang detect/import), chỉ đọc các manifest đã biết, độ sâu ≤ 2, bỏ qua thư mục nặng (node_modules, .git, target, dist…); path phải là thư mục tuyệt đối tồn tại.
- Phải có test: detect/import trên thư mục tạm chứa fixture Maven/Node/Python/Go/Rust/Docker/.NET; import không ghi đè; git repo thật tạm (`git init`) để lấy branch/remote; path traversal bị chặn; xóa project giữ nguyên file + giữ lịch sử.

### WP-E — Environment profiles (FR-07)
Sở hữu: `packages/storage/src/repositories/env-profiles.ts` (+test), `packages/contracts/src/env-profiles.ts`, `apps/server/src/routes/env-profiles.ts` + `apps/server/src/modules/environments/**` (+test).
- Repo: `env_profiles` + `env_vars` + `env_profile_history` (docs/03). Secret `is_secret=1` → mã hóa `services.secrets` (AAD = profileId+key) khi ghi; đọc mặc định trả `***`. Mỗi lần ghi đổi cấu hình lưu snapshot vào history (secret không lưu rõ: lưu `***`). Kế thừa `parent_id` (chặn vòng bằng `wouldCreateInheritanceCycle` của core), 5 profile built-in gợi ý (Development/Testing/Staging/Production) tạo bằng endpoint `POST /env-profiles/seed-defaults` (idempotent, không ghi đè).
- API: CRUD `/env-profiles` (scope global/project/workspace), vars bulk upsert, `GET /env-profiles/:id/resolved?project=&action=` (dùng `resolveEnv` của core; secret che; trả `source` từng biến + `missing`), `GET /env-profiles/:a/diff/:b`, `POST /env-profiles/import` (dotenv/JSON/YAML/properties qua parser của core, có dry-run), `GET /env-profiles/:id/export?format=env|json|yaml|properties&includeSecrets=false` (mặc định KHÔNG kèm secret), `GET /env-profiles/:id/history`, `POST /env-profiles/:id/vars/:key/reveal` (trả giá trị secret, ghi event audit), validate `required_vars`.
- Tài liệu hóa precedence trong docs? KHÔNG sửa docs; chỉ test chứng minh thứ tự đúng qua API.
- Test: precedence đủ tầng qua API, secret không lọt ở response/log/history/export mặc định, mã hóa at-rest (đọc thẳng DB thấy không phải plaintext), kế thừa + vòng, import/export round-trip 4 định dạng, history.

### WP-T — Terminal profiles, UI profiles, External editors (FR-09, 10, 13 phần cấu hình)
Sở hữu: `packages/storage/src/repositories/{terminal-profiles,ui-profiles,external-editors}.ts` (+test), `packages/contracts/src/{terminal-profiles,ui-profiles,external-editors}.ts`, `apps/server/src/routes/{terminal-profiles,ui-profiles,external-editors}.ts` + `apps/server/src/modules/profiles/**` (+test).
- Terminal profiles: CRUD; `GET /terminal-profiles/detect` dùng `host.shells.detect()` → upsert các profile `detected=1` (không ghi đè chỉnh sửa của người dùng; shell không còn → đánh dấu `available=false` thay vì xóa); validate executable/args; tách khỏi session (chưa làm session — Phase 3).
- UI profiles: CRUD, `POST /ui-profiles/:id/activate` (đúng 1 active, transaction), export/import JSON (validate schema, không ghi đè khi trùng tên mà báo CONFLICT hoặc đổi tên), profile mặc định tự tạo lần đầu.
- External editors: CRUD + `GET /external-editors/detect` (host.launcher.detect) + `POST /external-editors/:id/open {path}` (path phải thuộc project đã đăng ký hoặc `confirm`, qua host.launcher, không shell).
- Test: activate atomic, import/export, detect với shell giả/thật, mở editor bằng lệnh giả, không tạo trùng.

## Truy vết (FR → work package → test)
FR-01 → WP-P (`projects*.test`, `detect-import.test`); FR-07 → WP-E (`env-profiles*.test`); FR-09/10/13(config) → WP-T.
Acceptance Phase 2 (backend): project quản lý ổn định; env resolve đúng precedence; đổi profile không làm hỏng cấu hình khác (transaction/immutable snapshot). Phần web của Phase 2 (màn hình Project Explorer/Detail, Action Config, Environment Manager, Settings) làm ở Wave 2b sau khi design system (UX-1) xong, theo UX gate.
