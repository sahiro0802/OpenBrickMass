"""Render built app against empty API stubs. No measurements persist."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json,mimetypes
dist=Path(__file__).resolve().parents[1]/'dist'
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox','--disable-dev-shm-usage'])
    page=browser.new_page(viewport={'width':1440,'height':900})
    errors=[]
    page.on('pageerror', lambda e: errors.append(str(e)))
    def route(r):
        path=r.request.url.split('obm.test',1)[1].split('?',1)[0]
        if path.startswith('/api/'):
            value={'visible':False} if path=='/api/stats' else {'local':True,'siteKey':'','photos':False} if path=='/api/config' else []
            r.fulfill(json=value)
        else:
            path=dist/path.lstrip('/')
            if not path.is_file():path=dist/'index.html'
            r.fulfill(body=path.read_bytes(),content_type=mimetypes.guess_type(path)[0] or 'application/octet-stream')
    page.route('http://obm.test/**',route)
    page.goto('http://obm.test/')
    page.get_by_role('heading',name='Every brick. Measured together.').wait_for()
    page.screenshot(path='/tmp/obm-home.png')
    page.get_by_role('button',name='日本語').click()
    page.get_by_role('heading',name='すべての部品を。 みんなで測る。').wait_for()
    page.get_by_role('link',name='投稿',exact=True).click()
    page.get_by_role('heading',name='測定データを投稿').wait_for()
    page.get_by_label('部品番号（任意）').fill('TEST')
    page.get_by_label('測定個数').fill('4')
    page.get_by_label('合計重量 (g)').fill('12')
    assert page.locator('.calculated strong').inner_text().startswith('3')
    page.set_viewport_size({'width':390,'height':844})
    page.screenshot(path='/tmp/obm-mobile.png',full_page=True)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert not errors,errors
    browser.close()
print('PASS: desktop, JP toggle, submit form calculation, mobile overflow, no JS errors (stub API)')
