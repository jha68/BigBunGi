"""Concurrent practice, exam and navigation regressions against the local SaaS Worker."""
import asyncio
import os
import re
from urllib.parse import urlparse

from playwright.async_api import async_playwright, expect
from browser_wait import expect_condition

BASE = os.environ.get("APP_URL", "http://127.0.0.1:3000").rstrip("/")
assert urlparse(BASE).hostname in ("127.0.0.1", "localhost")
VIEWPORT = {"width": 1440, "height": 1000}


async def login(context, name):
    response = await context.request.get(f"{BASE}/__test__/login/{name}")
    assert response.ok, response.status
    return (await response.json())["id"]


async def record_request(page, user, payload=None):
    reply = await page.evaluate("""async ({user, payload}) => {
        const options = {headers: {"X-BigBunGi-Account": user}};
        if (payload !== null) {
            options.method = "PUT";
            options.headers["Content-Type"] = "application/json";
            options.body = JSON.stringify(payload);
        }
        const response = await fetch("/api/state", options);
        return {status: response.status, value: await response.json()};
    }""", {"user": user, "payload": payload})
    assert reply["status"] == 200, (reply["status"], reply["value"].get("error"))
    return reply["value"]


async def until_state(page, user, predicate, seconds=10):
    deadline = asyncio.get_running_loop().time() + seconds
    while True:
        row = await record_request(page, user)
        if predicate(row) or asyncio.get_running_loop().time() >= deadline:
            return row
        # The app debounces saves for 500 ms. Keep this observer below the
        # account read budget, leaving room for both tabs' conflict recovery.
        await asyncio.sleep(0.45)


async def notes_tab(page):
    await page.get_by_role("tab", name="노트", exact=True).click()
    return page.get_by_role("textbox", name="풀이 노트", exact=True)


async def guest(browser):
    ctx = await browser.new_context(viewport=VIEWPORT)
    try:
        a = await ctx.new_page()
        await a.goto(f"{BASE}/#t1-01")
        editor_a = await notes_tab(a)
        b = await ctx.new_page()
        await b.goto(f"{BASE}/#t1-02")
        editor_b = await notes_tab(b)
        await editor_a.fill("guest-note-on-one")
        await expect_condition(a, "JSON.parse(localStorage.getItem('bigbungi.saas.guest.practice')).notes['t1-01'] === 'guest-note-on-one'")
        await editor_b.fill("guest-note-on-two")
        await expect_condition(b, "JSON.parse(localStorage.getItem('bigbungi.saas.guest.practice')).notes['t1-02'] === 'guest-note-on-two'")
        cache = await b.evaluate("JSON.parse(localStorage.getItem('bigbungi.saas.guest.practice')).notes")
        await a.reload()
        await a.get_by_role("tab", name="노트", exact=True).click()
        saved = a.get_by_role("region", name="저장된 풀이 노트")
        current = await saved.inner_text() if await saved.is_visible() else await a.get_by_role("textbox", name="풀이 노트", exact=True).input_value()
        assert cache == {"t1-01": "guest-note-on-one", "t1-02": "guest-note-on-two"}
        assert current == "guest-note-on-one"
        await a.get_by_role("button", name="노트 편집", exact=True).click()
        await editor_a.fill("")
        await editor_b.fill("revised-second-note")
        await expect_condition(b, """() => {
            const {notes} = JSON.parse(localStorage.getItem('bigbungi.saas.guest.practice'));
            return notes['t1-01'] === '' && notes['t1-02'] === 'revised-second-note';
        }""")
        await editor_a.fill("guest-note-on-one")
        await editor_b.fill("guest-note-on-two")
        await expect_condition(b, """() => {
            const {notes} = JSON.parse(localStorage.getItem('bigbungi.saas.guest.practice'));
            return notes['t1-01'] === 'guest-note-on-one' && notes['t1-02'] === 'guest-note-on-two';
        }""")
        await b.close()
        uid = await login(ctx, "A")
        await a.goto(f"{BASE}/?verify=import#t1-01")
        await expect(a.get_by_role("heading", name="이 브라우저의 변경분 가져오기")).to_be_visible()
        first = a.get_by_role("checkbox", name="t1-01 · 노트 · 수정됨", exact=True)
        second = a.get_by_role("checkbox", name="t1-02 · 노트 · 수정됨", exact=True)
        await first.check()
        await second.check()
        await a.get_by_role("button", name="선택한 2개 항목 가져오기", exact=True).click()
        row = await until_state(a, uid, lambda row: (row["state"] or {}).get("notes", {}).get("t1-02") == "guest-note-on-two")
        both = (row["state"] or {}).get("notes")
        print("Independent guest edits survived reload and account import.", flush=True)
        assert both["t1-01"] == "guest-note-on-one" and both["t1-02"] == "guest-note-on-two"
    finally:
        await ctx.close()


async def solution(browser):
    ctx = await browser.new_context(viewport=VIEWPORT)
    try:
        page = await ctx.new_page()
        started, release = asyncio.Event(), asyncio.Event()
        async def hold(route):
            started.set()
            await release.wait()
            await route.continue_()
        await page.route("**/content/solutions/t1-01.json", hold)
        await page.goto(f"{BASE}/#t1-01")
        await page.get_by_role("button", name="해설 보기", exact=True).click()
        await asyncio.wait_for(started.wait(), 5)
        await page.locator(".question-list .question-link").nth(1).click()
        await expect(page.locator(".question-link.selected .question-number")).to_have_text("02")
        body = page.locator(".problem-body")
        scenario = body.locator(".scenario")
        await expect(scenario).to_be_visible()
        normal_description = await scenario.inner_text()
        release.set()
        await expect(page.get_by_role("button", name="해설 보기", exact=True)).to_be_enabled()
        await expect_condition(page, "JSON.parse(localStorage.getItem('bigbungi.saas.guest.practice')).progress['t1-01']?.viewed === true")
        await expect(page.get_by_role("tab", name="문제", exact=True)).to_have_attribute("aria-selected", "true")
        await expect(scenario).to_have_text(normal_description)
        await page.locator(".question-list .question-link").first.click()
        await page.get_by_role("tab", name="해설", exact=True).click()
        await expect(body.get_by_text("풀이 해설", exact=True)).to_be_visible()
        started.clear()
        release.clear()
        await page.route("**/content/solutions/t1-02.json", hold)
        await page.locator(".question-list .question-link").nth(1).click()
        await page.get_by_role("button", name="해설 보기", exact=True).click()
        await asyncio.wait_for(started.wait(), 5)
        await notes_tab(page)
        release.set()
        await expect_condition(page, "JSON.parse(localStorage.getItem('bigbungi.saas.guest.practice')).progress['t1-02']?.viewed === true")
        await expect(page.get_by_role("tab", name="노트", exact=True)).to_have_attribute("aria-selected", "true")
        print("Late solutions were cached without changing the next problem or the selected notes tab.", flush=True)
    finally:
        await ctx.close()


async def enter_retry(page, question):
    await page.goto(f"{BASE}/#mock-exam")
    card = page.locator(".mock-round").filter(has=page.get_by_role("heading", name="제12회", exact=True))
    await card.get_by_role("button", name="최근 결과", exact=True).click()
    review = page.get_by_role("region", name="채점 문항")
    await review.get_by_role("button", name=re.compile(rf"^{question}\. ")).click()
    await review.get_by_role("button", name="다시 풀기", exact=True).click()
    return review


async def account_notes(browser):
    ctx = await browser.new_context(viewport=VIEWPORT)
    try:
        uid = await login(ctx, "B")
        a, b = await ctx.new_page(), await ctx.new_page()
        await a.goto(f"{BASE}/start")
        row = await record_request(a, uid)
        await record_request(a, uid, {"revision": row["revision"], "state": {
            "drafts": {}, "answers": {}, "progress": {}, "notes": {}, "selected": "t1-01",
        }})
        await asyncio.gather(a.goto(f"{BASE}/#t1-01"), b.goto(f"{BASE}/#t1-02"))
        first, second = await asyncio.gather(notes_tab(a), notes_tab(b))
        await first.fill("account-one")
        row = await until_state(a, uid, lambda r: r["state"]["notes"].get("t1-01") == "account-one")
        assert row["state"]["notes"]["t1-01"] == "account-one"
        await second.fill("account-two")
        row = await until_state(b, uid, lambda r: r["state"]["notes"].get("t1-02") == "account-two")
        assert row["state"]["notes"] == {"t1-01": "account-one", "t1-02": "account-two"}
        await b.locator(".question-list .question-link").first.click()
        await notes_tab(b)
        await expect(b.get_by_role("region", name="저장된 풀이 노트")).to_have_text("account-one")
        print("Signed-in edits from different tabs survived on the server and in the open editor.", flush=True)
    finally:
        await ctx.close()


async def edit_retry(page, review, answer):
    editor = review.get_by_role("textbox", name="내 Python 코드 수정", exact=True)
    await editor.press("Control+a")
    await page.keyboard.insert_text(f"print({answer})")
    fields = review.get_by_role("form", name="재제출 답안").get_by_role("textbox")
    await fields.first.fill(str(answer))


def retries(row):
    return (row["state"] or {}).get("mockExam", {}).get("completed", {}).get("12", {}).get("retries", {})


async def mock_exam(browser, second_question):
    device_a = await browser.new_context(viewport=VIEWPORT)
    device_b = await browser.new_context(viewport=VIEWPORT)
    try:
        user = await login(device_a, "B")
        assert await login(device_b, "B") == user
        a, b = await device_a.new_page(), await device_b.new_page()
        await a.goto(f"{BASE}/start")
        previous = await record_request(a, user)
        record = {"id":"shared-attempt-12","round":12,"startedAt":1000,"deadline":10801000,"submittedAt":2000,
                  "index":0,"answers":{},"code":{},"files":{},"flags":{},"memo":""}
        seed = {"drafts":{},"answers":{},"notes":{},"progress":{},"highlights":{},"selected":"t1-01",
                "mockExam":{"completed":{"12":record},"retryMarks":{},"retryMarkTimes":{}}}
        await record_request(a, user, {"revision":previous["revision"],"state":seed})
        a_review, b_review = await asyncio.gather(enter_retry(a, 1), enter_retry(b, second_question))
        await edit_retry(a, a_review, 11)
        first_saved = await until_state(a, user, lambda row: retries(row).get("r12-01", {}).get("answers", {}).get("answer_1") == "11")
        assert retries(first_saved)["r12-01"]["code"] == "print(11)", retries(first_saved)
        await edit_retry(b, b_review, 22)
        if second_question == 2:
            final = await until_state(b, user, lambda row: "r12-02" in retries(row))
            assert retries(final)["r12-01"] == retries(first_saved)["r12-01"]
            assert retries(final)["r12-02"]["code"] == "print(22)"
            assert retries(final)["r12-02"]["answers"]["answer_1"] == "22"
            await b.reload()
            await expect(b.locator(".mock-round").first).to_be_visible()
            cached = await b.evaluate("id => JSON.parse(localStorage.getItem('bigbungi.saas.'+id+'.mock'))", user)
            assert cached["completed"]["12"]["retries"] == retries(final)
            print("Both devices' independent retry edits survived reload.", flush=True)
            return
        conflict = b.get_by_role("button", name="충돌 해결", exact=True)
        await expect(conflict).to_be_visible(timeout=9000)
        before_reload = await record_request(b, user)
        active = await b.evaluate("""id => {
            const key = 'bigbungi.saas.' + id + '.mock';
            const state = JSON.parse(localStorage.getItem(key));
            state.active = {id:'active-on-device-b', round:11, startedAt:Date.now(), deadline:Date.now()+3600000,
                            index:0, answers:{}, code:{}, files:{}, flags:{}, memo:'ongoing'};
            localStorage.setItem(key, JSON.stringify(state));
            return state.active;
        }""", user)
        await conflict.click()
        await b.get_by_role("button", name="미저장 변경을 버리고 서버 기록 불러오기", exact=True).click()
        await expect(b.get_by_role("dialog")).to_be_hidden(timeout=10000)
        final = await until_state(b, user, lambda row: row["revision"] > before_reload["revision"], seconds=1.2)
        assert final == before_reload, (retries(before_reload), retries(final))
        cached = await b.evaluate("id => JSON.parse(localStorage.getItem('bigbungi.saas.'+id+'.mock'))", user)
        assert cached["active"] == active
        assert cached["completed"]["12"]["retries"] == retries(before_reload)
        print("Conflicting retry discarded without overwriting the saved attempt.", flush=True)
    finally:
        await device_b.close()
        await device_a.close()


async def main():
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium"), headless=True)
        try:
            await mock_exam(browser, 1)
            await mock_exam(browser, 2)
            await account_notes(browser)
            await guest(browser)
            await solution(browser)
        finally:
            await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
