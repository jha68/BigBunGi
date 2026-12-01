# bigbungi.com 출시와 도메인 연결

SaaS의 공개 주소는 `https://bigbungi.com/`, API 기준 경로는 `https://bigbungi.com/api`다. 2026-12-01 기준 도메인은 Cloudflare에 등록됐고 공개 DNS에서 Cloudflare 네임서버 위임이 확인됐다. 루트 도메인에는 A·AAAA·CNAME 응답이 없으며, 현재 저장소의 자동 배포 대상은 기존 개인용 사이트다. [상품 정책](../README.md#saas-상품-정책) · [개인용 배포 안내](personal-edition.md)

## Worker와 데이터 준비

1. SaaS용 Worker와 D1·R2 바인딩을 스테이징과 운영 환경별로 구성한다. 일반 화면과 자료는 Workers Static Assets에서 제공한다. 검증된 Pyodide 배포 묶음 중 `statsmodels` 패키지 하나가 약 29.6MiB로 파일당 25MiB를 넘는다. 빌드에서 큰 파일을 R2로 분리하고 Worker가 기존 `/pyodide/0.27.7/` 경로에서 제공하도록 한다. [Workers 자산 한도](https://developers.cloudflare.com/workers/platform/limits/)
2. Google 로그인에 사용할 원본은 `https://bigbungi.com`으로 정한다. 운영 OAuth 리디렉션 URI와 토스페이먼츠 결제 성공·실패 URL, 서버 웹훅에는 실제 구현한 HTTPS 경로를 각각 등록한다. 스테이징은 해당 환경의 주소와 테스트 키를 사용한다. Gemini 서비스 키와 결제 시크릿은 서버에 보관한다.
3. 토스 테스트 환경에서 4,900원 일회 결제, 6,900원 직접 구독, 기존 구매자의 첫 달 4,900원과 다음 달 6,900원 갱신을 확인한다. 중복 통지와 환불 후에도 결제 원장·광고 권한·AI 잔여 횟수가 일치해야 한다. [토스페이먼츠 자동결제](https://docs.tosspayments.com/guides/v2/billing)

## 루트 도메인 연결

Worker가 스테이징에서 검증되면 Cloudflare 대시보드에서 `bigbungi.com` 영역이 **Active**인지 확인한다. **Workers & Pages → 배포한 SaaS Worker → Settings → Domains & Routes → Add → Custom Domain**에서 `bigbungi.com`을 연결한다. Cloudflare가 DNS 레코드와 TLS 인증서를 생성하므로 루트에 별도의 A 레코드나 GitHub Pages CNAME을 미리 만들 필요가 없다. [Cloudflare Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)

Wrangler로 도메인을 관리할 때는 SaaS **운영 환경**의 routes에 다음 항목을 사용한다. 이 예시는 개인용 동기화 Worker와 별도로 만들 SaaS Worker 설정의 일부다.

```json
{
  "routes": [
    { "pattern": "bigbungi.com", "custom_domain": true }
  ]
}
```

## 전환 검증과 복구

- 인증서 발급 후 `https://bigbungi.com/`, `/content/catalog.json`, `/content/mock-exams/index.json`을 확인한다. 실제 브라우저에서 문제를 풀고 `statsmodels`를 불러 R2 파일 경로와 Python 실행을 함께 확인한다.
- 새 도메인에서 두 계정으로 로그인해 기록 격리와 로그아웃을 확인한다. 브라우저 저장소와 세션 쿠키는 도메인별로 관리되므로 기존 주소에서 학습 기록을 백업하고 새 주소에서 다시 로그인한다. 개인 D1을 백업하고 기존 Worker의 `HISTORY_KEY` 바인딩을 보존한다. 개인 기록은 확인된 소유자에게만 가져오며 SaaS에는 서비스 전용 Gemini 키를 사용한다.
- SaaS 배포 버전과 D1 마이그레이션 전 백업을 기록한다. 문제가 생기면 새 도메인에서 호환되는 이전 Worker 버전으로 복구하고, 결제 승인 건은 토스 조회 결과와 대조한다. 기존 개인용 주소는 기록 이전과 검증이 끝날 때까지 사용할 수 있도록 유지한다.
