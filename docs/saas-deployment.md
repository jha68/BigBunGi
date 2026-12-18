# bigbungi.com SaaS 개발·스테이징·출시

공개 운영 주소는 `https://bigbungi.com/`, API는 같은 원본의 `/api`다. 무료 베타 배포는 Workers Custom Domain을 연결한다. 문제별 AI와 홈 AI는 배포 입력으로 설정한다.

## 가입·문의·탈퇴 변경 (2026-12-18)

`/start`, `/terms`, `/privacy`, `/support`, `/auth/error`는 로그인·계정 API의 성공 여부와 독립적으로 열린다. Google 로그인 GET은 가입 안내로 이동한다. POST는 최신 문서 버전·약관 동의·만 14세 이상 확인을 받은 뒤 OAuth를 시작한다. 로그인 성공 때만 문서 버전과 동의 시각을 계정에 연결한다. 개인정보 처리 안내와 약관 동의를 구분하며 마케팅 동의를 추가하지 않는다. 기존 로그인 세션은 유지되고 다음 로그인 때 안내를 거친다.

공개 연락처는 `shared/service-policy.mjs`에 모았다. 운영자가 지정한 **운영자 / sukkiha14@gmail.com**을 사용하며 운영 배포기는 빈 연락처를 거부한다. 개인정보 처리방침은 구현과 데이터 삭제 범위를 반영한다. 제공업체·국외 처리 범위·문의 보관 방침이 변경되면 실제 운영에 맞게 갱신한다. 응답 기한이나 자동 접수번호는 구현·운영 근거 없이 약속하지 않는다. 현재 문의 화면은 내용 작성·복사·메일 앱 열기를 제공하며, 메일 앱에서 전송해야 접수된다. 웹사이트가 메일을 보냈다고 표시하지 않는다.

운영자는 문의 처리가 끝나면 수신한 Gmail 메일·첨부 자료와 발송한 답변을 지체 없이 삭제하고 휴지통에서도 해당 메일을 삭제한다. 자동 메일 삭제 작업은 구현하지 않았으며, 법정 보관이 필요한 경우 사유·기간을 별도로 안내한다. Cloudflare는 전 세계 데이터 배치를 사용하므로 국내 저장 또는 특정 단일 국가 저장을 약속하지 않는다. 실제 계약·국외 이전 국가 고지의 충분성은 운영 설정과 함께 확인해야 하며, 기능 검증을 법률 검토 완료로 간주하지 않는다.

저장 충돌은 백업 또는 서버 기록 다시 불러오기로 해결할 수 있다. 로그아웃 전 저장이 실패하거나 5초 넘게 대기하면 백업·미저장 내용 포기 선택지를 보여준다. 서버가 로그아웃을 확인한 뒤에만 해당 계정의 브라우저 저장소를 지우고 이동한다. 백업에는 현재 학습 기록, 진행 중인 모의시험, 불러온 AI 대화가 포함되며 연결 설정의 API 키는 포함하지 않는다. 백업은 JSON 보관용이며 별도 가져오기 UI는 아직 없다.

`DELETE /api/account`는 현재 계정 헤더와 이메일 입력을 확인한다. 결제 요청·구독 기록이 없는 무료 베타 계정의 사용자 정보, 학습 기록, AI 요청 응답, 사용권, 동의 기록, 이전 기록, 모든 세션을 하나의 DB batch로 삭제한다. 탈퇴는 인증된 계정의 데이터에 적용한다. 결제 요청·구독이 존재하면 삭제를 중단하고 문의로 안내한다. 유료 기능 출시 전에는 거래 보존·구독 종료·환불을 포함한 별도 탈퇴 절차가 필요하다. 다른 기기의 브라우저 사본은 서버 세션 종료만으로 원격 삭제되지 않는다.

`0002_account_lifecycle.sql`은 기존 테이블의 열을 바꾸지 않아 이전 Worker가 실행 중인 배포 단계와 호환된다. 배포 직전에 시작한 예전 OAuth 요청에는 동의 정보가 없어 새 안내 화면에서 다시 시작해야 한다. 개인정보 정책의 버전이나 내용을 변경할 때는 `POLICY_VERSION`을 갱신하고 변경 전 문서도 저장소 이력으로 보존한다.

### 선택적인 AI 국외 이전과 철회

- 버전 `2026-12-18.2`부터 가입 동의와 AI 국외 이전 동의를 분리한다. `0009_ai_transfer_consent.sql`은 기존 회원·세션에 동의를 부여하지 않는다. 운영에서는 홈 AI가 OpenAI, 연습과 모의시험의 질문·노트가 Cloudflare Workers AI를 사용한다.
- `/api/ai-consent`의 GET은 현재 유효한 업체 목록을 반환한다. POST는 업체, 안내 버전, 명시적 동의를 검사한다. DELETE는 선택한 업체의 동의를 삭제한다. 새 생성은 계정, 업체, 안내 버전과 D1 동의를 확인한다. 재시도용 기존 답변 복구나 목록·원문 조회는 동의 전에 가능하다.
- 홈 AI의 제외 조건은 브라우저와 서버에서 같은 규칙으로 검사한다. 자연어 해석에는 한계가 있어 재시도까지 매번 실제 전송할 질문과 자료를 확인한다. 사용자가 취소하면 질문은 초안으로 남고 새 생성 요청은 발생하지 않는다. 철회 후에는 새 전송을 막지만, 이미 전송한 요청을 회수할 수는 없다.
- 업체, 국가, 항목, 시기, 방법, 목적, 보유 기간이나 거부 절차가 바뀌면 `web/src/TransferNotice.jsx`를 수정하고 `AI_TRANSFER_VERSION`과 `POLICY_VERSION`을 갱신한다. 이전 동의는 새 요청에 사용할 수 없다. 동의 검사를 지원하지 않는 과거 Worker로 되돌려야 한다면 먼저 AI 생성을 중단한다.
- 공개 안내는 지역 고정·로그 보관 예외가 없는 기본 구성을 전제로 한다. 공급자가 공개한 인프라 소재지와 실제 처리·보관 국가는 다를 수 있다. [Cloudflare 재수탁자](https://www.cloudflare.com/gdpr/subprocessors/cloudflare-services/), [OpenAI API 재수탁자](https://openai.com/policies/sub-processor-list/), [Google 보관 기준](https://policies.google.com/technologies/retention?hl=ko)을 운영 계약과 대조한다. 공개 목록으로 특정 요청의 경로까지 검증할 수는 없다.

### 재가입 한도와 개인정보 최소화

성공한 사용량이 있으면 Google 계정 식별자의 목적별 HMAC과 누적 횟수를 `ai_beta_deletions`에 탈퇴 후 최대 30일 보관한다. 이메일·질문·답변은 남기지 않는다. 기간 안에 재가입하면 잔여량을 복원하고 가명값을 지운다. HMAC은 Google 클라이언트 비밀값에 의존하므로 교체 전후의 가명값은 연결되지 않는다.

마지막 요청 시각은 600초 미만인 경우에만 탈퇴 시 남긴다. 재가입 시 `ai_rejoin_cooldowns`로 옮긴 뒤에도 원래 요청부터 600초가 지나면 제한이 끝난다. 15분 주기 정리 작업에서 기한이 지난 재가입 행과 사용 횟수가 0인 불필요한 가명값을 지우고, 누적량만 유지하는 행의 시각은 0으로 덮어쓴다. 기존 만료 기록도 같은 방식으로 처리한다. Cron 실패 여부를 확인하고 복구 후 정리를 다시 실행한다.

30일은 같은 계정의 반복 가입으로 인한 비용과 한도 우회를 줄이기 위한 운영상 기간이다. 가명값도 같은 계정과 대조할 수 있다. 이 기간을 정당한 이익에 근거해 유지할 경우 [개인정보 보호법 제15조](https://law.go.kr/법령/개인정보보호법/제15조)에 따른 필요성·정보주체 권리와의 비교, 더 짧은 기간이나 대체 통제의 효과를 문서화하고 [제21조](https://law.go.kr/법령/개인정보보호법/제21조)에 따라 불필요한 정보는 파기한다. 삭제 내역 재적용 목적의 내부 번호는 실제 백업 복구 기간과 별도로 대조한다.

### 삭제 후 백업 복구 절차

탈퇴 시 내부 계정 ID와 삭제 시각을 `deleted_accounts`에 30일 보관한다. 이는 복구용 사본에서 탈퇴 계정이 다시 살아나는 것을 방지하기 위한 내역이다. D1 Time Travel의 사본은 요금제에 따라 7일 또는 최대 30일 남는다.

1. 복구 전에 쓰기·로그인을 중단하고 **현재** `deleted_accounts`, 유효한 `ai_beta_deletions`, AI 사용량·쿨다운 기록, 대화 삭제 세대(`conversation_epochs`)와 삭제 표시를 접근이 제한된 별도 파일로 내보낸다. 이 내역은 DB 복구와 함께 되돌려서는 안 된다.
2. 지정 시점으로 복구하고 필요한 migration을 적용한다. 보존한 삭제 내역의 계정에 대해 위 탈퇴 API와 같은 순서로 자식 데이터·사용자·세션을 삭제한다. 계정 ID는 SQL 바인딩으로 전달한다.
3. 복구한 모든 세션·임시 로그인 요청과 `ai_transfer_consents`를 무효화한다. 재로그인과 새 동의를 거쳐야 철회 상태가 과거 백업으로 되돌아가지 않는다. 복구 전 삭제 세대보다 오래된 대화와 복구용 본문을 삭제하고 삭제 세대를 복원한다.
4. 복구 DB에도 보존한 삭제 내역을 합치고, 사용량이 줄거나 만료된 가명값이 살아나지 않도록 대조한다. 탈퇴 계정의 사용자·기록·세션이 없는지 확인한 후 서비스 접근을 다시 연다. 예상치 못한 거래 기록이 발견되면 운영을 재개하기 전에 보존 의무를 확인한다.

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

복구용 본문은 요청 생성 후 **최대 24시간** 조회할 수 있고, 15분 주기 Cron이 기한을 넘긴 본문을 실제로 지운다. 조회 API는 정리 작업 전에도 만료를 검사한다. 화면에 저장된 대화는 이 24시간 만료와 별개로 대화 삭제 또는 계정 탈퇴까지 유지된다. 개인정보 처리방침은 문서 버전 `2026-12-18.2`에 이 범위를 반영한다.

이전 버전의 `0005` 마이그레이션은 대화와 연결할 수 없던 복구 본문을 삭제했다. 이번 베타 변경은 기존 대화와 복구 가능한 본문을 유지한다.

검증: `npm test --prefix web`, `npm test --prefix saas`, 기본 `tests/browser_saas.py`, 로컬 전용 `tests/browser_guest_ai_lifecycle.py`, `tests/browser_account_lifecycle.py`. 변경분 가져오기 검사는 항목 선택·의도적 빈 노트·동시 수정·응답 유실·A/B 계정 전환을, AI 검사는 본문 삭제·다른 탭 반영·삭제 후 새 질문을 확인한다. 단위 검사는 업로드 중 편집·원복, 재풀이 부분 병합, 생성 중 삭제·중복 차감 방지·24시간 만료도 다룬다. 탈퇴 검사는 테스트 계정을 삭제하므로 마지막에 실행한다. 실제 Google·AI 제공자 인증이나 운영 이메일 수신은 로컬 검사의 범위가 아니다.

## 실행과 검증

저장소 루트에서 Python 3.12, Node 22.19 이상을 사용한다.

```sh
.venv/bin/python -m bigbungi.prepare
npm ci --prefix web
npm ci --prefix saas
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 .venv/bin/python -m unittest discover -s tests -p 'test_*.py'
npm test --prefix web
npm test --prefix saas
npm run build --prefix web
npm run build --prefix saas
node saas/test-server.mjs
```

별도 터미널에서:

```sh
APP_URL=http://127.0.0.1:3000 .venv/bin/python tests/browser_saas.py
APP_URL=http://127.0.0.1:3000 .venv/bin/python tests/browser_saas_availability.py
APP_URL=http://127.0.0.1:3000 .venv/bin/python tests/browser_saas_runner.py
APP_URL=http://127.0.0.1:3000 .venv/bin/python tests/browser_resilience.py
APP_URL=http://127.0.0.1:3000 .venv/bin/python tests/browser_learning_records.py
APP_URL=http://127.0.0.1:3000 .venv/bin/python tests/browser_smoke.py
```

AI가 없는 기본 배포를 로컬에서 확인하려면 서버를 `SAAS_TEST_BASIC=true node saas/test-server.mjs`로 실행하고, 브라우저 검사도 `SAAS_TEST_BASIC=true APP_URL=http://127.0.0.1:3000 .venv/bin/python tests/browser_saas.py`로 실행한다. 이 모드에는 Gemini 키와 모의 응답도 없으며, Google 로그인만 테스트 세션으로 대체한다. 기존 대화 읽기·격리 검사에는 저장된 대화 fixture를 사용한다. `browser_smoke.py`도 같은 기본 서버에서 그대로 실행할 수 있다.

`test-server.mjs`는 **127.0.0.1에만** 열리는 테스트 서버다. 계정 앱은 `127.0.0.1:3000`, Python 실행기는 `localhost:3001`에서 연다. 계정 Worker와 D1 에뮬레이터, 로컬에 패키징한 런타임 파일을 사용하고 Google/Gemini 응답만 모의 처리한다. 테스트 로그인 경로는 Worker에 포함되지 않는다. OAuth 단위 테스트는 서명한 RSA ID 토큰·PKCE·nonce·단일 사용 state를 검증한다. 실제 Google 로그인은 별도 확인한다.

## 계정과 저장

- 로그인 시작 `/api/auth/google`, 콜백 `/api/auth/google/callback`.
- Google 서명, issuer, audience, azp, nonce, 만료, 검증된 이메일을 확인한다. 사용자 식별자는 이메일 대신 변경되지 않는 Google `sub`다.
- `__Host-bigbungi-saas` 쿠키는 Secure/HttpOnly/SameSite=Lax이며 토큰 해시만 D1에 보관한다. 로그아웃은 서버 세션을 삭제한다.
- `/api/session` 이외 계정 API는 쿠키와 `X-BigBunGi-Account`가 모두 일치해야 한다. A 탭이 B 세션으로 바뀐 뒤 요청하면 409로 거부한다. 변경 요청은 정확한 Origin도 검사한다.
- 첫 화면은 세션 확인이 끝날 때까지 계정 데이터를 렌더링하지 않는다. `bigbungi.saas.<account>.practice`, `.mock` 키를 사용하고 비회원은 별도의 `guest` 키를 쓴다. 로그아웃 때 해당 계정의 로컬 캐시를 지우며 다른 탭에도 계정 변경을 알린다. 비회원 기록은 로그인 후 사용자가 선택한 변경분을 가져올 수 있다.
- 세션 또는 서버 기록 조회에 실패하거나 확인이 4초 넘게 걸리면 **비회원으로 계속하기**를 제공한다. 이 모드의 코드·답안·노트는 브라우저의 비회원 기록에 저장된다. **다시 연결**이 성공하면 확인된 계정 기록을 불러오고, 가져올 비회원 변경은 기존 가져오기 화면에서 사용자가 선택한다.
- 코드·답안·노트·진행률은 `records(user_id, kind)`에 저장한다. AI 대화도 같은 계정으로 분리한다. 수정은 revision 비교로 충돌을 감지한다. 충돌 시 자동 덮어쓰지 않고 백업/새로고침을 안내한다.
- 시험 진행 중 자료는 해당 계정의 브라우저에, 제출 결과는 D1에 저장한다. 다른 기기 간 시험 실시간 공동 편집은 지원하지 않는다.
- 모의시험 저장 실패 시 이 탭의 최신 사본을 백업과 재시도에 쓴다. 탭을 닫거나 다른 계정으로 전환하기 전에 백업한다. 종료 경고가 모든 모바일 환경에서 작동하지는 않는다.

### 학습 기록 보호

인증과 계정 일치 확인 후 상태와 개별 대화는 계정·작업 종류·HTTP 메서드별로 10초당 40회까지 허용한다. 대화 일괄 조회와 비회원 가져오기는 각각 10초당 10회다. 초과하면 429와 `Retry-After: 10`을 보낸다. 로그아웃·계정 삭제·AI 응답 복구는 이 제한과 독립적이다. [Cloudflare 위치별 근사 한도](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)이므로 총비용 상한은 별도로 관리한다. `saas/record-policy.mjs`, 배포 설정과 `wrangler.jsonc`의 바인딩을 함께 관리한다.

상태·대화·가져오기 요청은 UTF-8 JSON 객체로 최대 1MiB다. 깊이 24를 초과하거나 유한하지 않은 숫자, 지원하지 않는 진도·시험 구조는 저장 전에 거절한다. 기존 기록의 저장이 거절되면 현재 탭에서 백업한 후 필드 호환성과 크기를 확인한다. 원문을 로그에 남기지 않는다. `0008`부터 계정별 AI 대화 본문은 UTF-8로 합산해 8 MiB까지 보관한다. 한도를 넘기면 413을 반환한다. 기존 대화는 자동 삭제하지 않으며 읽기·크기 줄이기·삭제와 일반 학습 기록 저장은 계속 가능하다.

## AI 요청과 브라우저 보호

`0007_beta_quota.sql`은 기존 가입 사용권을 총 100회로 바꾸면서 과거 사용량을 보존한다. 기존 차감분과 성공 요청 수 중 큰 값을 반영한다. 예전에 7회 사용한 계정은 93회가 남는다. 주문에 연결된 과거 사용권은 베타 잔여량에 더하지 않는다. 결제 SDK, 주문·환불·웹훅 처리, 자동 갱신은 실행되지 않는다. 이전 테이블과 데이터는 보존하고 `/api/billing`과 그 하위 경로는 모두 404로 응답한다.

- 문제 질문·모의시험 복습·노트 생성·홈 답변은 동일한 `/api/ai`로 요청한다. D1에 예약할 때 최근 600초에 이미 10건이 있거나 동시에 2건이 처리 중이면 추가 생성을 거절한다. DB 시계로 판단하며 여러 기기와 Cloudflare 지역에 공통으로 적용한다. 한도는 고정 시각에 일괄 초기화되지 않는다.
- 접수된 생성 요청은 실패·취소·만료돼도 600초 동안 계산한다. 성공한 답변만 100회에서 차감한다. 동일 ID의 복구·재전송에는 추가 호출이 없고, 잔여량에서 아직 처리 중인 예약은 일시 제외한다. 대화 삭제는 사용량을 되돌리지 않는다. 예약 전 사전 취소 표시는 24시간 뒤 주기 작업에서 삭제한다.
- 429와 `Retry-After`로 재시도 대기 시간을 제공한다. 누적 100회 소진은 403으로 응답한다. Cloudflare의 추가 방어선은 처리 지역별로 계정당 60초에 생성 시도 20회와 사전 취소 20회다. IP별 세션·로그인 콜백·생성·복구에는 각각 10초당 40회 제한을 둔다. 공용망에서는 서로 다른 계정도 이 IP 제한을 공유할 수 있다.
- `saas/beta-quota.mjs`의 `DAILY_CALLS`는 운영 DB 기준 하루 문제·노트 1,000회와 홈 500회의 모델 호출을 허용한다. 매일 UTC 00시(한국 09시)에 다음 요청부터 새로 계산한다. 전체 요약은 최대 12개 묶음과 종합 1회를 미리 확보한다. 실패·취소로 호출 예산을 반환하지 않는다. 부족하면 해당 기능은 503을 반환하며 계정 누적 횟수는 유지한다. 배포 확인용 호출도 예산에 포함된다. 사용자별 한도와 별개이며 토큰 단가에 따른 금액 제한은 공급자 설정에서 관리한다.
- 운영 중 `SELECT provider, day, calls FROM ai_provider_budget`으로 당일 예약량을 확인한다. day는 UTC 기준 Unix 일수다. 이상 사용량이 보이면 아래 workflow에서 `home_ai` 또는 `practice_ai`를 해제해 재배포한다. 설정을 바꿔도 완료된 호출 비용은 남는다. 한도를 바꿀 때 이미 적용한 SQL은 편집하지 않고 새 마이그레이션과 공통 상수·테스트를 함께 수정한다.

정적 앱은 `saas/app-headers.mjs`에서 테마 스크립트의 SHA-256과 실행기 주소로 CSP를 구성한다. 배포 후 `verifyDeployment`가 실제 HTML과 진입 JS 해시, 헤더, 기능 상태와 결제 경로 폐쇄를 대조하고 `verifyRunner`가 전용 실행기 정책과 R2 파일을 검증한다.

## Cloudflare 스테이징 준비

GitHub `saas-staging` environment는 스테이징 Worker, D1, R2에 연결한다.

### 먼저 진행: Google 로그인과 무료 학습

기본 스테이징은 AI 생성을 끈 상태로 시작한다.

1. Cloudflare에서 `bigbungi-saas-staging` D1과 `bigbungi-saas-staging-runtime` R2 버킷을 생성한다. SaaS 전용 API 토큰에 해당 계정의 Workers Scripts, D1, R2 권한을 부여한다.
2. 스테이징 주소는 `https://bigbungi-saas-staging.<계정-subdomain>.workers.dev`로 정한다. 이 주소를 `SAAS_APP_ORIGIN` 변수에, D1 ID를 `SAAS_D1_ID` 변수에 등록한다.
3. GitHub environment secrets를 등록한다.

| 이름 | 용도 |
| --- | --- |
| `SAAS_CLOUDFLARE_ACCOUNT_ID`, `SAAS_CLOUDFLARE_API_TOKEN` | 스테이징 배포 |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth 웹 앱 |

4. Google OAuth 웹 앱에 테스트 사용자 두 명과 `<스테이징>/api/auth/google/callback` 리디렉션 URI를 등록한다.
5. 기본 배포는 `SAAS_AI_ENABLED`, `SAAS_HOME_AI_ENABLED`를 생략하거나 `false`로 둔다. 과거 결제 환경변수와 키는 사용하지 않는다.
6. GitHub Actions의 **Validate and deploy SaaS staging**을 `main`에서 실행한다. 기본 상태는 `/api/health`에서 `edition=beta`, `environment=staging`, `features.ai=false`, `features.payments=false`로 확인한다.
7. AI를 활성화할 때는 아래 운영 절차에 적힌 스테이징 변수를 사용한다. 문제별 AI를 Gemini로 시험하는 경우에만 `SAAS_AI_PROVIDER=gemini`와 `GEMINI_API_KEY`가 필요하다. 스테이징에 실제 학습자 기록을 복사하지 않는다.

## 무료 베타 도메인 배포

GitHub Actions의 **Deploy BigBunGi free beta** (`saas-production.yml`)를 `main`에서 수동 실행한다. `credentials_environment`는 배포용 Cloudflare/Google secrets를 읽을 GitHub environment다. 첫 배포는 이미 설정한 `saas-staging`을 사용할 수 있으며, 나중에 같은 이름의 secrets 네 개를 `saas-production`에 등록하고 선택할 수 있다. 선택한 secret 저장소와 관계없이 실제 배포 대상은 다음 운영 전용 자원으로 고정된다.

- Worker: `bigbungi-saas-production`, Custom Domain: `bigbungi.com`.
- D1: `bigbungi-saas-production`, R2: `bigbungi-saas-production-runtime`. 없으면 생성하고 이후 배포는 같은 자원을 재사용한다. 스테이징은 별도 D1과 R2를 사용한다.
- `APP_ORIGIN=https://bigbungi.com`. 문제별 AI와 홈 AI는 각각 배포 입력으로 제어한다.
- `workers_dev=false`, `preview_urls=false`. 운영 도메인만 사용하고 기존 스테이징 Worker는 계속 유지한다.

### 홈 AI 연결

홈 AI를 사용하는 운영 배포의 기본값은 `home_ai_key=reuse-active`이다. 현재 운영 사이트에서 홈 AI가 활성화돼 있으면 Cloudflare에 등록된 `OPENAI_API_KEY`를 그대로 상속한다. 배포 후 HTTPS 검사에서 홈 AI 활성 상태를 확인하고 임시 계정의 합성 노트로 실제 답변과 차감도 검증한다.

홈 AI를 처음 켜거나 키를 교체할 때는 GitHub environment(기본 `saas-staging`) 또는 저장소의 Actions secrets에 `OPENAI_API_KEY`를 저장한다. 운영 주소가 아직 없는 첫 배포와 키 교체에는 `home_ai_key=verify-and-install`을 선택한다. 키를 설치하는 배포는 예시 질문으로 GPT-6 Luna의 Responses를 확인한 키만 등록한다. 아직 홈 AI가 비활성 상태이고 키도 없으면 기본 배포는 기존처럼 학습 기록 바로 조회를 제공한다. 홈 AI를 끄려면 `home_ai`를 해제한다. 스테이징에서는 `SAAS_HOME_AI_ENABLED=true`와 키를 설정한다.

홈에 직접 입력한 질문은 브라우저에서 키워드로 범위를 판별한다. 필터 선택과 판별 결과가 충돌하면 자료를 읽기 전에 확인한다. 빠른 조회 버튼은 제공자를 호출하지 않는다. 생성용 자료의 일반 입력 목표는 약 3,350토큰이며, 전체를 요청한 긴 자료는 나눠 요약한다. 제출 가능한 전체 입력은 추정 36,000토큰까지다. 답변을 정상 저장한 경우에만 기존 사용권 원장에서 1회를 차감한다.

### 문제별 질문과 복습 노트

운영 workflow의 `practice_ai`를 사용하면 Workers AI `PRACTICE_AI` 바인딩으로 Gemma 4 26B A4B 모델을 호출한다. 바인딩은 별도의 모델 API 키 없이 현재 Cloudflare 계정에서 실행한다. Workers Free에서는 계정 전체에 하루 10,000 Neurons가 제공되고 한도를 소진하면 요청이 실패한다. 배포 과정은 임시 테스트 세션으로 운영 문제 질문과 노트 생성을 검증하고 테스트 계정과 사용권 기록을 정리한다. 스테이징에서는 `SAAS_AI_ENABLED=true`, `SAAS_AI_PROVIDER=workers-ai` 변수를 사용한다. [Workers AI 요금 안내](https://developers.cloudflare.com/workers-ai/platform/pricing/)

Google OAuth의 **기존 웹 클라이언트 → 승인된 리디렉션 URI**에 `https://bigbungi.com/api/auth/google/callback`을 추가한다. 스테이징 callback은 유지한다. 별도 운영 OAuth 클라이언트를 준비했다면 위 네 secrets 중 Google 두 값을 운영 GitHub environment에 등록하면 된다. callback 미등록 시 Google이 `redirect_uri_mismatch`를 반환하며, 비회원 학습과 별개로 실제 계정 로그인이 막힌다.

Cloudflare 토큰에는 운영 자원에 대한 Workers Scripts/D1/R2 권한과 `bigbungi.com` Custom Domain을 연결할 권한이 필요하다. 영역은 Active 상태여야 한다. 도메인 단계에서 권한 오류가 나면 해당 SaaS 토큰의 Zone Read/Workers Routes Edit 범위에 `bigbungi.com`을 포함하고 다시 실행한다. 토큰을 교체하면 선택한 GitHub environment의 `SAAS_CLOUDFLARE_API_TOKEN`도 갱신한다. 비밀값을 로그나 저장소에 넣지 않는다.

Google 로그인 시작은 Cloudflare 위치별로 IP당 10초에 30회를 허용한다. Worker는 이 검사를 D1에 쓰기 전에 실행한다. 운영 배포는 `bigbungi.com`의 `/api/auth/google` WAF 규칙도 같은 기준으로 추가하고 적용을 확인한다. Zone Read와 Zone WAF Write 권한 또는 사용 가능한 규칙 슬롯이 부족하면 배포 로그에 경고가 표시되고 Worker에서 제한한다. 기존 WAF 규칙의 설정은 운영자가 관리한다. OAuth 임시 상태와 동의 기록은 15분 주기의 기존 예약 작업에서 만료 시각 인덱스로 찾아 삭제한다.

이 workflow는 콘텐츠/서버 테스트, SaaS 빌드, 운영 자원 준비, 마이그레이션, R2 해시 검증과 업로드, secrets 등록, Custom Domain 배포를 순서대로 수행한다. 최초 DNS/인증서 준비를 고려해 운영 HTTPS 검증은 5초 간격 최대 36회 재시도한다. 검증 실패를 무시하지 않으며, 인증서 발급이 더 오래 걸리면 Cloudflare 상태를 확인한 뒤 같은 workflow를 재실행한다. 기존 자원과 계정 자료는 재사용한다.

SaaS 정적 자산에는 `Cache-Control: public, max-age=0, must-revalidate, no-transform`을 적용한다. Custom Domain의 Cloudflare Web Analytics가 외부 beacon 스크립트를 자동 삽입하는 것을 막고, 기존 브라우저 학습의 외부 HTTP 요청 0개 조건을 유지한다. Worker가 직접 제공하는 R2 파일은 immutable 캐시를 사용한다. [Cloudflare 자동 삽입과 no-transform 안내](https://developers.cloudflare.com/web-analytics/faq/)

계정 앱은 API와 이전 실행기 경로를 Worker에서 처리한다. 실행기 사이트는 프레임과 기본 패키지를 정적으로 제공하고 R2 매니페스트에 있는 파일을 Worker에서 읽는다. 기본 Pyodide 실행 환경과 NumPy·pandas는 정적 자산에서 제공되므로 Worker 요청 한도가 차도 내려받을 수 있다. R2에 들어가는 대형 패키지는 Worker 한도의 영향을 받는다. [Cloudflare 정적 자산과 요청 한도](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/#billing)

운영에서 실제 Google 두 계정의 로그인·저장·격리를 다시 확인한다. 다른 도메인의 브라우저 저장소와 스테이징 DB 자료는 자동 이전되지 않는다. 개인정보 안내·계정 삭제 창구·요청 빈도 및 저장량 제한·백업 복구/사용량 알림은 별도 공개 준비 항목이다.
