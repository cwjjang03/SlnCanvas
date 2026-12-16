from pathlib import Path
import os,sys,time,subprocess,urllib.request,socket,shutil,json,contextlib
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
qa=root/'qa'
tmp=qa/'tmp'
tmp.mkdir(exist_ok=True)
@contextlib.contextmanager
def app(solution=None,exe=None):
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0))
        port=sock.getsockname()[1]
    args=[str(exe or root/'target/release/SlnCanvas.exe')]
    if solution: args.append(str(solution))
    env=dict(os.environ,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=f'--remote-debugging-port={port} --remote-debugging-address=127.0.0.1',WEBVIEW2_USER_DATA_FOLDER=str(tmp/'wv'))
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
