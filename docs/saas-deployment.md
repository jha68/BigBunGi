# bigbungi.com SaaS 개발·스테이징·출시

운영 주소는 `https://bigbungi.com/`, API는 같은 원본의 `/api`다. 무료 베타 배포는 Workers Custom Domain을 연결하지만 AI와 결제는 활성화하지 않는다. 기존 개인용 사이트 `https://bigbungi.junununseo.com/`는 `.github/workflows/pages.yml`, `web/public/CNAME`, `sync/deploy.mjs`로 계속 운영한다.

## 가입·문의·탈퇴 변경 (2026-12-03)

`/start`, `/terms`, `/privacy`, `/support`, `/auth/error`는 로그인·계정 API의 성공 여부와 독립적으로 열린다. Google 로그인 GET은 가입 안내로 이동한다. POST는 최신 문서 버전·약관 동의·만 14세 이상 확인을 받은 뒤 OAuth를 시작한다. 로그인 성공 때만 문서 버전과 동의 시각을 계정에 연결한다. 개인정보 처리 안내와 약관 동의를 구분하며 마케팅 동의를 추가하지 않는다. 기존 로그인 세션은 유지되고 다음 로그인 때 안내를 거친다.

공개 연락처는 `shared/service-policy.mjs`에 모았다. 운영자가 지정한 **운영자 / sukkiha14@gmail.com**을 사용하며 운영 배포기는 빈 연락처를 거부한다. 개인정보 처리방침은 구현과 데이터 삭제 범위를 반영한다. 제공업체·국외 처리 범위·문의 보관 방침이 변경되면 실제 운영에 맞게 갱신한다. 응답 기한이나 자동 접수번호는 구현·운영 근거 없이 약속하지 않는다. 현재 문의 화면은 내용 작성·복사·메일 앱 열기를 제공하며, 메일 앱에서 전송해야 접수된다. 웹사이트가 메일을 보냈다고 표시하지 않는다.

운영자가 해야 할 일: 문의 처리가 끝나면 수신한 Gmail 메일·첨부 자료를 지체 없이 삭제한다. 자동 메일 삭제 작업은 구현하지 않았으며, 법정 보관이 필요한 경우 사유·기간을 별도로 안내한다. Cloudflare는 전 세계 데이터 배치를 사용하므로 국내 저장 또는 특정 단일 국가 저장을 약속하지 않는다. 실제 계약·국외 이전 국가 고지의 충분성은 운영 설정과 함께 확인해야 하며, 기능 검증을 법률 검토 완료로 간주하지 않는다.

저장 충돌은 백업 또는 서버 기록 다시 불러오기로 해결할 수 있다. 로그아웃 전 저장이 실패하거나 5초 넘게 대기하면 백업·미저장 내용 포기 선택지를 보여준다. 서버가 로그아웃을 확인한 뒤에만 해당 계정의 브라우저 저장소를 지우고 이동한다. 백업에는 현재 학습 기록, 진행 중인 모의시험, 불러온 AI 대화가 포함되며 연결 설정의 API 키는 포함하지 않는다. 백업은 JSON 보관용이며 별도 가져오기 UI는 아직 없다.

`DELETE /api/account`는 현재 계정 헤더와 이메일 입력을 확인한다. 결제 요청·구독 기록이 없는 무료 베타 계정의 사용자 정보, 학습 기록, AI 요청 응답, 사용권, 동의 기록, 이전 기록, 모든 세션을 하나의 DB batch로 삭제한다. 다른 계정, 비회원 기록, 기존 개인용 DB에는 접근하지 않는다. 결제 요청·구독이 존재하면 삭제를 중단하고 문의로 안내한다. 유료 기능 출시 전에는 거래 보존·구독 종료·환불을 포함한 별도 탈퇴 절차가 필요하다. 다른 기기의 브라우저 사본은 서버 세션 종료만으로 원격 삭제되지 않는다.

`0002_account_lifecycle.sql`은 기존 테이블의 열을 바꾸지 않아 이전 Worker가 실행 중인 배포 단계와 호환된다. 배포 직전에 시작한 예전 OAuth 요청에는 동의 정보가 없어 새 안내 화면에서 다시 시작해야 한다. 개인정보 정책의 버전이나 내용을 변경할 때는 `POLICY_VERSION`을 갱신하고 변경 전 문서도 저장소 이력으로 보존한다.

### 삭제 후 백업 복구 절차

탈퇴 시 내부 계정 ID와 삭제 시각만 `deleted_accounts`에 30일 보관한다. 이는 복구용 사본에서 탈퇴 계정이 다시 살아나는 것을 방지하기 위한 내역이다. D1 Time Travel의 사본은 요금제에 따라 7일 또는 최대 30일 남는다.

1. 복구 전에 쓰기·로그인을 중단하고 **현재** `deleted_accounts` 전체를 접근이 제한된 별도 파일로 내보낸다. 이 내역은 DB 복구와 함께 되돌려서는 안 된다.
2. 지정 시점으로 복구하고 필요한 migration을 적용한다. 보존한 삭제 내역의 계정에 대해 위 탈퇴 API와 같은 순서로 자식 데이터·사용자·세션을 삭제한다. 계정 ID는 SQL 바인딩으로 전달한다.
3. 복구 DB에도 보존한 삭제 내역을 합치고 각 계정의 사용자·기록·세션이 없는지 확인한 후 서비스 접근을 다시 연다. 예상치 못한 거래 기록이 발견되면 운영을 재개하기 전에 보존 의무를 확인한다.

### 비회원 변경분 가져오기 (2026-12-03)

전체 비회원 스냅샷을 서버 기록 위에 펼쳐 넣지 않는다. 변경이 발생한 `문제 ID + 항목`만 기록하고 로그인 후 최신 계정 기록에 반영한다.

| 항목 | 병합 규칙 |
| --- | --- |
| 코드·답안·노트·강조 | 직접 수정한 항목만 비회원 값으로 교체. 같은 문제의 다른 항목은 보존 |
| 의도적인 비우기·삭제 | 값의 존재 여부와 값을 따로 기록. 빈 문자열도 변경으로 반영 |
| 학습 결과 | 채점 횟수·정답 여부·점수·해설 열람·재풀이 표시 등 변경한 항목만 반영 |
| 완료한 모의시험 | 회차별 제출 기록을 명시적으로 선택. 다른 응시 기록으로 교체할 때 화면에 범위를 안내 |
| 모의시험 재풀이 | 같은 응시 ID의 문제별 코드·답안·채점 결과만 반영. 원래 응시 기록이 계정에 없으면 그 제출 기록도 직접 선택해야 함 |
| 모의시험 재풀이 표시 | 문제별로 반영. 진행 중인 시험은 비회원 브라우저에 유지 |
| 선택 화면·기본 코드·초기화 | 단순 화면 진입이나 초기 로딩은 사용자 수정으로 기록하지 않음 |
| 계정 설정·동의·결제·AI 요청 원장 | 비회원 학습 가져오기 대상에서 제외 |

`web/src/guest-journal.js`는 IndexedDB의 읽기/쓰기 트랜잭션으로 탭 사이의 변경 기록과 완료 처리를 직렬화한다. 항목별 원래 값·현재 값·고유 변경 번호를 보관하며, 원래 값으로 돌아오면 가져올 변경에서 제외한다. 코드 기본값과 단순 문제 선택은 편집으로 간주하지 않는다. 기기 시계로 변경 여부를 추측하지 않는다.

로그인 전에는 범위를 안내하고, 로그인 후에는 **계정 이메일과 현재 계정/비회원 값의 미리보기**를 보여준다. 새 변경은 기본 선택하고 수정 이력이 없는 기존 기록은 선택하지 않는다. 건너뛰거나 선택하지 않은 항목은 다음 로그인에서 다시 확인할 수 있다. 가져온 비회원 원본도 브라우저에 남는다.

`POST /api/state/import`는 계정 헤더·Origin·허용 필드·전체 상태 형식을 검사한다. `0004_guest_import.sql`의 처리 내역과 상태 갱신을 같은 D1 batch에서 저장하며, 서버 revision이 다르면 최신 미리보기를 다시 확인한다. 처리 내역에는 내용 지문과 결과만 보관하고 학습 본문을 복사하지 않는다.

전송 전에 계정 ID·가져오기 ID·선택한 값을 브라우저에 확정해 둔다. 응답이 유실돼도 같은 요청을 다시 확인하므로 이후 서버 수정을 덮어쓰지 않는다. 다른 계정으로 전환하면 이전 계정의 미확정 요청을 먼저 확인하도록 안내한다. 성공한 값만 기준값으로 옮겨 업로드 도중 추가 편집·원복은 다음 변경으로 남긴다. 이미 처리한 응답을 다시 받아도 완료 처리가 반복되지 않는다.

### AI 대화와 복구용 응답 삭제 (2026-12-03)

화면 대화는 `records`에, 연결이 끊겼을 때 복구할 답변은 `ai_requests.response`에 보관한다. `0005_ai_response_lifecycle.sql`은 요청을 계정·대화·삭제 세대와 연결한다. 대화를 지우면 D1 트리거가 **대화와 해당 복구용 본문을 같은 트랜잭션에서 삭제**하고 진행 중 요청을 취소한다. 요청 번호·완료 여부·차감 내역은 계정 탈퇴까지 유지한다. 별도 노트로 저장한 내용은 해당 노트에서 직접 삭제한다.

삭제한 요청의 조회 결과는 본문 없이 `deleted`, 복구 기한이 지난 요청은 `expired`다. 같은 요청을 재전송해도 새 답변을 생성하거나 다시 차감하지 않는다. 대화의 삭제 세대를 검사하므로 오래된 탭이나 늦게 도착한 응답이 삭제한 대화를 다시 저장하지 못한다. 삭제 후 작성한 새 질문은 새 요청으로 처리한다. 삭제와 완료가 경합하면 DB에서 먼저 확정된 상태를 따른다. 완료 전에 삭제되면 차감하지 않고, 이미 성공해 차감된 요청은 본문만 지운다.

복구용 본문은 요청 생성 후 **최대 24시간** 조회할 수 있고, 15분 주기 Cron이 기한을 넘긴 본문을 실제로 지운다. 조회 API는 정리 작업 전에도 만료를 검사한다. 화면에 저장된 대화는 이 24시간 만료와 별개로 대화 삭제 또는 계정 탈퇴까지 유지된다. 개인정보 처리방침은 문서 버전 `2026-12-03.2`에 이 범위를 반영한다.

배포 시 기존 복구용 사본은 어느 대화에 속하는지 확정할 수 없어 **본문만 일괄 삭제**한다. 기존 화면 대화·성공 상태·사용 횟수는 보존한다. 기존 처리 중 요청은 취소하며, 새 Worker는 연결 정보가 없는 오래된 응답을 반환하지 않는다. 운영 배포의 AI·결제 비활성화 설정은 그대로 유지한다.

검증: `npm test --prefix web`, `npm test --prefix saas`, 기본 `tests/browser_saas.py`, 로컬 전용 `tests/browser_guest_ai_lifecycle.py`, `tests/browser_account_lifecycle.py`. 변경분 가져오기 검사는 항목 선택·의도적 빈 노트·동시 수정·응답 유실·A/B 계정 전환을, AI 검사는 본문 삭제·다른 탭 반영·삭제 후 새 질문을 확인한다. 단위 검사는 업로드 중 편집·원복, 재풀이 부분 병합, 생성 중 삭제·중복 차감 방지·24시간 만료도 다룬다. 탈퇴 검사는 테스트 계정을 삭제하므로 마지막에 실행한다. 실제 Google·AI 제공자 인증이나 운영 이메일 수신은 로컬 검사의 범위가 아니다.

## 문서 목표와 기존 코드의 차이

기준은 2026-12-01 원격 main `7737cd1`이다. README와 AGENTS에는 상품·격리·배포 목표가 있었지만 구현은 개인용이었다.

| 영역 | 기존 main | 이번 구현 |
| --- | --- | --- |
| 배포 | GitHub Pages + 별도 개인 동기화 API | `VITE_EDITION=saas` 빌드, Workers Static Assets + 같은 원본 `/api` |
| 계정 | 개인 비밀번호와 단일 `owner` | Google OIDC, 서버 세션, 계정 ID를 확인하는 API, 계정별 D1·브라우저 저장소 |
| AI | 브라우저 개인 Gemini 키, 직접 호출 | Worker 서비스 키, 요청 예약·완료 원장, 성공만 1회 차감 |
| 상품 | 문서에 정책만 존재 | 주문·결제 승인·월 갱신·해지·전액 환불, 이용권 화면 |
| 런타임 | 전체 Pyodide를 Pages에 업로드 | 25MiB 초과 파일만 R2로 분리, 기존 경로·SHA-256 유지 |
| 개인 기록 | 공용 owner 레코드 | 백업 지문·검증된 Google sub·별도 원본 바인딩이 필요한 일회 이전 |

구현 순서는 계정/기록 → AI 원장 → 결제 → 화면/자산 → 통합 검증이다. 학습 콘텐츠·브라우저 Python·채점기는 그대로 사용한다. 비회원도 50문제, 모의시험 11회차, 실행·채점·수동 노트를 무료로 쓴다.

## 실행과 검증

저장소 루트에서 Python 3.12, Node 22 이상을 사용한다.

```sh
.venv/bin/python -m bigbungi.prepare
.venv/bin/python -m bigbungi.model_access --offline
npm ci --prefix web
npm ci --prefix saas
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 .venv/bin/python -m unittest discover -s tests -p 'test_*.py'
npm test --prefix web
npm test --prefix sync
npm test --prefix saas
VITE_EDITION=saas npm run build --prefix web
npm run build --prefix saas
node saas/test-server.mjs
```

별도 터미널에서:

```sh
APP_URL=http://127.0.0.1:3000 .venv/bin/python tests/browser_saas.py
APP_URL=http://127.0.0.1:3000 .venv/bin/python tests/browser_saas_availability.py
APP_URL=http://127.0.0.1:3000 .venv/bin/python tests/browser_smoke.py
```

AI·결제가 없는 기본 배포를 로컬에서 확인하려면 서버를 `SAAS_TEST_BASIC=true node saas/test-server.mjs`로 실행하고, 브라우저 검사도 `SAAS_TEST_BASIC=true APP_URL=http://127.0.0.1:3000 .venv/bin/python tests/browser_saas.py`로 실행한다. 이 모드에는 Gemini·토스 키와 모의 응답도 없으며, Google 로그인만 테스트 세션으로 대체한다. 기존 대화 읽기·격리 검사에는 저장된 대화 fixture를 사용한다. `browser_smoke.py`도 같은 기본 서버에서 그대로 실행할 수 있다.

`test-server.mjs`는 **127.0.0.1에만** 열리는 테스트 서버다. 실제 Worker 코드와 D1/R2 에뮬레이터를 사용하고 Google/Gemini/토스 응답만 모의 처리한다. 테스트 로그인 경로는 Worker에 포함되지 않는다. OAuth 단위 테스트는 서명한 RSA ID 토큰·PKCE·nonce·단일 사용 state를 검증한다. 이는 Google 실제 로그인이나 토스 테스트 결제를 실행했다는 뜻이 아니다.

`web`을 `VITE_EDITION` 없이 빌드하면 기존 개인용 버전이다. SaaS 테스트·개인용 테스트는 서로 다른 D1 스키마를 사용한다.

## 계정과 저장

- 로그인 시작 `/api/auth/google`, 콜백 `/api/auth/google/callback`.
- Google 서명, issuer, audience, azp, nonce, 만료, 검증된 이메일을 확인한다. 사용자 식별자는 이메일 대신 변경되지 않는 Google `sub`다.
- `__Host-bigbungi-saas` 쿠키는 Secure/HttpOnly/SameSite=Lax이며 토큰 해시만 D1에 보관한다. 로그아웃은 서버 세션을 삭제한다.
- `/api/session` 이외 계정 API는 쿠키와 `X-BigBunGi-Account`가 모두 일치해야 한다. A 탭이 B 세션으로 바뀐 뒤 요청하면 409로 거부한다. 변경 요청은 정확한 Origin도 검사한다.
- 첫 화면은 세션 확인이 끝날 때까지 계정 데이터를 렌더링하지 않는다. `bigbungi.saas.<account>.practice`, `.mock` 키를 사용하고 비회원은 별도의 `guest` 키를 쓴다. 로그아웃 때 해당 계정의 로컬 캐시를 지우며 다른 탭에도 계정 변경을 알린다. 개인용 키·비회원 기록을 새 계정에 자동 병합하지 않는다.
- 세션 또는 서버 기록 조회에 실패하거나 확인이 4초 넘게 걸리면 **비회원으로 계속하기**를 제공한다. 이 모드의 코드·답안·노트는 브라우저의 비회원 기록에 저장된다. **다시 연결**이 성공하면 확인된 계정 기록을 불러오고, 가져올 비회원 변경은 기존 가져오기 화면에서 사용자가 선택한다.
- 코드·답안·노트·진행률은 `records(user_id, kind)`에 저장한다. AI 대화도 같은 계정으로 분리한다. 수정은 revision 비교로 충돌을 감지한다. 충돌 시 자동 덮어쓰지 않고 백업/새로고침을 안내한다.
- 시험 진행 중 자료는 해당 계정의 브라우저에, 제출 결과는 D1에 저장한다. 다른 기기 간 시험 실시간 공동 편집은 지원하지 않는다.

## AI 횟수와 결제 원장

`saas/migrations/0001_saas.sql`에 사용자, 세션, 학습 기록, 주문, 구독, AI grant/요청, 이전 원장을 정의한다.

| 상품 | 금액 | 권리 |
| --- | ---: | --- |
| 신규 가입 | 0원 | 계정 생성 트리거로 AI 10회 한 번 |
| 광고 영구 제거 | 4,900원 | 광고 영구 제거 + 만료 없는 AI 30회 |
| 직접 AI 구독 | 월 6,900원 | 결제 주기마다 AI 200회 + 기간 중 광고 제거 |
| 영구 제거 구매자의 생애 첫 구독 | 첫 달 4,900원 | 이후 갱신·재구독 6,900원 |

첫 구독 이력은 해지·환불 후에도 삭제하지 않는다. 월 사용권은 다음 주기에 이월되지 않으며 먼저 사용한다. 가입·구매 잔여분은 보존한다. 광고는 학습 홈/모의시험 목록과 결과 요약에 한 자리만 표시하고, 편집기·응시 중·결과의 코드 재풀이를 펼친 동안은 표시하지 않는다. 현재 광고 영역은 자체 안내이며 외부 광고 네트워크는 미연결이다.

AI 요청은 서버가 예약할 사용권을 원자적으로 선택한다. 처리 중 예약은 다른 요청이 사용할 수 없다. 90초 내 정상 `STOP` 응답이 완료돼 D1에 결과가 저장될 때만 트리거가 1회를 차감한다. 빈 답변·제공자 오류·차단·잘린 응답·만료·취소에는 차감하지 않는다. 예약은 120초 만료다. 요청 ID/내용 지문과 성공 응답을 저장하여 중복 재시도는 같은 응답을 반환한다. 성공과 취소가 경합하면 D1에 먼저 확정된 상태를 따르며 이미 완료된 답변은 취소 응답에서도 복원한다. 브라우저의 질문 이력은 AI 요청 ID를 보존해 응답 유실 후 다시 조회할 수 있다. 중복 HTTP 전송으로는 결제나 AI 횟수가 늘지 않는다.

토스 일반 결제와 자동결제는 각각의 API 개별 연동 `test_ck_`/`test_sk_` 키를 사용한다. 결제 위젯 `gck` 키가 아니다. 가격은 서버가 결정한다. 자동결제 빌링키는 서비스 전용 AES-GCM 키로 암호화해 저장한다. 노출되는 것은 공개 clientKey와 불투명 customerKey뿐이다.

- `/api/billing/orders`: 서버 가격으로 주문 생성/내 계정 주문 조회.
- `/api/billing/confirm`: 4,900원 일회 승인.
- `/api/billing/authorize`: 카드 인증 후 빌링키 발급과 첫 구독 결제.
- `/api/billing/cancel`: 기간 말 해지 예약. 현재 주기의 권리·노트·별도 영구 광고 제거는 유지.
- `/api/billing/refund`: 해당 계정 주문의 **전액** 취소. 해당 grant의 미사용분과 권리만 회수하며 노트는 보존. 부분 환불은 자동 처리하지 않고 운영자 확인 오류를 반환한다.
- `/api/billing/reconcile`: 응답 유실 등 미확정 주문의 토스 상태 조회.
- `/api/billing/webhook`: 수신 내용으로 권리를 지급하지 않고, 서버 인증으로 토스 주문을 다시 조회해 금액·통화·주문 ID·결제 상태를 검증한다. 중복 통지는 상태 전이와 유일한 grant로 멱등 처리한다.
- 15분 주기 Cron이 월 갱신을 처리한다. 주문 ID는 계정과 주기에서 결정하고 항상 6,900원이다. 재시도 전 토스 조회를 수행한다. 24시간 넘은 미확정 주문은 새 승인 없이 운영자 대조가 필요하다. 결제 실패 시 지난 기간의 월 횟수·광고 제거가 연장되지 않는다.

## Cloudflare 스테이징 준비

GitHub `saas-staging` environment에 별도 자원을 등록한다. 기존 `bigbungi-sync` D1과 개인용 secret을 재사용하지 않는다.

### 먼저 진행: Google 로그인과 무료 학습

**Gemini와 토스 등록 없이 시작할 수 있다.** 기본값은 AI·결제 비활성화다. 배포에 필요한 값은 Cloudflare/Google secrets 4개와 D1/주소 variables 2개뿐이다. 결제 암호화 키도 지금은 만들지 않아도 된다. AI 제공자를 정하지 않은 상태에서 무료 학습부터 검증할 수 있다.

1. Cloudflare에서 `bigbungi-saas-staging` D1과 `bigbungi-saas-staging-runtime` R2 버킷을 생성한다. SaaS 전용 API 토큰에 해당 계정의 Workers Scripts, D1, R2 권한을 부여한다.
2. 스테이징 주소는 `https://bigbungi-saas-staging.<계정-subdomain>.workers.dev`로 정한다. 이 주소를 `SAAS_APP_ORIGIN` 변수에, D1 ID를 `SAAS_D1_ID` 변수에 등록한다.
3. GitHub environment secrets를 등록한다.

| 이름 | 용도 |
| --- | --- |
| `SAAS_CLOUDFLARE_ACCOUNT_ID`, `SAAS_CLOUDFLARE_API_TOKEN` | 스테이징 배포 |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth 웹 앱 |

4. Google OAuth 웹 앱에 테스트 사용자 두 명과 `<스테이징>/api/auth/google/callback` 리디렉션 URI를 등록한다.
5. `SAAS_AI_ENABLED`, `SAAS_PAYMENTS_ENABLED` GitHub environment variables는 생략하거나 각각 `false`로 둔다. 이전에 키가 등록돼 있어도 이 설정에서는 AI 호출·결제 승인·웹훅 처리·자동 갱신을 실행하지 않는다. 임의의 가짜 키를 등록하지 않는다.
6. GitHub Actions의 **Validate and deploy SaaS staging**을 `main`에서 수동 실행한다. 로컬에서는 동일한 secrets와 `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `SAAS_D1_ID`, `SAAS_APP_ORIGIN` 환경을 제공하고 `npm run deploy:staging --prefix saas`를 실행한다.

기본 배포의 `/api/health` 응답은 다음과 같다. 배포기는 이 값까지 확인한다.

```json
{"ok":true,"environment":"staging","payments":"disabled","features":{"ai":false,"payments":false}}
```

비회원 무료 학습, Google 가입/로그아웃, 계정별 코드·수동 노트·진행률 저장, 다른 탭 및 A→B 계정 격리, R2 런타임을 먼저 검증한다. 기존 대화 열람도 유지한다. 가입 시 AI 10회는 한 번 지급해 보존하며, 생성 API를 직접 호출해도 예약/차감 없이 503으로 거부한다. AI 질문·노트 생성과 구매 버튼은 준비 중 안내와 함께 비활성화된다. 결제 내역 조회와 기간 말 해지 예약은 계속 가능하지만 결제·환불·조회 대조·웹훅·자동 갱신 같은 토스 연동은 실행하지 않는다.

### 나중에 진행: AI·토스 연결

각 기능은 독립적으로 켤 수 있다. 기본 학습 검증을 위해 아래 설정을 먼저 할 필요는 없다.

| 기능 | environment variable | 추가 environment secrets |
| --- | --- | --- |
| AI 생성 | `SAAS_AI_ENABLED=true` | Gemini를 선택한다면 `GEMINI_API_KEY` |
| 테스트 결제 | `SAAS_PAYMENTS_ENABLED=true` | `TOSS_PAYMENT_CLIENT_KEY`, `TOSS_PAYMENT_SECRET_KEY`, `TOSS_BILLING_CLIENT_KEY`, `TOSS_BILLING_SECRET_KEY`, `BILLING_ENCRYPTION_KEY` |

연결 전에 AI 제공자/모델을 확정하고 실제 호출을 검증해야 한다. 현재 Gemini 기본 모델 이름은 `gemini-2.5-flash`이며, [제공자 모델 변경 안내](https://ai.google.dev/gemini-api/docs/deprecations)에 맞춘 모델·요금·요청 호환성 검토는 후속 작업이다. 다른 제공자를 선택하면 서버 어댑터와 전송 안내를 바꾼다. 토스도 [최신 웹훅 서명 검증](https://docs.tosspayments.com/guides/v2/webhook)과 검증용 키의 배포 연결을 추가해야 한다. 현재 서버 결제 재조회 검증은 유지하지만 서명 검증은 아직 미구현이다. 이 보완과 실제 테스트 없이 AI·결제를 출시하지 않는다.

토스 키는 일반 결제/자동결제를 지원하는 API 개별 연동 `test_ck_`/`test_sk_` 쌍을 사용한다. `BILLING_ENCRYPTION_KEY`는 32바이트 무작위 값의 64자리 hex이며 배포마다 바꾸지 않고 안전하게 백업한다. SDK는 성공 URL `<스테이징>/billing/success`, 자동결제 성공 URL `<스테이징>/billing/billing-success`, 실패 URL `<스테이징>/billing/fail`을 사용한다. 토스 개발자센터에는 웹훅 `<스테이징>/api/billing/webhook`을 등록한다. 카드 정보는 토스 결제창에만 입력한다.

활성화한 기능의 키가 누락되거나 잘못되면 배포는 자원 변경 전에 중단된다. 기능 설정 변경 후에는 workflow를 다시 실행한다. Worker에 남은 비밀값은 자동으로 지우지 않으며, 기능을 끈다고 가입 횟수나 결제 이력을 삭제하지 않는다.

배포기는 D1 마이그레이션, R2 업로드, Worker secret 등록, Static Assets/Worker 배포와 HTTPS 검증을 수행한다. Pyodide 런타임 빌드 단계가 원본·캐시를 SHA-256으로 검증하고, `build.mjs`가 25MiB 초과 파일을 다시 검증해 `sha256/<해시>/<파일명>`에 보관한다. Worker는 빌드에 고정된 매핑으로 **기존** `/pyodide/0.27.7/<파일명>`을 제공한다. 배포 후 해당 URL을 다운로드해 SHA-256을 재확인한다. 기존 Pyodide lockfile/클라이언트 무결성 검증을 유지한다. 예전 해시의 R2 객체는 롤백을 위해 삭제하지 않는다.

Worker 업로드 성공 직후에도 공개 주소가 준비되는 동안 HTTP 오류가 날 수 있다. HTTPS 검증은 실패하면 5초 간격으로 최대 12회 전체 검사를 다시 수행하며, 요청별 제한 시간은 일반 URL 15초/R2 30초다. 최종 실패에는 대상 URL·HTTP 상태·가능한 경우 CF-Ray를 기록한다. 리디렉션은 성공으로 간주하지 않으며, 매번 SaaS 버전·기능 설정·50문제·11회차·R2 크기/해시가 모두 맞아야 통과한다. 버전별 Preview URL은 `preview_urls=false`로 끄고 등록된 스테이징 주소만 사용한다.

## 개인용 owner 기록 이전

1. 개인 D1 `bigbungi-sync`를 `wrangler d1 export bigbungi-sync --remote --output <안전한-백업.sql>`로 백업한다. 파일과 SHA-256, 기존 Worker의 `HISTORY_KEY`, `PASSWORD_HASH` 등 복구 비밀값을 저장소 밖에 안전하게 보관한다. 기존 개인용 배포와 키를 변경하지 않는다.
2. 원소유자가 Google 로그인한 계정의 `google_sub`를 운영자가 독립적으로 확인한다. 첫 가입자나 같은 이메일이라고 자동 인정하지 않는다.
3. 이전 작업에만 SaaS Worker에 원본 D1의 `LEGACY_DB` 바인딩과 `LEGACY_OWNER_GOOGLE_SUB`, `LEGACY_BACKUP_SHA256`, `LEGACY_HISTORY_KEY` secrets를 추가한다. 기본 배포에는 원본 바인딩이 없다.
4. 해당 계정으로 `/api/migration/owner`에 Origin/계정 헤더를 포함해 POST한다. 빈 대상 계정에만 원자적으로 복사하며 기존 SaaS 기록이 있거나 이미 이전한 경우 거부한다. 개인 Gemini API 키/설정은 가져오지 않는다. 대화 복호화 실패 시 전체 이전을 중단한다.
5. 코드·노트·대화를 확인하고 임시 `LEGACY_DB`/secrets 바인딩을 제거한다. 원본 D1과 백업은 보존한다.

## 외부 스테이징 인수 검증

로컬 자동화 통과와 별도로 아래 실제 작업을 완료해야 한다.

AI·결제가 없는 첫 단계에서는 Google 가입/격리, 무료 학습, 기록 저장과 R2 로드를 확인한다. 실제 AI 생성·테스트 결제·갱신·환불·웹훅 항목은 해당 기능을 연결한 이후에 검증한다. 첫 단계 통과만으로 전체 SaaS 출시 검증을 완료했다고 간주하지 않는다.

- 두 실제 Google 테스트 계정으로 가입하고 각 10회, 재로그인 시 추가 지급 없음 확인.
- A 코드·수동 노트·AI 대화 작성 → 로그아웃 → 같은 브라우저 B 로그인. 다른 열린 탭/새로고침/모의시험에서도 A 자료 미노출 확인.
- 비회원 50문제·11회차와 브라우저 Python 실행/채점, `statsmodels` R2 로드·해시 확인.
- 실제 Gemini 정상·취소·네트워크 오류 후 잔여 횟수와 서버 원장 대조.
- 토스 **테스트 환경**에서 일회 4,900원, 직접 구독 6,900원, 영구 제거 구매 후 첫 구독 4,900원, 다음 주기 6,900원, 재구독 6,900원 확인. 갱신 시간 이동은 스테이징 테스트 계정에만 적용한다.
- 테스트 해지·전액 환불·토스 재전송 웹훅·승인 응답 유실을 재현하고 토스 대시보드와 D1의 결제/사용권을 대조한다. 테스트 기록의 paymentKey/orderId와 실행 시간을 보관하되 secrets는 기록하지 않는다.

## 무료 베타 도메인 배포

GitHub Actions의 **Deploy BigBunGi free beta** (`saas-production.yml`)를 `main`에서 수동 실행한다. `credentials_environment`는 배포용 Cloudflare/Google secrets를 읽을 GitHub environment다. 첫 배포는 이미 설정한 `saas-staging`을 사용할 수 있으며, 나중에 같은 이름의 secrets 네 개를 `saas-production`에 등록하고 선택할 수 있다. 선택한 secret 저장소와 관계없이 실제 배포 대상은 다음 운영 전용 자원으로 고정된다.

- Worker: `bigbungi-saas-production`, Custom Domain: `bigbungi.com`.
- D1: `bigbungi-saas-production`, R2: `bigbungi-saas-production-runtime`. 없으면 생성하고 이후 배포는 같은 자원을 재사용한다. 스테이징과 개인용 DB는 복사하거나 변경하지 않는다.
- `APP_ORIGIN=https://bigbungi.com`, `PAYMENTS_ENABLED=false`, `PAYMENTS_MODE=disabled`, `LIVE_PAYMENTS_ENABLED=false`. 문제별 AI와 홈 AI는 각각 배포 입력으로 제어한다.
- `workers_dev=false`, `preview_urls=false`. 운영 도메인만 사용하고 기존 스테이징 Worker는 계속 유지한다.

### 홈 AI 연결

홈 AI를 사용하는 운영 배포의 기본값은 `home_ai_key=reuse-active`이다. 현재 운영 사이트에서 홈 AI가 활성화돼 있으면 Cloudflare에 등록된 `OPENAI_API_KEY`를 그대로 상속한다. 배포 후 HTTPS 검사에서 홈 AI 활성 상태를 다시 확인한다.

홈 AI를 처음 켜거나 키를 교체할 때는 GitHub environment(기본 `saas-staging`) 또는 저장소의 Actions secrets에 `OPENAI_API_KEY`를 저장한다. 운영 주소가 아직 없는 첫 배포와 키 교체에는 `home_ai_key=verify-and-install`을 선택한다. 키를 설치하는 배포는 예시 질문으로 GPT-6 Luna의 Decisions와 Responses를 확인한 키만 등록한다. 아직 홈 AI가 비활성 상태이고 키도 없으면 기본 배포는 기존처럼 학습 기록 바로 조회를 제공한다. 홈 AI를 끄려면 `home_ai`를 해제한다. 스테이징에서는 `SAAS_HOME_AI_ENABLED=true`와 키를 설정한다.

홈에 직접 입력한 질문은 질문 문장으로만 범위를 판별한다. 필터 선택과 판별 결과가 충돌하면 자료를 읽기 전에 확인한다. 빠른 조회 버튼은 제공자를 호출하지 않는다. 생성용 자료의 일반 입력 목표는 약 4,000토큰이며, 전체를 요청한 긴 자료는 나눠 요약한다. 제출 가능한 전체 입력은 추정 36,000토큰까지다. 답변을 정상 저장한 경우에만 기존 사용권 원장에서 1회를 차감한다.

### 문제별 질문과 복습 노트

운영 workflow의 `practice_ai`를 사용하면 Workers AI `PRACTICE_AI` 바인딩으로 Gemma 4 26B A4B 모델을 호출한다. 바인딩은 별도의 모델 API 키 없이 현재 Cloudflare 계정에서 실행한다. Workers Free에서는 계정 전체에 하루 10,000 Neurons가 제공되고 한도를 소진하면 요청이 실패한다. 배포 과정은 임시 테스트 세션으로 운영 문제 질문과 노트 생성을 검증하고 테스트 계정과 사용권 기록을 정리한다. 스테이징에서는 `SAAS_AI_ENABLED=true`, `SAAS_AI_PROVIDER=workers-ai` 변수를 사용한다. [Workers AI 요금 안내](https://developers.cloudflare.com/workers-ai/platform/pricing/)

Google OAuth의 **기존 웹 클라이언트 → 승인된 리디렉션 URI**에 `https://bigbungi.com/api/auth/google/callback`을 추가한다. 스테이징 callback은 유지한다. 별도 운영 OAuth 클라이언트를 준비했다면 위 네 secrets 중 Google 두 값을 운영 GitHub environment에 등록하면 된다. callback 미등록 시 Google이 `redirect_uri_mismatch`를 반환하며, 비회원 학습과 별개로 실제 계정 로그인이 막힌다.

Cloudflare 토큰에는 운영 자원에 대한 Workers Scripts/D1/R2 권한과 `bigbungi.com` Custom Domain을 연결할 권한이 필요하다. 영역은 Active 상태여야 한다. 도메인 단계에서 권한 오류가 나면 해당 SaaS 토큰의 Zone Read/Workers Routes Edit 범위에 `bigbungi.com`을 포함하고 다시 실행한다. 토큰을 교체하면 선택한 GitHub environment의 `SAAS_CLOUDFLARE_API_TOKEN`도 갱신한다. 비밀값을 로그나 저장소에 넣지 않는다.

Google 로그인 시작은 Cloudflare 위치별로 IP당 10초에 30회를 허용한다. Worker는 이 검사를 D1에 쓰기 전에 실행한다. 운영 배포는 `bigbungi.com`의 `/api/auth/google` WAF 규칙도 같은 기준으로 추가하고 적용을 확인한다. Zone Read와 Zone WAF Write 권한 또는 사용 가능한 규칙 슬롯이 부족하면 배포 로그에 경고가 표시되고 Worker에서 제한한다. 기존 WAF 규칙의 설정은 운영자가 관리한다. OAuth 임시 상태와 동의 기록은 15분 주기의 기존 예약 작업에서 만료 시각 인덱스로 찾아 삭제한다.

이 workflow는 콘텐츠/서버 테스트, SaaS 빌드, 운영 자원 준비, 마이그레이션, R2 해시 검증과 업로드, secrets 등록, Custom Domain 배포를 순서대로 수행한다. 최초 DNS/인증서 준비를 고려해 운영 HTTPS 검증은 5초 간격 최대 36회 재시도한다. 검증 실패를 무시하지 않으며, 인증서 발급이 더 오래 걸리면 Cloudflare 상태를 확인한 뒤 같은 workflow를 재실행한다. 기존 자원과 계정 자료는 재사용한다.

SaaS 정적 자산에는 `Cache-Control: public, max-age=0, must-revalidate, no-transform`을 적용한다. Custom Domain의 Cloudflare Web Analytics가 외부 beacon 스크립트를 자동 삽입하는 것을 막고, 기존 브라우저 학습의 외부 HTTP 요청 0개 조건을 유지한다. 개인용 빌드와 Worker가 직접 제공하는 R2 파일의 immutable 캐시는 변경하지 않는다. [Cloudflare 자동 삽입과 no-transform 안내](https://developers.cloudflare.com/web-analytics/faq/)

Worker를 먼저 실행하는 경로는 API와 빌드에서 생성한 R2 매니페스트의 개별 파일 경로다. 기본 Pyodide 실행 환경과 NumPy·pandas는 정적 자산에서 제공되므로 Worker 요청 한도가 차도 내려받을 수 있다. R2에 들어가는 대형 패키지는 Worker 한도의 영향을 받는다. [Cloudflare 정적 자산과 요청 한도](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/#billing)

운영에서 실제 Google 두 계정의 로그인·저장·격리를 다시 확인한다. 다른 도메인의 브라우저 저장소와 스테이징 DB 자료는 자동 이전되지 않는다. 개인정보 안내·계정 삭제 창구·요청 빈도 및 저장량 제한·백업 복구/사용량 알림은 별도 공개 준비 항목이다.

## AI·유료 서비스 출시 단계 — 아직 실행하지 않음

스테이징을 통과한 뒤 운영 D1/R2/Google OAuth/서비스 키를 별도로 준비한다. 서비스 약관·개인정보/AI 전송 안내·사업자/연락처·환불 정책과 토스 자동결제 계약/심사를 완료한다. 현재 전액 환불 API의 서비스 정책을 확정한다. 실제 광고 네트워크를 연결할 경우 기존 한 자리·편집기 제외 규칙을 지킨다.

운영 배포는 `SAAS_RELEASE_APPROVED=true`로 명시해야 한다. 무료 베타 workflow는 사용자가 수동 실행할 때 이를 지정하고 두 유료 기능은 끈다. 현 전환 배포 스크립트는 운영에서도 결제를 켤 때 테스트 키만 허용한다. 실제 결제 전환은 별도 출시 변경으로 `PAYMENTS_ENABLED=true`, `PAYMENTS_MODE=live`, `LIVE_PAYMENTS_ENABLED=true`, 운영 `live_ck_`/`live_sk_` 키를 함께 적용한다. 스테이징은 활성화된 결제 기능에 live 키를 거부한다.

무료 베타 배포기는 운영 설정에만 아래 route를 추가한다. Cloudflare의 **Workers & Pages → 운영 Worker → Settings → Domains & Routes**에서 연결 결과를 확인한다. 개인용 CNAME은 수정하지 않는다.

```json
{ "routes": [{ "pattern": "bigbungi.com", "custom_domain": true }] }
```

운영 HTTPS `/`, `/api/health`, 콘텐츠 인덱스, 로그인 콜백, R2 경로와 두 계정 격리를 다시 확인한다. D1 백업, 배포 버전, 암호화 키를 보관하고 결제 갱신 오류/미확정 주문을 감시한다. 문제가 생기면 결제 승인 건을 토스 조회 결과와 대조한 뒤 호환되는 이전 Worker와 유지된 R2 해시로 복구한다. 개인용 주소는 이전과 검증이 끝날 때까지 유지한다.

참고: [Cloudflare Static Assets](https://developers.cloudflare.com/workers/static-assets/binding/) · [Workers 자산 한도](https://developers.cloudflare.com/workers/platform/limits/) · [Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) · [토스 자동결제](https://docs.tosspayments.com/guides/v2/billing) · [토스 API](https://docs.tosspayments.com/reference)

## 이번 로컬 검증 기록 (2026-12-01)

| 실행 항목 | 결과 |
| --- | --- |
| Python `unittest` | 12개 통과: 콘텐츠·기준 풀이·런타임 자산 검증 |
| `web` Node 테스트 | 70개 통과: 기존 채점/AI/저장 + 계정 요청·응답 유실 복구 |
| `sync` Node 테스트 | 18개 통과: 기존 개인용 비밀번호·암호화 저장·배포 제한 |
| `saas` Worker/D1/R2 테스트 | 27개 통과: Google 서명·state, 계정 격리, AI 차감·실패·취소·경합, 상품/갱신/환불/웹훅/응답 유실, owner 이전, 자산 분리 |
| 실제 Chromium `browser_smoke.py` | 50개 기준 풀이 전부 실제 WASM 실행·채점 통과. 오류/중지/자동 저장/수동 노트/모바일, 외부 HTTP 요청 0개 |
| 실제 Chromium `browser_saas.py` | 같은 브라우저와 다른 탭의 A→로그아웃→B 격리, 무료 11회차 목록, 시간제한 시험·결과·편집기 광고 규칙, AI 질문/노트, 결제 완료 화면·잔여분·해지 흐름 통과 (제공자 응답은 모의) |
| 개인용 `browser_gemini.py`, `browser_editor.py` | 키 연결·오류·노트·취소·재풀이 보존 및 Ctrl/Cmd+Enter·IME·해설 검증 통과 |
| SaaS/개인용 Vite 빌드, Wrangler `--dry-run` | 통과. Static Assets 475개, 초과 `statsmodels` 31,032,057바이트를 기존 경로의 R2로 분리 |

외부 비밀값이 없는 상태에서 실제 배포기는 `Missing CLOUDFLARE_ACCOUNT_ID`로 배포 전 중단됨을 확인했다. 사용자 요청에 따라 외부 설정은 추후 진행한다. 실제 Google 로그인, 실제 Gemini 생성, **토스 테스트 환경**의 카드 인증·승인·갱신·환불·웹훅, Cloudflare 원격 D1/R2/스테이징 HTTPS, 실제 개인 owner 이전은 아직 검증하지 않았다. 운영 결제와 `bigbungi.com` 연결은 실행하지 않았다. 위 외부 스테이징 인수 검증을 완료하기 전 출시 완료로 간주하지 않는다.

## AI·결제 없는 기본 배포 검증 (2026-12-02)

- SaaS Node 테스트 31개, web Node 테스트 70개 통과. 키가 없거나 예전 키가 남아 있어도 기능이 꺼져 있으면 AI 요청/주문 생성/승인/웹훅/자동 갱신이 제공자를 호출하지 않고 가입 횟수를 보존함을 확인했다. AI와 결제를 각각 켜는 설정도 검증했다.
- `SAAS_TEST_BASIC=true` 브라우저 검사 통과: 무료 모의시험, 광고 위치, AI/구매 비활성화 안내, 수동 노트, 저장된 대화 읽기, 같은 브라우저 및 다른 탭의 A→B 격리, 가입 10회 보존, 모바일. AI·토스 모의 응답 없이 실행했고 외부 브라우저 HTTP 요청은 0개다. Google 로그인은 로컬 테스트 세션으로 대체했다.
- 같은 기본 서버에서 `browser_smoke.py` 통과: 실제 WASM으로 50개 기준 풀이·채점, 노트 저장, 실행 중지/복구, 모바일, 외부 HTTP 요청 0개. 대형 statsmodels 파일은 로컬 R2 에뮬레이터에서 제공했다.
- 기능을 켠 기존 `browser_saas.py`와 개인용 `browser_gemini.py` 회귀 검사 통과. 이 검사의 AI·토스 응답은 모의 데이터다.
- SaaS/개인용 Vite 빌드, R2 분리 빌드, Wrangler 배포 dry-run 통과. 원격 Cloudflare와 실제 Google 로그인 검증은 외부 설정 후 진행한다.

## 첫 원격 스테이징 검증 (2026-12-02)

실제 주소: `https://bigbungi-saas-staging.sukkiha14.workers.dev`.

- R2 버킷 생성 후 Worker 업로드까지 성공했지만 직후 단회 HTTPS 검사가 `/`에서 실패했다. 당시 검사기는 상태 코드를 남기지 않아 정확한 응답 원인은 확정할 수 없다. 후속 점검에서는 실제 주소의 `/`, `/api/health`, `/edition.json`, 콘텐츠 목록이 모두 200으로 응답했다.
- 원격 검증기로 SaaS 모드, AI·결제 비활성화, 50문제·11회차, 실제 R2에서 제공한 statsmodels 파일 크기와 SHA-256을 확인했다.
- 같은 원격 주소에서 `browser_smoke.py` 통과: 50개 기준 풀이를 실제 브라우저 Python에서 실행·채점, 수동 노트, 실행 중지/복구, 모바일 검증. 브라우저의 다른 도메인 HTTP 요청은 0개였다.
- 재시도·HTTP 상태/연결 오류·리디렉션 거부·잘못된 기능 설정/콘텐츠/해시 검증을 추가한 SaaS 테스트 36개 통과. 검증 실패를 무시하지 않는다.
- 실제 Google 사용자 가입·두 계정 간 격리의 원격 검증은 아직 별도로 필요하다. AI·토스·개인 owner 이전·운영 도메인 연결은 실행하지 않았다.
