"""Exercise account outages with the local SaaS test server and browser Python."""
import asyncio
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from browser_profile import expect_profile, open_profile
from playwright.async_api import Error, async_playwright, expect
from browser_wait import expect_condition

BASE = os.environ.get("APP_URL", "http://127.0.0.1:3000").rstrip("/")
assert urlsplit(BASE).hostname in ("127.0.0.1", "localhost")
ROOT = Path(__file__).resolve().parents[1]
GUEST_KEY = "bigbungi.saas.guest.practice"
SERVER_NOTE = "기존 계정의 기록"
GUEST_NOTE = "연결 장애 중 비회원으로 편집한 노트"


async def account_record(page, account, payload=None):
    return await page.evaluate("""async ({ account, payload }) => {
        const response = await fetch('/api/state', {
            method: payload ? 'PUT' : 'GET',
            headers: { 'X-BigBunGi-Account': account, 'Content-Type': 'application/json' },
            body: payload ? JSON.stringify(payload) : undefined,
        });
        if (!response.ok) throw new Error('Test record HTTP ' + response.status);
        return response.json();
    }""", {"account": account, "payload": payload})


async def exercise_reconnect(browser):
    context = await browser.new_context()
    try:
        login = await context.request.get(BASE + "/__test__/login/A")
        account = (await login.json())["id"]
        page = await context.new_page()
        await page.goto(BASE + "/edition.json")
        old_record = await account_record(page, account)
        state = {
            "drafts": {"t1-01": "print('SERVER_CODE')"}, "answers": {},
            "notes": {"t1-01": SERVER_NOTE}, "progress": {}, "selected": "t1-01",
        }
        await account_record(page, account, {"revision": old_record["revision"], "state": state})
        mode, writes = "session", []

        async def simulate_outage(route):
            path = urlsplit(route.request.url).path
            if route.request.method != "GET":
                writes.append(path)
            if mode == "session" and path == "/api/session":
                await route.fulfill(status=429, content_type="text/html", body="Worker quota reached")
            elif mode == "state" and path == "/api/state":
                await route.fulfill(status=503, json={"error": "저장된 기록을 불러오지 못했습니다."})
            else:
                await route.continue_()

        await page.route("**/api/**", simulate_outage)
        await page.goto(BASE + "/#t1-01", wait_until="domcontentloaded")
        guest = page.get_by_role("button", name="비회원으로 계속하기", exact=True)
        await expect(guest).to_be_visible(timeout=3000)
        await page.evaluate("""id => {
            localStorage.setItem('bigbungi.saas.account', id);
            localStorage.setItem(`bigbungi.saas.${id}.practice`, 'ACCOUNT_CACHE');
        }""", account)
        await guest.click()
        editor = page.get_by_role("textbox", name="Python 코드 편집기")
        await expect(editor).to_be_visible()
        solution = json.loads((ROOT / "web/public/content/solutions/t1-01.json").read_text())["code"]
        await editor.click()
        await page.keyboard.press("Control+a")
        await page.keyboard.insert_text(solution)
        run = page.get_by_test_id("run-code")
        await expect(run).to_be_enabled(timeout=120000)
        await run.click()
        await expect(page.locator(".execution-badge")).to_be_visible(timeout=120000)
        await expect(run).to_be_enabled(timeout=120000)
        await page.get_by_test_id("grade-code").click()
        await expect(page.get_by_test_id("grade-result")).to_contain_text("정답입니다")
        await page.get_by_role("tab", name="노트", exact=True).click()
        await page.get_by_label("풀이 노트", exact=True).fill(GUEST_NOTE)
        await expect_condition(page,
            "([key, note]) => JSON.parse(localStorage.getItem(key)).notes['t1-01'] === note",
            arg=[GUEST_KEY, GUEST_NOTE],
        )
        assert await page.evaluate("id => localStorage.getItem(`bigbungi.saas.${id}.practice`)", account) == "ACCOUNT_CACHE"
        assert await page.evaluate("localStorage.getItem('bigbungi.saas.account')") == account

        profile = await open_profile(page)
        reconnect = profile.get_by_role("button", name="다시 연결", exact=True)
        mode = "state"
        await reconnect.click()
        await expect(page.get_by_role("alert")).to_contain_text("저장된 기록을 불러오지 못했습니다.")
        await profile.get_by_role("button", name="프로필 닫기").click()
        await expect(editor).to_be_visible()
        await expect(page.get_by_label("풀이 노트", exact=True)).to_have_value(GUEST_NOTE)
        assert await page.evaluate("id => localStorage.getItem(`bigbungi.saas.${id}.practice`)", account) == "ACCOUNT_CACHE"
        assert not writes, writes

        mode = "healthy"
        await open_profile(page)
        await reconnect.click()
        await expect(page.get_by_role("heading", name="이 브라우저의 변경분 가져오기")).to_be_visible()
        await page.get_by_role("button", name="이번에는 건너뛰기").click()
        await expect(editor).to_contain_text("SERVER_CODE")
        details = await account_record(page, account)
        assert details["state"]["notes"]["t1-01"] == SERVER_NOTE
        assert await page.evaluate("key => JSON.parse(localStorage.getItem(key)).notes['t1-01']", GUEST_KEY) == GUEST_NOTE
    finally:
        await context.close()


async def exercise_slow_session(browser):
    context = await browser.new_context()
    release, finished = asyncio.Event(), asyncio.Event()

    async def delayed_session(route):
        await release.wait()
        try:
            await route.fulfill(json={"user": {"id": "late-account"}, "entitlements": None})
        except Error:
            # Selecting guest aborts this request in the browser.
            pass
        finally:
            finished.set()

    try:
        page = await context.new_page()
        await page.route("**/api/session", delayed_session)
        await page.goto(BASE, wait_until="domcontentloaded")
        await expect(page.get_by_text("계정과 학습 기록 확인 중…", exact=True)).to_be_visible()
        guest = page.get_by_role("button", name="비회원으로 계속하기", exact=True)
        await expect(guest).to_be_visible(timeout=6500)
        await expect(page.get_by_role("button", name="다시 연결", exact=True)).to_be_visible()
        await guest.click()
        release.set()
        await asyncio.wait_for(finished.wait(), 5)
        await expect_profile(page, "이 브라우저에 저장")
        await expect(page.get_by_role("region", name="학습 홈", exact=True)).to_be_visible()
        assert await page.evaluate("localStorage.getItem('bigbungi.saas.account')") is None
    finally:
        release.set()
        await context.close()


async def exercise_storage_recovery(browser):
    context = await browser.new_context(viewport={"width": 390, "height": 844})
    try:
        page = await context.new_page()
        await page.goto(BASE + "/#t1-01")
        await page.get_by_role("tab", name="노트", exact=True).click()
        await page.evaluate("""key => {
          const write = Storage.prototype.setItem;
          Storage.prototype.setItem = function (name, value) {
            if (name === key) throw new DOMException('Quota exceeded', 'QuotaExceededError');
            return write.call(this, name, value);
          };
          window.restoreStorage = () => { Storage.prototype.setItem = write; };
        }""", GUEST_KEY)
        note = page.get_by_label("풀이 노트", exact=True)
        await note.fill("저장 전 기록")
        alert = page.get_by_role("alert").filter(has_text="연습 기록을 브라우저에 저장하지 못했습니다")
        await expect(alert).to_be_visible()
        await expect(page.locator(".note-saved")).to_be_hidden()
        await expect_profile(page, "브라우저 저장 실패")
        if await page.locator(".sidebar-toggle").get_attribute("aria-expanded") == "true":
            await page.keyboard.press("Escape")
        await note.fill(GUEST_NOTE)
        warning = """() => !window.dispatchEvent(new Event('beforeunload', {cancelable: true}))"""
        assert await page.evaluate(warning)
        async with page.expect_download() as saved:
            await alert.get_by_role("button", name="현재 기록 백업").click()
        path = await (await saved.value).path()
        assert json.loads(path.read_text())["practice"]["notes"]["t1-01"] == GUEST_NOTE
        assert await page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        await page.evaluate("restoreStorage()")
        await alert.get_by_role("button", name="브라우저에 다시 저장").click()
        await expect(alert).to_be_hidden()
        await expect(page.locator(".note-saved")).to_be_visible()
        assert not await page.evaluate(warning)
        assert await page.evaluate("key => JSON.parse(localStorage.getItem(key)).notes['t1-01']", GUEST_KEY) == GUEST_NOTE
    finally:
        await context.close()


async def exercise_full_conversation(browser):
    context = await browser.new_context()
    try:
        await context.request.get(BASE + "/__test__/login/B")
        page = await context.new_page()
        writes = []

        async def history(route):
            if route.request.method != "GET":
                writes.append(route.request.url)
            await route.fulfill(json={"turns": [
                {"id": f"turn-{i}", "question": "질문", "answer": "답변", "status": "complete"}
                for i in range(200)
            ], "revision": 1, "epoch": 0})

        await page.route("**/api/conversations/t1-01", history)
        page.on("request", lambda req: writes.append(req.url) if "/api/ai" in req.url else None)
        await page.goto(BASE + "/#t1-01")
        await page.get_by_role("tab", name="AI 질문", exact=True).click()
        field = page.get_by_label("AI에게 질문", exact=True)
        await field.fill("저장 한도 확인")
        await page.get_by_role("button", name="AI 질문 보내기").click()
        await expect(page.get_by_role("alert")).to_contain_text("200개에 도달")
        await expect(field).to_have_value("저장 한도 확인")
        await expect(page.locator(".gemini-turn")).to_have_count(200)
        assert not writes, writes
    finally:
        await context.close()


async def main():
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(
            executable_path=os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium"),
        )
        await exercise_reconnect(browser)
        await exercise_slow_session(browser)
        await exercise_storage_recovery(browser)
        await exercise_full_conversation(browser)
        await browser.close()
        print("PASS: account failures, guest Python, reconnect, storage recovery, full conversation.")


if __name__ == "__main__":
    asyncio.run(main())
