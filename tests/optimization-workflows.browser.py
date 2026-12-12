import os
from pathlib import Path
from tempfile import gettempdir
from urllib.parse import urlsplit
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

# Run with BRAZE_ASSIST_TEST_MODE=1 on an isolated development server with a scratch database.
base = os.environ.get("BRAZE_TEST_ORIGIN", "http://127.0.0.1:3249").rstrip("/")
assert urlsplit(base).hostname in {"127.0.0.1", "localhost", "::1"}, "Use an isolated local test server."
shots = Path(os.environ.get("BRAZE_TEST_SCREENSHOTS", str(Path(gettempdir()) / "braze-optimization-screens")))
shots.mkdir(exist_ok=True)

def node(id, kind, title, cfg, y):
    return dict(id=id,kind=kind,label=title,config=cfg,x=650,y=y)

with sync_playwright() as p:
    browser=p.chromium.launch(channel='chrome')
    ctx=browser.new_context(viewport={'width':1440,'height':900},accept_downloads=True)
    page=ctx.new_page()
    page.set_default_timeout(15000)
    fail=[]
    page.on('pageerror',lambda error:fail.append(str(error)))
    graph={'nodes':[node('entry','entry','Audience Entry',{},420),node('email','message','AI welcome',{'channel':'email','subject':'Existing subject','message':'<p>Original body</p>','emailEditorMode':'html','additionalChannels':[{'channel':'webhook'}]},725),node('optimizer','optimizer','Copy test',{'channel':'email','optimizerComponents':[{'id':'subject','type':'Subject','variants':[{'id':'a','value':'Hello'},{'id':'b','value':'Welcome back'}]},{'id':'cta','type':'Primary CTA','variants':[{'id':'a','value':'See more'},{'id':'b','value':'View offer'}]}]},900)],'edges':[['entry','email'],['email','optimizer']]}
    r=ctx.request.post(base+'/api/canvases',data={'name':'Round 2 QA Canvas '+uuid4().hex[:8],'graph':graph,'workspaceId':'local'})
    assert r.ok, r.text()
    canvas=r.json()
    cid=canvas['id']
    # Set graph through the existing editor endpoint if the create defaults ignore the fixture.
    state=ctx.request.get(base+'/api/canvases/'+cid+'?workspaceId=local').json()
    if not any(n['id']=='email' for n in state.get('graph',{}).get('nodes',[])):
        r=ctx.request.put(base+'/api/canvases/'+cid+'/graph?workspaceId=local',data={'graph':graph,'updatedAt':state['updatedAt']})
        assert r.ok,r.text()
    url='/engagement/canvas/'+cid+'?workspaceId=local&locale=en&step=build'
    page.goto(base+url,wait_until='domcontentloaded')
    page.get_by_text('AI welcome',exact=True).click()
    page.get_by_role('button',name='Create with Operator').click()
    ai=page.get_by_role('dialog',name='Create with Operator')
    ai.get_by_label('Goal',exact=True).fill('Write a simple welcome')
    ai.get_by_role('button',name='Generate',exact=True).click()
    expect(ai.get_by_text('Simulated AI response')).to_be_visible()
    expect(ai.get_by_role('button',name='Apply to draft')).to_be_in_viewport(ratio=1)
    page.screenshot(path=str(shots/'canvas-email-1440-en.png'))
    ai.get_by_label('Apply HTML body').uncheck()
    ai.get_by_role('button',name='Apply to draft').click()
    expect(page.get_by_label('Subject',exact=True)).to_have_value('Welcome to your workspace')
    expect(page.frame_locator('iframe[title="Email message preview"]').get_by_text('Original body')).to_be_visible()
    page.get_by_role('button',name='Done',exact=True).click()
    page.get_by_text('Copy test',exact=True).click()
    page.get_by_role('tab',name='Content Optimizer settings').click()
    page.get_by_role('button',name='Generate suggestions').first.click()
    ai=page.get_by_role('dialog',name='Suggestions for Subject')
    ai.get_by_role('button',name='Generate',exact=True).click()
    expect(ai.get_by_text('Simulated AI response')).to_be_visible()
    ai.get_by_text('Start here',exact=True).click()
    ai.get_by_role('button',name='Apply selected variants').click()
    expect(page.get_by_text('6 combinations',exact=True)).to_be_visible()
    page.get_by_role('button',name='Undo applied suggestions').click()
    expect(page.get_by_text('4 combinations',exact=True)).to_be_visible()
    page.get_by_role('button',name='Done',exact=True).click()
    page.get_by_role('button',name='Test Canvas',exact=True).click()
    expect(page.get_by_role('dialog',name='Test Canvas')).to_be_visible()
    saved=ctx.request.get(base+'/api/canvases/'+cid+'?workspaceId=local').json()
    cfg=next(n['config'] for n in saved['graph']['nodes'] if n['id']=='email')
    assert cfg['subject']=='Welcome to your workspace' and cfg['message']=='<p>Original body</p>',cfg
    assert cfg['additionalChannels'][0]['channel']=='webhook',cfg
    page.reload(wait_until='domcontentloaded')
    page.get_by_text('AI welcome',exact=True).click()
    expect(page.get_by_label('Subject',exact=True)).to_have_value('Welcome to your workspace')
    page.get_by_role('button',name='Preview',exact=True).click()
    page.get_by_role('button',name='Share preview',exact=True).click()
    page.get_by_role('button',name='Create and copy link',exact=True).click()
    link=page.get_by_role('link',name='Open shared preview')
    expect(link).to_be_visible()
    snap=ctx.request.get(link.get_attribute('href'))
    assert snap.ok and 'Original body' in snap.text(),snap.text()
    print('Saved Canvas reopened and email preview link served its snapshot.')
    page.get_by_role('button',name='Done',exact=True).click()
    with page.expect_response(lambda response: '/api/audience/segment-extensions?' in response.url and response.ok):
        page.goto(base+'/engagement/segment_cohorts/segment_cohorts/local?locale=en',wait_until='domcontentloaded')
    page.get_by_role('button',name='Create extension',exact=True).click()
    expect(page.get_by_role('button',name='SQL incremental refresh',exact=True)).to_be_visible()
    page.get_by_role('button',name='Behavior filters',exact=True).click()
    expect(page.get_by_role('heading',name='New extension',exact=True)).to_be_visible()
    agent_name='Browser QA agent '+uuid4().hex[:8]
    agent=ctx.request.post(base+'/api/resources/canvas-step-agents?workspaceId=local',
        data={'name':agent_name,'status':'Active','data':{'objective':'Guide a user','instructions':'Say hello.'}})
    assert agent.ok,agent.text()
    page.goto(base+'/canvas-step-agents?workspaceId=local&locale=en',wait_until='domcontentloaded')
    page.get_by_role('row').filter(has_text=agent_name).get_by_role('button',name='Test and history').click()
    page.get_by_role('button',name='Run test',exact=True).click()
    expect(page.get_by_role('heading',name='Completed',exact=False)).to_be_visible()
    page.get_by_role('tab',name='Version history',exact=True).click()
    expect(page.get_by_text('Select a saved version',exact=False)).to_be_visible()
    page.get_by_role('button',name='Close dialog',exact=True).click()
    print('Segment Extension entry menu and Agent sample test verified.')
    page.goto(base+'/analytics/report-builder?workspaceId=local&locale=en',wait_until='domcontentloaded')
    page.get_by_label('Source mode').select_option('automatic')
    page.get_by_role('button',name='Run report').click()
    expect(page.get_by_role('heading',name='Report results')).to_be_visible()
    expect(page.get_by_role('link',name='Download CSV')).to_be_visible()
    page.screenshot(path=str(shots/'report-builder-1440-en.png'))
    print('AI email subject only, independent Webhook, optimizer six-to-four, and report generation verified')
    for width,height,locale in [(1440,900,'zh'),(1024,768,'en'),(768,1024,'zh')]:
        page.set_viewport_size({'width':width,'height':height})
        page.goto(base+'/analytics/report-builder?workspaceId=local&locale='+locale,wait_until='domcontentloaded')
        expect(page.get_by_label('Source mode')).to_be_visible()
        dimensions=page.evaluate('({inner:innerWidth,scroll:document.documentElement.scrollWidth})')
        assert dimensions['scroll']<=dimensions['inner']+1, dimensions
        page.screenshot(path=str(shots/f'report-builder-{width}-{locale}.png'))
    print('Report Builder viewport checks passed')
    assert not fail,fail
    browser.close()
