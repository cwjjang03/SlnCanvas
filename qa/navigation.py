"""Headless only. Use a synthetic engine outside the disposable solution."""
from hashlib import sha256
from pathlib import Path
import os, tempfile
from probe import headless, tmp
from playwright.sync_api import expect


def fixture(d):
    def put(path, source):
        f = d / path
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(source, encoding='utf-8')
        return f

    sln = put('Demo/Demo.slnx', '<Solution><Project Path="Demo.vcxproj"/></Solution>')
    put('Demo/Demo.vcxproj', '''<Project><ItemGroup>
      <ClInclude Include="Source/Game/Clock.h"/>
      <ClCompile Include="Source/Game/Clock.cpp"/>
      <None Include="Source/Game/Game.Build.cs"/>
    </ItemGroup></Project>''')
    put('Demo/Source/Game/Clock.h', '''class UClock : public UTimerBase
{
public:
    virtual void Step() override;
    void Start();
    int Count;
};
''')
    put('Demo/Source/Game/Clock.cpp', '''#include "Clock.h"
void UClock::Step()
{
    Super::Step();
    Count++;
}
void UClock::Start()
{
    Step();
    Bind(&UClock::Step);
}
''')
    put('Demo/Source/Game/Game.Build.cs', 'PublicDependencyModuleNames.Add("Timing");')
    mod = 'Kit/Engine/Source/Runtime/Timing/'
    put(mod + 'Timing.Build.cs', 'PrivateDependencyModuleNames.Add("Math");')
    put(mod + 'Public/TimerBase.h', '''class TIMING_API UTimerBase
{
public:
    virtual void Step();
    void Reset();
};
class UStopwatch : public UTimerBase {};
''')
    put(mod + 'Private/TimerBase.cpp', '''#include "TimerBase.h"
void UTimerBase::Step() {}
''')
    put(mod + 'Private/Hooks.cpp', 'void UTimerBase::Reset() {}')
    put(mod + 'ThirdParty/Hidden.h', 'class UHidden {};')
    key = sha256(str(sln.resolve()).encode()).hexdigest()
    put('Profile/SlnCanvas/Engines/' + key + '.txt', str(d / 'Kit/Engine'))
    return sln


def verify(p):
    q = p.locator
    press = p.keyboard.press
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    q('#filter').fill('Clock.h')
    q('.file').first.click()
    q('#clear').click()
    expect(q('#file')).to_have_text('Clock.h')
    q('.cm-content').get_by_text('Step', exact=True).first.dblclick()
    press('Shift+F12')
    expect(q('#inspector')).to_contain_text('UClock::Start')
    expect(q('#inspector')).to_contain_text('함수 주소 참조')
    q('.navHit[data-line="9"]').click()
    expect(q('#pos')).to_contain_text('줄 9,')
    press('Escape')
    press('F12')
    expect(q('#pos')).to_contain_text('줄 2,')
    press('Control+u')
    expect(q('#file')).to_have_text('TimerBase.h')
    expect(q('#status')).to_contain_text('읽기 전용')
    expect(q('.cm-jumpToken')).to_have_text('Step')
    expect(q('.cm-content')).to_have_attribute('contenteditable', 'false')
    press('F12')
    expect(q('#file')).to_have_text('TimerBase.cpp')
    press('Control+h')
    expect(q('#inspector')).to_contain_text('UClock::Step')
    expect(q('#inspector')).to_contain_text('UStopwatch')
    q('.navHit').filter(has_text='UClock::Step').first.click()
    expect(q('#file')).to_have_text('Clock.h')
    press('Escape')
    press('F12')
    expect(q('#file')).to_have_text('Clock.cpp')
    q('.cm-line').filter(has_text='Super::').get_by_text('Step', exact=True).click(modifiers=['Control'])
    expect(q('#file')).to_have_text('TimerBase.cpp')
    press('Alt+ArrowLeft')
    expect(q('#pos')).to_contain_text('줄 4,')
    q('.cm-content').get_by_text('Count',exact=True).first.dblclick()
    press('Alt+F7')
    expect(q('#inspector')).to_contain_text('읽기·쓰기')
    q('#architecture').click()
    expect(q('.moduleCenter')).to_contain_text('Game')
    q('[data-module="Timing"]').click()
    expect(q('.moduleCenter')).to_contain_text('Timing')
    expect(q('[data-module="Game"]')).to_contain_text('Public')
    expect(q('[data-module="Math"]')).to_contain_text('Private')
    q('.navHit').first.click()
    expect(q('#file')).to_have_text('Timing.Build.cs')
    press('Control+Alt+e')
    for mode, query, count in [('files','Hidden.h',0), ('types','UTimerBase',1),
                               ('derived','UTimerBase',1), ('text','Step',2)]:
        q('#ueMode').select_option(mode)
        q('#ueQuery').fill(query)
        q('#ueQuery').press('Enter')
        expect(q('.navBody')).to_contain_text('검색 결과')
        expect(q('.navHit')).to_have_count(count)
    q('.navHit').filter(has_text='TimerBase.cpp').first.click()
    expect(q('#file')).to_have_text('TimerBase.cpp')
    expect(q('#status')).to_contain_text('읽기 전용')
    q('#inspector .navHead button').click()
    q('.cm-line').filter(has_text='#include').first.click()
    press('Home')
    for _ in range(12):
        press('ArrowRight')
    press('F12')
    expect(q('#file')).to_have_text('TimerBase.h')
    q('.cm-content').get_by_text('Reset', exact=True).first.dblclick()
    press('F12')
    expect(q('#file')).to_have_text('Hooks.cpp')
    assert not errors, errors
    print('PASS read-only engine, usages, overrides, parent, Super, module map and engine search')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(dir=tmp) as folder:
        d = Path(folder)
        os.environ['LOCALAPPDATA'] = str(d / 'Profile')
        with headless(fixture(d), os.environ['SLNCANVAS_QA_BRIDGE']) as page:
            try:
                verify(page)
                args = dict(solution=str((d / 'Demo/Demo.slnx').resolve()), project=1,
                            file='UE:/Source/Runtime/Timing/Public/TimerBase.h')
                denied = page.evaluate("""args => window.slnRequest(JSON.stringify({
                    id:1, cmd:'save', args
                }))""", args)
                assert '읽기 전용' in denied.get('error', ''), denied.get('error')
            except Exception:
                print(page.locator('#file').text_content(), page.locator('#pos').text_content(),
                      page.locator('#toast').text_content(), page.locator('#inspector').text_content()[:200])
                page.screenshot(path=str(tmp / 'navigation-fail.png'))
                raise
