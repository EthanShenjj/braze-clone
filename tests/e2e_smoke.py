"""Run with the webapp-testing with_server helper; see tests/README.md."""

import os
import re
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


BASE_URL = os.environ.get("BASE_URL", "http://127.0.0.1:3000")
ARTIFACTS = Path("tests/artifacts")


def main() -> None:
    ARTIFACTS.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            headless=True,
            executable_path=os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE"),
        )
        page = browser.new_page(viewport={"width": 1440, "height": 900})

        page.goto(f"{BASE_URL}/engagement/campaigns/campaigns?start=0&limit=12", wait_until="networkidle")
        assert page.get_by_role("heading", name="Campaigns").is_visible()
        page.screenshot(path=str(ARTIFACTS / "campaign-list.png"), full_page=True)

        campaigns = page.request.get(f"{BASE_URL}/api/campaigns").json()
        assert campaigns["total"] >= 4
        campaign_id = "cmp_e2e_email"
        created = page.request.post(f"{BASE_URL}/api/campaigns", data={
            "id": campaign_id,
            "name": "E2E Email Campaign",
            "channel": "email",
            "schedule": "One time",
            "audience": "New Users",
            "conversion": "Make Purchase",
            "subject": "E2E subject",
            "body": "E2E body",
        })
        assert created.ok, created.text()
        launched = page.request.post(f"{BASE_URL}/api/campaigns/{campaign_id}/launch")
        assert launched.ok, launched.text()
        assert launched.json()["run"]["delivered"] > 0

        page.goto(f"{BASE_URL}/engagement/campaigns/{campaign_id}?step=compose", wait_until="networkidle")
        page.get_by_text("Campaign Details").wait_for(timeout=10_000)
        assert page.get_by_text("Campaign Details").is_visible()
        assert page.get_by_text("Email Composer").is_visible()
        page.screenshot(path=str(ARTIFACTS / "email-compose.png"), full_page=True)

        page.goto(f"{BASE_URL}/engagement/campaigns/cmp_3d084f2b?step=compose", wait_until="networkidle")
        page.get_by_text("Email Composer").wait_for(timeout=10_000)
        page.get_by_role("button", name="Edit message").click()
        page.get_by_role("button", name="Personalization").first.click()
        personalization = page.get_by_role("dialog", name="Add Personalization")
        personalization.get_by_label("Personalization type").select_option(label="Default Attributes")
        personalization.get_by_role("button", name=re.compile("First name")).click()
        assert "first_name" in page.get_by_label("Email HTML source").input_value()
        page.get_by_role("button", name="Sending settings").click()
        page.get_by_role("heading", name="Sending Info").wait_for(timeout=10_000)
        assert page.get_by_role("heading", name="From display name + address", exact=True).is_visible()
        page.get_by_role("button", name="Done").click()
        page.get_by_role("heading", name="Sending info", exact=True).wait_for(timeout=10_000)

        page.goto(f"{BASE_URL}/engagement/campaigns/cmp_iam?step=compose", wait_until="networkidle")
        page.get_by_role("heading", name="Message Composer").wait_for(timeout=10_000)
        assert page.get_by_label("Send To").input_value() == "Both Mobile Apps & Web Browsers"
        assert page.get_by_role("heading", name="Page Preview").is_visible()
        page.screenshot(path=str(ARTIFACTS / "in-app-compose.png"), full_page=True)
        page.get_by_role("button", name="Edit Message").click()
        page.get_by_role("tab", name="Compose").wait_for(timeout=10_000)
        assert page.get_by_text("Pages (1)").first.is_visible()
        page.get_by_role("button", name="Add Page").click()
        page.get_by_role("dialog", name="Select a template").get_by_role("button", name="Build from scratch").click()
        expect(page.get_by_role("heading",name="Pages (2)",exact=True)).to_be_visible()
        pages=page.get_by_test_id("iam-page-row")
        handles=pages.get_by_role("button",name=re.compile("^Drag "))
        original_order=handles.evaluate_all("(buttons) => buttons.map(button => button.getAttribute('aria-label'))")
        handles.first.drag_to(pages.nth(1))
        expect(handles.first).to_have_attribute("aria-label",original_order[1])
        expect(handles.nth(1)).to_have_attribute("aria-label",original_order[0])
        page.get_by_title("Undo").click()
        expect(handles.first).to_have_attribute("aria-label",original_order[0])
        page.get_by_role("tab", name="Settings",exact=True).click()
        page.get_by_role("button",name="Accessibility",exact=True).click()
        expect(page.get_by_role("heading", name="Accessibility",exact=True)).to_be_visible()
        page.get_by_label("Accessibility language").select_option(label="Japanese")
        page.get_by_role("button", name="Add language with Liquid").click()
        assert page.get_by_label("Accessibility language").is_disabled()
        page.get_by_role("button", name="Add Liquid personalization").click()
        personalization = page.get_by_role("dialog", name="Add Personalization")
        personalization.get_by_label("Personalization type").select_option(label="Default Attributes")
        personalization.get_by_label("Liquid attribute").select_option(label="Language")
        personalization.get_by_label("Liquid default value").fill("en")
        page.screenshot(path=str(ARTIFACTS / "in-app-liquid-personalization.png"))
        personalization.get_by_role("button", name="Insert Liquid Snippet").click()
        assert page.get_by_label("Liquid language expression").input_value() == "{{${language} | default: 'en'}}"
        page.screenshot(path=str(ARTIFACTS / "in-app-liquid-settings.png"))
        expect(page.get_by_text("Resolved using the selected user in Preview & Test",exact=True)).to_be_visible()
        page.get_by_role("tab", name="Preview & Test").click()
        page.get_by_label("Preview message as user",exact=True).select_option("custom")
        page.get_by_role("textbox",name="Language",exact=True).fill("en")
        expect(page.locator("article[lang='en']").first).to_be_visible()
        page.get_by_label("Test recipients",exact=True).fill("user_1")
        with page.expect_response(lambda r:r.url.endswith("/api/iam/test") and r.request.method=="POST") as sent:
            page.get_by_role("button", name="Send Test",exact=True).click()
        assert sent.value.ok,sent.value.text()
        assert sent.value.json()["capability"]["delivered"] is False
        expect(page.get_by_role("status").filter(has_text="Test prepared locally")).to_be_visible()
        page.screenshot(path=str(ARTIFACTS / "in-app-preview-test.png"))
        page.get_by_role("button", name="Done").click()
        page.get_by_role("heading", name="Page Preview").wait_for(timeout=10_000)
        expect(page.locator("article[lang='ja']").last).to_be_visible()
        page.get_by_role("button", name="Switch/convert to custom code").click()
        assert page.get_by_role("dialog", name="Switch to custom code?").is_visible()
        page.get_by_role("dialog", name="Switch to custom code?").get_by_role("button", name="Cancel").click()

        page.goto(f"{BASE_URL}/settings/message-activity-log", wait_until="networkidle")
        assert page.get_by_role("heading", name="Message Activity Log").is_visible()
        assert page.locator("tbody").get_by_text("delivered", exact=True).first.is_visible()

        report = page.request.get(f"{BASE_URL}/api/reports/overview?days=30").json()
        assert report["delivered"] > 0

        groups = page.request.get(f"{BASE_URL}/api/subscription-groups").json()["data"]
        promotions = next(group for group in groups if group["id"] == "sg_promotions")
        baseline = page.request.get(f"{BASE_URL}/api/audience/estimate?audience=All+Users&eligibility=subscribed&subscriptionGroupId={promotions['id']}").json()["reachable"]
        changed = page.request.patch(f"{BASE_URL}/api/subscription-groups/{promotions['id']}/members", data={"userId": "user_1", "state": "unsubscribed"})
        assert changed.ok
        after_unsubscribe = page.request.get(f"{BASE_URL}/api/audience/estimate?audience=All+Users&eligibility=subscribed&subscriptionGroupId={promotions['id']}").json()["reachable"]
        assert after_unsubscribe == baseline - 1
        restored = page.request.patch(f"{BASE_URL}/api/subscription-groups/{promotions['id']}/members", data={"userId": "user_1", "state": "subscribed"})
        assert restored.ok

        page.goto(f"{BASE_URL}/users/subscription_groups/6aa75e37db69160082adb7ae?locale=en", wait_until="networkidle")
        expect(page.get_by_role("heading", name="Subscription groups",exact=True)).to_be_visible()
        expect(page.get_by_role("button",name="Promotions",exact=True)).to_be_visible()
        page.screenshot(path=str(ARTIFACTS / "subscription-groups.png"), full_page=True)

        page.goto(f"{BASE_URL}/users/subscription_groups/preference_centers/6aa75e37db69160082adb7ae?locale=en", wait_until="networkidle")
        expect(page.get_by_role("heading", name="Custom Email Preference Centers",exact=True)).to_be_visible()
        page.screenshot(path=str(ARTIFACTS / "email-preference-centers.png"), full_page=True)
        browser.close()


if __name__ == "__main__":
    main()
