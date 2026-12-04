"""Check account repair against two independent browsers and the local SaaS Worker."""
import asyncio
import os
import re
from urllib.parse import urlparse

from playwright.async_api import async_playwright, expect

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
        await asyncio.sleep(0.10)


async def enter_retry(page, question):
    await page.goto(f"{BASE}/#mock-exam")
    card = page.locator(".mock-round").filter(has=page.get_by_role("heading", name="제12회", exact=True))
    await card.get_by_role("button", name="최근 결과", exact=True).click()
    review = page.get_by_role("region", name="채점 문항")
    await review.get_by_role("button", name=re.compile(rf"^{question}\. ")).click()
    await review.get_by_role("button", name="다시 풀기", exact=True).click()
    return review


async def edit_retry(page, review, answer):
    editor = review.get_by_role("textbox", name="내 Python 코드 수정", exact=True)
    await editor.press("Control+a")
    await page.keyboard.insert_text(f"print({answer})")
    fields = review.get_by_role("form", name="재제출 답안").get_by_role("textbox")
    await fields.first.fill(str(answer))


def retries(row):
    return (row["state"] or {}).get("mockExam", {}).get("completed", {}).get("12", {}).get("retries", {})


async def mock_exam(browser):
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
        a_review, b_review = await asyncio.gather(enter_retry(a,1),enter_retry(b,1))
        await edit_retry(a, a_review, 11)
        first_saved = await until_state(a, user, lambda row: retries(row).get("r12-01", {}).get("answers", {}).get("answer_1") == "11")
        assert retries(first_saved)["r12-01"]["code"] == "print(11)", retries(first_saved)
        await edit_retry(b, b_review, 22)
        conflict = b.get_by_role("button", name="충돌 해결", exact=True)
        await expect(conflict).to_be_visible(timeout=9000)
        before_reload = await record_request(b, user)
        await conflict.click()
        await b.get_by_role("button", name="미저장 변경을 버리고 서버 기록 불러오기", exact=True).click()
        await expect(b.locator(".mock-round").first).to_be_visible(timeout=10000)
        final = await until_state(b, user, lambda row: row["revision"] > before_reload["revision"], seconds=1.2)
        assert final == before_reload, (retries(before_reload), retries(final))
        cached = await b.evaluate("id => JSON.parse(localStorage.getItem('bigbungi.saas.'+id+'.mock'))", user)
        assert cached["completed"]["12"]["retries"] == retries(before_reload)
        print("Conflicting retry discarded without overwriting the saved attempt.", flush=True)
    finally:
        await device_b.close()
        await device_a.close()


async def main():
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium"), headless=True)
        try:
            await mock_exam(browser)
        finally:
            await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
