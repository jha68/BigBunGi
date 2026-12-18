// The same recipient details appear before opt-in and in the public policy.
// Review the sources and bump AI_TRANSFER_VERSION when these terms change.
const openAIRegions = "남아프리카공화국·네덜란드·노르웨이·뉴질랜드·덴마크·독일·말레이시아·멕시코·미국·벨기에·브라질·스웨덴·스위스·스페인·싱가포르·아랍에미리트·아일랜드·영국·이탈리아·인도·인도네시아·일본·캐나다·폴란드·프랑스·핀란드·호주";
const googleRegions = "네덜란드·노르웨이·대만·덴마크·독일·말레이시아·미국·벨기에·싱가포르·아일랜드·영국·일본·칠레·핀란드";
const cfGroup = "미국·영국·싱가포르·호주·독일·포르투갈·프랑스·일본·캐나다·네덜란드·아랍에미리트·인도·멕시코·말레이시아·스웨덴";
const cloudflare = "Cloudflare, Inc. (미국) · privacyquestions@cloudflare.com";
const google = "Google LLC (미국) · googlekrsupport@google.com";
const practiceItems = "질문, 문제와 데이터 예시, 현재 코드, 선택한 실행 결과·오류, 최근 문답 최대 6개. 모의시험 복습 시 기준 풀이와 채점 결과도 포함합니다. 노트 생성 시 해당 문제의 완료된 문답과 작성 요청을 보냅니다.";

function Source({ href, children }) {
  return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
}

function NetworkRegions() {
  return (
    <details>
      <summary>Cloudflare 요청 전달망의 국외 거점</summary>
      <p>접속 위치와 네트워크 상태에 따라 달라지는 웹 요청 전달 경로입니다. 계정 데이터의 저장 위치나 AI 연산 장소는 이 목록만으로 특정할 수 없습니다.</p>
      <ul>
        <li>북미 · 미국·캐나다</li>
        <li>중남미·카리브해 · 가이아나·과테말라·그레나다·도미니카 공화국·멕시코·바베이도스·볼리비아·브라질·수리남·아르헨티나·에콰도르·온두라스·자메이카·칠레·코스타리카·콜롬비아·트리니다드 토바고·파나마·파라과이·페루·푸에르토리코</li>
        <li>유럽 · 그리스·네덜란드·노르웨이·덴마크·독일·라트비아·러시아·루마니아·룩셈부르크·리투아니아·몰도바·벨기에·벨라루스·북마케도니아·불가리아·세르비아·스웨덴·스위스·스페인·슬로바키아·슬로베니아·아이슬란드·아일랜드·알바니아·에스토니아·영국·오스트리아·우크라이나·이탈리아·체코·크로아티아·키프로스·튀르키예·포르투갈·폴란드·프랑스·핀란드·헝가리</li>
        <li>중동 · 레바논·바레인·사우디아라비아·아랍에미리트·오만·요르단·이라크·이스라엘·카타르·쿠웨이트·팔레스타인</li>
        <li>아프리카 · 가나·나미비아·나이지리아·남아프리카공화국·레위니옹·르완다·마다가스카르·모리셔스·모잠비크·보츠와나·부르키나파소·세네갈·알제리·앙골라·에티오피아·우간다·이집트·잠비아·지부티·짐바브웨·카메룬·케냐·코트디부아르·콩고민주공화국·탄자니아·튀니지</li>
        <li>아시아 · 네팔·대만·라오스·마카오·말레이시아·몰디브·몽골·방글라데시·베트남·부탄·브루나이·스리랑카·싱가포르·아르메니아·아제르바이잔·인도·인도네시아·일본·조지아·카자흐스탄·캄보디아·키르기스스탄·타지키스탄·태국·파키스탄·필리핀·홍콩</li>
        <li>오세아니아 · 괌·뉴질랜드·뉴칼레도니아·프랑스령 폴리네시아·피지·호주</li>
      </ul>
      <Source href="https://www.cloudflare.com/network/">Cloudflare 네트워크</Source>
    </details>
  );
}

export const transferProviders = {
  openai: {
    label: "홈 AI", service: "OpenAI", recipient: "OpenAI OpCo, LLC (미국) · privacy@openai.com",
    purpose: "선택한 학습 자료를 바탕으로 답변·요약 생성",
    items: "질문과 미리보기에서 확인한 문제 번호·제목, 풀이 노트, 형광펜 구절 또는 문제별 최근 문답 최대 5개. 긴 자료를 나누어 처리할 때는 중간 요약도 포함합니다.",
    regions: <>미국 등 API 인프라 운영 국가
      <details>
        <summary>API 인프라와 안전 검토 국가 보기</summary>
        <p>{openAIRegions}. 정책 위반이 의심되는 경우 미국·캐나다·인도·필리핀에서 내용을 검토할 수 있습니다. 국내 처리도 가능합니다.</p>
        <Source href="https://openai.com/policies/sub-processor-list/">OpenAI 재수탁자 및 처리 위치</Source>
      </details>
      <NetworkRegions />
    </>,
    retention: <>응답 저장을 끕니다. 기본적으로 모델 학습에 사용하지 않습니다. 부정 사용 감시 로그에 입력·출력이 최대 30일, 일부 모델의 암호화된 캐시에 처리 정보가 최대 24시간 남을 수 있습니다. 법적 의무·안전상 필요한 경우 로그를 더 오래 보관할 수 있습니다. <Source href="https://developers.openai.com/api/docs/guides/your-data">API 보관 기준</Source></>,
  },
  "workers-ai": {
    label: "연습 AI", service: "Cloudflare Workers AI", recipient: cloudflare,
    purpose: "연습 문제와 모의시험의 답변·복습 노트 생성",
    items: practiceItems,
    regions: <>미국(CoreWeave)·영국(Nebius) 및 Cloudflare 자체 글로벌 인프라. 요청별 처리 위치는 가용한 연산 시설에 따라 달라집니다. <Source href="https://www.cloudflare.com/gdpr/subprocessors/cloudflare-services/">제품별 재수탁자</Source>
      <NetworkRegions />
    </>,
    retention: <>질문과 답변은 생성·전달에 필요한 동안 처리하고 모델 학습에 사용하지 않습니다. 운영 정보와 안전·보안·법적 의무에 필요한 정보는 별도로 보관할 수 있습니다. 계정의 대화 사본은 빅분기의 보관 기간을 따릅니다. <Source href="https://developers.cloudflare.com/workers-ai/platform/data-usage/">Workers AI 처리 기준</Source></>,
  },
  gemini: {
    label: "연습 AI", service: "Google Gemini", recipient: google,
    purpose: "연습 문제와 모의시험의 답변·복습 노트 생성", items: practiceItems,
    regions: <>미국 등 Google의 국외 데이터센터 소재 국가·지역 <details><summary>공개 시설 목록</summary>{googleRegions}</details></>,
    retention: <>테스트 환경에서만 이용합니다. 서비스 요금제에 따라 모델 개선과 안전 점검에 사용될 수 있으므로 실제 개인정보를 입력하지 마세요. <Source href="https://ai.google.dev/gemini-api/terms">Gemini API 이용조건</Source></>,
  },
};

export function AITransferNotice({ provider }) {
  const info = transferProviders[provider];
  return (
    <div className="transfer-notice">
      <dl>
        <dt>이전받는 곳</dt><dd>{info.recipient}</dd>
        <dt>이전 목적</dt><dd>{info.purpose}</dd>
        <dt>이전 항목</dt><dd>{info.items}</dd>
        <dt>이전 국가</dt><dd>{info.regions}</dd>
        <dt>시기와 방법</dt><dd>동의 후 생성을 요청할 때마다 빅분기 서버에서 암호화된 통신으로 처리 위탁</dd>
        <dt>보유·이용 기간</dt><dd>{info.retention}</dd>
        <dt>거부와 철회</dt><dd>동의하지 않으면 {info.label} 생성만 제한됩니다. 취소하거나 내 프로필 → 계정 관리에서 철회할 수 있습니다. 문제 풀이·채점·수동 노트와 기존 기록 조회는 계속 이용할 수 있습니다.</dd>
      </dl>
    </div>
  );
}

export function ServiceTransfers() {
  return (
    <>
      <h2>서비스 제공업체와 국외 처리</h2>
      <p>서비스 제공과 계정 연결에 필요한 국외 처리위탁·보관은 개인정보 보호법 제28조의8 제1항 제3호에 따라 계약 체결·이행을 위해 처리합니다. 국내 전용 저장이나 특정 국가로의 이전만을 보장하지 않습니다. 아래는 제공업체가 공개한 처리 가능 지역입니다.</p>
      <h3>웹 서비스와 계정 저장</h3>
      <p>{cloudflare}</p>
      <p>웹페이지 제공·보안·로그인·동기화를 위해 접속 시 IP 주소와 요청 정보, 로그인·저장 시 위 표의 계정·학습 기록을 암호화된 통신으로 전달합니다. IP 주소는 로그인 등의 요청 빈도를 제한하는 데에도 사용합니다. 계정 데이터는 위 표와 아래 복구용 사본 기간에 따라 보관합니다.</p>
      <p>웹 요청은 보통 접속 지점에 가까운 Cloudflare 서버에서 처리됩니다. 계정 데이터는 D1 데이터베이스에 별도로 저장합니다. 북미·유럽·아시아 태평양·오세아니아 중 자동 배치되며 개별 저장 국가는 지정하지 않았습니다. 웹 요청 전달망, AI 처리 지역과 데이터베이스 저장 위치는 서로 다를 수 있습니다. <Source href="https://developers.cloudflare.com/d1/configuration/data-location/">D1 데이터 배치</Source></p>
      <details>
        <summary>Cloudflare 관계사와 인프라 처리 가능 지역</summary>
        <p>관계사 간 이전 가능 국가로 {cfGroup}을 공개합니다. 개발자 플랫폼 인프라 재수탁자 소재지는 미국·영국·일본·호주·캐나다·싱가포르·인도·유럽경제지역입니다.</p>
        <Source href="https://www.cloudflare.com/ko-kr/privacypolicy/southkorea-addendum/">한국 이용자 부속서</Source> · <Source href="https://www.cloudflare.com/gdpr/subprocessors/cloudflare-services/">제품별 재수탁자</Source>
      </details>
      <NetworkRegions />
      <p>계정 정보 이전을 원치 않으면 비회원 학습을 이용하거나 계정 관리에서 탈퇴할 수 있습니다. 이 경우 서버 동기화가 중단됩니다. 비회원도 웹페이지를 열면 요청 정보가 전송됩니다. 이 전송을 원치 않으면 사이트 이용을 중단해 주세요. 문의하기에서 처리정지를 요청할 수 있습니다.</p>
      <h3>Google 로그인과 문의 메일</h3>
      <p>{google}</p>
      <p>Google 로그인을 시작하면 인증 요청과 일회용 인증 코드 등을 HTTPS로 교환하고, Google에서 계정 식별자·이메일·이름을 받습니다. 비밀번호는 받지 않습니다. 로그인하지 않아도 비회원 학습이 가능합니다. 문의는 메일 앱에서 직접 보내야 접수됩니다. 보낼 때 발신 주소·본문·첨부 자료가 Gmail을 통해 전달됩니다. 메일을 보내지 않으면 이 전송은 발생하지 않으며 이메일 답변을 받을 수 없습니다.</p>
      <p>Google이 공개한 국외 데이터센터 소재 국가·지역은 {googleRegions}입니다. 실제 처리 위치는 서비스에 따라 다릅니다. 운영자는 문의가 끝나면 관련 메일을 지체 없이 삭제합니다. Google 자체 인증·보안 기록은 목적별로 보관합니다. Google은 일반적으로 삭제 처리에 약 2개월이 걸리고 암호화된 백업에는 최대 6개월간 남을 수 있다고 안내합니다. 법적 의무와 보안 사유로 더 오래 보관할 수 있습니다.</p>
      <p><Source href="https://policies.google.com/privacy?hl=ko">Google 개인정보처리방침</Source> · <Source href="https://policies.google.com/technologies/retention?hl=ko">보관 기준</Source> · <Source href="https://datacenters.google/locations/">데이터센터 목록</Source></p>
      <h3>선택 기능인 AI 생성</h3>
      <p>개인정보 보호법 제28조의8 제1항 제1호에 따라 업체별로 처음 이용할 때 국외 이전 동의를 받습니다. 동의하지 않아도 계정을 만들 수 있습니다. 홈에서 목록 조회와 원문 모아보기를 하면 외부 AI를 호출하지 않습니다. 전송 자료에 본인이나 타인의 개인정보, 비밀키를 적지 마세요.</p>
      <h4>홈 AI · OpenAI</h4>
      <AITransferNotice provider="openai" />
      <h4>연습 AI · Cloudflare Workers AI</h4>
      <AITransferNotice provider="workers-ai" />
    </>
  );
}
