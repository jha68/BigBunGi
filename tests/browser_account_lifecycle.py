"""Destructive account fixtures: run only against the loopback SaaS test server."""
import asyncio
import json
import os
import re
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from uuid import uuid4
from browser_profile import expect_profile, profile_action
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("APP_URL", "http://127.0.0.1:3000").rstrip("/")
assert urlparse(BASE).hostname in ("127.0.0.1", "localhost"), "Local disposable fixtures only"


async def api(page, path, method="GET", data=None, account=None):
    return await page.evaluate("""async ({path, method, data, account}) => {
        const response = await fetch('/api' + path, {method, headers: {
            ...(data === null ? {} : {'Content-Type':'application/json'}),
            ...(account ? {'X-BigBunGi-Account':account} : {}),
        }, ...(data === null ? {} : {body:JSON.stringify(data)})});
        return {status:response.status, data:await response.json()};
    }""", {"path": path, "method": method, "data": data, "account": account})


async def code(page, text):
    editor = page.get_by_role("textbox", name="Python 코드 편집기")
    await editor.click()
    await page.keyboard.press("Control+a")
    await page.keyboard.insert_text(text)


async def guest_journal(page, seed_account=None):
    # Simulate an import whose acknowledgement was lost just before deletion.
    return await page.evaluate("""id => new Promise((resolve, reject) => {
        const open = indexedDB.open("bigbungi-guest-changes", 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction("journal", id ? "readwrite" : "readonly");
            const store = tx.objectStore("journal"), read = store.get("current");
            read.onsuccess = () => {
                if (!id) return;
                const path = ["notes","t1-02"], after = {exists:true, value:"KEEP_GUEST_NOTE"};
                read.result.entries[JSON.stringify(path)] = {path, before:after, after, version:crypto.randomUUID()};
                read.result.pending = {id:"orphan", userId:id, entries:[]};
                store.put(read.result, "current");
            };
            tx.onabort = () => { db.close(); reject(tx.error); };
            tx.oncomplete = () => { db.close(); resolve(read.result); };
        };
    })""", seed_account)


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium"), headless=True)
        context = await browser.new_context(viewport={"width": 1440, "height": 1000}, accept_downloads=True)
        page = await context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        await page.route("**/api/session", lambda route: route.fulfill(status=502, content_type="text/html", body="<h1>Bad Gateway</h1>"))
        for path, title in (("/start", "학습 기록을 계정에 보관하세요"), ("/privacy", "개인정보 처리방침"), ("/terms", "이용약관"), ("/support", "문의·오류 신고")):
            await page.goto(BASE + path)
            await expect(page.get_by_role("heading", name=title, exact=True)).to_be_visible()
            if path != "/start":
                await expect(page.get_by_role("dialog", name=title, exact=True)).to_be_visible()
        await page.get_by_label("문의 유형", exact=True).select_option(label="문제·정답 오류")
        await page.get_by_label("문제 번호 또는 회차 (선택)", exact=True).fill("t1-01")
        await page.get_by_label("문의 내용", exact=True).fill("검증용 초안입니다. 외부로 보내지 않습니다.")
        await page.get_by_role("button", name="이메일 초안 만들기").click()
        await expect(page.get_by_role("status").filter(has_text="아직 운영자에게 전송되지는 않았습니다")).to_be_visible()
        await expect(page.get_by_label("복사할 문의 내용")).to_contain_text("t1-01")
        mail = urlparse(await page.get_by_role("link", name="메일 앱에서 보내기", exact=True).get_attribute("href"))
        assert mail.scheme == "mailto" and mail.path == "sukkiha14@gmail.com"
        assert "t1-01" in parse_qs(mail.query)["body"][0]
        for scheme in ("light", "dark"):
            await page.emulate_media(color_scheme=scheme)
            await page.set_viewport_size({"width": 390, "height": 844})
            await page.goto(BASE + "/privacy")
            assert await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "Public policy overflows mobile"
            await page.screenshot(path=f"/tmp/bigbungi-privacy-{scheme}.png", full_page=True)
        await page.set_viewport_size({"width": 1440, "height": 1000})
        await page.goto(BASE + "/")
        await expect(page.get_by_role("alert")).to_contain_text("서버 응답을 확인하지 못했습니다")
        await expect(page.get_by_role("link", name="문의·오류 신고")).to_be_visible()
        await page.unroute("**/api/session")
        await page.goto(BASE + "/start")
        submit = page.get_by_role("button", name="동의하고 Google로 계속")
        await expect(submit).to_be_disabled()
        await page.get_by_role("checkbox").nth(0).check()
        await expect(submit).to_be_disabled()
        await page.locator("article").get_by_role("link", name="개인정보 처리방침", exact=True).click()
        policy_dialog = page.get_by_role("dialog", name="개인정보 처리방침", exact=True)
        await expect(policy_dialog).to_be_visible()
        await policy_dialog.get_by_role("link", name="문의하기", exact=True).first.click()
        support_dialog = page.get_by_role("dialog", name="문의·오류 신고", exact=True)
        await expect(support_dialog).to_be_visible()
        await support_dialog.get_by_role("button", name="닫기", exact=True).click()
        await expect(page.get_by_role("checkbox").nth(0)).to_be_checked()
        await expect(page).to_have_url(BASE + "/start")
        await page.get_by_role("checkbox").nth(1).check()
        await expect(submit).to_be_enabled()
        await page.route("**/api/auth/google", lambda route: route.fulfill(status=502, content_type="text/html", body="<h1>Bad Gateway</h1>"))
        await submit.click()
        await expect(page.get_by_role("alert")).to_contain_text("서버 응답을 확인하지 못했습니다")
        await expect(submit).to_be_enabled()
        await page.unroute("**/api/auth/google")
        # Read the same source of truth as the Worker; only provider responses are excluded.
        policy = Path(__file__).resolve().parents[1] / "shared/service-policy.mjs"
        version = re.search(r'POLICY_VERSION = "([^"]+)"', policy.read_text()).group(1)
        started = await api(page, "/auth/google", "POST", {"termsVersion": version, "privacyVersion": version, "ageConfirmed": True})
        assert started["status"] == 200
        state = parse_qs(urlparse(started["data"]["url"]).query)["state"][0]
        await page.goto(BASE + "/api/auth/google/callback?error=access_denied&state=" + state)
        await expect(page.get_by_role("heading", name="Google 로그인을 취소했습니다")).to_be_visible()
        await expect(page.get_by_role("link", name="다시 로그인", exact=True)).to_be_visible()
        assert not any(c["name"] == "__Host-bigbungi-oauth" for c in await context.cookies())
        print("Public pages, mobile themes, consent gating and recoverable OAuth errors passed.", flush=True)

        await context.request.get(BASE + "/__test__/login/A")
        await page.goto(BASE + "/?login=first#t1-01")
        await expect_profile(page, "계정 관리")
        user = (await api(page, "/session"))["data"]["user"]
        account = user["id"]
        await page.evaluate("""id => {
            localStorage.setItem('bigbungi.saas.guest.practice', JSON.stringify({notes:{'t1-02':'KEEP_GUEST_NOTE'}}));
            sessionStorage.setItem(`bigbungi.saas.${id}.fixture`, 'ACCOUNT_ONLY');
        }""", account)
        other = await context.new_page()
        other.on("dialog", lambda dialog: dialog.accept())
        await other.goto(BASE + "/#t1-01")
        await code(other, f'print("NEW_SERVER_RECORD_{uuid4()}")')
        await expect_profile(other, "서버 저장됨")
        await code(page, 'print("UNSAVED_LOCAL_RECORD")')
        await expect_profile(page, "기록 충돌")
        # Opening account settings must not dismiss an unresolved sync error.
        await profile_action(page, "계정 관리")
        await page.get_by_role("dialog").get_by_role("button", name="닫기", exact=True).click()
        await expect(page.get_by_role("button", name="충돌 해결", exact=True)).to_be_visible()
        await page.get_by_role("button", name="충돌 해결", exact=True).click()
        dialog = page.get_by_role("dialog")
        await expect(dialog).to_contain_text("저장된 기록이 서로 다릅니다")
        await expect(dialog).to_contain_text("t1-01 · 코드")
        await page.evaluate("""id => {
            localStorage.setItem(`bigbungi.saas.${id}.mock`, JSON.stringify({active:{id:'BACKUP_EXAM',round:1,startedAt:Date.now(),deadline:Date.now()+3600000,index:0,answers:{},code:{'t1-01':'print(42)'},files:{},flags:{},memo:'시험 중 메모'},completed:{}}));
        }""", account)
        async with page.expect_download() as download_info:
            await dialog.get_by_role("button", name="현재 기록 백업").click()
        download = await download_info.value
        backup = json.loads(Path(await download.path()).read_text())
        assert "UNSAVED_LOCAL_RECORD" in backup["practice"]["drafts"]["t1-01"]
        assert backup["mockExam"]["active"]["memo"] == "시험 중 메모"
        # The following reload tests the normal editor, not the fixture exam.
        await page.evaluate("id => localStorage.removeItem(`bigbungi.saas.${id}.mock`)", account)
        await dialog.get_by_role("button", name="미저장 변경을 버리고 서버 기록 불러오기").click()
        await expect(page.get_by_role("textbox", name="Python 코드 편집기")).to_contain_text("NEW_SERVER_RECORD")
        await expect_profile(page, "서버 저장됨")
        await code(other, 'print("NEXT_SERVER_RECORD")')
        await expect_profile(other, "서버 저장됨")
        await code(page, 'print("NEXT_LOCAL_RECORD")')
        await expect_profile(page, "기록 충돌")
        await profile_action(page, "로그아웃")
        await expect(dialog).to_contain_text("저장하지 못한 기록이 있습니다")
        await page.route("**/api/logout", lambda route: route.fulfill(status=503, content_type="application/json", body='{"error":"잠시 후 다시 시도해 주세요."}'))
        await dialog.get_by_role("button", name="미저장 변경을 버리고 로그아웃").click()
        await expect(dialog.get_by_role("alert")).to_contain_text("로그아웃 완료를 확인하지 못했습니다")
        assert (await api(page, "/session"))["data"]["user"]["id"] == account
        await page.unroute("**/api/logout")
        await dialog.get_by_role("button", name="미저장 변경을 버리고 로그아웃").click()
        await expect_profile(page, "비회원 무료 학습")
        assert (await api(page, "/session"))["data"]["user"] is None
        assert await page.evaluate("id => localStorage.getItem(`bigbungi.saas.${id}.practice`)", account) is None
        assert await page.evaluate("id => sessionStorage.getItem(`bigbungi.saas.${id}.fixture`)", account) is None
        assert "KEEP_GUEST_NOTE" in await page.evaluate("localStorage.getItem('bigbungi.saas.guest.practice')")
        await expect_profile(other, "비회원 무료 학습")
        await other.close()
        print("Two-tab conflicts, backup, server reload and confirmed logout passed.", flush=True)

        await context.request.get(BASE + "/__test__/login/A")
        await page.goto(BASE + "/?login=again#t1-01")
        await expect_profile(page, "계정 관리")
        # An in-progress exam is local-only even when all server records are saved.
        await page.evaluate("""id => localStorage.setItem(`bigbungi.saas.${id}.mock`, JSON.stringify({active:{id:'LOCAL_EXAM',round:1,deadline:Date.now()+3600000},completed:{}}))""", account)
        await profile_action(page, "로그아웃")
        await expect(dialog).to_contain_text("진행 중인 모의시험 · 이 브라우저에만 저장됨")
        await dialog.get_by_role("button", name="닫기", exact=True).click()
        await page.evaluate("id => localStorage.removeItem(`bigbungi.saas.${id}.mock`)", account)
        await profile_action(page, "계정 관리")
        deletion = dialog.get_by_role("button", name="계정과 학습 기록 삭제", exact=True)
        await expect(deletion).to_be_disabled()
        await dialog.get_by_role("textbox").fill("wrong@example.com")
        await expect(deletion).to_be_disabled()
        await dialog.get_by_role("textbox").fill(user["email"])
        await expect(deletion).to_be_enabled()
        assert await page.evaluate("localStorage.getItem('bigbungi.saas.account')") == account
        sibling = await context.new_page()
        await sibling.goto(BASE + "/#t1-01")
        await expect_profile(sibling, "계정 관리")
        await sibling.evaluate("""id => {
            sessionStorage.setItem(`bigbungi.saas.${id}.fixture`, "ACCOUNT_ONLY");
            sessionStorage.setItem("bigbungi.saas.other-user.fixture", "KEEP_OTHER_ACCOUNT");
        }""", account)
        await page.evaluate("""account => {
            localStorage.setItem("bigbungi.saas.conversation-event",
                JSON.stringify({account, pid:"t1-01", epoch:1, nonce:crypto.randomUUID()}));
            localStorage.setItem("bigbungi.saas.other-user.practice", "KEEP_OTHER_ACCOUNT");
        }""", account)
        before = await guest_journal(page, account)
        async with sibling.expect_navigation():
            await deletion.click()
        await expect(page.get_by_role("heading", name="계정이 삭제되었습니다")).to_be_visible()
        # Check before navigating back to guest mode, which also updates the active account.
        assert await page.evaluate("localStorage.getItem('bigbungi.saas.account')") in (None, "guest")
        assert await page.evaluate("localStorage.getItem('bigbungi.saas.conversation-event')") is None
        assert await page.evaluate("localStorage.getItem('bigbungi.saas.other-user.practice')") == "KEEP_OTHER_ACCOUNT"
        after = await guest_journal(page)
        assert after["pending"] is None and after["entries"] == before["entries"]
        await expect_profile(sibling, "비회원 무료 학습")
        assert await sibling.evaluate("id => sessionStorage.getItem(`bigbungi.saas.${id}.fixture`)", account) is None
        assert await sibling.evaluate("sessionStorage.getItem('bigbungi.saas.other-user.fixture')") == "KEEP_OTHER_ACCOUNT"
        await sibling.close()
        assert (await api(page, "/session"))["data"]["user"] is None
        assert (await api(page, "/state", account=account))["status"] == 401
        await page.get_by_role("link", name="비회원으로 학습하기", exact=True).click()
        await expect_profile(page, "비회원 무료 학습")
        assert "KEEP_GUEST_NOTE" in await page.evaluate("localStorage.getItem('bigbungi.saas.guest.practice')")
        print("Email confirmation, deletion completion and guest preservation passed.", flush=True)
        assert errors == [], errors
        await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
