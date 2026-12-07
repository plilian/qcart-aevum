#!/usr/bin/env python3
"""
Browser end-to-end tests (Playwright) against a running QCart stack, e.g. `npm run demo:local`.

    pip install playwright && python -m playwright install chromium
    python tests/ui/ui_e2e.py [http://localhost:3000]

Covers: public pages render without runtime errors (desktop + mobile), interactive demo (simulation),
provider onboarding (Scenario A: connect API → verify payout on-chain → test → publish → discoverable),
buyer onboarding (connect agent → test connection → rules → on-chain mandate → first paid purchase),
and the live execution page with its receipt.
"""
import asyncio, sys, time
from playwright.async_api import async_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3000"
PUBLIC = ["/", "/marketplace", "/marketplace/meridian-market-data", "/providers", "/developers", "/docs", "/playground", "/setup"]
results = []

def check(name, ok, detail=""):
    results.append((name, ok, detail))
    print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail else ""), flush=True)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=["--no-sandbox"], executable_path=None if len(sys.argv) < 3 else sys.argv[2])
        for vp in [{"width": 1440, "height": 900}, {"width": 390, "height": 844}]:
            for path in PUBLIC:
                ctx = await b.new_context(viewport=vp); page = await ctx.new_page(); errs = []
                page.on("pageerror", lambda e: errs.append(str(e)[:100]))
                r = await page.goto(BASE + path, wait_until="networkidle")
                check(f"render {path} @{vp['width']}px", r.ok and not errs, "; ".join(errs))
                await ctx.close()

        ctx = await b.new_context(viewport={"width": 1440, "height": 1000}); page = await ctx.new_page()
        await page.goto(BASE + "/playground", wait_until="networkidle")
        await page.get_by_role("button", name="Run demo").click()
        await page.wait_for_selector("text=Connect Your Agent", timeout=30000)
        check("playground simulation completes and labels payment as simulated", await page.locator("text=Simulated payment").count() > 0)
        await page.get_by_role("tab", name="Decision").click()
        check("playground shows rejected provider with reasons", await page.locator("text=Rejected before payment").count() > 0)

        await page.goto(BASE + "/provider/setup", wait_until="networkidle")
        await page.get_by_role("button", name="Open the demo workspace").click(); await page.wait_for_timeout(1200)
        name = f"UI Test Sentiment {int(time.time())}"
        await page.fill("#pn", "UI Test Labs"); await page.fill("#sn", name)
        await page.fill("#ds", "Sentiment scoring created by the UI end-to-end test.")
        providers = await page.evaluate("fetch('/api/v1/network').then(r=>r.json())")
        await page.fill("#ep", "http://127.0.0.1:4100/lexicon/v1/analyze")
        await page.get_by_role("button", name="Continue").click()
        await page.select_option("#pa", "demo")
        await page.get_by_role("button", name="Create provider & verify payout").click()
        await page.wait_for_selector("text=Payout verified", timeout=60000)
        await page.get_by_role("button", name="Continue").click()
        await page.get_by_role("button", name="Save & run test request").click()
        await page.wait_for_selector("text=Normalized test response", timeout=30000)
        await page.get_by_role("button", name="Publish to marketplace").click()
        await page.wait_for_selector("text=View it in the marketplace", timeout=30000)
        listed = await page.evaluate("fetch('/api/v1/marketplace/services?capability=sentiment_analysis').then(r=>r.json())")
        check("provider onboarding publishes a discoverable service", name in [s["name"] for s in listed["services"]])

        await page.goto(BASE + "/setup", wait_until="networkidle")
        await page.fill("#n", f"UI Test Agent {int(time.time())}")
        await page.get_by_role("button", name="Generate credentials").click()
        await page.wait_for_selector("text=is connected", timeout=15000)
        await page.get_by_role("button", name="Test connection").click(); await page.wait_for_selector("text=Connection OK")
        check("agent credential works (test connection)", True)
        await page.get_by_role("button", name="Continue").click()
        await page.get_by_role("button", name="Save rules").click(); await page.wait_for_selector("text=In plain language")
        live = providers.get("live")
        if live:
            await page.get_by_role("button", name="Authorize with the demo wallet").click()
            await page.wait_for_selector("text=Spending authorized on-chain", timeout=120000)
            check("on-chain mandate created from the setup wizard", True)
        await page.get_by_role("button", name="Continue").first.click()
        await page.get_by_role("button", name="Run first purchase").click()
        await page.wait_for_selector("text=Activated", timeout=180000)
        check("first purchase completes (activation)", True)
        await page.get_by_role("link", name="View execution").click()
        await page.wait_for_selector("text=Transaction receipt", timeout=30000)
        check("live execution page shows the receipt", True)
        await b.close()
    failed = [r for r in results if not r[1]]
    print(f"\n{len(results) - len(failed)}/{len(results)} UI checks passed")
    sys.exit(1 if failed else 0)

asyncio.run(main())
