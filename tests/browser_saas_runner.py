"""Exercise the packaged SaaS app and real Pyodide on distinct loopback hosts."""
import asyncio
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.async_api import async_playwright, expect

BASE = os.environ.get("APP_URL", "http://127.0.0.1:3000").rstrip("/")
ROOT = Path(__file__).resolve().parents[1]


async def main():
    assert urlsplit(BASE).hostname == "127.0.0.1"
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium"))
        context = await browser.new_context(service_workers="block")
        origin = (await (await context.request.get(BASE + "/python-runner.json")).json())["origin"]
        assert urlsplit(origin).hostname == "localhost"
        await context.add_cookies([{"name": "app_marker", "value": "fixture", "url": BASE, "httpOnly": True}])
        requests, errors, outside = [], [], []
        bad_config = False
        data_ready, grading_ready = asyncio.Event(), asyncio.Event()

        async def local_only(route):
            url = urlsplit(route.request.url)
            if url.path == "/content/data/t1-01/customers.csv":
                await asyncio.wait_for(data_ready.wait(), timeout=20)
            if url.path == "/content/grading.json":
                await asyncio.wait_for(grading_ready.wait(), timeout=20)
            if bad_config and route.request.url == BASE + "/python-runner.json":
                await route.fulfill(json={"origin": BASE})
            elif url.scheme in ("http", "https") and url.netloc not in (urlsplit(BASE).netloc, urlsplit(origin).netloc):
                outside.append(url.hostname)
                await route.abort()
            else:
                await route.continue_()

        await context.route("**/*", local_only)
        context.on("request", lambda r: requests.append(r))
        page = await context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        await page.goto(BASE + "/#t1-01")
        run = page.get_by_test_id("run-code")
        await expect(run).to_be_enabled(timeout=120000)
        assert await page.locator('iframe[title="Python 실행 환경"]').evaluate("frame => frame.contentDocument === null")

        async def edit(code):
            editor = page.locator(".cm-content[contenteditable=true]").first
            await editor.click()
            await page.keyboard.press("Control+a")
            await page.keyboard.insert_text(code)

        solution = json.loads((ROOT / "web/public/content/solutions/t1-01.json").read_text())["code"]
        await edit(solution)
        await run.click()
        # Hold the first dataset until an edit is made during the active run.
        await page.get_by_role("tab", name="답안 제출").click()
        answer = page.locator(".numeric-answers input").first
        await answer.fill("12345")
        data_ready.set()
        await expect(run).to_be_enabled(timeout=90000)
        await expect(answer).to_have_value("12345")

        await run.click()
        await expect(page.locator(".execution-badge.success")).to_be_visible(timeout=90000)
        grade = page.get_by_test_id("grade-code")
        verdict = page.get_by_test_id("grade-result")
        await grade.click()
        correct = await answer.input_value()
        assert correct and correct != "12345"
        await answer.fill("12345")
        grading_ready.set()
        await expect(grade).to_be_enabled()
        await expect(verdict).to_have_count(0)
        await answer.fill(correct)
        await grade.click()
        await expect(verdict).to_contain_text("정답")
        await answer.fill("12345")
        await expect(verdict).to_have_count(0)
        await answer.fill(correct)
        await grade.click()
        await expect(verdict).to_contain_text("정답")
        await edit('import statsmodels.api as sm\nimport matplotlib.pyplot as plt\nplt.plot([1, 2, 3])')
        await expect(verdict).to_have_count(0)
        await run.click()
        await expect(page.locator(".result-plot")).to_be_visible(timeout=120000)
        await edit("import pandas as pd\npd.DataFrame([[0] * 80])")
        await run.click()
        await expect(page.locator(".console-output")).to_contain_text("처음 64열")
        await expect(page.locator(".console-output thead th")).to_have_count(64)
        await edit("import matplotlib.pyplot as plt\nplt.figure(figsize=(40, 30))")
        await run.click()
        await expect(page.get_by_test_id("python-error")).to_contain_text("figsize")
        await edit("print('RECOVERED')")
        await run.click()
        await expect(page.locator(".console-output")).to_contain_text("RECOVERED")
        await expect(page.get_by_test_id("python-error")).to_have_count(0)
        await edit("while True:\n    pass")
        await run.click()
        await expect(page.get_by_test_id("runtime-status")).to_contain_text("코드 실행 중")
        await page.get_by_role("button", name="중지", exact=True).click()
        await expect(run).to_be_enabled(timeout=120000)
        await expect(page.locator(".cm-content[contenteditable=true]").first).to_contain_text("while True")

        await page.locator(".brand").click()
        await page.get_by_role("button", name="모의시험 연습하기", exact=True).click()
        await page.get_by_role("button", name="응시 준비", exact=True).first.click()
        await page.get_by_role("button", name="시험 시작", exact=True).click(timeout=120000)
        await page.locator(".mock-number").nth(3).click()
        csv_code = 'import pandas as pd\ntest = pd.read_csv("data/test.csv")\npd.DataFrame({"pred": [1] * len(test)}).to_csv("result.csv", index=False)'
        mock_run = page.get_by_role("button", name="코드 실행", exact=True)
        register = page.get_by_role("button", name="답안 파일 등록", exact=True)
        await edit(csv_code)
        await mock_run.click()
        await expect(register).to_be_enabled(timeout=90000)
        await edit(csv_code.replace("[1]", "[0]"))
        await expect(register).to_be_disabled()
        await expect(page.locator(".mock-editor .stale-notice")).to_be_visible()
        await mock_run.click()
        await register.click(timeout=90000)
        await edit(csv_code)
        await expect(page.get_by_role("button", name="새 파일로 교체", exact=True)).to_be_disabled()
        await expect(page.locator(".mock-prediction")).to_contain_text("답안 등록됨")

        # A bad address must leave the editor usable; retry must use the configured isolated runtime.
        bad_config = True
        await page.goto(BASE + "/?retry#t1-01")
        await page.get_by_role("button", name="이어서 풀기", exact=True).click()
        await expect(page.get_by_role("button", name="다시 시작", exact=True)).to_be_visible()
        await expect(run).to_be_disabled()
        await expect(page.locator(".cm-content[contenteditable=true]").first).to_contain_text("while True")
        bad_config = False
        await page.get_by_role("button", name="다시 시작", exact=True).click()
        await expect(run).to_be_enabled(timeout=120000)

        runtime = [r for r in requests if r.url.startswith(origin + "/")]
        assert any("/frame" in r.url for r in runtime)
        for request in runtime:
            assert "app_marker=" not in (await request.header_value("cookie") or "")
        assert not any(r.url.startswith(BASE + "/python-worker.js") or r.url.startswith(BASE + "/pyodide/") for r in requests)
        assert not outside, outside
        assert not errors, errors
        await browser.close()
        print("Isolated Python, practice grading, statsmodels, graph, stop/restart, mock CSV and fail-closed retry passed.")


if __name__ == "__main__":
    asyncio.run(main())
