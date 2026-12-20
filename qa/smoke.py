"""Native end-to-end verification with disposable C# sources. --desktop also tests the local MCP handoff."""
from probe import app,qa,tmp,root,shutil,sys,Path
from playwright.sync_api import expect
import tempfile,subprocess,json,re

def bridge(p,exe):
    # Exercise the copy operation without disturbing the user's clipboard.
    p.evaluate("Object.defineProperty(navigator.clipboard,'writeText',{value:async t=>window.testReference=t})")
    q=p.locator
    q('#desktop').click()
    expect(q('#unshare')).to_be_visible()
    assert 'PlaceAsync' in p.evaluate("window.testReference")
    proc=subprocess.Popen([str(exe)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding='utf-8',creationflags=subprocess.CREATE_NO_WINDOW)
    def req(name,args):
        payload={'jsonrpc':'2.0','id':1,'method':name,'params':args}
        proc.stdin.write(json.dumps(payload)+'\n')
        proc.stdin.flush()
        return json.loads(proc.stdout.readline())['result']
    def tool(name,**args):
        return req('tools/call',{'name':name,'arguments':args})
    try:
        assert req('initialize',{'protocolVersion':'2025-06-18','capabilities':{},'clientInfo':{'name':'SlnCanvasTests','version':'1'}})['serverInfo']['name']=='slncanvas'
        assert len(req('tools/list',{})['tools'])==2
        selected=json.loads(tool('get_selection')['content'][0]['text'])
        assert selected['symbol']['name']=='PlaceAsync' and selected['file'].endswith('OrderService.cs')
        assert 'source' not in selected and 'code' not in selected
        i=next(j for j,m in enumerate(selected['members']) if m['name']=='_store')
        assert tool('reveal_member',session='invalid',index=i)['isError']
        assert not tool('reveal_member',session=selected['session'],index=i)['isError']
        expect(q('#symbolLabel')).to_have_text('_store',timeout=6500)
        q('#unshare').click()
        p.wait_for_timeout(250)
        assert tool('get_selection')['isError']
        print('PASS Desktop reference, MCP handshake, location read, navigation, invalid session and revocation')
    finally:
        proc.stdin.close()
        proc.wait(5)

def smoke(p,folder):
    q=p.locator
    if p.locator('#toMermaid').is_visible():p.locator('#toMermaid').click()
    assert q('#assistant,#prompt,#send').count()==0
    q('#filter').fill('orderservice.cs')
    q('.file').first.click()
    q('#clear').click()
    expect(q('[data-symbol=PlaceAsync]')).to_be_visible()
    assert q('[data-symbol=_store]').count()==1
    assert p.evaluate('async s=>!!(await mermaid.parse(s))',q('#mmd').text_content())
    q('[data-symbol=PlaceAsync]').click()
    expect(q('#symbolLabel')).to_have_text('PlaceAsync()')
    if '--desktop' in sys.argv:bridge(p,root/'SlnCanvasMcp.exe')
    q('[data-symbol=PlaceAsync]').click()
    q('#calls').click()
    expect(q('#mmd')).to_contain_text('SaveAsync')
    expect(q('#mmd')).to_contain_text('_events')
    expect(q('#mmd')).to_contain_text('order · var')
    q('#visual').click()
    q('#symbolSearch').fill('OrderValidator')
    q('#results button').first.click()
    expect(q('#file')).to_have_text('OrderValidator.cs')
    p.wait_for_timeout(260)
    q('.cm-content').click()
    p.keyboard.press('Control+Home')
    p.keyboard.press('Control+a')
    sample='public class Price { public int Coins; public int Total(){ int n=2; Log("시작"); Tick(); Tick(); return Coins*n; } }'
    p.keyboard.insert_text(sample)
    expect(q('[data-symbol=Coins]')).to_be_visible()
    expect(q('[data-symbol=Total]')).to_be_visible()
    expect(q('#dirty')).to_be_visible()
    q('[data-symbol=Total]').click()
    q('#detail').click()
    expect(q('[data-kind=호출]')).to_have_count(3)
    q('[data-label="Tick();"]').last.click()
    expect(q('#pos')).to_have_text('줄 1, 열 '+str(sample.rindex('Tick')+1))
    expect(q('.levelCard.picked')).to_have_count(1)
    q('#fontOptions').click()
    q('#codePalette').select_option('original')
    q('#larger').click()
    expect(q('#dirty')).to_be_visible()
    q('#fontReset').click()
    q('#fontClose').click()
    q('#visual').click()
    expect(q('[data-symbol=Total]')).to_be_visible()
    p.keyboard.press('Control+s')
    expect(q('#dirty')).to_be_hidden()
    path=folder/'Core/OrderValidator.cs'
    assert path.read_text(encoding='utf-8')==sample
    print('PASS same-line C# steps after Korean text, font change while editing and exact contents')
    path.write_text('public class Price { public int Changed; }',encoding='utf-8')
    expect(q('[data-symbol=Changed]')).to_be_visible(timeout=7000)
    q('.cm-content').click()
    p.keyboard.press('Control+Home')
    p.keyboard.insert_text('// unsaved\n')
    path.write_text('public class Price { public int Conflict; }',encoding='utf-8')
    expect(q('#diskChange')).to_be_visible(timeout=6000)
    p.keyboard.press('Control+s')
    expect(q('#toast')).to_contain_text('다른 프로그램')
    assert 'Conflict' in path.read_text(encoding='utf-8')
    assert 'unsaved' in q('.cm-content').inner_text()
    print('PASS C# class diagram, fields, methods, calls, locals, search, live updates, save, external refresh and conflict protection')

    # The buffer is deliberately unsaved. One line has two different targets and UTF-8 text.
    code=('class Demo {\n  int Run() { /* 한글 */ return Read() + Read(1); }\n'
          '  [Obsolete]\n  int Read() => 1; int Read(int x) => x;\n'
          '  void Try() { Pick(1); }\n  void Pick(int x) {}\n  void Pick(double x) {}\n'
          '  // Read()\n}')
    q('.cm-content').click()
    p.keyboard.press('Control+a')
    p.keyboard.insert_text(code)
    p.keyboard.press('Control+Home')
    p.keyboard.press('ArrowDown')
    p.keyboard.press('End')
    for _ in range(6):p.keyboard.press('ArrowLeft')
    p.keyboard.press('F12')
    expect(q('#pos')).to_have_text('줄 4, 열 '+str(code.splitlines()[3].rindex('Read')+1))
    expect(q('.cm-jumpToken')).to_have_text('Read')
    p.keyboard.press('Alt+ArrowLeft')
    expect(q('#pos')).to_have_text('줄 2, 열 '+str(code.splitlines()[1].rindex('Read')+1))
    q('.cm-line').filter(has_text='return Read').get_by_text('Read',exact=True).first.dblclick()
    p.keyboard.press('F12')
    expect(q('#pos')).to_have_text('줄 4, 열 7')
    q('.cm-line').filter(has_text='Try()').get_by_text('Pick',exact=True).last.dblclick()
    p.keyboard.press('F12')
    expect(q('#toolBody .subRow')).to_have_count(2)
    q('#toolBody .subRow').filter(has_text='double').click()
    expect(q('#pos')).to_have_text('줄 7, 열 8')
    q('.cm-line').filter(has_text='// Read').dblclick()
    p.keyboard.press('Control+End')
    p.keyboard.press('ArrowUp')
    p.keyboard.press('End')
    for _ in range(3):p.keyboard.press('ArrowLeft')
    p.keyboard.press('F12')
    expect(q('#toast')).to_contain_text('함수 정의를 찾지 못했습니다.')
    expect(q('#pos')).to_contain_text('줄 8,')
    assert path.read_text(encoding='utf-8')=='public class Price { public int Conflict; }'
    print('PASS unsaved F12, Unicode, same-line arity, attributes, overload picker and comment exclusion')

if __name__=='__main__':
    with tempfile.TemporaryDirectory(dir=tmp,prefix='classes-') as t:
        folder=Path(t)/'테스트 코드'
        shutil.copytree(root/'example',folder,ignore=shutil.ignore_patterns('bin','obj'))
        exe=next((Path(a).resolve() for a in sys.argv[1:] if a.endswith('.exe')),None)
        with app(folder/'Orbit.sln',exe=exe) as p:
            try:smoke(p,folder)
            except Exception:
                p.screenshot(path=str(tmp/'fail.png'))
                print('failure info',p.locator('#toast').text_content(),p.locator('#mmd').text_content()[:600])
                raise
