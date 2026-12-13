"""Run with BRAZE_TEST_ORIGIN pointing at an isolated local production build."""
import os
import re
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

base = os.environ["BRAZE_TEST_ORIGIN"].rstrip("/")
if urlsplit(base).hostname not in ("localhost", "127.0.0.1"):
    raise ValueError("Use a local test database. This test creates draft campaigns.")
shots = os.environ.get("BRAZE_TEST_SCREENSHOTS")
campaigns = "/engagement/campaigns/campaigns"
extensions = "/engagement/segment_cohorts/segment_cohorts/local"

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel="chrome")
    page = browser.new_page(viewport={"width":1440, "height":900})
    page.set_default_timeout(10000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))

    def go(path, locale="en"):
        page.goto(base + path + "?locale=" + locale, wait_until="networkidle", timeout=30000)
        expect(page.locator("html")).to_have_attribute("lang", locale)

    def shot(name):
        if shots:
            page.screenshot(path=str(Path(shots) / (name + ".png")), animations="disabled")

    def button(name):
        return page.get_by_role("button", name=name, exact=True).first

    def inside(dialog):
        assert dialog.evaluate("e => e.contains(document.activeElement)"), page.evaluate("document.activeElement.outerHTML.slice(0,100)")

    go(campaigns)
    shot("campaigns")
    button("Content").click()
    drawer = page.get_by_role("dialog", name="Content")
    expect(drawer.get_by_role("heading", name="Templates")).to_be_visible()
    expect(drawer.get_by_role("heading", name="Tools")).to_be_visible()
    drawer.get_by_role("button", name="Media Library").focus()
    shot("content")
    page.keyboard.press("Escape")
    expect(button("Content")).to_be_focused()

    button("Audience").click()
    audience = page.get_by_role("dialog", name="Audience")
    audience.get_by_role("button", name=re.compile("^Segments")).first.focus()
    shot("audience")
    page.keyboard.press("Escape")
    expect(button("Audience")).to_be_focused()

    more = page.get_by_role("button",name=re.compile("^More Actions for ")).first
    row = more.locator("xpath=ancestor::tr")
    row.locator("xpath=ancestor::table/..").evaluate("el=>el.scrollLeft=el.scrollWidth")
    expect(row.locator("td").nth(1)).to_be_in_viewport(ratio=0.95)
    expect(more).to_be_in_viewport(ratio=1)
    more.click()
    expect(page.get_by_role("menu",name="More Actions")).to_be_visible()
    shot("pinned-actions")
    page.keyboard.press("Escape")
    expect(more).to_be_focused()

    for locale, label in [("en","Tag"), ("zh-CN","标签")]:
        go(campaigns,locale)
        for w,h in [(1440,900),(1024,768),(768,1024),(390,844)]:
            page.set_viewport_size({"width":w,"height":h})
            expect(button("Open BrazeAI Operator")).to_be_in_viewport(ratio=1)
            if w == 390 and locale == "en":
                button("Profile").click()
                profile = page.get_by_role("dialog",name="Account menu")
                expect(profile).to_be_in_viewport(ratio=1)
                page.keyboard.press("Escape")
                expect(profile).to_have_count(0)
            combo = page.get_by_role("combobox",name=label,exact=True)
            trigger = combo.locator("..").get_by_role("button").last
            trigger.click()
            expect(combo).to_have_attribute("aria-expanded","true")
            combo.press("Escape")
            expect(combo).to_have_attribute("aria-expanded","false")
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+2")
    page.set_viewport_size({"width":1440,"height":900})
    go(campaigns)
    trigger=button("Create campaign")
    trigger.press("Enter")
    entries=page.locator("#campaign-create-menu [role=menuitem]")
    expect(entries.first).to_be_focused()
    page.keyboard.press("ArrowDown")
    expect(entries.nth(1)).to_be_focused()
    page.keyboard.press("Escape")
    expect(trigger).to_be_focused()
    trigger.press("Enter")
    expect(entries.first).to_be_focused()
    page.keyboard.press("Tab")
    expect(entries).to_have_count(0)
    expect(page.get_by_role("combobox", name="Status")).to_be_focused()
    print("Navigation, selection and responsive toolbar passed", flush=True)

    for channel in ["In-app message","KakaoTalk"]:
        go(campaigns)
        button("Create campaign").click()
        page.locator("#campaign-create-menu button").filter(has_text=channel).first.click()
        page.locator(".editor-step").last.click()
        expect(page.get_by_role("heading",name="Review Campaign Summary")).to_be_visible()
        expect(page.locator(".review-reach")).to_have_text(re.compile(r"Reachable Users · [\d,]+"),timeout=20000)
        shot("review-" + channel.split()[0])
    page.route("**/api/campaigns/audience-calculations", lambda route: route.fulfill(status=503,json={"error":"Unavailable"}))
    page.reload(wait_until="networkidle", timeout=30000)
    expect(page.locator(".review-reach")).to_contain_text("Calculation failed")
    page.unroute("**/api/campaigns/audience-calculations")
    page.get_by_role("button", name=re.compile("Refresh exact statistics")).click()
    expect(page.locator(".review-reach")).to_have_text(re.compile(r"Reachable Users · [\d,]+"),timeout=20000)
    print("IAM and KakaoTalk reviews, error state and retry passed", flush=True)

    go("/report-builder")
    channel = page.get_by_role("combobox",name="Filter by channel")
    channel.click()
    popup=page.get_by_role("listbox")
    expect(popup).to_be_in_viewport(ratio=1)
    scroll=page.evaluate("window.scrollY")
    channel.press("End")
    assert page.evaluate("window.scrollY")==scroll
    shot("dropdown")
    channel.press("Tab")
    expect(popup).to_have_count(0)
    customize=button("Customize metrics")
    customize.click()
    metrics=page.get_by_role("dialog",name="Customize metrics")
    inside(metrics)
    for key in ["Tab","Shift+Tab","Shift+Tab","Tab"]:
        page.keyboard.press(key)
        inside(metrics)
    shot("metrics")
    page.keyboard.press("Escape")
    expect(customize).to_be_focused()
    go("/report-builder","zh-CN")
    expect(page.get_by_label("来源模式")).to_be_visible()

    go(extensions)
    button("Create extension").click()
    button("Continue").click()
    editor=page.get_by_role("dialog",name="New extension")
    name=editor.get_by_label("Name",exact=True)
    name.fill("Retain this")
    combo=editor.get_by_role("combobox",name="Base segment")
    before=combo.input_value()
    combo.click()
    combo.press("ArrowDown")
    combo.press("Tab")
    expect(combo).to_have_value(before)
    event=editor.get_by_role("combobox",name="Event name")
    event.fill("test_signup")
    expect(editor.get_by_role("option",name=re.compile("Use"))).to_be_visible()
    expect(editor.get_by_role("status").filter(has_text="1 option available.")).to_have_count(1)
    event.press("Escape")
    expect(editor).to_be_visible()
    prompts=[]
    def cancel(dialog):
        prompts.append(dialog.message)
        dialog.dismiss()
    page.on("dialog",cancel)
    page.keyboard.press("Escape")
    page.mouse.click(10,350)
    button("Close editor").click()
    expect(name).to_have_value("Retain this")
    assert len(prompts)==3, prompts
    page.remove_listener("dialog",cancel)
    page.once("dialog",lambda d:d.accept())
    button("Close dialog").click()
    expect(editor).to_have_count(0)

    go("/engagement/segmenter/segmenter/local")
    quick = page.get_by_role("button", name=re.compile("^Quick view:")).first
    quick.click()
    inside(page.get_by_role("dialog", name=re.compile("^Quick view:")))
    page.keyboard.press("Escape")
    expect(quick).to_be_focused()

    go("/users/manage_audience/local")
    tabs = page.get_by_role("tablist", name="Manage Audience").get_by_role("tab")
    tabs.first.press("End")
    expect(tabs.last).to_be_focused()
    expect(tabs.last).to_have_attribute("aria-selected","true")
    tabs.last.press("ArrowRight")
    expect(tabs.first).to_be_focused()

    go("/content-calendar")
    month=page.get_by_role("tab",name="Month")
    month.press("ArrowRight")
    expect(page.get_by_role("tab",name="List")).to_be_focused()
    go("/canvas-step-agents")
    button("Create step agent").click()
    expect(page.get_by_role("checkbox",name="Draft message")).to_be_checked()
    button("Edit actions as JSON").click()
    expect(page.get_by_label("Actions (JSON)")).to_have_value(re.compile("draft_message"))
    actions = page.get_by_label("Actions (JSON)")
    actions.fill("[")
    expect(button("Use checklist")).to_be_disabled()
    actions.fill('["draft_message", "existing_action"]')
    button("Use checklist").click()
    expect(page.get_by_role("checkbox",name="existing_action")).to_be_checked()
    button("Edit actions as JSON").click()
    expect(actions).to_have_value('["draft_message", "existing_action"]')
    actions.fill('["draft_message"]')
    button("Use checklist").click()
    expect(page.get_by_role("checkbox",name="Draft message")).to_be_checked()
    shot("agent")
    assert not errors, errors
    print("Dialog, dropdown, translation, focus, tabs and agent controls passed")
    browser.close()
