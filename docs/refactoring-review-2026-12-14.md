# 빅분기 코드 리뷰와 리팩터링

2026년 12월 14일 · [검토 기준 커밋 64d7079](https://github.com/jha68/BigBunGi/tree/64d7079) · [파일별 역할](../README.md#파일-구성)

## 판단 기준

수험생은 풀이 중 문제를 옮기거나 여러 탭에서 기록을 열 수 있다. 통신이 끊어지면 저장과 AI 요청을 다시 시도한다. 따라서 **풀이, 계정, 요청이 어느 시점의 데이터에 속하는지** 코드에서 추적할 수 있어야 한다. 실제로 재현한 결함을 먼저 고쳤고, 수정할 때 함께 살펴야 하는 상태와 규칙을 모았다.

## 우선순위별 발견 사항

| 우선순위 | 이전 동작과 영향 | 수정과 검증 |
| --- | --- | --- |
| 높음 | [계정 관리 열기](https://github.com/jha68/BigBunGi/blob/64d7079/web/src/SaaSGate.jsx#L436)가 저장 충돌 메시지를 지웠다. 동기화는 계속 막혀 있는데 사용자는 충돌을 해결할 버튼까지 잃었다. | [동기화 오류와 창 내부 오류](../web/src/SaaSGate.jsx)를 분리했다. [두 탭 테스트](../tests/browser_account_lifecycle.py)에서 같은 문제를 수정하고 계정 창을 열고 닫아도 충돌 해결과 백업을 계속할 수 있다. |
| 높음 | [AI 재시도](https://github.com/jha68/BigBunGi/blob/64d7079/saas/credits.mjs#L138-L151)에서 요청 내용의 지문과 복구할 답변을 따로 조회했다. 사이에 완료·삭제가 일어나면 서로 다른 시점의 값을 읽을 수 있었다. | [한 번의 조회](../saas/ai-responses.mjs)로 상태와 답변을 판정한다. 지문은 서버에 남는다. [재시도](../saas/tests/practice-ai.test.mjs)와 [삭제·만료·차감](../saas/tests/ai-lifecycle.test.mjs)을 검사했다. |
| 중간 | [콘텐츠 생성](https://github.com/jha68/BigBunGi/blob/64d7079/bigbungi/prepare.py#L64-L73)이 원본 문제의 파일 정의에 미리보기 정보를 썼다. 기존 원본 해시 테스트도 해당 필드를 지우고 비교했다. | [공개 파일 생성](../bigbungi/prepare.py)에서 새 객체를 조립한다. [원본 불변성](../tests/test_content_cache.py)과 [기존 문제 해시](../tests/test_content.py)를 함께 검사했다. |
| 중간 | [연습 화면](https://github.com/jha68/BigBunGi/blob/64d7079/web/src/main.jsx#L133)에서 탐색, 저장, Python 실행과 채점이 한 컴포넌트에 있었다. 문제를 바꿀 때 새 저장 키에 이전 편집기가 연결될 여지가 있었다. | [App](../web/src/App.jsx)은 불러온 문제 ID와 선택한 ID가 같을 때만 편집기를 표시한다. [기록](../web/src/usePracticeRecords.js)과 [실행·채점](../web/src/usePracticeExecution.js)을 분리하고, 늦은 실행 결과가 수동 답안을 덮지 않는지 검사했다. |
| 중간 | [사용권 처리](https://github.com/jha68/BigBunGi/blob/64d7079/saas/credits.mjs#L8-L13)가 웹 소스에서 모델 요청 작성기를 가져왔다. [튜터](https://github.com/jha68/BigBunGi/blob/64d7079/web/src/AITutor.jsx#L37)도 대화 목록을 두 상태에 중복 보관했다. | 서버에서 [모델 요청](../saas/ai-prompts.mjs)을 만들고 [요청 실행](../saas/ai-generation.mjs)과 [사용권 처리](../saas/credits.mjs)를 분리했다. [브라우저](../web/src/AIProvider.jsx)는 대화 저장소가 내보낸 기록 한 벌을 사용한다. |
| 중간 | [결제 라우터](https://github.com/jha68/BigBunGi/blob/64d7079/saas/billing.mjs#L190-L397)에서 여러 작업이 주문 확인을 반복했다. 표시 가격과 청구 금액도 따로 적혀 있었다. | [주문 소유자 확인](../saas/billing.mjs)을 한 곳에 두고 승인·정기결제 등록·환불·재조회를 나눴다. [상품 가격](../shared/pricing.mjs)을 공유하되 이미 생성한 주문의 승인 기준은 저장된 금액이다. [결제 테스트](../saas/tests/billing.test.mjs)는 실제 기대 금액을 고정해 둔다. |

## 기능을 바꿀 때 확인할 경계

- **기록 저장**은 [계정 동기화](../web/src/SaaSGate.jsx)와 [브라우저 저장](../web/src/practice-storage.js)의 성공 여부를 따로 본다. [비회원 기록 반영](../web/src/mock-records.js)은 선택한 회차에만 적용한다. 마지막 완료 기록이 삭제되어도 진행 중인 시험은 기기에 남는다.
- **홈 AI**는 [범위 결정](../web/src/scoped-study.js) 후에 참고 자료를 읽는다. 이전 질문의 범위를 벗어나면 먼저 선택을 받는다. 목록 조회, 모아 보기, 참고할 자료가 없는 경우에는 답변 생성 요청이 필요 없다. [테스트](../web/tests/scoped-study.test.mjs)에서 실제로 전달할 문서까지 비교한다.
- **AI 재시도**는 [요청 ID와 복구 정책](../shared/ai-recovery.mjs), [입력 한도](../shared/ai-limits.mjs), [완료된 문답 선택](../shared/ai-history.mjs)을 웹과 서버가 공유한다. 대화 이력을 읽기 시작한 시점의 삭제 버전을 유지해, 비동기 작업 중 삭제된 대화에 예전 요청이 연결되지 않게 한다.
- **편집기와 Markdown**은 [편집기 로더](../web/src/LazyCodeEditor.jsx)와 [문서 로더](../web/src/LazyMarkdown.jsx)를 각각 둔다. 문서 속 Python 예시에서 같은 편집기를 쓰면서도 순환 참조가 없다. 다운로드가 실패하면 기본 입력창과 원문을 제공한다.

## 검증과 남은 범위

- 웹 85개, 서버 88개, Python 13개 테스트를 실행했다. 빌드 표시 파일을 제외한 로컬 콘텐츠 파일 257개의 변경 전후 SHA-256이 일치했다.
- Chromium에서 11개 시나리오를 실행했다. 50문제의 기준 풀이·채점, 모바일 화면, 편집기 로드 실패, 모의시험, 저장 장애, 계정 전환과 대화 삭제를 포함했다. [로컬 검증 절차](saas-deployment.md#실행과-검증)를 참고한다.
- 웹 소스와 서버·실행기·공유 모듈 92개의 정적·동적 상대 경로 import를 점검했다. 모듈 간 순환 참조와 웹·서버 간 직접 소스 의존은 남지 않았다. 웹과 두 Worker 진입점에서 시작하는 의존성 검사는 [자동 테스트](../saas/tests/module-boundaries.test.mjs)에도 추가했다.
- 결제는 테스트 서버의 토스 모의 응답으로 검증했다. 운영 결제 설정, 요금, DB 스키마는 그대로다. 유료 출시 전 토스 테스트 상점에서 결제와 갱신을 확인해야 한다. 새 금액을 도입할 때는 [주문 금액 제약](../saas/migrations/0001_saas.sql)도 새 마이그레이션으로 조정한다.
- [공통 스타일](../web/src/styles.css)은 선언 순서가 화면에 영향을 준다. 화면별 시각 회귀 테스트를 갖춘 뒤 분리할 후보로 남겼다. [모의시험](../web/src/MockExam.jsx)은 시간 만료와 수동 제출이 겹칠 때의 동작을 먼저 고정한 뒤 세션 관리를 분리하는 편이 안전하다. 긴 출제 데이터 파일은 문제 단위로 함께 읽는 이점이 있어 유지했다.
