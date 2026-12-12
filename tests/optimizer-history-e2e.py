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
    import datetime
    import json
    import sqlite3
    now = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(minutes=1)).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    with sqlite3.connect(os.environ["BRAZE_TEST_DATABASE_PATH"]) as db:
        for i in range(101):
            run = f"test-{i}"
            props = dict(workspaceId="local", canvasId=canvas_id, nodeId="optimizer", runId=run, userId="user_1")
            selection = dict(**props, kind="optimizer-selection", enteredAt=now, version="release-1", selections={"message": f"choice-{i}"}, labels={"message": "Message"})
            db.execute("INSERT INTO resources(id,type,name,status,description,updated_at,data_json) VALUES(?,?,?,?,?,?,?)",
                       (run, "canvas-runtime-state", "optimizer-selection", "Selected", "test", now, json.dumps(selection)))
            db.execute("INSERT INTO message_events VALUES(?,?,?,?,?,?,?)", ("event-"+run,canvas_id,"push","user_1","accepted",now,json.dumps(props)))
    endpoint = "/api/reports/optimizer?workspaceId=local"
    report = api.get(endpoint)
    assert report.ok, report.text()
    assert any(r["canvasId"] == canvas_id for r in report.json()["sources"])
    config = dict(steps=[json.dumps([canvas_id,"optimizer"], separators=(",",":"))],zone="UTC",group="combinations")
    for action,size,page in [("preview",50,0),("run",100,0),("run",1,1)]:
        result = api.post(endpoint,data=dict(action=action,config=config,page=page))
        assert result.ok, result.text()
        assert result.json()["count"] == 101 and len(result.json()["rows"]) == size, result.text()[:400]
    csv = api.post(endpoint,data=dict(action="csv",config=config))
    assert len(csv.text().splitlines()) == 102
    assert api.post("/api/reports/optimizer?workspaceId=other",data=dict(action="run",config=config)).status == 403
    history = api.get("/api/audience/users/user_1?workspaceId=local&history=1")
    assert history.ok and history.json()["count"] >= 101, history.text()[:200]
    chromium = os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE")
    browser = playwright.chromium.launch(headless=True,executable_path=chromium)
    page = browser.new_page(base_url=base_url,viewport={"width":1440,"height":1000})
    page.goto("/analytics/report-builder?workspaceId=local",wait_until="domcontentloaded")
    page.get_by_role("button",name="Canvas Step with Canvas Optimizer").click(timeout=25000)
    page.get_by_role("checkbox",name="Optimizer analytics smoke / Cart content · push").check()
    page.get_by_role("button",name="Run report",exact=True).click()
    expect(page.get_by_text("Page 1 · 101 rows",exact=False)).to_be_visible()
    page.get_by_role("button",name="Next",exact=True).click()
    expect(page.get_by_text("Page 2 · 101 rows",exact=False)).to_be_visible()
    page.get_by_label("Report name",exact=True).fill("Version comparison")
    page.get_by_role("button",name="Save report",exact=True).click()
    expect(page.get_by_role("button",name="Clone",exact=True)).to_be_visible()
    page.goto("/users/user_search/user-search/local?query=user_1&tab=Messaging%20History&workspaceId=local",wait_until="domcontentloaded")
    page.get_by_text("Selected variants",exact=True).first.click(timeout=25000)
    expect(page.get_by_text("Message · choice-",exact=False).first).to_be_visible()
    page.get_by_role("button",name="Content Analytics",exact=True).first.click()
    expect(page.get_by_role("dialog",name="Content Analytics")).to_be_visible()
    browser.close()
print("PASS: 101 rows, preview, two pages, full CSV, workspace isolation, saved report, Send history and Content Analytics")
