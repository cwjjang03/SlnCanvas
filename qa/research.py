"""Headless integration coverage for the code explorer. No private sources or network."""

from pathlib import Path
from tempfile import TemporaryDirectory
import os
from playwright.sync_api import expect
from probe import tmp, headless
from navigation import fixture
from features import repo


def cpp(d):
    sln = fixture(d)
    root = d / "Demo/Source/Game"
    (root / "Clock.h").write_text("""class UClock : public UTimerBase
{
public:
    void Step();
    void Start();
    void Fire();
    void Handle();
    UFUNCTION(Server, Reliable)
    void FireServer();
    UPROPERTY(ReplicatedUsing=OnRep_Count)
    int Count;
    void OnRep_Count();
    bool Sent;
};
""")
    (root / "Clock.cpp").write_text("""#include "Clock.h"
void UClock::Start()
{
    Clock.SetTimer(Timer, this, &UClock::Step, 1.f, true);
    OnEnded.AddDynamic(this, &UClock::Handle);
}
void UClock::Step()
{
    if (Sent || !Ready()) return;
    Sent = true;
    OnEnded.Broadcast();
}
void UClock::Fire()
{
    int n = 0;
    while (n < 3) { n++; }
}
void UClock::Handle() {}
void UClock::OnRep_Count() {}
void UClock::FireServer_Implementation() { Step(); }
""")
    (d / "Kit/Engine/Source/Runtime/Timing/Private/Driver.cpp").write_text(
        "void UDriver::Call() { /* Schedule(); */\n" + "  Schedule();\n" * 155 + "}\n"
    )
    return sln


def choose(p, name):
    p.keyboard.press("Control+k")
    p.locator("#symbolSearch").fill(name)
    p.locator("#results button").first.click()


def check_cpp(p, d):
    q = p.locator
    choose(p, "UClock")
    q("[data-open=Step]").first.click()
    expect(q('.flowBlock[data-kind="분기"]')).to_have_count(2)
    expect(q(".routeChip")).to_have_count(3)
    p.keyboard.press("F11")
    expect(q("#explorer")).to_be_hidden()
    expect(q("#symbolBar")).to_be_visible()
    q(".routeChip").nth(1).click()
    expect(q(".routeChip").nth(1)).to_have_attribute("aria-pressed", "true")
    expect(q(".flowBlock:not(.offPath)")).to_have_count(6)
    q('.flowBlock[data-kind="대입"] code').click()
    expect(q("#pos")).to_contain_text("줄 10,")
    q("#reading").click()
    expect(q("#explorer")).to_be_visible()
    q(".resetPath").click()
    expect(q(".flowBlock.offPath")).to_have_count(0)
    q("#simulate summary").click()
    for flag, ready, delta in [("true", "true", 0), ("false", "false", 0), ("false", "true", 1)]:
        q('.simInputs [aria-label="Sent"]').fill(flag)
        q('.simInputs [aria-label="Ready()"]').fill(ready)
        q(".simRun").click()
        expect(q(".simDelta")).to_have_count(delta)
    expect(q(".simDelta")).to_contain_text("false → true")
    q("#presetName").fill("Ready")
    q(".simStorage > button").click()
    q('.simInputs [aria-label="Sent"]').fill("true")
    q(".simRun").click()
    expect(q(".simDelta")).to_have_count(0)
    q(".simSaved button").first.click()
    expect(q(".simDelta")).to_have_count(1)
    q("#toggleMini").click()
    expect(q(".flowMini")).to_be_visible()
    q(".flowFilter").fill("Broadcast")
    expect(q(".flowChosen")).to_have_count(1)
    q(".flowFilter").press("Escape")
    q(".simStep").filter(has_text="Sent = true").locator(".simJump").click()
    expect(q("#pos")).to_contain_text("줄 10,")
    viewport = p.viewport_size
    p.set_viewport_size({"width": 900, "height": 600})
    assert q(".wiresStage").bounding_box()["height"] >= 175
    assert p.evaluate(
        """[...document.querySelectorAll('.bar,.paneTitle,#symbolBar,.codeActions,.flowLegend,.flowPickers,.flowControls')].every(e=>e.scrollWidth<=e.clientWidth+1)"""
    )
    p.set_viewport_size(viewport)
    p.screenshot(path=str(tmp / "simulation.png"))
    q("#events").click()
    q("[data-scope=all]").click()
    for text in [
        "Timer",
        "AddDynamic",
        "Broadcast",
        "Delegate",
        "Server",
        "OnRep_Count",
        "FireServer_Implementation",
    ]:
        expect(q(".navBody")).to_contain_text(text)
    q("[data-scope=bp]").click()
    q(".blueprintPaste").fill(
        'Begin Object Class=/Script/BlueprintGraph.K2Node_CallFunction Name="K2Node_CallFunction_4"\n FunctionReference=(MemberParent="/Script/Engine.Clock",MemberName="Handle")\nEnd Object'
    )
    expect(q(".navBody")).to_contain_text("UClock::Handle")
    q("[data-scope=events]").click()
    p.screenshot(path=str(tmp / "events.png"))
    q("#architecture").click()
    q("#systemMap").click()
    q(".atlasGroup .atlasItem").first.click()
    q(".atlasItem").filter(has_text="UClock").first.click()
    q(".atlasItem").filter(has_text="Fire()").first.click()
    q(".navChip").filter(has_text="조건별 실행 흐름").click()
    expect(q("#simulate")).to_be_visible()
    q("#simulate summary").click()
    expect(q(".simDelta").last).to_contain_text("2 → 3")
    q("#investigate").click()
    for mode in ["impact", "trace", "why", "delete", "project"]:
        q("[data-mode=" + mode + "]").click()
        expect(q(".evidenceStep").first).to_be_visible()
    q("[data-mode=trace]").click()
    q("#caseQuestion").fill("UClock Step")
    q("#caseSend").click()
    expect(q("#payload")).to_contain_text("Step")
    q("#noSend").click()
    expect(q(".caseAnswer")).to_have_text("전송 취소")
    p.keyboard.press("Escape")
    q("#engine").click()
    q("#ueMode").select_option("calls")
    q("#ueQuery").fill("Schedule")
    q("#ueQuery").press("Enter")
    expect(q(".navHit").first).to_be_visible()
    q(".navChip").filter(has_text="더 보기").first.click()
    q(".navChip").filter(has_text="더 보기").first.click()
    expect(q(".navHit")).to_have_count(150)
    q(".navChip").filter(has_text="다음 150개").click()
    expect(q(".navHit")).to_have_count(155)
    print(
        "PASS scenario stepping, bounded loops, events, network metadata, copied BP refs, system map, evidence"
    )


def check_cs(p, d):
    q = p.locator
    q(".cm-line").filter(has_text="other.Save").get_by_text("Save", exact=True).first.dblclick()
    p.keyboard.press("F2")
    q("#inspectNow").click()
    expect(q("#inspector")).to_contain_text("Roslyn", timeout=25000)
    expect(q(".navStatus")).to_contain_text("1 / 1", timeout=25000)
    q("#renameTo").fill("Persist")
    q("#previewRename").click()
    expect(q("#applyRename")).to_be_visible(timeout=25000)
    expect(q("#inspector")).to_contain_text("Store.cs")
    q("#applyRename").click()
    expect(q("#inspector")).to_contain_text("반영했습니다")
    expect(q(".cm-content")).to_contain_text("other.Persist()")
    p.keyboard.press("Escape")
    q("#buffers").get_by_text("Store.cs", exact=False).first.click()
    expect(q(".cm-content")).to_contain_text("int Persist()")
    expect(q(".cm-content")).to_contain_text("int Save(int count)")
    assert "Persist" not in (d / "Data/Store.cs").read_text()
    assert "Persist" not in (d / "Main/Caller.cs").read_text()
    print("PASS compiler dictionary, overload-aware rename preview, pending edits only")


def check_clangd():
    """Optional check for hosts with clangd and the .NET SDK installed."""
    import json, tempfile

    with tempfile.TemporaryDirectory(dir=tmp) as t:
        d = Path(t).resolve()
        sln = d / "Demo.slnx"
        sln.write_text('<Solution><Project Path="Demo.vcxproj"/></Solution>')
        (d / "Demo.vcxproj").write_text(
            '<Project><ItemGroup><ClCompile Include="Example.cpp"/></ItemGroup></Project>'
        )
        source = "#ifndef ENABLE_FOO\n#error No flag\n#endif\nint Twice(int a){ return a*2; }\nint Start(){ return Twice(4); }\n"
        (d / "Example.cpp").write_text(source)
        (d / "compile_commands.json").write_text(
            json.dumps(
                [
                    dict(
                        directory=str(d),
                        file="Example.cpp",
                        arguments=["cl", "/DENABLE_FOO=1", "/std:c++20", "Example.cpp"],
                    )
                ]
            )
        )
        os.environ["LOCALAPPDATA"] = str(d / "Profile")
        with headless(sln, os.environ["SLNCANVAS_QA_BRIDGE"]) as p:
            q = p.locator
            press = p.keyboard.press
            try:
                q(".cm-content").get_by_text("Twice", exact=True).last.dblclick()
                press("F2")
                q("#inspectNow").click()
                expect(q(".navStatus")).to_contain_text("compile_commands.json", timeout=25000)
                expect(q("#inspector")).not_to_contain_text("No flag")
                expect(q(".navStatus")).to_contain_text("1 / 1")
                q("#renameTo").fill("DoubleValue")
                q("#previewRename").click()
                expect(q("#applyRename")).to_be_visible(timeout=25000)
                q("#applyRename").click()
                expect(q(".cm-content")).to_contain_text("return DoubleValue(4)")
                expect(q(".cm-content")).to_contain_text("int DoubleValue(int a)")
                assert (d / "Example.cpp").read_text() == source
                q(".checkAuto input").check()
                press("Escape")
                q(".cm-content").click()
                press("Control+End")
                p.keyboard.insert_text("UPRO")
                press("Control+Space")
                expect(q(".cm-tooltip-autocomplete")).to_contain_text("UPROPERTY")
                press("Escape")
                p.keyboard.insert_text(" = ;")
                expect(q(".cm-lintRange-error").first).to_be_visible(timeout=30000)
                print("PASS compiled flags, C++ rename, UE suggestions, auto diagnostics")
            except:
                print(q("#inspector").text_content()[:500], q("#toast").text_content())
                raise


def run():
    if os.getenv("SLNCANVAS_QA_CLANGD") == "1":
        check_clangd()
    for build, check in [(cpp, check_cpp), (repo, check_cs)]:
        with TemporaryDirectory(dir=tmp) as folder:
            d = Path(folder)
            os.environ["LOCALAPPDATA"] = str(d / "Profile")
            with headless(build(d), os.environ["SLNCANVAS_QA_BRIDGE"]) as p:
                errors = []
                p.on("pageerror", lambda e: errors.append(str(e)))
                try:
                    check(p, d)
                    assert not errors, errors
                except Exception:
                    print(p.locator("#toast").text_content(), p.locator("#inspector").text_content()[:400])
                    p.screenshot(path=str(tmp / "research-fail.png"))
                    raise


if __name__ == "__main__":
    run()
