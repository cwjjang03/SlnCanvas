"""Check the single-file MCP mode and update UI without downloading or replacing binaries."""
from probe import app, root, tmp
from playwright.sync_api import expect
import json, os, shutil, subprocess, sys, tempfile
from pathlib import Path

exe = Path(sys.argv[1]) if len(sys.argv) > 1 else root/'out/SlnCanvas.exe'
with tempfile.TemporaryDirectory(dir=tmp) as d:
    standalone = Path(d)/'SlnCanvas.exe'
    shutil.copy2(exe, standalone)
    request = json.dumps(dict(jsonrpc='2.0',id=1,method='tools/list'))+'\n'
    result = subprocess.run([standalone,'--mcp'],input=request,text=True,encoding='utf-8',
                            capture_output=True,check=True,timeout=12,creationflags=subprocess.CREATE_NO_WINDOW)
    assert len(json.loads(result.stdout)['result']['tools']) == 2
    shutil.copytree(root/'samples/Cpp',Path(d)/'Cpp')
    with app(Path(d)/'Cpp/Counter.slnx', None if os.getenv('SLNCANVAS_QA_BRIDGE') else standalone) as p:
        q = p.locator
        p.evaluate("""() => {
          const post=window.chrome.webview.postMessage.bind(window.chrome.webview)
          window.updateCalls=[]
          window.chrome.webview.postMessage=(raw)=>{
            const {id,cmd}=JSON.parse(raw)
            if (!['checkUpdate','downloadUpdate','applyUpdate'].includes(cmd)) return post(raw)
            window.updateCalls.push(cmd)
            if (cmd==='checkUpdate') window.receive({id,result:{version:'1.2.3.4',size:20971520,sha256:'b'.repeat(64)}})
            if (cmd==='downloadUpdate') window.receive({id,result:null})
            if (cmd==='applyUpdate') window.receive({id,error:'Test install blocked'})
          }
        }""")
        q('.cm-content').click()
        p.keyboard.press('Control+Home')
        p.keyboard.insert_text('// update-test\n')
        q('#tools').click()
        q('[data-page=updates]').click()
        first = q('#autoCheck').is_checked()
        q('#autoCheck').click()
        assert q('#autoCheck').is_checked()!=first
        q('#autoCheck').click()
        q('#updates summary').click()
        expect(q('#updates pre')).to_contain_text('MIT License')
        q('#checkUpdate').click()
        expect(q('#updateBadge')).to_be_visible()
        q('#dismiss').click()
        q('#updateBadge').click()
        expect(q('#updates h4')).to_contain_text('1.2.3.4')
        q('#installUpdate').click()
        expect(q('#confirm')).to_be_visible()
        q('#stay').click()
        expect(q('#updating')).not_to_be_visible()
        assert p.evaluate('window.updateCalls')==['checkUpdate','downloadUpdate']
        expect(q('.cm-content')).to_contain_text('update-test')
        q('#installUpdate').click()
        q('#accept').click()
        expect(q('.releaseStatus')).to_contain_text('Test install blocked')
        assert p.evaluate('window.updateCalls')==['checkUpdate','downloadUpdate','applyUpdate']
        assert any(b'update-test' in path.read_bytes() for path in (Path(d)/'Cpp').rglob('*') if path.is_file())
        print('PASS standalone MCP, update badge, license, save, cancel, failed activation')
