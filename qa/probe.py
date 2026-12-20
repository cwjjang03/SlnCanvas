from pathlib import Path
from urllib.parse import urlparse
import base64
import os,sys,time,subprocess,urllib.request,socket,shutil,json,contextlib
from playwright.sync_api import sync_playwright, expect
root=Path(__file__).resolve().parents[1]
qa=root/'qa'
tmp=qa/'tmp'
tmp.mkdir(exist_ok=True)

@contextlib.contextmanager
def headless(solution, bridge):
    """Use the real Rust test binary with a headless browser on hosted Windows."""
    env=dict(os.environ, SLNCANVAS_QA_SOLUTION=str(Path(solution).resolve()))
    cmd=[bridge, '--ignored', '--exact', 'playwright_bridge', '--nocapture', '--test-threads=1']
    with subprocess.Popen(cmd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          creationflags=subprocess.CREATE_NO_WINDOW) as proc:
        def request(raw):
            proc.stdin.write(raw.encode('utf-8')+b'\n')
            proc.stdin.flush()
            for line in proc.stdout:
                if b'SLN_REPLY ' in line:
                    return json.loads(line.split(b'SLN_REPLY ',1)[1])
            raise RuntimeError('Rust bridge stopped before sending a response')

        def serve(route):
            url=urlparse(route.request.url)
            if url.hostname!='slngraph.localhost':
                return route.abort()
            response=request(json.dumps(dict(id=0, cmd='asset', args=url.path)))['result']
            route.fulfill(status=response['status'],headers=response['headers'],
                          body=base64.b64decode(response['data']))

        try:
            with sync_playwright() as pw:
                browser=pw.chromium.launch(channel=os.getenv('SLNCANVAS_QA_CHANNEL'),headless=True)
                page=browser.new_page(viewport=dict(width=1500,height=930))
                page.on('pageerror',lambda e:print('error',e))
                page.set_default_timeout(12000)
                page.route('**/*',serve)
                page.expose_function('slnRequest',request)
                page.add_init_script("""
                    window.chrome = window.chrome || {};
                    window.chrome.webview = {postMessage: raw => {
                        if (JSON.parse(raw).id) window.slnRequest(raw).then(r=>window.receive(r));
                    }};
                    window.ipc = {postMessage: raw => window.chrome.webview.postMessage(raw)};
                """)
                page.goto('https://slngraph.localhost/')
                expect(page.locator('#diagnostics')).to_contain_text('✓',timeout=12000)
                print('Headless Chromium with embedded Windows assets and Rust backend')
                yield page
                browser.close()
        finally:
            proc.stdin.close()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
        if proc.returncode:
            raise RuntimeError(f'Rust bridge exited with {proc.returncode}')

@contextlib.contextmanager
def app(solution=None,exe=None):
    if not exe and solution and os.environ.get('SLNCANVAS_QA_BRIDGE'):
        with headless(solution,os.environ['SLNCANVAS_QA_BRIDGE']) as page:
            yield page
        return
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0))
        port=sock.getsockname()[1]
    args=[str(exe or root/'target/release/SlnCanvas.exe')]
    if solution: args.append(str(solution))
    env=dict(os.environ,SLNCANVAS_NO_UPDATE_CHECK='1',WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=f'--remote-debugging-port={port} --remote-debugging-address=127.0.0.1',WEBVIEW2_USER_DATA_FOLDER=str(tmp/'wv'))
    startup=subprocess.STARTUPINFO()
    startup.dwFlags|=subprocess.STARTF_USESHOWWINDOW
    startup.wShowWindow=0
    proc=subprocess.Popen(args,env=env,startupinfo=startup)
    try:
        with sync_playwright() as pw:
            url=f'http://127.0.0.1:{port}'
            for _ in range(150):
                if proc.poll()!=None:raise Exception('app exited '+str(proc.returncode))
                try:
                    if json.loads(urllib.request.urlopen(url+'/json/list',timeout=.4).read()):break
                except Exception:pass
                time.sleep(.12)
            b=pw.chromium.connect_over_cdp(url,timeout=8000)
            page=b.contexts[0].pages[0]
            page.on('console',lambda msg:print('console',msg.type,msg.text[:300]) if msg.type in ('error','warning') else None)
            page.on('pageerror',lambda e:print('error',e))
            page.set_default_timeout(7000)
            page.wait_for_timeout(900)
            print('url',page.url,'view',page.evaluate('[innerWidth,innerHeight]'))
            yield page
            page.evaluate("window.ipc.postMessage(JSON.stringify({id:0,cmd:'quit'}))")
            proc.wait(timeout=5)
    finally:
        if proc.poll() is None:
            proc.terminate()
            proc.wait(timeout=5)

if __name__=='__main__':
    with app(sys.argv[1] if len(sys.argv)>1 else None) as page:
        page.wait_for_timeout(1300)
        print(page.locator('body').inner_text()[:1500])
        print(page.evaluate("({members:document.querySelectorAll('[data-symbol]').length,types:document.querySelector('#indexCount').textContent,tooltip:document.querySelector('#toast')?.textContent})"))
        page.screenshot(path=str(qa/'probe.png'),timeout=6000)
