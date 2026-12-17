"""Run against an isolated Next server, once per Canvas storage mode."""
import os
import re
import uuid
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ["BASE_URL"]
assert re.fullmatch(r"http://(?:127\.0\.0\.1|localhost):\d+", base)
browser_drafts = os.environ.get("EXPECT_BROWSER_DRAFTS") == "1"
workspace = "local"
name = "Draft " + uuid.uuid4().hex[:10]
expect.set_options(timeout=20000)

with sync_playwright() as pw:
    browser = pw.chromium.launch(headless=True, executable_path=os.getenv("PLAYWRIGHT_CHROMIUM_EXECUTABLE"))
    page = browser.new_page(base_url=base, viewport={"width": 1440, "height": 900})
    page.set_default_timeout(45000)
    approvals = []
    page.on("request", lambda req: approvals.append(req.url) if "/api/message-approvals?" in req.url else None)
    page.goto("/engagement/canvas?locale=en&workspace=" + workspace)
    page.get_by_role("button", name="Create Canvas", exact=True).click()

    # Reproduce a serverless list read that missed the just-created draft.
    collection = re.compile(r"/api/canvases(?:\?.*)?$")
    page.route(collection, lambda route: route.fulfill(json={"data": []})
               if route.request.method == "GET" else route.continue_())
    page.get_by_role("button", name="Start a New Canvas").click()
    page.wait_for_url("**/engagement/canvas/*?**")
    path = urlparse(page.url).path
    draft_id = path.split("/")[-1]
    field = page.get_by_label("Canvas Name", exact=True)
    expect(field).to_be_visible()
    field.fill(name)
    save = page.get_by_role("button", name="Save", exact=True)
    save.click()
    expect(save).to_be_disabled()
    expect(page.get_by_text("Edit " + name, exact=True)).to_be_visible()
    page.reload()
    expect(field).to_have_value(name)
    print("Created, edited and refreshed with a stale list")

    # Once loaded, switching to Build must not fetch a second copy of the graph.
    detail = re.compile(r"/api/canvases/" + re.escape(draft_id) + r"(?:\?.*)?$")
    hits = []
    def unavailable(route):
        hits.append(route.request.url)
        route.fulfill(status=503, body="Unavailable")

    page.route(detail, unavailable)
    page.get_by_role("button", name=re.compile("Build Canvas")).first.click()
    expect(page.get_by_role("region", name="Canvas flow builder")).to_be_visible()
    expect(page.get_by_role("button", name="Add Variant")).to_be_enabled()
    assert not hits, hits
    page.get_by_role("button", name="Add Variant").click()
    expect(page.get_by_label("Canvas variant", exact=True).locator("option")).to_have_count(2)
    page.get_by_role("button", name="Save and continue").click()
    expect(page.get_by_role("heading", name="Review Canvas Summary")).to_be_visible()
    assert not hits, hits
    if browser_drafts:
        expect(page.get_by_role("button", name="Launch Canvas")).to_be_disabled()
        assert not approvals, approvals
    page.goto(path + "?locale=en&workspaceId=local&step=basics")
    if browser_drafts:
        expect(field).to_have_value(name)
        assert not hits, hits
    else:
        expect(page.get_by_text(re.compile("Could not load Canvas"))).to_be_visible()
        expect(page.get_by_text("Canvas not found.", exact=False)).to_have_count(0)
    page.unroute(detail)
    if not browser_drafts:
        page.get_by_role("button", name="Retry", exact=True).click()
        expect(field).to_have_value(name)
    page.unroute(collection)
    page.goto(path + "?locale=en&workspace=other")
    expect(page.get_by_text("Canvas not found in this workspace.", exact=False)).to_be_visible()
    expect(field).to_have_count(0)
    page.get_by_role("button", name="Back to all Canvases").click()
    expect(page.get_by_role("button", name="Create Canvas", exact=True)).to_be_visible()
    assert "workspace=other" in page.url
    page.goto("/engagement/canvas?locale=en&workspace=local")
    page.get_by_role("button", name=name, exact=True).click()
    expect(field).to_have_value(name)
    page.get_by_role("button", name=re.compile("Build Canvas")).first.click()
    expect(page.get_by_label("Canvas variant", exact=True).locator("option")).to_have_count(2)
    print("Verified Build, load failure handling, workspace isolation and reopen")
    if browser_drafts:
        # A workspace template already loaded in the browser must work even
        # if the next function invocation has no previous SQLite state.
        row = {
            "id": "template-check", "name": "Reusable", "description": "Template",
            "status": "Active", "updatedAt": "2026-01-01T00:00:00Z",
            "data": {"workspaceId": workspace, "graph": {
                "nodes": [{"kind": "entry", "id": "entry", "label": "Start", "x": 0, "y": 0}],
                "edges": [],
            }},
        }
        page.route("**/api/resources/canvas-templates?*", lambda route: route.fulfill(json={"data": [row]}))
        page.goto("/canvas-templates?workspace=local&locale=en")
        page.get_by_role("button", name="Use template", exact=True).click()
        expect(field).to_have_value("Reusable Canvas")
        page.reload()
        expect(field).to_have_value("Reusable Canvas")
        print("Verified template creation and refresh")
    page.close()
    browser.close()
