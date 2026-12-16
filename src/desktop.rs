use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

fn folder() -> PathBuf {
    std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
        .join("SlnCanvas")
}
fn put(name: &str, value: &Value) -> Result<()> {
    let dir = folder();
    fs::create_dir_all(&dir)?;
    let mut tmp = tempfile::NamedTempFile::new_in(&dir)?;
    tmp.write_all(&serde_json::to_vec(value)?)?;
    tmp.persist(dir.join(name))?;
    Ok(())
}
fn fetch(name: &str) -> Result<Value> {
    let path = folder().join(name);
    ensure!(fs::metadata(&path)?.len() < 2_000_000, "Context too large");
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}
pub fn selection() -> Result<Value> {
    let v = fetch("selection.json")
        .context("SlnCanvas에서 Codex Desktop 버튼으로 위치를 먼저 공유하세요.")?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    ensure!(
        now < v["expires"].as_u64().unwrap_or(0),
        "공유된 위치가 만료되었습니다."
    );
    Ok(v)
}

pub fn publish(mut data: Value) -> Result<Value> {
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?;
    data["expires"] = json!(now.as_secs() + 7200);
    data["session"] = json!(format!("{}-{}", std::process::id(), now.as_millis()));
    put("selection.json", &data)?;
    Ok(data["session"].clone())
}
pub fn close() {
    if let Ok(v) = selection()
        && v["session"]
            .as_str()
            .is_some_and(|s| s.starts_with(&format!("{}-", std::process::id())))
    {
        let _ = put("selection.json", &json!(null));
    }
}
#[allow(dead_code)]
pub fn reveal(session: &str, index: usize) -> Result<()> {
    let v = selection()?;
    ensure!(
        v["session"] == session && v["members"].get(index).is_some(),
        "다시 선택한 후 시도하세요."
    );
    put(
        "reveal.json",
        &json!({"session":session,"index":index,"stamp":SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis().to_string()}),
    )
}
pub fn pending(session: &str, last: &str) -> Value {
    if let Ok(v) = fetch("reveal.json")
        && v["session"] == session
        && v["stamp"] != last
        && selection().is_ok_and(|s| s["session"] == session)
    {
        return v;
    }
    Value::Null
}
pub fn activate() -> Result<()> {
    use std::os::windows::process::CommandExt;
    let root = std::env::var_os("SystemRoot").context("Windows 경로를 찾을 수 없습니다.")?;
    let mut cmd = std::process::Command::new(Path::new(&root).join("explorer.exe"));
    cmd.creation_flags(0x08000000)
        .arg(r"shell:AppsFolder\OpenAI.Codex_2p2nqsd0c76g0!App")
        .spawn()?;
    Ok(())
}
