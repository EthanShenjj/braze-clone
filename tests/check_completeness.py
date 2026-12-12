"""One-off check for the completeness fixes: push test preview, IAM test entry, GCG cancel, custom events refresh."""
import os
from playwright.sync_api import expect, sync_playwright

BASE_URL = os.environ.get("BASE_URL", "http://127.0.0.1:3100")

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True)
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    page.set_default_timeout(8000)

    # 1. Push campaign: Preview and test modal now renders a push preview.
    page.goto(f"{BASE_URL}/engagement/campaigns/cmp_push_primer?locale=en&step=compose", wait_until="networkidle")
    page.get_by_role("button", name="Test",exact=True).click()
    page.get_by_role("button", name="Preview and test",exact=True).click()
    modal = page.locator("section[class*=testModal]").first
    modal.wait_for(timeout=15000)
    body = modal.inner_text()
    assert "Preview as" in body and "Send test" in body, body
    assert "New offers are ready" in body, f"push notification preview missing: {body}"
    page.locator("section[class*=testModal] button[aria-label=Close]").click()
    print("push test preview: OK")

    # 2. IAM campaign: Preview and test entry exists on the compose page.
    page.goto(f"{BASE_URL}/engagement/campaigns/cmp_iam?locale=en&step=compose", wait_until="networkidle")
    page.get_by_role("button",name="Edit Message").click()
    page.get_by_role("tab",name="Preview & Test",exact=True).click()
    expect(page.get_by_label("Test recipients",exact=True)).to_be_visible()
    print("IAM test entry + preview: OK")

    # 3. Global Control Group: Cancel reverts edits.
    page.goto(f"{BASE_URL}/engagement/global_message_settings/global-control-settings/6aa75e37db69160082adb7ae?locale=en", wait_until="networkidle")
    percent = page.get_by_label("Global Control Group percentage")
    expect(percent).to_be_enabled()
    original=percent.input_value()
    percent.fill("9")
    page.get_by_role("button", name="Cancel",exact=True).click()
    expect(percent).to_have_value(original)
    print("GCG cancel revert: OK")

    # 4. Recording a custom event refreshes the event summary.
    page.goto(f"{BASE_URL}/custom-events?locale=en", wait_until="networkidle")
    page.get_by_role("button",name="Record event",exact=True).click()
    form=page.locator("form").filter(has=page.get_by_label("Event name",exact=True))
    form.get_by_label("External user ID",exact=True).fill("user_1")
    form.get_by_label("Event name",exact=True).fill("completeness_recorded")
    form.get_by_role("button",name="Record event",exact=True).click()
    expect(page.get_by_role("row").filter(has_text="completeness_recorded")).to_be_visible()
    print("custom events refresh: OK")

    # 5. Import Users actually writes users.
    page.goto(f"{BASE_URL}/audience/import-users?locale=en", wait_until="networkidle")
    page.get_by_role("button",name="Import",exact=True).click()
    page.get_by_role("menuitem",name="User attributes").click()
    dialog=page.get_by_role("dialog")
    dialog.locator('input[type=file]').set_input_files({
        "name":"completeness.csv","mimeType":"text/csv",
        "buffer":b"external_id,email\ncompleteness_user,completeness@example.test\n"
    })
    expect(dialog.get_by_role("heading",name="Review import",exact=True)).to_be_visible()
    with page.expect_response(lambda r:"/api/audience/imports" in r.url and r.request.method=="POST") as result:
        dialog.get_by_role("button",name="Import",exact=True).click()
    assert result.value.ok,result.value.text()
    users=page.request.get(f"{BASE_URL}/api/users?q=completeness_user").json()["data"]
    assert any(user["id"]=="completeness_user" for user in users)
    print("import users -> searchable: OK")

    browser.close()
print("completeness checks passed")
