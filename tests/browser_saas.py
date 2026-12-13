"""Real local Worker/D1/R2 + Chromium. Provider responses are fixtures, not sandbox payments."""
import asyncio
import os
import re
from browser_profile import expect_profile, profile_action
from playwright.async_api import async_playwright, expect

BASE = os.environ.get('APP_URL', 'http://127.0.0.1:3000').rstrip('/')
BASIC = os.environ.get('SAAS_TEST_BASIC') == 'true'

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'), headless=True)
        context = await browser.new_context(color_scheme='light', viewport={'width':1440,'height':1000})
        page = await context.new_page()
        errors, external = [], []
        page.on('pageerror', lambda error: errors.append(str(error)))
        await page.expose_function("reportBlockedDirective", lambda directive: errors.append("CSP " + directive))
        await page.add_init_script("""document.addEventListener('securitypolicyviolation',
          event => window.reportBlockedDirective(event.effectiveDirective));""")
        runner_origin = (await (await context.request.get(BASE + '/python-runner.json')).json())['origin']
        page.on('request', lambda request: external.append(request.url) if request.url.startswith('http') and not request.url.startswith((BASE.rstrip('/') + '/', runner_origin + '/')) and (BASIC or request.url != 'https://js.tosspayments.com/v2/standard') else None)
        if not BASIC:
            # The SDK navigation is a fixture; approval/entitlement code is the real Worker.
            await page.route('https://js.tosspayments.com/v2/standard', lambda route: route.fulfill(content_type='text/javascript', body="""
              window.TossPayments = () => ({payment: ({customerKey}) => ({
                requestPayment: async o => { const u=new URL(o.successUrl); u.searchParams.set('paymentKey','pay_'+o.orderId); u.searchParams.set('orderId',o.orderId); u.searchParams.set('amount',o.amount.value); location.assign(u); },
                requestBillingAuth: async o => { const u=new URL(o.successUrl); u.searchParams.set('authKey','test-ui-auth'); u.searchParams.set('customerKey',customerKey); location.assign(u); }
              })});
            """))
        initial = await page.goto(BASE)
        policy = (await initial.header_value('Content-Security-Policy') or '').split('; ')
        assert "frame-ancestors 'none'" in policy
        assert ("frame-src " + runner_origin + ("" if BASIC else " https://*.tosspayments.com")) in policy
        assert ("https://js.tosspayments.com" in ' '.join(policy)) == (not BASIC)
        await expect_profile(page, "비회원 무료 학습")
        home = page.get_by_role('region', name='학습 홈', exact=True)
        await expect(home).to_be_visible()
        await expect(page.get_by_role('textbox', name='Python 코드 편집기')).to_have_count(0)
        await home.get_by_role('button', name='AI 질문하기', exact=True).click()
        await page.set_viewport_size({'width':320,'height':640})
        filters = home.locator('.study-filters')
        if await filters.count():
            await filters.locator('summary').click()
        await expect(home.locator('.gemini-input-wrap')).to_be_in_viewport(ratio=1)
        await home.get_by_role('button', name='학습 홈', exact=True).click()
        await page.set_viewport_size({'width':1440,'height':1000})
        await expect(home.get_by_role('button')).to_have_count(2)
        start = home.get_by_role('button', name='첫 문제 풀기', exact=True)
        await expect(start).to_have_accessible_description(re.compile('고객 점수 상위 10건 보정'))
        await start.click()
        await expect(page.get_by_role('textbox', name='Python 코드 편집기')).to_be_visible()
        assert await page.locator('[data-ad-slot]').count() == 0, 'Editor must have no ad'
        await expect(page.locator('.topbar a[href*="github.com"]')).to_have_count(0)
        editor = page.locator('.code-editor .cm-editor')
        theme = page.get_by_role('button', name=re.compile('^화면 테마 변경'))
        await expect(theme).to_have_count(1)
        for value, color in [('cool-blue', 'rgb(17, 24, 39)'), ('editorial-dark', 'rgb(15, 15, 15)'),
                             ('bright', 'rgb(255, 255, 255)')]:
            await theme.click()
            await expect(page.locator('html')).to_have_attribute('data-theme', value)
            await expect(editor).to_have_css('background-color', color)
        await page.reload()
        await expect(page.locator('html')).to_have_attribute('data-theme', 'bright')
        await expect(editor).to_have_css('background-color', 'rgb(255, 255, 255)')
        problem_url = page.url
        service_links = page.get_by_role('navigation', name='서비스 안내')
        for title in ('이용약관', '개인정보 처리방침', '문의·오류 신고'):
            link = service_links.get_by_role('link', name=title, exact=True)
            await link.click()
            dialog = page.get_by_role('dialog', name=title, exact=True)
            await expect(dialog).to_be_visible()
            await page.keyboard.press('Escape')
            await expect(dialog).to_have_count(0)
            await expect(link).to_be_focused()
            await link.click()
            heading = dialog.get_by_role('heading', name=title, exact=True)
            await heading.click()
            await expect(dialog).to_be_visible()
            bounds = await heading.bounding_box()
            await page.mouse.move(bounds['x'] + 5, bounds['y'] + 5)
            await page.mouse.down()
            await page.mouse.move(4, 4, steps=5)
            await page.mouse.up()
            await expect(dialog).to_be_visible()
            await page.mouse.click(4, 4)
            await expect(dialog).to_have_count(0)
            await expect(link).to_be_focused()
            assert page.url == problem_url
        await expect(page.get_by_role('textbox', name='Python 코드 편집기')).to_be_visible()
        returning = await context.new_page()
        await returning.goto(BASE)
        await returning.get_by_role('button', name='문제 이어 풀기', exact=True).click()
        await expect(returning.get_by_role('textbox', name='Python 코드 편집기')).to_be_visible()
        await returning.close()
        direct_link = await context.new_page()
        await direct_link.goto(BASE + '/#t1-02')
        await expect(direct_link.locator('.problem-kicker')).to_contain_text('문제 02')
        await direct_link.close()
        await page.locator('.question-list .question-link').nth(1).click()
        await page.get_by_role('button', name='다시 풀 문제 등록', exact=True).click()
        await expect(page.locator('.review-count')).to_have_text('1')
        await page.locator('.brand').click()
        await page.reload()
        resume = home.get_by_role('button', name='문제 이어 풀기', exact=True)
        await expect(resume).to_have_accessible_description(re.compile('결측치 대체 전후 표준편차'))
        await resume.click()
        await expect(page.locator('.problem-kicker')).to_contain_text('문제 02')
        await page.get_by_role('button', name='다시 풀 문제 해제', exact=True).click()
        await expect(page.locator('.review-count')).to_have_text('0')
        await page.locator('.brand').click()
        await expect(page.locator('[data-ad-slot]')).to_have_count(1)
        await profile_action(page, "이용권")
        await expect(page.get_by_role('dialog')).to_contain_text('50문제·모의시험 11회차')
        await expect(page.get_by_role('dialog')).to_contain_text('월 6,900원')
        if BASIC:
            health = await (await context.request.get(BASE + '/api/health')).json()
            assert health['features'] == {'ai': False, 'payments': False}
            assert health['payments'] == 'disabled'
            await expect(page.get_by_role('dialog')).to_contain_text('결제 서비스는 준비 중')
            await expect(page.get_by_role('dialog')).to_contain_text('AI 서비스는 준비 중')
        await page.get_by_role('button', name='이용권 닫기').click()
        await page.get_by_role('button', name='모의시험 연습하기', exact=True).click()
        await expect(page.locator('.mock-round')).to_have_count(11)
        await expect(page.locator('.mock-round time').first).to_have_text(re.compile(r'^\d{4}년 \d{1,2}월$'))
        await expect(page.get_by_text('복기 출처', exact=True)).to_have_count(0)
        await expect(page.locator('.mock-page > [data-ad-slot] + .mock-rounds')).to_be_visible()
        await expect(page.locator('[data-ad-slot]')).to_have_count(1)
        await page.get_by_role('button', name='응시 준비', exact=True).first.click()
        await expect(page.get_by_role('button', name='시험 시작', exact=True)).to_be_enabled(timeout=120000)
        await page.get_by_role('button', name='시험 시작', exact=True).click()
        await expect(page.locator('.mock-taking')).to_be_visible()
        assert await page.locator('[data-ad-slot]').count() == 0, 'Timed exam must have no ad'
        page.once('dialog', lambda dialog: dialog.accept())
        await page.get_by_role('button', name='최종 제출', exact=True).click()
        await expect(page.locator('.mock-result-header')).to_be_visible()
        await expect(page.locator('[data-ad-slot]')).to_have_count(1)
        await page.locator('.mock-review-expand').first.click()
        await expect(page.locator('[data-ad-slot]')).to_have_count(0)
        print('Guest learning, single list ad and pricing verified.', flush=True)

        await context.request.get(BASE + '/__test__/login/A')
        await page.goto(BASE + '/?login=A#t1-01')
        await page.locator('.guest-import, .sidebar-profile-button').first.wait_for(state='visible')
        if await page.get_by_role('heading', name='이 브라우저의 변경분 가져오기').count():
            await page.get_by_role('button', name='이번에는 건너뛰기').click()
        session_a = await page.evaluate("async () => (await fetch('/api/session')).json()")
        account_a = session_a['user']['id']
        editor = page.get_by_role('textbox', name='Python 코드 편집기')
        await editor.click(); await page.keyboard.press('Control+a'); await page.keyboard.insert_text('print("ACCOUNT_A_CODE")')
        await page.get_by_role('tab', name='노트', exact=True).click()
        note = page.get_by_label('풀이 노트', exact=True)
        await note.fill(r'ACCOUNT_A_PRIVATE_NOTE $\frac{1}{2}$')
        await page.get_by_role('button', name='노트 보기', exact=True).click()
        await expect(page.locator('.saved-note .katex .mfrac')).to_be_visible()
        await page.get_by_role('button', name='노트 편집', exact=True).click()
        await note.fill('ACCOUNT_A_PRIVATE_NOTE')
        await page.get_by_role('tab', name='AI 질문', exact=True).click()
        await expect(page.locator('#gemini-key')).to_have_count(0)
        if BASIC:
            await expect(page.get_by_label('AI에게 질문', exact=True)).to_be_disabled()
            await expect(page.get_by_role('button', name='AI 질문 보내기')).to_be_disabled()
            await expect(page.locator('.gemini-panel')).to_contain_text('AI 질문과 노트 생성은 준비 중')
            # An existing conversation remains readable even without an AI provider.
            seeded = await page.evaluate("""async id => {
                const r = await fetch('/api/conversations/t1-01', {method:'PUT', headers:{'Content-Type':'application/json','X-BigBunGi-Account':id}, body:JSON.stringify({revision:0,turns:[{id:'basic-turn-12345678',question:'ACCOUNT_A_PRIVATE_QUESTION',answer:'SAVED_FIXTURE_ANSWER',error:'',status:'complete',model:'server',contextLines:1,withExecution:false,at:new Date().toISOString()}]})}); return r.status;
            }""", account_a)
            assert seeded == 200
            await expect_profile(page, "서버 저장됨")
            await page.reload()
            await page.get_by_role('tab', name='AI 질문', exact=True).click()
            await expect(page.locator('.gemini-turn')).to_contain_text('SAVED_FIXTURE_ANSWER')
            await page.get_by_role('tab', name='노트', exact=True).click()
            await expect(page.get_by_role('button', name='AI 대화로 노트 생성', exact=True)).to_be_disabled()
            await page.get_by_role('button', name='노트 편집', exact=True).click()
            await expect(page.get_by_label('풀이 노트', exact=True)).to_be_enabled()
            await expect_profile(page, "남은 AI 횟수10회")
        else:
            await page.get_by_label('AI에게 질문', exact=True).fill('ACCOUNT_A_PRIVATE_QUESTION')
            await page.get_by_role('button', name='AI 질문 보내기').click()
            await expect(page.locator('.gemini-turn')).to_contain_text('모의 AI 답변')
            await page.locator('.gemini-history-status.saved').wait_for(timeout=15000)
            await expect_profile(page, "남은 AI 횟수9회")
            await page.get_by_role('tab', name='노트', exact=True).click()
            await page.get_by_role('button', name='AI 대화로 노트 생성', exact=True).click()
            await expect(page.locator('.note-ai-preview')).to_contain_text('모의 AI 답변')
            await page.get_by_role('button', name='내 노트에 추가', exact=True).click()
            await expect_profile(page, "남은 AI 횟수8회")
        await page.get_by_role('button', name=re.compile('작업형 3유형')).click()
        await page.get_by_role('button', name='다시 풀 문제 등록', exact=True).click()
        await page.locator('.brand').click()
        await expect_profile(page, "서버 저장됨")
        device = await browser.new_context(viewport={'width': 1280, 'height': 800})
        await device.request.get(BASE + '/__test__/login/A')
        resumed = await device.new_page()
        await resumed.goto(BASE)
        await resumed.get_by_role('button', name='문제 이어 풀기', exact=True).click()
        await expect(resumed).to_have_url(BASE + '/#t3-01')
        await expect(resumed.get_by_role('button', name='다시 풀 문제 해제', exact=True)).to_have_attribute('aria-pressed', 'true')
        await device.close()
        # A second tab must not continue displaying A when the shared session changes.
        other = await context.new_page(); await other.goto(BASE + '/#t1-01')
        await expect(other.get_by_role('textbox', name='Python 코드 편집기')).to_contain_text('ACCOUNT_A_CODE')
        await other.get_by_role('textbox', name='Python 코드 편집기').click()
        await other.keyboard.press('End'); await other.keyboard.insert_text('\n# UNSAVED_ACCOUNT_A')
        await profile_action(page, "로그아웃")
        await expect_profile(page, "비회원 무료 학습")
        await context.request.get(BASE + '/__test__/login/B')
        await page.goto(BASE + '/?login=B#t1-01')
        await page.locator('.guest-import, .sidebar-profile-button').first.wait_for(state='visible')
        if await page.get_by_role('heading', name='이 브라우저의 변경분 가져오기').count():
            await page.get_by_role('button', name='이번에는 건너뛰기').click()
        await expect_profile(page, "남은 AI 횟수10회")
        await expect(page.get_by_role('textbox', name='Python 코드 편집기')).not_to_contain_text('ACCOUNT_A_CODE')
        await page.get_by_role('tab', name='노트', exact=True).click()
        assert 'ACCOUNT_A_PRIVATE_NOTE' not in await page.locator('body').inner_text()
        await page.get_by_role('tab', name='AI 질문', exact=True).click()
        await expect(page.locator('.gemini-turn')).to_have_count(0)
        await other.locator('.guest-import, .sidebar-profile-button').first.wait_for(state='visible')
        await expect(other.locator('body')).not_to_contain_text('ACCOUNT_A_CODE')
        await expect(other.locator('body')).not_to_contain_text('ACCOUNT_A_PRIVATE_NOTE')
        if await other.get_by_role('heading', name='이 브라우저의 변경분 가져오기').count():
            await other.get_by_role('button', name='이번에는 건너뛰기').click()
        await expect(other.get_by_role('textbox', name='Python 코드 편집기')).not_to_contain_text('ACCOUNT_A_CODE')
        leaked = await page.evaluate("""async a => {
          const r=await fetch('/api/state',{headers:{'X-BigBunGi-Account':a}}); return r.status;
        }""", account_a)
        assert leaked == 409, 'A stale tab must not write/read through B cookie'
        assert await page.evaluate("id => !localStorage.getItem('bigbungi.saas.' + id + '.practice')", account_a)
        print('Same browser A logout → B: code, notes, AI history and second tab isolated.', flush=True)

        await profile_action(page, "이용권")
        await expect(page.get_by_role('dialog')).to_contain_text('가입·구매 10회')
        if BASIC:
            await expect(page.get_by_role('button', name='일회 구매', exact=True)).to_be_disabled()
            await expect(page.get_by_role('button', name='구독 시작 · 첫 달 6,900원', exact=True)).to_be_disabled()
        await page.get_by_role('button', name='이용권 닫기').click()
        await other.close()
        if not BASIC:
            await profile_action(page, "이용권")
            await page.get_by_role('button', name='일회 구매', exact=True).click()
            await expect(page.locator('.saas-payment-result')).to_contain_text('결제가 완료됐습니다.')
            await expect_profile(page, "남은 AI 횟수40회")
            await page.locator('.saas-payment-result').get_by_role('button', name='닫기', exact=True).click()
            await page.locator('.brand').click()
            await expect(page.locator('[data-ad-slot]')).to_have_count(0)
            await profile_action(page, "이용권")
            await page.get_by_role('button', name='구독 시작 · 첫 달 4,900원', exact=True).click()
            await expect(page.locator('.saas-payment-result')).to_contain_text('결제가 완료됐습니다.')
            await expect_profile(page, "남은 AI 횟수240회")
            await page.locator('.saas-payment-result').get_by_role('button', name='닫기', exact=True).click()
            await profile_action(page, "이용권")
            await expect(page.get_by_role('dialog')).to_contain_text('월 구독 200회 + 가입·구매 40회')
            await page.get_by_role('button', name='기간 말에 구독 해지', exact=True).click()
            await expect(page.get_by_role('dialog')).to_contain_text('해지 예약됨')
            await page.get_by_role('button', name='이용권 닫기').click()
            print('Checkout return, 4900 one-time, discounted subscription, balances, ad removal and cancellation UI verified with provider fixtures.', flush=True)
        else:
            await page.goto(BASE + '/billing/success?orderId=unused&paymentKey=unused&amount=4900')
            await expect(page.locator('.saas-payment-result')).to_contain_text('결제 서비스는 준비 중')
            await expect(page.locator('.saas-payment-result').get_by_role('button', name='다시 확인')).to_be_disabled()
            await page.locator('.saas-payment-result').get_by_role('button', name='닫기', exact=True).click()
            session = await page.evaluate("async () => (await fetch('/api/session')).json()")
            assert session['entitlements']['total'] == 10
            print('Basic staging: AI/checkout disabled, signup credits preserved, manual notes and saved history available, no provider calls.', flush=True)
        await page.set_viewport_size({'width':390,'height':844})
        assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Mobile overflow'
        await page.screenshot(path='/tmp/bigbungi-saas-mobile.png', full_page=True)
        assert not errors, errors
        assert not external, external
        print('Mobile UI and server-only AI (no browser provider request) verified.', flush=True)
        await browser.close()

asyncio.run(main())
