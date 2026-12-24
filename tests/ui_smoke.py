"""Test built SPA under CSP with isolated in-browser API stubs only."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import mimetypes, os
from urllib.parse import urlsplit, parse_qs
dist=Path(__file__).resolve().parents[1]/'dist'
policy=next(x.split(': ',1)[1] for x in (dist/'_headers').read_text().splitlines() if 'Content-Security-Policy:' in x)
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('OBM_CHROMIUM') or None,args=['--no-sandbox','--disable-dev-shm-usage'])
    page=browser.new_page(viewport={'width':1440,'height':900})
    errors=[]; writes=[]
    api_keys=[]
    fixture_key="obm_"+"a"*64
    self_key="obm_"+"b"*64
    page.on('pageerror', lambda e: errors.append(str(e)))
    def route(r):
        parsed=urlsplit(r.request.url); path=parsed.path; query=parse_qs(parsed.query)
        if parsed.hostname!='obm.test':
            r.abort();return
        if path=='/api/keys/issue':
            assert r.request.method=='POST'
            assert 'x-obm-staff-token' not in r.request.headers
            assert r.request.post_data_json=={'token':'local-preview'}
            writes.append(path)
            r.fulfill(status=201,json={'api_key':self_key,'expires_at':'2027-03-24T10:00:00Z'});return
        if path=='/api/keys/revoke':
            assert r.request.method=='POST' and r.request.headers.get('x-obm-api-key')==self_key
            assert r.request.post_data_json=={}
            writes.append(path)
            r.fulfill(json={'ok':True});return
        if path=='/api/admin/api-keys':
            if r.request.headers.get('x-obm-staff-token')!='fixture-only':
                r.fulfill(status=403,json={'error':'Forbidden'});return
            if r.request.method=='POST':
                body=r.request.post_data_json
                writes.append(path)
                if body['action']=='issue':
                    api_keys.append({'id':'fixture-key','label':body['label'],'created_at':'2026-12-24','revoked_at':None})
                    r.fulfill(status=201,json={'api_key':fixture_key,'id':'fixture-key'});return
                assert body['action']=='revoke' and body['id']=='fixture-key'
                api_keys[0]['revoked_at']='2026-12-24'
                r.fulfill(json={'ok':True});return
            r.fulfill(json={'keys':api_keys,'next_cursor':None});return
        if path.startswith('/api/'):
            if r.request.method=='POST':
                writes.append(path);r.fulfill(json={'ok':True});return
            value={'visible':False} if path=='/api/stats' else {'local':True,'siteKey':'','photos':False,'selfServiceKeys':True} if path=='/api/config' else []
            if path=='/api/admin/queue':
                state=query.get('status',['pending'])[0]
                n=int(query.get('page',['1'])[0])
                row={'id':'fixture-'+str(n),'part_id':'FIXTURE','color':'Red','weight_g':1,'quantity':1,'total_g':1,'status':state,'notes':'isolated fixture'}
                value={'role':'owner','measurements':[row],'proposals':[],'reports':[],'hasNext':n==1,'reportsHasNext':False,'settings':{'unknown_limit':'50'}}
            r.fulfill(json=value)
        else:
            asset=dist/path.lstrip('/')
            if not asset.is_file():asset=dist/'index.html'
            headers={'Content-Security-Policy':policy} if asset.suffix=='.html' else {}
            r.fulfill(body=asset.read_bytes(),content_type=mimetypes.guess_type(asset)[0] or 'application/octet-stream',headers=headers)
    page.route('**/*',route)
    page.goto('http://obm.test/')
    page.get_by_role('heading',name='Every brick. Measured together.').wait_for()
    page.evaluate("window.obmNavigationMarker=1")
    page.get_by_placeholder('Search by part number or name…').fill('テスト')
    page.get_by_role('button',name='Search').click()
    page.get_by_placeholder('Search part number or name').wait_for()
    assert page.get_by_placeholder('Search part number or name').input_value()=='テスト'
    page.get_by_role('link',name='Guide',exact=True).click()
    page.get_by_role('heading',name='Measurement guide').wait_for()
    page.get_by_role('link',name='Database',exact=True).click()
    assert page.get_by_placeholder('Search part number or name').input_value()==''
    assert page.evaluate('window.obmNavigationMarker')==1
    page.get_by_role('link',name='API',exact=True).click()
    page.get_by_role('heading',name='API & keys',exact=True).wait_for()
    page.get_by_role('button',name='Generate free API key',exact=True).click()
    page.get_by_text(self_key,exact=True).wait_for()
    assert page.get_by_role('button',name='Generate free API key',exact=True).count()==0
    assert page.evaluate("(key) => !Object.values(localStorage).includes(key) && !Object.values(sessionStorage).includes(key)",self_key)
    page.get_by_role('button',name='Hide key',exact=True).click()
    assert page.get_by_text(self_key,exact=True).count()==0
    page.get_by_text('Revoke your self-issued key',exact=True).click()
    page.get_by_label('API key to revoke',exact=True).fill(self_key)
    page.once('dialog',lambda dialog: dialog.accept())
    page.get_by_role('button',name='Revoke my key',exact=True).click()
    page.get_by_text('Revocation processed if the key was self-issued and active.',exact=True).wait_for()
    assert writes==['/api/keys/issue','/api/keys/revoke']
    writes.clear()
    page.get_by_label('Staff access key').fill('bad-fixture')
    page.get_by_role('button',name='Connect').click()
    page.get_by_role('alert').wait_for()
    assert not writes
    page.get_by_label('Staff access key').fill('fixture-only')
    page.get_by_role('button',name='Connect').click()
    page.get_by_label('Application label (no personal information)').fill('test application')
    page.get_by_role('button',name='Issue API key').click()
    page.get_by_text(fixture_key,exact=True).wait_for()
    assert page.get_by_role('button',name='Issue API key').is_disabled()
    assert page.evaluate("(key) => !Object.values(localStorage).includes(key) && !Object.values(sessionStorage).includes(key)",fixture_key)
    page.get_by_role('button',name='Hide key').click()
    assert page.get_by_text(fixture_key,exact=True).count()==0
    page.once('dialog',lambda dialog: dialog.dismiss())
    page.get_by_role('button',name='Revoke',exact=True).click()
    assert writes==['/api/admin/api-keys']
    page.once('dialog',lambda dialog: dialog.accept())
    page.get_by_role('button',name='Revoke',exact=True).click()
    page.get_by_text('2026-12-24 · Revoked').wait_for()
    page.get_by_role('button',name='Sign out').click()
    page.get_by_label('Staff access key').wait_for()
    assert page.get_by_text('test application',exact=True).count()==0
    writes.clear()
    page.goto('http://obm.test/admin')
    page.get_by_label('Staff access key').fill('fixture-only')
    page.get_by_role('button',name='Connect').click()
    page.get_by_role('button',name='Approve',exact=True).wait_for()
    page.once('dialog',lambda dialog: dialog.dismiss())
    page.get_by_role('button',name='Approve',exact=True).click()
    assert not writes
    page.get_by_role('button',name='Next',exact=True).click()
    page.get_by_text('Page 2 · 1 records').wait_for()
    page.get_by_role('button',name='Previous',exact=True).click()
    page.get_by_text('Page 1 · 1 records').wait_for()
    page.get_by_label('Status',exact=True).select_option('approved')
    page.get_by_role('button',name='Withdraw',exact=True).wait_for()
    page.once('dialog',lambda dialog: dialog.dismiss())
    page.get_by_role('button',name='Withdraw',exact=True).click()
    assert not writes
    page.get_by_role('link',name='Check submission',exact=True).click()
    page.get_by_label('ID',exact=True).fill('fixture-receipt')
    page.get_by_label('Private code',exact=True).fill('fixture-secret')
    page.once('dialog',lambda dialog: dialog.dismiss())
    page.get_by_role('button',name='Remove my nickname').click()
    assert not writes
    page.get_by_role('button',name='日本語').click()
    page.get_by_role('link',name='投稿',exact=True).click()
    page.get_by_role('heading',name='測定データを投稿').wait_for()
    page.get_by_label('部品番号（任意）').fill('TEST')
    page.get_by_label('測定個数').fill('4')
    page.get_by_label('合計重量 (g)').fill('12')
    assert page.locator('.calculated strong').inner_text().startswith('3')
    page.set_viewport_size({'width':390,'height':844})
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert not errors,errors
    browser.close()
print('PASS: self-service key issuance/revocation, SPA navigation, search reset, admin filters/paging, three confirmation cancellations, Japanese form, mobile overflow, CSP, no JS errors (stub API)')
