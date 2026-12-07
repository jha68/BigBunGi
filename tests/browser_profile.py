"""Shared interactions with the profile in the learning sidebar."""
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
