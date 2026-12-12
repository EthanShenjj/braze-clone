"""Verify Canvas Content Analytics on an isolated test server."""

import os

from playwright.sync_api import expect, sync_playwright

base_url = os.environ["BASE_URL"]
assert base_url.startswith(("http://127.0.0.1:", "http://localhost:"))

graph = {
    "nodes": [
        {"id": "entry", "kind": "entry", "label": "Start", "x": 110, "y": 190},
        {
            "id": "optimizer",
            "kind": "optimizer",
            "label": "Cart content",
            "x": 650,
            "y": 720,
            "config": {
                "channel": "push",
                "subject": "Cart",
                "message": "{% message_component 'Message' %}",
                "optimizationEvent": "opens",
                "optimizerComponents": [{
                    "id": "message",
                    "type": "Message",
                    "variants": [
                        {"id": "a", "value": "Original"},
                        {"id": "b", "value": "Edited"},
                    ],
                }],
            },
        },
    ],
    "edges": [["entry", "optimizer"]],
}

with sync_playwright() as playwright:
    api = playwright.request.new_context(base_url=base_url)
    created = api.post("/api/canvases", data={"name": "Optimizer analytics smoke", "workspaceId": "local"})
    assert created.ok, created.text()
    canvas = created.json()
    canvas_id = canvas["id"]
    saved = api.put(f"/api/canvases/{canvas_id}/graph?workspaceId=local", data={
        "graph": graph,
        "updatedAt": canvas["updatedAt"],
    })
    assert saved.ok, saved.text()
    path = f"/api/canvases/{canvas_id}/steps/optimizer/content-analytics"
    assert api.get(path + "?workspaceId=foreign").status == 404
    assert api.get(path + "?workspaceId=local&from=2026-02-30").status == 400
    report = api.get(path + "?workspaceId=local")
    assert report.ok, report.text()
    assert report.json()["totals"]["sends"] == 0

    chromium = os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE")
    browser = playwright.chromium.launch(headless=True, executable_path=chromium)
    page = browser.new_page(base_url=base_url, viewport={"width": 1440, "height": 1000})
    page.goto(f"/engagement/canvas/{canvas_id}?step=build&workspaceId=local", wait_until="domcontentloaded")
    page.get_by_role("button", name="Step actions for Cart content").click(timeout=25000)
    page.get_by_role("button", name="Content Analytics", exact=True).click()
    dialog = page.get_by_role("dialog", name="Content Analytics")
    expect(dialog.get_by_role("heading", name="Performance by component")).to_be_visible(timeout=10000)
    expect(dialog.get_by_role("heading", name="Performance by combination")).to_be_visible()
    expect(dialog.get_by_text("No sends in this date range.")).to_be_visible()
    dialog.get_by_role("button", name="Close", exact=True).click()
    expect(dialog).to_have_count(0)
    browser.close()

print("PASS: optimizer analytics menu, dialog, empty state, close action, date validation, and workspace isolation")
