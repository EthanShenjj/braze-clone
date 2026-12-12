"""SMS composer regression; run through the webapp-testing with_server helper."""

import os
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
        page.goto(
            f"{BASE_URL}/engagement/campaigns/cmp_sms_early_access?step=compose",
            wait_until="networkidle",
        )

        composer = page.get_by_label("SMS/MMS/RCS Composer")
        composer.get_by_role("heading", name="SMS/MMS/RCS Composer").wait_for()
        assert composer.get_by_text("Early Access", exact=True).is_visible()
        assert composer.get_by_role("combobox", name="Subscription Group", exact=True).input_value() == "SMS alerts"

        message = composer.get_by_label("Message")
        original = message.input_value()
        composer.get_by_role("button", name="Add Liquid").click()
        dialog=page.get_by_role("dialog",name="Add Personalization",exact=True)
        dialog.get_by_role("combobox",name="Attribute",exact=True).fill("city")
        dialog.get_by_role("option",name="city",exact=True).click()
        expect(dialog.get_by_label("Liquid Snippet",exact=True)).to_have_value("{{${city}}}")
        dialog.get_by_role("button",name="Insert",exact=True).click()
        assert "{{${city}}}" in message.input_value() and original in message.input_value()

        composer.get_by_role("button", name="Add variant").click()
        assert composer.get_by_role("tab", name="Variant 2", exact=True).is_visible()
        message.fill("Second variant")

        composer.get_by_role("tab", name="Contact Card Generator", exact=True).click()
        expect(composer.get_by_text("Creating and sending a Contact Card requires MMS")).to_be_visible()
        composer.get_by_role("tab", name="Test", exact=True).click()
        composer.get_by_role("textbox", name="Add individual users", exact=True).fill("+12025550184")
        with page.expect_response(lambda r: r.url.endswith("/api/sms/test") and r.request.method=="POST") as result:
            composer.get_by_role("button", name="Send Test", exact=True).click()
        assert result.value.ok,result.value.text()
        test=result.value.json()["tests"][0]
        assert not test["delivery"]["delivered"] and "Second variant" in test["message"],test

        page.screenshot(path=str(ARTIFACTS / "sms-compose.png"), full_page=True)
        browser.close()


if __name__ == "__main__":
    main()
