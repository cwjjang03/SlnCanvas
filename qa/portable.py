"""Release checks on the portable fixtures. No prompts or external transmissions."""
from probe import app,root,tmp
from playwright.sync_api import expect
import sys,shutil,os
exe=sys.argv[1] if len(sys.argv)>1 else None

def hook(page):
    page.evaluate("""() => {
      const post=window.chrome.webview.postMessage.bind(window.chrome.webview)
      window.saves={}
      window.chrome.webview.postMessage=(raw)=>{
        const {id,cmd,args}=JSON.parse(raw)
        if(cmd==='saveAsset'){
          saves[args.ext]=args.source
          window.receive({id,result:'saved'})
        }else if(cmd==='importNotes')window.receive({id,result:saves.md})
        else if(cmd==='ask')window.receive({id,error:'No online QA'})
        else post(raw)
      }
    }""")

def export(p):
    q=p.locator
    q('#tools').click()
    q('[data-page=export]').click()
    for ext in ('svg','png'):
        p.evaluate("x=>delete saves[x]",ext)
        q('#toolBody button').filter(has_text=ext.upper()).click()
        for _ in range(100):
            if p.evaluate("x=>!!saves[x]",ext):break
            p.wait_for_timeout(80)
        assert p.evaluate("x=>x==='png'?saves.png.startsWith('iVBOR'):saves.svg.includes('<svg')",ext)
    q('#dismiss').click()

with app(root/'samples/Cpp/Counter.slnx',exe) as p:
    q=p.locator
    hook(p)
    if q('#toMaps').is_visible():q('#toMaps').click()
    q('[data-open=Apply]').first.click()
    expect(q('#file')).to_have_text('Counter.cpp')
    expect(q('.flowDive[data-callee=Add]')).to_be_visible()
    q('.cm-line').filter(has_text='return Add').get_by_text('Add',exact=True).last.click()
    p.keyboard.press('F12')
    expect(q('#pos')).to_have_text('줄 3, 열 14')
    q('#declaration').click()
    expect(q('#file')).to_have_text('Counter.h')
    expect(q('#pos')).to_have_text('줄 5, 열 9')
    p.keyboard.press('F12')
    expect(q('#file')).to_have_text('Counter.cpp')
    expect(q('#pos')).to_have_text('줄 3, 열 14')
    q('#symbolBack').click()
    expect(q('#file')).to_have_text('Counter.h')
    q('#symbolBack').click()
    expect(q('#file')).to_have_text('Counter.cpp')
    q('#symbolBack').click()
    expect(q('.flowDive[data-callee=Add]')).to_be_visible()
    print('PASS C++ F12 from call and header to implementation')
    p.screenshot(path=str(tmp/'cpp06.png'))
    export(p)
    if shutil.which('clangd'):
        q('#diagnostics').click()
        q('#toolBody .mini').click()
        expect(q('#toolTitle')).to_contain_text('1 / 1 clangd',timeout=49000)
        q('#dismiss').click()
        print('PASS clangd')
    q('.flowDive[data-callee=Add]').click()
    expect(q('#symbolLabel')).to_contain_text('Add')
    q('#declaration').click()
    expect(q('#file')).to_have_text('Counter.h')
    print('PASS C++ paired files, navigation and PNG / SVG export')
with app(root/'example/Orbit.sln',exe) as p:
    q=p.locator
    hook(p)
    p.set_viewport_size({'width':1320,'height':820})
    if q('#toMaps').is_visible():q('#toMaps').click()
    q('#symbolSearch').fill('PlaceAsync')
    q('#results button').first.click()
    q('[data-open=PlaceAsync]').click()
    expect(q('.flowDive[data-callee=SaveAsync]')).to_be_visible()
    q('.flowDive[data-callee=SaveAsync]').click()
    expect(q('#file')).to_have_text('OrderStore.cs')
    q('#wikiToggle').click()
    expect(q('#wikiPage')).to_contain_text('PlaceAsync')
    q('.wikiNote').fill('Public sample 메모')
    q('#wikiToggle').click()
    q('#tools').click()
    q('[data-page=impact]').click()
    expect(q('.trail')).to_contain_text('OrdersEndpoint.PostAsync')
    expect(q('.trail')).to_contain_text('ImportWorker')
    p.screenshot(path=str(tmp/'impact06.png'))
    q('[data-page=notes]').click()
    q('#toolBody button').filter(has_text='Markdown').click()
    q('#toolBody button').filter(has_text='JSON').click()
    assert p.evaluate("saves.md.includes('Public sample 메모')&&JSON.parse(saves.json).some(n=>n.text==='Public sample 메모')&&!saves.json.includes(':/')")
    p.evaluate("""()=>Object.keys(localStorage).filter(k=>k.startsWith('wikiNote:')).forEach(k=>localStorage.removeItem(k))""")
    q('#toolBody .mini').nth(2).click()
    q('#accept').click()
    expect(q('#toolBody')).to_contain_text('Public sample 메모')
    q('#dismiss').click()
    q('#symbolBack').click()
    expect(q('#file')).to_have_text('OrderService.cs')
    expect(q('#pos')).to_contain_text('줄 29,')
    q('#tools').click()
    q('[data-page=impact]').click()
    choice=q('#toolBody select option').filter(has_text='PlaceAsync / order').first
    q('#toolBody select').select_option(choice.get_attribute('value'))
    expect(q('.trail')).to_contain_text('OrderService.order')
    expect(q('.trail')).to_contain_text('OrdersEndpoint.PostAsync')
    q('#dismiss').click()
    q('#scopeSearch').select_option('project')
    q('#symbolSearch').fill('OrderStore')
    expect(q('#results')).not_to_contain_text('OrderStore')
    q('#scopeSearch').select_option('all')
    expect(q('#results')).to_contain_text('OrderStore')
    q('#symbolSearch').press('Escape')
    q('#toMermaid').click()
    expect(q('#diagram svg')).to_be_visible()
    export(p)
    print('PASS Orbit cross-project traversal, scoped search, notes round trip and Mermaid images')
