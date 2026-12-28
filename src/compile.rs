//! Only read compiler metadata. Commands, plugin options, response-file
//! references, tools and output paths from the project are never executed.
use crate::{
    document,
    solution::{Solution, display},
};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
};

fn local(s: &Solution, path: &Path) -> Option<PathBuf> {
    if path.to_string_lossy().starts_with(r"\\") {
        return None;
    }
    let real = path.canonicalize().ok()?;
    if real.starts_with(s.root.canonicalize().ok()?)
        || s.engine
            .as_ref()
            .is_some_and(|e| real.starts_with(e.root()))
    {
        Some(real)
    } else {
        None
    }
}
fn tokens(cmd: &str) -> Vec<String> {
    let mut out = vec![];
    let mut part = String::new();
    let mut quote = None;
    for ch in cmd.chars() {
        if quote == Some(ch) {
            quote = None
        } else if quote.is_none() && matches!(ch, '\'' | '"') {
            quote = Some(ch)
        } else if quote.is_none() && ch.is_whitespace() {
            if !part.is_empty() {
                out.push(std::mem::take(&mut part))
            }
        } else {
            part.push(ch)
        }
    }
    if !part.is_empty() {
        out.push(part)
    }
    out
}
fn flags(s: &Solution, dir: &Path, args: Vec<String>) -> Vec<String> {
    let mut out = vec![];
    let mut it = args.into_iter();
    while let Some(token) = it.next() {
        if out.len() > 3000 {
            break;
        }
        if let Some(std) = token
            .strip_prefix("-std=")
            .or_else(|| token.strip_prefix("/std:"))
        {
            if matches!(
                std,
                "c++14" | "c++17" | "c++20" | "c++23" | "gnu++17" | "gnu++20" | "c11" | "c17"
            ) {
                out.push(format!("-std={std}"))
            }
            continue;
        }
        let Some(prefix) = ["-isystem", "-I", "/I", "/D", "-D", "-U", "/U"]
            .into_iter()
            .find(|p| token.starts_with(p))
        else {
            continue;
        };
        let value = if token.len() == prefix.len() {
            it.next().unwrap_or_default()
        } else {
            token[prefix.len()..].to_owned()
        };
        if value.is_empty() || value.len() > 1500 || value.contains(['\0', '\n', '\r']) {
            continue;
        }
        if matches!(prefix, "-I" | "/I" | "-isystem") {
            if let Some(path) = local(s, &dir.join(value))
                && path.is_dir()
            {
                let p = display(&path);
                if !out.contains(&p) {
                    out.push("-I".into());
                    out.push(p)
                }
            }
        } else if value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "_=.()+-".contains(c))
        {
            out.push(format!("-{}{value}", &prefix[1..]));
        }
    }
    out
}
pub fn options(s: &Solution, file: &str) -> Value {
    let root = &s.root;
    let mut opts = Vec::new();
    let mut origin = "Fallback";
    let module = file
        .split('/')
        .skip_while(|p| *p != "Source")
        .nth(1)
        .unwrap_or("");
    if let Some(db) = local(s, &root.join("compile_commands.json"))
        && fs::metadata(&db).is_ok_and(|m| m.len() <= 64 * 1024 * 1024)
        && let Ok(bytes) = fs::read(db)
        && let Ok(rows) = serde_json::from_slice::<Vec<Value>>(&bytes)
    {
        let request = root.join(file).canonicalize().ok();
        for row in rows {
            let Some(name) = row["file"].as_str() else {
                continue;
            };
            let dir = root.join(row["directory"].as_str().unwrap_or("."));
            if request.is_none() || local(s, &dir.join(name)) != request {
                continue;
            }
            let args = if let Some(v) = row["arguments"].as_array() {
                v.iter()
                    .filter_map(|x| x.as_str().map(str::to_owned))
                    .collect()
            } else {
                tokens(row["command"].as_str().unwrap_or(""))
            };
            opts = flags(s, &dir, args);
            origin = "compile_commands.json";
            break;
        }
    }
    if origin == "Fallback"
        && !module.is_empty()
        && module.chars().all(|c| c.is_alphanumeric() || c == '_')
        && let Some(engine) = &s.engine
    {
        for sub in [
            "Win64/x64/UnrealEditor/Development",
            "Win64/UnrealEditor/Development",
            "Win64/x64/UnrealGame/Development",
        ] {
            let path = root.join("Intermediate/Build").join(sub).join(module);
            if let Some(input) = local(s, &path.join(format!("{module}.Shared.rsp")))
                && let Ok(doc) = document::read(&input)
            {
                let dir = PathBuf::from(display(engine.root())).join("Source");
                opts = flags(s, &dir, tokens(&doc.text));
                if let Some(def) = local(s, &path.join(format!("Definitions.{module}.h")))
                    && def.is_file()
                {
                    opts.push("-include".into());
                    opts.push(display(&def))
                }
                origin = "UnrealBuildTool";
                break;
            }
        }
    }
    if !file.ends_with(".c") && !opts.iter().any(|p| p.starts_with("-std=")) {
        opts.push("-std=c++20".to_string())
    }
    json!({"flags":opts,"origin":origin,"root":root})
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quoted_arguments() {
        assert_eq!(
            tokens(r#"cl /I "Engine Headers" /DFOO=1"#),
            ["cl", "/I", "Engine Headers", "/DFOO=1"]
        )
    }
}
