"""Free beta on a disposable loopback Worker/D1/R2 fixture with simulated AI replies."""
import asyncio
import os
import re
from urllib.parse import urlparse
from browser_profile import confirm_first_transfer, expect_profile, open_profile, profile_action
from browser_wait import expect_condition
from playwright.async_api import async_playwright, expect

BASE = os.environ.get('APP_URL', 'http://127.0.0.1:3000').rstrip('/')
assert urlparse(BASE).hostname in ('127.0.0.1', 'localhost'), 'Local disposable fixtures only'
BASIC = os.environ.get('SAAS_TEST_BASIC') == 'true'


async def expect_beta_profile(page, status):
    profile = await open_profile(page)
    await expect(profile).to_contain_text(status)
    await expect(profile).to_contain_text('계정당 총 100회')
    await expect(profile).to_contain_text('10분에 최대 10회')
    await expect(profile).not_to_contain_text(re.compile('이용권|구매|구독|결제'))
    await profile.get_by_role('button', name='프로필 닫기').click()


async def check_home_transfer(page, transfer_posts):
    # Account A already consented to practice AI. Home AI needs separate permission.
    await expect_profile(page, '서버 저장됨')
    await page.locator('.brand').click()
    await page.get_by_role('button', name='AI 질문하기', exact=True).click()
    composer = page.get_by_label('AI에게 질문', exact=True)
    send = page.get_by_role('button', name='AI 질문 보내기')
    dialog = page.locator('.ai-transfer-dialog')
    await composer.fill('이전 대화는 제외하고 노트만 요약해 줘')
    await send.click()
    await expect(dialog).to_contain_text('OpenAI')
    preview = dialog.locator('.transfer-preview')
    await expect(preview).to_contain_text('풀이 노트')
    await preview.locator('summary').click()
    await expect(preview).to_contain_text('ACCOUNT_A_PRIVATE_NOTE')
    await expect(preview).not_to_contain_text('ACCOUNT_A_PRIVATE_QUESTION')
    shown = await preview.locator('pre').all_text_contents()
    await page.set_viewport_size({'width': 390, 'height': 844})
    assert await dialog.evaluate('d => d.scrollWidth <= d.clientWidth'), 'Mobile consent overflow'
    body = await confirm_first_transfer(page, 'openai')
    await page.set_viewport_size({'width': 1440, 'height': 1000})
    assert body['task'] == 'study-filtered' and not body['history']
    documents = body['context']['documents']
    assert [d['text'] for d in documents] == shown
    assert {d['source'] for d in documents} == {'notes'}
    assert any('ACCOUNT_A_PRIVATE_NOTE' in d['text'] for d in documents)
    assert 'ACCOUNT_A_PRIVATE_QUESTION' not in str(body)
    await expect(page.locator('.gemini-turn')).to_contain_text('모의 홈 AI 답변')
    await page.locator('.gemini-history-status.saved').wait_for()

    # The preview remains mandatory on repeat requests, and cancel never sends.
    sent = len(transfer_posts)
    await composer.fill('노트 요약해 줘')
    await send.click()
    await expect(dialog).to_be_visible()
    await expect(dialog.get_by_role('checkbox')).to_have_count(0)
    await dialog.get_by_role('button', name='취소', exact=True).click()
    await profile_action(page, '계정 관리')
    account = page.locator('.account-dialog')
    async with page.expect_response(
        lambda r: r.url == BASE + '/api/ai-consent' and r.request.method == 'DELETE'
    ) as withdrawn:
        await account.get_by_role('button', name='홈 AI 동의 철회', exact=True).click()
    assert (await (await withdrawn.value).json())['providers'] == ['gemini']
    await expect(account.get_by_role('button', name='연습 AI 동의 철회')).to_be_visible()
    await account.get_by_role('button', name='닫기', exact=True).click()
    await composer.fill('풀이 노트 요약해 줘')
    await send.click()
    checkbox = dialog.get_by_role('checkbox', name='개인정보 국외 이전에 동의합니다')
    await expect(checkbox).to_be_visible()
    await expect(checkbox).not_to_be_checked()
    await dialog.get_by_role('button', name='취소', exact=True).click()
    await expect_profile(page, '남은 AI 횟수97회')
    assert len(transfer_posts) == sent
    print('Home opt-in, note-only preview and payload, cancellation and provider withdrawal verified.', flush=True)


async def check_combined_limit(page):
    # The local account B is fresh. The problem tutor, notes and study tutor
    # share a single allowance, even after a page reload and a problem change.
    composer = page.get_by_label('AI에게 질문', exact=True)
    send = page.get_by_role('button', name='AI 질문 보내기')
    for index in range(8):
        await composer.fill(f'계정별 질문 {index + 1}')
        await send.click()
        if index == 0:
            await confirm_first_transfer(page, 'gemini')
        await expect(page.locator('.gemini-turn').nth(index)).to_contain_text('모의 AI 답변')
    await page.locator('.gemini-history-status.saved').wait_for()
    await page.get_by_role('tab', name='노트', exact=True).click()
    await page.get_by_role('button', name='AI 대화로 노트 생성', exact=True).click()
    await expect(page.locator('.note-ai-preview')).to_contain_text('모의 AI 답변')
    await expect(page.locator('.note-ai')).to_contain_text('100회 중 91회 남음')
    await page.get_by_role('button', name='내 노트에 추가', exact=True).click()
    await expect_profile(page, '남은 AI 횟수91회')
    await page.locator('.brand').click()
    await page.get_by_role('button', name='AI 질문하기', exact=True).click()
    await composer.fill('전체 노트를 요약해 줘.')
    await send.click()
    home = await confirm_first_transfer(page, 'openai')
    assert home['task'] == 'study-filtered'
    await expect(page.locator('.gemini-turn')).to_contain_text('모의 홈 AI 답변')
    await page.locator('.gemini-history-status.saved').wait_for()
    await expect(page.locator('.gemini-heading')).to_contain_text('100회 중 90회 남음')
    await expect_profile(page, '남은 AI 횟수90회')
    await expect_profile(page, '서버 저장됨')

    # Free metadata queries stay available even with a full rolling window.
    await composer.fill('AI 질문한 문제 목록')
    await send.click()
    await expect(page.locator('.gemini-turn').nth(1)).to_contain_text('고객 점수 상위')
    await page.locator('.gemini-history-status.saved').wait_for()
    await expect_profile(page, '남은 AI 횟수90회')
    await page.goto(BASE + '/?limit#t1-02')
    await page.get_by_role('tab', name='AI 질문', exact=True).click()
    await composer.fill('11번째 요청')
    async with page.expect_response(BASE + '/api/ai') as blocked:
        await send.click()
    response = await blocked.value
    assert response.status == 429
    assert 0 < int(await response.header_value('Retry-After')) <= 600
    message = page.locator('.gemini-turn [role="alert"]')
    await expect(message).to_contain_text('10분')
    await expect(message).to_contain_text('10회')
    await page.locator('.gemini-history-status.saved').wait_for()
    await expect_profile(page, '남은 AI 횟수90회')
    await expect_profile(page, '서버 저장됨')
    print('Shared 10-request window across tutor, notes and home AI; 11th request blocked without debit.', flush=True)


async def check_exhausted_account(page):
    # Simulate the final balance while keeping the same account and saved work.
    async def exhausted_session(route):
        session = await (await route.fetch()).json()
        session['entitlements'] = {'total': 0, 'used': 100}
        await route.fulfill(json=session)

    await page.route('**/api/session', exhausted_session)
    await page.goto(BASE + '/?used#t1-01')
    await expect_beta_profile(page, '남은 AI 횟수0회')
    await page.get_by_role('tab', name='AI 질문', exact=True).click()
    await expect(page.locator('.gemini-panel')).to_contain_text('무료 AI 횟수를 모두 사용했습니다.')
    await expect(page.get_by_label('AI에게 질문', exact=True)).to_be_disabled()
    await expect(page.locator('.gemini-turn')).to_have_count(8)
    await page.get_by_role('tab', name='노트', exact=True).click()
    await expect(page.get_by_role('button', name='AI 대화로 노트 생성', exact=True)).to_be_disabled()
    await page.get_by_role('button', name='노트 편집', exact=True).click()
    await expect(page.get_by_label('풀이 노트', exact=True)).to_be_enabled()
    await page.unroute('**/api/session', exhausted_session)
    print('Exhausted-account UI preserves history and manual notes.', flush=True)


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'), headless=True)
        context = await browser.new_context(color_scheme='light', viewport={'width':1440,'height':1000})
        page = await context.new_page()
        errors, external, transfer_posts = [], [], []
        page.on('pageerror', lambda error: errors.append(str(error)))
        await page.expose_function("reportBlockedDirective", lambda directive: errors.append("CSP " + directive))
        await page.add_init_script("""document.addEventListener('securitypolicyviolation',
          event => window.reportBlockedDirective(event.effectiveDirective));""")
        runner_origin = (await (await context.request.get(BASE + '/python-runner.json')).json())['origin']
        assert urlparse(runner_origin).hostname == 'localhost'

        async def local_only(route):
            url = route.request.url
            if route.request.method == 'POST' and url in (BASE + '/api/ai', BASE + '/api/ai-consent'):
                transfer_posts.append(url)
            if url.startswith((BASE + '/api/billing', BASE + '/api/ai/study/route')) or (
                url.startswith('http') and not url.startswith((BASE + '/', runner_origin + '/'))
            ):
                external.append(url)
                await route.abort()
            else:
                await route.continue_()

        await context.route('**/*', local_only)
        initial = await page.goto(BASE)
        policy = (await initial.header_value('Content-Security-Policy') or '').split('; ')
        assert "frame-ancestors 'none'" in policy
        assert 'frame-src ' + runner_origin in policy
        assert 'tosspayments' not in ' '.join(policy)
        health = await (await context.request.get(BASE + '/api/health')).json()
        assert health['edition'] == 'beta'
        assert health['features']['ai'] == (not BASIC)
        assert health['features']['payments'] is False and health['payments'] == 'disabled'
        await expect_beta_profile(page, '비회원 무료 학습')
        home = page.get_by_role('region', name='학습 홈', exact=True)
        await expect(home).to_be_visible()
        await expect(home).to_contain_text('무료 베타')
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
            if title == '이용약관':
                await expect(dialog).to_contain_text('계정당 총 100회')
                await expect(dialog).to_contain_text('10분에 최대 10회')
                await expect(dialog).not_to_contain_text(re.compile('이용권|구매|구독|결제'))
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
        await expect(page.locator('[data-ad-slot]')).to_have_count(0)
        await page.get_by_role('button', name='모의시험 연습하기', exact=True).click()
        await expect(page.locator('.mock-round')).to_have_count(11)
        await expect(page.locator('.mock-round time').first).to_have_text(re.compile(r'^\d{4}년 \d{1,2}월$'))
        await expect(page.get_by_text('복기 출처', exact=True)).to_have_count(0)
        await expect(page.locator('.mock-page > .mock-rounds')).to_be_visible()
        await expect(page.locator('[data-ad-slot]')).to_have_count(0)
        await page.get_by_role('button', name='응시 준비', exact=True).first.click()
        await expect(page.get_by_role('button', name='시험 시작', exact=True)).to_be_enabled(timeout=120000)
        await page.get_by_role('button', name='시험 시작', exact=True).click()
        await expect(page.locator('.mock-taking')).to_be_visible()
        assert await page.locator('[data-ad-slot]').count() == 0, 'Timed exam must have no ad'
        page.once('dialog', lambda dialog: dialog.accept())
        await page.get_by_role('button', name='최종 제출', exact=True).click()
        await expect(page.locator('.mock-result-header')).to_be_visible()
        await expect(page.locator('[data-ad-slot]')).to_have_count(0)
        await page.locator('.mock-review-expand').first.click()
        await expect(page.locator('[data-ad-slot]')).to_have_count(0)
        print('Ad-free guest home, practice, exam, results and review verified.', flush=True)

        await context.request.get(BASE + '/__test__/login/A')
        await page.goto(BASE + '/?login=A#t1-01')
        await page.locator('.guest-import, .sidebar-profile-button').first.wait_for(state='visible')
        if await page.get_by_role('heading', name='이 브라우저의 변경분 가져오기').count():
            await page.get_by_role('button', name='이번에는 건너뛰기').click()
        session_a = await page.evaluate("async () => (await fetch('/api/session')).json()")
        assert session_a['entitlements']['total'] == 100
        await expect_beta_profile(page, '남은 AI 횟수100회')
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
            await expect_profile(page, "남은 AI 횟수100회")
        else:
            await page.get_by_label('AI에게 질문', exact=True).fill('CANCEL_BEFORE_CONSENT')
            await page.get_by_role('button', name='AI 질문 보내기').click()
            await page.locator('.ai-transfer-dialog').get_by_role('button', name='취소', exact=True).click()
            await expect(page.locator('.gemini-turn')).to_have_count(0)
            await expect(page.get_by_label('AI에게 질문', exact=True)).to_have_value('CANCEL_BEFORE_CONSENT')
            await expect_profile(page, '남은 AI 횟수100회')
            assert not transfer_posts, transfer_posts
            await page.get_by_label('AI에게 질문', exact=True).fill('ACCOUNT_A_PRIVATE_QUESTION')
            await page.get_by_role('button', name='AI 질문 보내기').click()
            await confirm_first_transfer(page, 'gemini')
            await expect(page.locator('.gemini-turn')).to_contain_text('모의 AI 답변')
            await page.locator('.gemini-history-status.saved').wait_for(timeout=15000)
            await expect_profile(page, "남은 AI 횟수99회")
            await page.get_by_role('tab', name='노트', exact=True).click()
            await page.get_by_role('button', name='AI 대화로 노트 생성', exact=True).click()
            await expect(page.locator('.note-ai-preview')).to_contain_text('모의 AI 답변')
            await page.get_by_role('button', name='내 노트에 추가', exact=True).click()
            await expect_profile(page, "남은 AI 횟수98회")
            await check_home_transfer(page, transfer_posts)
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
        async with page.expect_navigation(url=BASE + '/'):
            await profile_action(page, "로그아웃")
        await expect_condition(page, "() => localStorage.getItem('bigbungi.saas.account') === 'guest'")
        await expect_profile(page, "비회원 무료 학습")
        await context.request.get(BASE + '/__test__/login/B')
        await page.goto(BASE + '/?login=B#t1-01')
        await page.locator('.guest-import, .sidebar-profile-button').first.wait_for(state='visible')
        if await page.get_by_role('heading', name='이 브라우저의 변경분 가져오기').count():
            await page.get_by_role('button', name='이번에는 건너뛰기').click()
        await expect_profile(page, "남은 AI 횟수100회")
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

        await other.close()
        if not BASIC:
            await check_combined_limit(page)
            await check_exhausted_account(page)
        # Stale checkout links must never initialize billing or change the account.
        await page.goto(BASE + '/billing/success?orderId=unused&paymentKey=unused&amount=4900')
        await expect_beta_profile(page, '남은 AI 횟수100회' if BASIC else '남은 AI 횟수90회')
        await expect(page.locator('.saas-payment-result, [data-ad-slot]')).to_have_count(0)
        await page.set_viewport_size({'width':390,'height':844})
        assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Mobile overflow'
        await page.screenshot(path='/tmp/bigbungi-saas-mobile.png', full_page=True)
        assert not errors, errors
        assert not external, external
        print('Mobile UI and server-only AI (no browser provider request) verified.', flush=True)
        await browser.close()

asyncio.run(main())
