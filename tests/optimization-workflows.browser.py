import os
import re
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
    canvas_url='/engagement/canvas/'+cid+'?workspaceId=local&locale=en'
    page.goto(base+canvas_url+'&step=sendSettings',wait_until='domcontentloaded')
    subscription=page.get_by_role('combobox',name='Send to these users:')
    subscription.press('ArrowDown')
    expect(page.get_by_role('listbox',name='Send to these users: options').get_by_role('option')).to_have_count(3)
    subscription.press('End')
    subscription.press('Tab')
    expect(subscription).to_have_value('users who are subscribed or opted in')
    subscription.press('ArrowDown')
    subscription.press('End')
    subscription.press('Enter')
    expect(subscription).to_have_value('all users, including unsubscribed users')
    subscription.press('ArrowDown')
    subscription.press('Home')
    subscription.press('Escape')
    expect(subscription).to_have_value('all users, including unsubscribed users')
    # Restore the original setting before leaving the browser draft.
    subscription.press('ArrowDown')
    subscription.press('Home')
    subscription.press('Enter')
    app_prefix='QA '+uuid4().hex[:8]+' '
    for platform in ['iOS','Android','Web']:
        app=ctx.request.post(base+'/api/resources/app-settings?workspaceId=local',
            data={'name':app_prefix+platform,'status':'Active','data':{'platform':platform,'packageId':'test.qa.'+platform}})
        assert app.ok,app.text()
    page.goto(base+canvas_url+'&step=basics',wait_until='domcontentloaded')
    page.get_by_role('button',name='Add Conversion Event').click()
    page.get_by_role('combobox',name='Apps and websites targeted').click()
    page.get_by_role('option',name='Users from specific apps').click()
    page.get_by_role('combobox',name='Specific Apps').click()
    for platform in ['iOS','Android','Web']:
        expect(page.get_by_role('group',name=platform,exact=True).get_by_role('option',name=app_prefix+platform,exact=False)).to_be_visible()
    page.get_by_role('combobox',name='Specific Apps').press('Escape')
    page.get_by_role('button',name='Remove Conversion Event').click()
    print('Canvas keyboard selection and grouped app targets verified.')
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
    choose=page.get_by_role('dialog',name='Choose a Segment Extension type')
    expect(choose.get_by_role('radio',name='SQL incremental refresh',exact=False)).to_be_visible()
    choose.get_by_role('radio',name='Behavior filters',exact=False).check()
    choose.get_by_role('button',name='Continue').click()
    extension=page.get_by_role('dialog',name='New extension')
    expect(extension).to_be_visible()
    extension.get_by_role('combobox',name='Event name').fill('qa_first_order')
    extension.get_by_role('option',name='Use “qa_first_order”').click()
    expect(extension.get_by_role('combobox',name='Event property')).to_be_enabled()
    extension.get_by_role('combobox',name='Event property').fill('source')
    extension.get_by_role('option',name='Use “source”').click()
    expect(extension.get_by_label('Property equals')).to_be_enabled()
    page.once('dialog', lambda dialog: dialog.accept())
    extension.get_by_role('button',name='Close editor').click()
    expect(extension).to_have_count(0)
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
    expect(page.get_by_role('combobox',name='Filter by tag')).to_be_visible()
    page.get_by_label('Source mode').select_option('automatic')
    channels=page.get_by_role('combobox',name='Channels',exact=True)
    channels.click()
    expect(page.get_by_role('option',name='Banner',exact=True)).to_have_count(0)
    expect(page.get_by_role('option',name='LINE',exact=True)).to_have_count(0)
    expect(page.get_by_role('option',name='Email',exact=True)).to_be_visible()
    channels.press('Escape')
    page.get_by_label('Message type').select_option('canvas')
    page.get_by_role('button',name='Customize metrics').click()
    metrics=page.get_by_role('dialog',name='Customize metrics')
    expect(metrics.get_by_role('group',name='Engagement')).to_be_visible()
    metrics.get_by_role('button',name='Close dialog').click()
    page.get_by_role('button',name='Run report').click()
    expect(page.get_by_role('heading',name='Report results')).to_be_visible()
    expect(page.get_by_role('link',name='Download CSV')).to_be_visible()
    page.get_by_label('Canvas View').select_option('step')
    expect(page.get_by_role('link',name='Download CSV')).to_have_attribute('href',re.compile(r'.+\?view=step$'))
    page.screenshot(path=str(shots/'report-builder-1440-en.png'))
    print('AI email subject only, independent Webhook, optimizer six-to-four, and report generation verified')
    for width,height,locale in [(1440,900,'zh-CN'),(1024,768,'en'),(768,1024,'zh-CN')]:
        page.set_viewport_size({'width':width,'height':height})
        page.goto(base+'/analytics/report-builder?workspaceId=local&locale='+locale,wait_until='domcontentloaded')
        expect(page.locator('html')).to_have_attribute('lang',locale)
        expect(page.get_by_label('来源模式' if locale=='zh-CN' else 'Source mode')).to_be_visible()
        dimensions=page.evaluate('({inner:innerWidth,scroll:document.documentElement.scrollWidth})')
        assert dimensions['scroll']<=dimensions['inner']+1, dimensions
        page.screenshot(path=str(shots/f'report-builder-{width}-{locale}.png'))
    print('Report Builder viewport checks passed')
    page.set_viewport_size({'width':1440,'height':900})
    access_route='**/api/workspace-feature-access?*'
    extension_route=re.compile(r'.+/api/data-platform/extension(?:\?|$)')
    page.route(access_route,lambda route:route.fulfill(json={'scopes':['data.read','data.write']}))
    def warehouse(route):
        if route.request.method=='POST':
            config=route.request.post_data_json
            assert config['action']=='preview' and config['config']['mode']=='incremental',config
            route.fulfill(json={'membership':{'current':3,'added':2,'removed':1,'projected':4,'rows':3,'more':False}})
        else:
            route.fulfill(json={'data':[],'history':[],'configured':True,'canWrite':True,'canUsePii':False,
                'catalogs':[],'canvases':[],'batches':{}})
    page.route(extension_route,warehouse)
    with page.expect_response(lambda response: '/api/data-platform/extension?' in response.url and response.ok):
        page.goto(base+'/engagement/segment_cohorts/segment_cohorts/local?locale=en',wait_until='domcontentloaded')
    page.get_by_role('button',name='Create extension',exact=True).click()
    choose=page.get_by_role('dialog',name='Choose a Segment Extension type')
    choose.get_by_role('radio',name='SQL incremental refresh',exact=False).check()
    choose.get_by_role('button',name='Continue').click()
    sql=page.get_by_role('dialog',name='New SQL incremental refresh extension')
    expect(sql.get_by_label('Refresh mode')).to_have_value('incremental')
    sql.get_by_label('SQL',exact=True).fill('SELECT user_id, action FROM membership_changes')
    sql.get_by_role('button',name='Preview membership').click()
    expect(sql.get_by_text('Estimated 4 members',exact=False)).to_be_visible()
    sql.get_by_role('button',name='Close dialog').click()
    page.unroute(access_route)
    page.unroute(extension_route)
    print('SQL extension mode and membership preview verified with a mock warehouse result.')
    hook=ctx.request.post(base+'/api/canvases',
        data={'name':'QA credentials '+uuid4().hex[:8],'workspaceId':'local'})
    assert hook.ok,hook.text()
    hook_id=hook.json()['id']
    hook_state=ctx.request.get(base+'/api/canvases/'+hook_id+'?workspaceId=local').json()
    webhook_graph={'nodes':[node('entry','entry','Audience Entry',{},420),
        node('hook','message','QA Webhook',{'channel':'webhook','channelValues':{'url':'https://api.example.test/events'}},725)],
        'edges':[['entry','hook']]}
    saved_hook=ctx.request.put(base+'/api/canvases/'+hook_id+'/graph?workspaceId=local',
        data={'graph':webhook_graph,'updatedAt':hook_state['updatedAt']})
    assert saved_hook.ok,saved_hook.text()
    page.route('**/api/webhooks/access?*',lambda route:route.fulfill(
        json={'configured':True,'manage':True,'permissions':['edit_canvases']}))
    matching={'id':'qa-api','name':'QA API credential','status':'Active','data':{'allowedHost':'api.example.test'}}
    unrelated={'id':'qa-other','name':'QA other host','status':'Active','data':{'allowedHost':'other.example.test'}}
    def credentials(route):
        payload={**matching,'id':'qa-new','name':'QA added credential'} if route.request.method=='POST' else {'data':[matching,unrelated]}
        route.fulfill(json=payload)
    page.route('**/api/resources/webhook-credentials?*',credentials)
    page.goto(base+'/engagement/canvas/'+hook_id+'?workspaceId=local&locale=en&step=build',wait_until='domcontentloaded')
    page.get_by_text('QA Webhook',exact=True).click()
    picker=page.get_by_role('combobox',name='Credential',exact=True)
    picker.click()
    expect(page.get_by_role('option',name='QA API credential')).to_be_visible()
    expect(page.get_by_role('option',name='QA other host')).to_have_count(0)
    picker.fill('added')
    page.get_by_role('option',name='Add credential').click()
    create=page.get_by_role('dialog',name='Add webhook credential')
    create.get_by_label('Name',exact=True).fill('QA added credential')
    page.once('dialog',lambda dialog:dialog.dismiss())
    page.keyboard.press('Escape')
    expect(create.get_by_label('Name',exact=True)).to_have_value('QA added credential')
    page.once('dialog',lambda dialog:dialog.accept())
    page.keyboard.press('Escape')
    expect(create).to_have_count(0)
    expect(picker).to_be_focused()
    picker.click()
    page.get_by_role('option',name='Add credential').click()
    create.get_by_label('Name',exact=True).fill('QA added credential')
    create.get_by_label('Secret environment variable').fill('BRAZE_WEBHOOK_SECRET_QA')
    create.get_by_role('button',name='Add credential',exact=True).click()
    expect(picker).to_have_value('QA added credential')
    print('Webhook search, hostname filtering, and auto-selection verified with mock credentials.')
    assert not fail,fail
    browser.close()
