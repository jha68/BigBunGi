"""Shared interactions with the profile and account-specific consent dialogs."""
from playwright.async_api import expect


async def open_profile(page):
    menu = page.locator(".sidebar-toggle")
    if await menu.get_attribute("aria-expanded") == "false":
        await menu.click()
    await page.get_by_role("button", name="내 프로필", exact=True).click()
    return page.get_by_role("dialog", name="내 프로필", exact=True)


async def expect_profile(page, text):
    profile = await open_profile(page)
    await expect(profile).to_contain_text(text)
    await profile.get_by_role("button", name="프로필 닫기").click()


async def profile_action(page, name, role="button"):
    profile = await open_profile(page)
    await profile.get_by_role(role, name=name, exact=True).click()


async def confirm_first_transfer(page, provider):
    dialog = page.locator(".ai-transfer-dialog")
    checkbox = dialog.get_by_role("checkbox", name="개인정보 국외 이전에 동의합니다")
    submit = dialog.get_by_role("button", name="전송하고 생성", exact=True)
    await expect(checkbox).to_be_visible()
    await expect(checkbox).not_to_be_checked()
    await expect(submit).to_be_disabled()
    await checkbox.check()
    async with page.expect_response(
        lambda r: r.url.endswith("/api/ai-consent") and r.request.method == "POST"
    ) as accepted, page.expect_request("**/api/ai") as sent:
        await submit.click()
    response = await accepted.value
    assert response.ok
    consent = response.request.post_data_json
    assert consent["provider"] == provider and consent["agreed"] is True and consent["version"]
    body = (await sent.value).post_data_json
    assert body["transferProvider"] == provider and body["transferVersion"] == consent["version"]
    return body
