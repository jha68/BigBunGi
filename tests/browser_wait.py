"""Poll non-locator conditions without evaluating code strings inside the app."""
import asyncio


async def expect_condition(page, expression, arg=None):
    deadline = asyncio.get_running_loop().time() + 30
    while not await page.evaluate(expression, arg):
        if asyncio.get_running_loop().time() >= deadline:
            raise AssertionError(f"Browser condition timed out: {expression}")
        await asyncio.sleep(0.05)
