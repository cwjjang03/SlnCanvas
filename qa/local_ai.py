"""Offline CLI double. The optional --ollama flag uses a named model on loopback, only for sample data."""
from probe import app,root,tmp
import tempfile,os,subprocess,shutil,sys
from pathlib import Path
from playwright.sync_api import expect
mock=r'''
use std::{env,io::Read,fs};
fn main(){
 let args=env::args().collect::<Vec<_>>();
 if args[1]=="login"{return}
 for key in ["--ephemeral","--ignore-user-config","read-only","features.shell_tool=false","--output-schema"]{
   assert!(args.iter().any(|v|v==key));
 }
 let mut data=String::new();
 std::io::stdin().read_to_string(&mut data).unwrap();
 assert!(!data.contains("test-profile"));
 let answer=if data.contains("Analyze only the supplied static evidence"){
   assert!(data.contains("SaveAsync"));
   r#"{"answer":"sample impact","ids":[0,0,999999]}"#.to_owned()
 }else if data.contains("\"data\":[["){
   let prefix=data.split_once("\"OrderStore\",\"method\",\"SaveAsync\"").unwrap().0;
   let id=prefix.rsplit_once('[').unwrap().1.trim_end_matches(',').parse::<usize>().unwrap();
   format!(r#"{{"answer":"sample match","ids":[1000000,{id},{id}]}}"#)
 }else{
   assert!(data.contains("SaveAsync"));
   r#"{"answer":"sample explanation L10","ids":[]}"#.to_owned()
 };
 let i=args.iter().position(|v|v=="--output-last-message").unwrap();
 fs::write(&args[i+1],answer).unwrap();
}
'''
with tempfile.TemporaryDirectory(dir=tmp,prefix="test-profile-") as t:
    d=Path(t)
    cli=d/'OpenAI.Codex_offline'
    cli.mkdir()
    (cli/'main.rs').write_text(mock)
    subprocess.run(['rustc','main.rs','-o','codex.exe'],cwd=cli,check=True)
    os.environ['PATH']=str(cli)+os.pathsep+os.environ['PATH']
    shutil.copytree(root/'example',d/'orbit',ignore=shutil.ignore_patterns('bin','obj'))
    with app(d/'orbit/Orbit.sln') as p:
        q=p.locator
        if q('#toMaps').is_visible():q('#toMaps').click()
        q('#tools').click()
        q('[data-page=settings]').click()
        q('#toolBody select').select_option('codex')
        q('#toolBody .mini').last.click()
        expect(q('#toolBody')).to_contain_text('로그인됨')
        q('#dismiss').click()
        q('#codexSearch').click()
        q('#question').fill('SaveAsync')
        q('#runAsk').click()
        expect(q('#payload')).to_contain_text('OrderStore')
        q('#sendNow').click()
        expect(q('#file')).to_have_text('OrderStore.cs')
        expect(q('#askOutput')).to_contain_text('sample match')
        expect(q('.askHit')).to_have_count(1)
        q('#explainCode').click()
        expect(q('#payload')).to_contain_text('SaveAsync')
        q('#sendNow').click()
        expect(q('#askOutput')).to_contain_text('sample explanation')
        print('PASS offline CLI status, preview, approved cross-project search and explanation')
        q('#closeAsk').click()
        q('.cm-content').get_by_text('SaveAsync',exact=True).first.dblclick()
        q('#investigate').click()
        q('[data-mode=delete]').click()
        q('#caseSend').click()
        expect(q('#payload')).to_contain_text('SaveAsync')
        q('#sendNow').click()
        expect(q('.caseAnswer')).to_contain_text('sample impact')
        expect(q('.caseAnswer .navHit')).to_have_count(1)
        q('.caseAnswer .navHit').click()
        expect(q('.cm-jumpToken')).to_have_text('SaveAsync')
        p.keyboard.press('Escape')
        print('PASS reviewed project evidence, ID filtering and cited source navigation')
        if '--ollama' in sys.argv:
            model=sys.argv[sys.argv.index('--ollama')+1]
            q('#tools').click()
            q('[data-page=settings]').click()
            q('#toolBody select').select_option('ollama')
            q('#toolBody input').fill(model)
            q('#toolBody input').blur()
            q('#dismiss').click()
            q('#explainCode').click()
            expect(q('#sendTitle')).to_contain_text('127.0.0.1')
            expect(q('#sendTitle')).to_contain_text(model)
            q('#sendNow').click()
            expect(q('#askOutput .askText')).to_be_visible(timeout=108000)
            print('PASS loopback',model,q('#askOutput').inner_text()[:90])
