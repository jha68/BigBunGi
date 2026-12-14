"""Exercise the packaged home, offline tools and failed mock writes on loopback."""
import asyncio
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.async_api import async_playwright, expect
from browser_profile import profile_action

BASE = os.environ.get("APP_URL", "http://127.0.0.1:3000").rstrip("/")
assert urlsplit(BASE).hostname == "127.0.0.1"


async def failed_mock_write(browser, member):
    ctx = await browser.new_context(accept_downloads=True)
    user = (await (await ctx.request.get(BASE + "/__test__/login/A")).json())["id"] if member else "guest"
    key = "bigbungi.saas." + user + ".mock"
    await ctx.add_init_script("""
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (window.full && key.endsWith(".mock")) throw new DOMException("test", "QuotaExceededError");
        return original.call(this, key, value);
      };
    """)
    page = await ctx.new_page()
    writes = []
    page.on("request", lambda r: writes.append(r.post_data) if r.url == BASE + "/api/state" and r.method == "PUT" else None)
    await page.goto(BASE + "/#mock-exam")
    await page.get_by_role("button", name="응시 준비", exact=True).first.click()
    await page.evaluate("window.full = true")
    await page.get_by_role("button", name="시험 시작", exact=True).click(timeout=120000)
    await page.locator(".mock-memo summary").click()
    memo = page.get_by_label("시험 메모장", exact=True)
    await memo.fill("initial")
    await memo.fill("LATEST_EXAM_MEMO")
    await expect(page.get_by_role("alert")).to_contain_text("모의시험 기록")
    await page.locator(".brand").click()
    await expect(page.get_by_role("alert")).to_contain_text("모의시험 기록")
    assert await page.evaluate("key => !JSON.parse(localStorage.getItem(key)).active", key)
    assert await page.evaluate("!dispatchEvent(new Event('beforeunload', {cancelable:true}))")
    if member:
        await profile_action(page, "로그아웃")
        await expect(page.locator(".account-unsaved")).to_contain_text("모의시험")
        await page.get_by_role("button", name="닫기", exact=True).click()
    async with page.expect_download() as download:
        await page.get_by_role("button", name="현재 기록 백업").click()
    data = json.loads(Path(await (await download.value).path()).read_text())
    assert data["mockExam"]["active"]["memo"] == "LATEST_EXAM_MEMO"
    assert "LATEST_EXAM_MEMO" not in json.dumps(data["practice"])
    await page.evaluate("window.full = false")
    await page.get_by_role("button", name="브라우저에 다시 저장").click()
    await expect(page.get_by_role("alert")).to_have_count(0)
    assert await page.evaluate("key => JSON.parse(localStorage.getItem(key)).active.memo", key) == "LATEST_EXAM_MEMO"
    assert not any("LATEST_EXAM_MEMO" in body for body in writes)
    await ctx.close()


async def offline_tools(browser):
    ctx = await browser.new_context()
    blocked = []
    async def offline(route):
        blocked.append(route.request.url)
        await route.abort()
    await ctx.route("**/assets/CodeEditor-*.js", offline)
    await ctx.route("**/assets/Markdown-*.js", offline)
    page = await ctx.new_page()
    await page.goto(BASE, wait_until="networkidle")
    await expect(page.locator(".home-start")).to_be_enabled()
    assert not blocked, blocked
    await page.locator(".home-start").click()
    editor = page.get_by_role("textbox", name="Python 코드 편집기")
    await editor.fill("print('PLAIN_CODE')")
    assert len(blocked) == 1
    await page.get_by_role("tab", name="노트", exact=True).click()
    await page.get_by_label("풀이 노트", exact=True).fill("**PLAIN_NOTE**")
    await page.get_by_role("button", name="노트 보기", exact=True).click()
    await expect(page.locator(".saved-note pre")).to_have_text("**PLAIN_NOTE**")
    assert len(blocked) == 2
    await expect(editor).to_have_value("print('PLAIN_CODE')")
    await ctx.close()


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium"))
        await offline_tools(browser)
        for member in (False, True):
            await failed_mock_write(browser, member)
        await browser.close()
        print("Home lazy loading, plain editing/notes and guest/member mock backup and retry passed.")


if __name__ == "__main__":
    asyncio.run(main())
