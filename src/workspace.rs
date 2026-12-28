use crate::{document, solution::Solution, string, symbols};
use anyhow::{Context, Result, bail, ensure};
use base64::prelude::*;
use serde_json::{Value, json};
use std::{
    collections::BTreeSet,
    env, fs,
    io::Write,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

pub fn write_asset(args: &Value) -> Result<Value> {
    let ext = string(args, "ext")?;
    ensure!(
        matches!(ext, "png" | "svg" | "json" | "md" | "txt"),
        "Invalid format"
    );
    let source = string(args, "source")?;
    ensure!(source.len() < 64 * 1024 * 1024, "Export exceeds 64 MiB");
    let Some(path) = rfd::FileDialog::new()
        .add_filter(ext, &[ext])
        .set_file_name(format!("SlnCanvas.{ext}"))
        .save_file()
    else {
        return Ok(Value::Null);
    };
    ensure!(
        path.extension()
            .is_some_and(|e| e.eq_ignore_ascii_case(ext)),
        "Expected .{ext}"
    );
    if ext == "png" {
        fs::write(&path, BASE64_STANDARD.decode(source)?)?
    } else {
        fs::write(&path, source)?
    }
    Ok(json!(path))
}
pub fn import_notes() -> Result<Value> {
    let Some(path) = rfd::FileDialog::new()
        .add_filter("SlnCanvas", &["json", "md"])
        .pick_file()
    else {
        return Ok(Value::Null);
    };
    ensure!(fs::metadata(&path)?.len() < 8 * 1024 * 1024, "Max 8 MiB");
    Ok(json!(fs::read_to_string(path)?))
}

pub fn find_exe(names: &[&str]) -> Option<PathBuf> {
    let paths = env::var_os("PATH")?;
    env::split_paths(&paths)
        .filter(|d| d.is_absolute())
        .flat_map(|d| names.iter().map(move |n| d.join(n)))
        .find(|p| p.is_file())
}
pub fn ide(s: &Solution, a: &Value) -> Result<Value> {
    let name = string(a, "ide")?;
    let names: &[&str] = match name {
        "Rider" => &["rider64.exe", "rider.exe"],
        "VS Code" => &["Code.exe"],
        "Visual Studio" => &["devenv.exe"],
        _ => bail!("Unknown IDE"),
    };
    let path = match a["exe"].as_str().filter(|v| !v.is_empty()) {
        Some(v) => PathBuf::from(v),
        None => {
            if let Some(p) = find_exe(names) {
                p
            } else {
                let Some(p) = rfd::FileDialog::new()
                    .add_filter(name, &["exe"])
                    .pick_file()
                else {
                    return Ok(Value::Null);
                };
                p
            }
        }
    };
    ensure!(
        path.is_absolute()
            && path.is_file()
            && names
                .iter()
                .any(|n| path.file_name().is_some_and(|v| v.eq_ignore_ascii_case(n))),
        "Expected {}",
        names.join(" / ")
    );
    let f = s.file(
        a["project"].as_u64().context("project")? as usize,
        string(a, "file")?,
    )?;
    let f = crate::solution::display(&f);
    let line = a["line"].as_u64().unwrap_or(1).max(1).to_string();
    let mut cmd = Command::new(&path);
    match name {
        "Rider" => cmd.args(["--line", &line, &f]),
        "VS Code" => cmd.args(["--goto", &format!("{f}:{line}")]),
        _ => cmd.args(["/Edit", &f, "/Command", &format!("Edit.GoTo {line}")]),
    }
    .spawn()?;
    Ok(json!(path))
}

fn git(root: &Path, args: &[&str]) -> Result<Vec<u8>> {
    let exe = find_exe(&["git.exe"]).context("Git for Windows is required")?;
    let out = Command::new(exe)
        .creation_flags(0x08000000)
        .current_dir(root)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .args([
            "--no-pager",
            "-c",
            "core.fsmonitor=false",
            "-c",
            "diff.external=",
        ])
        .args(args)
        .output()?;
    ensure!(
        out.status.success(),
        "Git · {}",
        String::from_utf8_lossy(&out.stderr).trim()
    );
    Ok(out.stdout)
}
fn commit(root: &Path, rev: &str) -> Result<String> {
    ensure!(
        !rev.is_empty()
            && rev.len() < 180
            && !rev.starts_with('-')
            && rev
                .chars()
                .all(|c| c.is_alphanumeric() || "._/@~-^".contains(c)),
        "Invalid Git ref"
    );
    let id = git(
        root,
        &[
            "rev-parse",
            "--verify",
            "--end-of-options",
            &format!("{rev}^{{commit}}"),
        ],
    )?;
    Ok(String::from_utf8(id)?.trim().to_owned())
}
fn blob(root: &Path, id: &str, f: &str) -> Result<String> {
    let path = format!("{id}:./{f}");
    let Ok(size) = git(root, &["cat-file", "-s", &path]) else {
        return Ok(String::new());
    };
    ensure!(
        String::from_utf8(size)?.trim().parse::<u64>()? <= 4194304,
        "4 MiB limit"
    );
    Ok(document::decode(&git(root, &["cat-file", "blob", &path])?)?
        .0
        .replace("\r\n", "\n"))
}
pub fn changes(s: &Solution, a: &Value) -> Result<Value> {
    let root = &s.root;
    let base = commit(root, string(a, "from")?)?;
    let end = string(a, "to")?;
    let end = if end.is_empty() {
        None
    } else {
        Some(commit(root, end)?)
    };
    let mut args = vec![
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        "--relative",
        "--name-only",
        "-z",
        &base,
    ];
    if let Some(id) = &end {
        args.push(id)
    }
    args.extend(["--", "."]);
    let mut names = git(root, &args)?;
    if end.is_none() {
        names.extend(git(
            root,
            &[
                "ls-files",
                "--others",
                "--exclude-standard",
                "-z",
                "--",
                ".",
            ],
        )?)
    }
    let names = std::str::from_utf8(&names)?
        .split('\0')
        .filter(|f| symbols::supported(f))
        .collect::<BTreeSet<_>>();
    let mut rows = vec![];
    let mut omitted = vec![];
    let mut total = 0;
    for f in names {
        if rows.len() >= 150 || total >= 16 * 1024 * 1024 {
            omitted.push(f.to_owned());
            continue;
        }
        let pair = (|| -> Result<_> {
            let before = blob(root, &base, f)?;
            let after = if let Some(id) = &end {
                blob(root, id, f)?
            } else if !root.join(f).exists() {
                String::new()
            } else {
                let i = s
                    .projects
                    .iter()
                    .position(|p| p.files.iter().any(|v| v == f))
                    .context("Outside project")?;
                document::read(&s.file(i, f)?)?.text
            };
            Ok((before, after))
        })();
        match pair {
            Ok((before, after)) if before != after => {
                total += before.len() + after.len();
                rows.push(json!({"file":f,"before":before,"after":after}));
            }
            Err(e) => omitted.push(format!("{f} · {e}")),
            _ => (),
        }
    }
    Ok(json!({"rows":rows,"omitted":omitted,"from":base,"to":end}))
}

// A separate optional helper only sees normalized source text. It never loads
// the user's solution as a build or executes its targets.
pub fn semantic(s: &Solution, a: &Value) -> Result<Value> {
    let file = string(a, "file")?;
    let cs = file.to_lowercase().ends_with(".cs");
    let work = tempfile::tempdir()?;
    #[cfg(bundled_analyzer)]
    let bridge = {
        // Only materialize the helper on explicit use, in this invocation's private workspace.
        macro_rules! extract {
            ($file:literal) => {
                fs::write(
                    work.path().join($file),
                    include_bytes!(concat!("../target/release/analysis/", $file)),
                )?;
            };
        }
        extract!("Sln.Semantics.dll");
        extract!("Sln.Semantics.deps.json");
        extract!("Sln.Semantics.runtimeconfig.json");
        work.path().join("Sln.Semantics.dll")
    };
    #[cfg(not(bundled_analyzer))]
    let bridge = env::current_exe()?
        .parent()
        .context("App path")?
        .join("analysis/Sln.Semantics.dll");
    ensure!(
        bridge.is_file(),
        "Build the .NET helper before compiling SlnCanvas"
    );
    let dotnet = find_exe(&["dotnet.exe"]).context(".NET SDK 9+ required")?;
    let mut sources = serde_json::Map::new();
    let mut hashes = serde_json::Map::new();
    let mut total = 0;
    for (i, p) in s.projects.iter().enumerate() {
        for f in &p.files {
            if f.starts_with("Intermediate/")
                || sources.contains_key(f)
                || !symbols::supported(f)
                || cs != f.to_lowercase().ends_with(".cs")
            {
                continue;
            }
            let Ok(doc) = s.file(i, f).and_then(|path| document::read(&path)) else {
                continue;
            };
            let text = a["buffers"][f].as_str().unwrap_or(&doc.text);
            total += text.len();
            ensure!(
                total <= 64 * 1024 * 1024,
                "Semantic analysis limited to 64 MiB"
            );
            if !a["rename"].is_null() {
                hashes.insert(f.clone(), json!(doc.hash));
            }
            sources.insert(f.clone(), json!(text));
        }
    }
    ensure!(sources.contains_key(file), "Select an indexed source");
    let clang = if cs {
        None
    } else {
        Some(find_exe(&["clangd.exe"]).or_else(||{
 let dir=PathBuf::from(env::var_os("ProgramFiles")?);
 [r"LLVM\bin\clangd.exe",r"Android\Android Studio\plugins\c-clangd-plugin\bin\clang\win\x64\clangd.exe"].into_iter().map(|v|dir.join(v)).find(|p|p.is_file())
}).context("Install clangd and add it to PATH")?)
    };
    let mut child = Command::new(dotnet)
        .arg(&bridge)
        .current_dir(work.path())
        .creation_flags(0x08000000)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let options = if cs {
        json!({"origin":"Roslyn"})
    } else {
        crate::compile::options(s, file)
    };
    let input = json!({"sources":sources,"file":file,"sites":a["sites"],"clang":clang,"options":options,"rename":a["rename"]});
    let mut pipe = child.stdin.take().context("No analyzer")?;
    std::thread::spawn(move || {
        let _ = pipe.write_all(input.to_string().as_bytes());
    });
    let out = child.wait_with_output()?;
    ensure!(
        out.status.success(),
        "Analyzer · {}",
        String::from_utf8_lossy(&out.stderr)
            .chars()
            .take(420)
            .collect::<String>()
    );
    let mut data: Value = serde_json::from_slice(&out.stdout)?;
    data["hashes"] = Value::Object(hashes);
    Ok(data)
}
