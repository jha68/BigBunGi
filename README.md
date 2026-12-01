# BigBunGi · 빅데이터분석기사 실기 연습실

브라우저에서 Python을 실행하며 빅데이터분석기사 실기를 준비하는 학습 서비스입니다. 현재 공개된 문제은행 50문제와 모의시험 11회차를 기반으로, 모든 문제를 무료로 제공하고 광고 제거와 AI 학습 기능을 판매하는 SaaS를 개발합니다.

**SaaS 출시 예정 주소는 `https://bigbungi.com/`입니다.** Cloudflare에서 도메인을 구매했으며, 운영 Worker 연결과 HTTPS 개통은 출시 단계에 진행합니다. 현재 바로 이용할 수 있는 버전은 기존 개인용 연습실입니다. [현재 연습실](https://bigbungi.junununseo.com/) · [새 도메인 연결 및 출시 절차](docs/saas-deployment.md)

## SaaS 상품 정책

아래 상품은 별도 SaaS 모드에 구현했습니다. 외부 계정 설정과 스테이징 인수 검증을 거쳐 출시합니다. 현재 공개된 개인용 버전은 브라우저 저장, 개인 비밀번호 동기화, 개인 Gemini 키를 사용합니다. [개인용 버전 운영 안내](docs/personal-edition.md)

| 상품 | 가격 | 제공 내용 |
| --- | ---: | --- |
| 무료 학습 | 무료 | 비회원도 전체 문제·모의시험·Python 실행·채점·수동 노트를 이용 |
| 신규 가입 | 무료 | 계정당 한 번 AI 질문·AI 노트 생성 합산 10회 |
| 광고 영구 제거 | 4,900원 일회 결제 | 계정의 광고를 영구 제거하고 AI 30회를 추가 지급 |
| AI 구독 | 월 6,900원 | 결제 주기마다 AI 200회, 구독 기간 광고 제거. 바로 구독 가능 |

광고 영구 제거를 먼저 구매한 계정은 **생애 첫 AI 구독 첫 달에 4,900원**을 결제합니다. 다음 달과 재구독 요금은 6,900원입니다. 체험 횟수를 다 쓴 뒤 구독은 사용자가 직접 선택합니다.

AI 질문 답변이나 노트 생성이 정상 완료될 때 1회를 사용합니다. 월 구독분을 먼저 쓰고, 남은 가입·구매 횟수는 보존합니다. 해지는 결제 기간 말에 적용하며, 작성한 노트와 영구 광고 제거 권리는 유지합니다. 무료 화면의 광고는 문제 목록이나 결과 화면에 한 번에 한 자리만 두고, 편집기와 시간제한 모의시험은 광고 없이 제공합니다.

## 현재 연습실 기능

- **1유형 30문제:** 조건 추출, 결측치, IQR·Z-score, 취소 거래, 날짜·전환율, merge, 정규화, 피벗, 중복 제거, 부서별 대체, 문자열 정제, 가중평균, 재구매율, 구간화, 이동평균, 누적 도달, 왜도·로그 변환. 9~30번은 문항별 최종 수치 답안 1개를 제출합니다.
- **2유형 10문제:** 이진분류(ROC AUC), 회귀(RMSE), 다중분류(Macro F1). 결측치·범주형·잡음이 있는 학습/평가 데이터와 CSV 제출 채점. 통신·주거·게임·의료·중고차·와인·마케팅·배달·설비·신용 위험 데이터.
- **3유형 10문제:** 대응표본·Welch 독립표본 t-검정, 일원배치 분산분석, Pearson 상관 검정, 단순·다중선형회귀, 카이제곱 적합도·독립성 검정, 비벌점 로지스틱 회귀와 오즈비·민감도·예측 확률. 각 문제는 관련된 소문항 3개로 구성합니다.
- 코드 편집기, `Ctrl/Cmd+Enter` 실행, stdout·경고·Python traceback, 데이터프레임·그래프 표시, 실행 중지와 60초 제한.
- 선택 영역의 파란색 강조·테두리, 줄 번호·Python 문법 강조·자동 줄바꿈이 있는 읽기 전용 기준 풀이.
- 문제 설명 아래의 데이터셋 표 미리보기(처음 8행), 여러 파일의 표 전환, 기준 풀이, 풀이 노트, 진행률, 모바일 화면.
- 코드·답안·노트·진행률을 브라우저에 자동 저장합니다. 개인용 배포는 비밀번호 로그인과 기기 간 동기화를 지원합니다. [개인용 Cloudflare 설정](docs/personal-edition.md)
- **Gemini 튜터:** 현재 문제·작성 중인 코드·실행 결과를 첨부하는 문제별 AI 대화. 개인 API 키, 모델 선택, 코드 문법 강조, 오류 안내·재시도·응답 중지.
- **학습 홈:** 왼쪽 빅분기 로고 또는 **학습 홈**에서 유형 선택과 전체 학습 AI를 엽니다. 문제별 질문 이력이 있는 문제 찾기, 전체 노트 요약, 형광펜 내용 모으기를 지원합니다.
- **노트 형광펜:** 노트 보기에서 문장·코드를 드래그하고 **형광펜**을 누르면 강조를 저장합니다. Markdown 원문과 코드 블록은 그대로 보존하며, 강조 목록에서 개별 삭제할 수 있습니다.

**수치 답안의 반올림:** 1·3유형은 지정 자릿수로 이미 반올림한 답을 제출해야 합니다. 채점기는 제출값을 대신 반올림하지 않습니다. 예를 들어 소수 3자리 정답이 `1.235`이면 `1.23455`와 `1.2354`는 오답입니다. `1.2`와 `1.200`처럼 생략 가능한 뒤쪽 0은 동일한 값으로 인정하며, p-value 등 소수 6자리 지정 문항과 정수 문항은 각자의 조건을 따릅니다.

## 실행 구조

React, CodeMirror, Vite를 사용합니다. Python 3.12(Pyodide)는 브라우저의 Web Worker 안에서 실행되며, 풀이와 채점은 API 키 없이 작동합니다. SaaS에서는 Cloudflare Workers Static Assets가 화면을 제공하고, 같은 도메인의 `/api`에서 로그인·학습 기록·결제·AI 중계를 처리합니다. `saas/`에 별도 Worker·D1 스키마·결제 원장을 두며, 정적 자산 한도를 넘는 파일은 R2에서 제공합니다. `VITE_EDITION=saas`로 빌드하면 SaaS 모드가 되고, 기본 빌드와 기존 Pages 배포는 개인용 버전을 유지합니다.

Python 런타임과 모든 기본 패키지는 현재 사이트의 `pyodide/0.27.7/`에서 제공합니다. pandas·NumPy는 초기화 때, scipy·scikit-learn·statsmodels·matplotlib는 코드의 import에 따라 같은 도메인에서 추가 로드됩니다. 실행 환경을 받기 위해 외부 CDN이나 PyPI에 접속하지 않습니다. 첫 실행에는 사이트 접속이 필요하며 이후 브라우저 캐시를 활용합니다. multiprocessing·임의의 네이티브 패키지·서버 파일 접근은 지원하지 않습니다. 각 실행은 새로운 풀이 네임스페이스와 새로운 `data/` 작업 폴더를 사용합니다.

데이터와 문제는 고정 시드로 직접 생성한 합성 자료이며 실제 응시자의 정보나 원본 기출 데이터는 포함하지 않습니다. 공개된 최근 기출 복원 자료의 유형·문제 형식만 참고했습니다. 공식 기출문제나 공식 채점 시스템이 아닙니다.

1유형 1~8번의 기존 문제·데이터·정답·기준 풀이는 보존합니다. 나머지 42문제는 시험 대비 형식에 맞춰 재구성했습니다. 1유형 9~30번은 최종 답 1개, 3유형은 관련 소문항 3개를 요구하고, 구체적인 함수·구현 방법은 문제 지문보다 해설에서 안내합니다. 2유형은 예측 대상·평가 지표·CSV 제출 조건을 제시하며 전처리·모형 선택은 직접 판단합니다. 문제은행의 연습 점수와 권장 시간은 실제 시험의 채점·시간 배분을 재현하지 않습니다.

정적 학습 사이트의 특성상 정답·평가 라벨도 배포 파일에 포함됩니다. 이는 자기 학습용 채점이며 부정행위 방지가 필요한 시험·인증 용도로 사용하면 안 됩니다. 2유형의 점수·통과 기준은 연습용이고, 모델의 정확한 지표도 함께 표시합니다.

## 로컬 개발

Python 3.12와 Node.js 22 이상을 사용합니다.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-dev.txt
.venv/bin/python -m bigbungi.prepare
.venv/bin/python -m bigbungi.model_access --offline
cd web
npm ci
npm run dev -- --port 5173
```

`npm run dev`와 `npm run build`는 먼저 `bigbungi/runtime_assets.py`로 실행 환경을 준비합니다. 버전·SHA-256을 고정한 Pyodide 실행 파일, 필수 패키지 21개와 라이선스 약 86MiB를 빌드 시 다운로드하고 검증한 뒤 `web/public/pyodide/0.27.7/`에 복사합니다. 캐시는 `.runtime/pyodide/`에 보관하며, 캐시와 배포 폴더 모두 해시를 검사합니다. 바이너리는 Git에 커밋하지 않습니다. 패키지 인덱스는 배포하는 패키지와 의존성만 포함하므로, 그 외 패키지는 별도 추가 배포가 필요합니다. `web/pyodide-manifest.json`에서 고정 버전·출처·해시를 관리하고, 현재 개인용 GitHub Actions가 같은 배포 파일을 Pages에 업로드합니다. 검증된 캐시만으로 재생성하려면 `python -m bigbungi.runtime_assets --offline`을 실행합니다. 사이트를 프로젝트 하위 경로에 배포해도 Worker 기준 상대 경로를 사용합니다. Worker URL에는 소스 해시를 붙여 이전 CDN 로더가 브라우저 캐시에 남는 것을 방지합니다.

`bigbungi.prepare`는 CSV, 정답, 해설, 미리보기를 `web/public/content/`에 생성합니다. 소스가 달라질 때만 재생성하며 `--force`로 강제로 갱신할 수 있습니다. 기준 정답은 반올림된 실제 배포 CSV를 읽어 다시 계산합니다. 생성 파일은 Git에 넣지 않고 배포 시 재현합니다.

```sh
# 저장소 루트: 실제 CSV로 50개 기준 풀이와 모델 성능 검증
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 .venv/bin/python -m unittest discover -s tests -p 'test_*.py' -v

# 위 검증이 만드는 scikit-learn 지표 fixture와 JavaScript 채점 결과 비교
cd web
npm test
npm run build
npm run preview -- --port 4173 --strictPort
```

브라우저 통합 테스트는 개발 서버를 실행한 뒤 저장소 루트에서 실행합니다.

```sh
CHROMIUM_PATH=/usr/bin/chromium .venv/bin/python tests/browser_smoke.py
# Ctrl/Cmd+Enter, 드래그 선택 강조, 읽기 전용 해설의 문법 강조 검증
CHROMIUM_PATH=/usr/bin/chromium .venv/bin/python tests/browser_editor.py
# Gemini 컨텍스트·대화 분리·키 보관·오류·모바일 UI 검증 (Google 응답은 모의 데이터)
APP_URL=http://127.0.0.1:5173/ CHROMIUM_PATH=/usr/bin/chromium .venv/bin/python tests/browser_gemini.py
```

실제 WebAssembly Python에서 50개 기준 풀이를 실행하고 채점하며 오류·DataFrame·그래프·중지·자동 저장·모바일 탐색을 검증합니다. `browser_smoke.py`는 다른 도메인의 HTTP 요청을 모두 차단하고, 실행 중 외부 요청이 없었는지도 검사합니다. 패키지 다운로드는 사이트 자체에서 이루어지고, 빌드와 Pyodide 런타임의 해시 검증을 유지합니다.

Gemini 테스트는 Google의 HTTP 응답을 모의 처리하고 실제 Python 오류를 컨텍스트에 넣어 검증합니다. 유효한 개인 키가 없는 개발 환경에서는 실제 Gemini 답변 생성까지 검증했다고 간주하지 않습니다.

## 문제 풀이

1. 문제를 선택하고 `data/파일명.csv`로 데이터를 읽습니다.
2. 1·3유형은 문제에 안내된 키로 `answers` 딕셔너리를 작성합니다. 실행 후 답안 입력란에 자동 반영되며 직접 수정할 수도 있습니다.
3. 2유형은 `id`와 지정된 예측 열로 `submission.csv`를 저장합니다. `index=False`를 사용합니다.
4. **코드 실행 → 채점하기** 순서로 확인합니다. 코드가 바뀌면 다시 실행해야 합니다.
5. 막히면 AI 질문으로 힌트를 요청하거나 해설을 열어 보고 다시 작성합니다.

채점 이력(통과 여부와 무관하게 1회 이상 채점)이 있는 문제를 다시 열거나 현재 문제를 다시 클릭하면 **다시 풀기** 알림이 나타납니다. **코드만 초기화**는 해당 문제의 초안을 기본 코드로 바꾸고, 노트·AI 대화·입력 답안·통과/채점 기록·다른 문제의 코드는 유지합니다. **이어서 풀기**나 `Esc`는 코드를 그대로 둡니다. 서버 로그인 모드에서는 AI 대화도 새로고침 후 복원되며, 재풀이 초기화는 대화를 지우지 않습니다.

## 파일 구성

| 경로 | 역할 |
|---|---|
| `docs/saas-deployment.md` | 구현 차이, 로컬 검증, 스테이징 설정, 운영 출시 절차 |
| `saas/` | Google 로그인·계정 D1·AI 원장·토스 결제·R2 배포 |
| `web/src/SaaSGate.jsx` | SaaS 계정 전환·이용권·광고 위치·결제 화면 |
| `tests/browser_saas.py` | 동일 브라우저 계정 전환과 SaaS UI 검증 |
| `docs/personal-edition.md` | 기존 GitHub Pages·개인 동기화·개인 Gemini 키 운영 |
| `bigbungi/extra_content.py` | 추가 34문제의 조건·스키마·기준 풀이·힌트·해설 |
| `bigbungi/extra_datasets.py` | 기존 데이터와 독립된 시드로 추가 합성 데이터 생성 |
| `bigbungi/content.py` | 기존 문제와 공통 출제·제출 계약, 50문제 카탈로그 조립 |
| `bigbungi/datasets.py` | 합성 데이터 생성 |
| `bigbungi/prepare.py` | 배포 자료와 정답 생성 |
| `web/src/main.jsx` | 연습 화면·자동 저장·실행 관리 |
| `web/src/CodeEditor.jsx` | 공용 Python 편집기·읽기 전용 코드 표시 |
| `web/src/GeminiTutor.jsx` | 키 연결·문제별 대화·질문 UI |
| `web/src/gemini.js` | Google REST 호출·컨텍스트 구성·오류 처리 |
| `web/public/python-worker.js` | 실제 Python 실행·결과 수집 |
| `web/src/grading.js` | 수치 답안·CSV 검증·AUC/F1/RMSE 채점 |
| `tests/` · `web/tests/` | 콘텐츠·채점·실제 브라우저 검증 |

MIT License. 문제·합성 데이터·코드에 적용됩니다. 각 의존 라이브러리의 라이선스는 별도로 적용됩니다.
