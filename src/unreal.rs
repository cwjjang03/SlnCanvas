//! Read-only local Engine/Source and plugin navigation, independent of MSBuild evaluation.
use crate::{
    app_dir, document,
    solution::{Solution, display},
    string, symbols,
};
use anyhow::{Context, Result, bail, ensure};
use regex::Regex;
use serde::Serialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
    sync::{Arc, LazyLock, OnceLock},
};
use walkdir::WalkDir;

pub const PREFIX: &str = "UE:/";
const LIMIT: usize = 150;
const MAX_BYTES: u64 = 4 * 1024 * 1024;

#[derive(Debug)]
pub struct Engine {
    root: PathBuf,
    files: OnceLock<Vec<String>>,
    stamps: OnceLock<BTreeMap<String, (u64, u64)>>,
    types: OnceLock<Vec<Hit>>,
    modules: OnceLock<Vec<Module>>,
}

#[derive(Debug, Serialize, serde::Deserialize)]
struct Hit {
    file: String,
    name: String,
    line: usize,
    column: usize,
    preview: String,
}

#[derive(Debug, Serialize)]
struct Module {
    name: String,
    file: String,
    deps: BTreeMap<String, BTreeSet<String>>,
}

fn registry_path(version: &str) -> Option<PathBuf> {
    use windows_sys::Win32::System::Registry::{
        HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ, RegGetValueW,
    };
    if version.is_empty()
        || version.len() > 80
        || !version
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || ".{}-_".contains(c))
    {
        return None;
    }
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<_>>();
    let installed = wide(&format!(r"SOFTWARE\EpicGames\Unreal Engine\{version}"));
    let builds = wide(r"SOFTWARE\Epic Games\Unreal Engine\Builds");
    for (hive, key, value) in [
        (HKEY_LOCAL_MACHINE, installed, wide("InstalledDirectory")),
        (HKEY_CURRENT_USER, builds, wide(version)),
    ] {
        let mut buf = [0u16; 4096];
        let mut size = std::mem::size_of_val(&buf) as u32;
        // The Win32 API takes a byte length and writes into this owned UTF-16 buffer.
        let result = unsafe {
            RegGetValueW(
                hive,
                key.as_ptr(),
                value.as_ptr(),
                RRF_RT_REG_SZ,
                std::ptr::null_mut(),
                buf.as_mut_ptr().cast(),
                &mut size,
            )
        };
        if result == 0 {
            let end = buf.iter().position(|&c| c == 0)?;
            if end != 0 {
                return Some(PathBuf::from(String::from_utf16_lossy(&buf[..end])));
            }
        }
    }
    None
}

fn preference(s: &Solution) -> PathBuf {
    app_dir()
        .join("Engines")
        .join(format!("{:x}.txt", Sha256::digest(&s.path)))
}

fn within(root: &Path, path: &Path) -> Option<PathBuf> {
    let real = path.canonicalize().ok()?;
    (real.starts_with(root) && real.is_file()).then_some(real)
}

fn build_file(f: &str) -> bool {
    f.to_ascii_lowercase().ends_with(".build.cs")
}

impl Engine {
    pub fn root(&self) -> &Path {
        &self.root
    }
    fn new(dir: &Path) -> Option<Self> {
        let base = if dir.join("Engine/Source/Runtime").is_dir() {
            dir.join("Engine")
        } else if dir.join("Source/Runtime").is_dir() {
            dir.to_owned()
        } else if dir.ends_with("Source") && dir.join("Runtime").is_dir() {
            dir.parent()?.to_owned()
        } else {
            return None;
        };
        let root = base.canonicalize().ok()?;
        if !root.join("Source").canonicalize().ok()?.starts_with(&root) {
            return None;
        }
        Some(Self {
            root,
            files: OnceLock::new(),
            stamps: OnceLock::new(),
            types: OnceLock::new(),
            modules: OnceLock::new(),
        })
    }
    pub fn discover(s: &Solution) -> Option<Arc<Self>> {
        if let Some(engine) = fs::read_to_string(preference(s))
            .ok()
            .and_then(|p| Self::new(Path::new(&p)))
        {
            return Some(Arc::new(engine));
        }
        let mut project = Path::new(&s.path).with_extension("uproject");
        if !project.is_file() {
            project = fs::read_dir(&s.root)
                .ok()?
                .flatten()
                .map(|d| d.path())
                .find(|p| {
                    p.extension()
                        .is_some_and(|e| e.eq_ignore_ascii_case("uproject"))
                })?;
        }
        let path = within(&s.root.canonicalize().ok()?, &project)?;
        if fs::metadata(&path).ok()?.len() > MAX_BYTES {
            return None;
        }
        let text = fs::read_to_string(path).ok()?;
        let info: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()?;
        let version = info["EngineAssociation"].as_str()?;
        let install = registry_path(version)?;
        Self::new(&install).map(Arc::new)
    }
    pub fn choose(s: &Solution) -> Result<Value> {
        let Some(folder) = rfd::FileDialog::new()
            .set_title("Unreal Engine · UE / Engine / Source")
            .pick_folder()
        else {
            return Ok(Value::Null);
        };
        let engine =
            Self::new(&folder).context("Engine/Source/Runtime 폴더를 찾을 수 없습니다.")?;
        let config = preference(s);
        fs::create_dir_all(config.parent().unwrap())?;
        fs::write(config, display(&engine.root))?;
        Ok(json!(true))
    }
    pub fn info(&self) -> Value {
        json!({"root":display(&self.root),"label":self.root.parent().and_then(Path::file_name).and_then(|f|f.to_str()).unwrap_or("UE")})
    }

    fn files(&self) -> &[String] {
        self.files.get_or_init(|| {
            let mut files = vec![];
            let mut stamps = BTreeMap::new();
            for part in ["Source", "Plugins"] {
                let dir = self.root.join(part);
                if !dir.canonicalize().is_ok_and(|p| p.starts_with(&self.root)) {
                    continue;
                }
                for entry in WalkDir::new(&dir)
                    .follow_links(false)
                    .into_iter()
                    .filter_entry(|e| {
                        let name = e.file_name().to_string_lossy();
                        !e.file_type().is_dir()
                            || !matches!(
                                name.as_ref(),
                                "ThirdParty"
                                    | "Intermediate"
                                    | "Binaries"
                                    | "Content"
                                    | "Saved"
                                    | "Resources"
                                    | "DerivedDataCache"
                                    | "Build"
                                    | ".git"
                            )
                    })
                    .flatten()
                {
                    if !entry.file_type().is_file() {
                        continue;
                    }
                    let Ok(relative) = entry.path().strip_prefix(&self.root) else {
                        continue;
                    };
                    let path = relative.to_string_lossy().replace('\\', "/");
                    if part == "Plugins" && !path.contains("/Source/") {
                        continue;
                    }
                    if symbols::supported(&path)
                        && !path.ends_with(".generated.h")
                        && !path.ends_with(".gen.cpp")
                    {
                        let name = format!("{PREFIX}{path}");
                        if header(&name)
                            && let Ok(meta) = entry.metadata()
                            && let Ok(modified) = meta.modified()
                            && let Ok(ts) = modified.duration_since(std::time::UNIX_EPOCH)
                        {
                            stamps.insert(name.clone(), (meta.len(), ts.as_nanos() as u64));
                        }
                        files.push(name)
                    }
                }
            }
            let _ = self.stamps.set(stamps);
            files.sort_unstable();
            files
        })
    }
    pub fn path(&self, file: &str) -> Result<PathBuf> {
        ensure!(
            self.files()
                .binary_search_by(|s| s.as_str().cmp(file))
                .is_ok(),
            "등록된 엔진 소스만 열 수 있습니다."
        );
        within(
            &self.root,
            &self
                .root
                .join(file.strip_prefix(PREFIX).context("엔진 경로 오류")?),
        )
        .context("엔진 소스 범위를 벗어난 경로입니다.")
    }
    fn source(&self, file: &str) -> Option<String> {
        let path = self.path(file).ok()?;
        if fs::metadata(&path).ok()?.len() > MAX_BYTES {
            return None;
        }
        let data = fs::read(path).ok()?;
        String::from_utf8(data)
            .map(|s| s.trim_start_matches('\u{feff}').replace("\r\n", "\n"))
            .or_else(|e| document::decode(e.as_bytes()).map(|d| d.0.replace("\r\n", "\n")))
            .ok()
    }
    fn units(&self, file: &str) -> Result<Value> {
        let first = self.path(file)?;
        let doc = document::read(&first)?;
        let mut units = vec![symbols::parse(file, &doc.text)?];
        let stem = Path::new(file).file_stem();
        let module = module_dir(file);
        let mut pairs = self
            .files()
            .iter()
            .filter(|other| {
                if *other == file || !module_dir(other).eq_ignore_ascii_case(module) {
                    return false;
                }
                let p = Path::new(other);
                p.file_stem() == stem
                    && matches!(
                        p.extension().and_then(|x| x.to_str()),
                        Some("cpp" | "h" | "hpp")
                    )
            })
            .collect::<Vec<_>>();
        pairs.sort_by_key(|f| {
            !f.contains("/Public/") && !f.contains("/Private/") && !f.contains("/Classes/")
        });
        for other in pairs.into_iter().take(3) {
            if let Some(data) = self.source(other)
                && let Ok(u) = symbols::parse(other, &data)
            {
                units.push(u)
            }
        }
        Ok(json!(units))
    }

    // Keep ordering stable and cap parallel disk reads, even for very large installations.
    fn collect_sources<T: Send>(
        &self,
        accepts: impl Fn(&str) -> bool,
        limit: usize,
        read: impl Fn(&str, &str, &mut Vec<T>) + Sync,
    ) -> Vec<T> {
        let files = self
            .files()
            .iter()
            .filter(|f| accepts(f))
            .collect::<Vec<_>>();
        std::thread::scope(|scope| {
            let jobs = files
                .chunks(files.len().div_ceil(4).max(1))
                .map(|part| {
                    let read = &read;
                    scope.spawn(move || {
                        let mut rows = Vec::new();
                        for f in part {
                            if let Some(src) = self.source(f) {
                                read(f, &src, &mut rows)
                            }
                            if rows.len() >= limit {
                                break;
                            }
                        }
                        rows
                    })
                })
                .collect::<Vec<_>>();
            jobs.into_iter()
                .flat_map(|j| j.join().unwrap_or_default())
                .take(limit)
                .collect()
        })
    }

    fn index_types(&self) -> &[Hit] {
        self.types.get_or_init(|| {
            self.files();
            let stamps = self.stamps.get().unwrap();
            let cache = crate::cache::path("engine", &display(&self.root));
            type Types = (BTreeMap<String, (u64, u64)>, Vec<Hit>);
            let (old, mut hits): Types = crate::cache::read(&cache);
            let unchanged = |f: &str| stamps.get(f).is_some_and(|stamp| old.get(f) == Some(stamp));
            hits.retain(|h| unchanged(&h.file));
            hits.extend(self.collect_sources(
                |f| header(f) && !unchanged(f),
                usize::MAX,
                type_hits,
            ));
            hits.sort_by(|a, b| a.file.cmp(&b.file).then(a.line.cmp(&b.line)));
            if stamps != &old {
                crate::cache::put(&cache, &(stamps, &hits))
            }
            hits
        })
    }
    fn lookup(&self, name: &str) -> Vec<&str> {
        let short = if name.starts_with(['U', 'A', 'I', 'S', 'F', 'E', 'T']) {
            &name[1..]
        } else {
            name
        };
        let mut hits = vec![];
        for f in self.files().iter().filter(|f| header(f)) {
            let stem = Path::new(f)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("");
            if (stem == short || stem == name)
                && let Some(source) = self.source(f)
            {
                let mut rows = vec![];
                type_hits(f, &source, &mut rows);
                if rows.iter().any(|h| h.name == name) {
                    hits.push(f.as_str())
                }
            }
        }
        if hits.is_empty() {
            hits.extend(
                self.index_types()
                    .iter()
                    .filter(|h| h.name == name)
                    .map(|h| h.file.as_str()),
            );
        }
        hits
    }
    pub fn query(&self, cmd: &str, args: &Value) -> Result<Value> {
        if cmd == "engineUnits" {
            return self.units(string(args, "file")?);
        }
        let q = string(args, "query")?.trim();
        ensure!(q.len() <= 180, "검색어가 너무 깁니다.");
        if cmd == "engineLookup" {
            ensure!(!q.is_empty(), "타입 이름이 필요합니다.");
            return Ok(json!(self.lookup(q)));
        }
        let mode = string(args, "mode")?;
        let offset = page_offset(args)?;
        let end = offset + LIMIT;
        let filter = args["folder"].as_str().unwrap_or_default().to_lowercase();
        let accepts = |f: &str| filter.is_empty() || f.to_lowercase().contains(&filter);
        let key = q.to_lowercase();
        let leaf = key.rsplit('/').next().unwrap_or("");
        let mut hits = vec![];
        let partial;
        match mode {
            "files" => {
                let mut files = self
                    .files()
                    .iter()
                    .filter(|f| accepts(f) && (q.is_empty() || f.to_lowercase().contains(&key)))
                    .collect::<Vec<_>>();
                files.sort_by_cached_key(|f| {
                    let name = f.rsplit('/').next().unwrap_or("").to_lowercase();
                    (
                        name != leaf,
                        !name.starts_with(leaf),
                        !f.starts_with("UE:/Source/Runtime/"),
                        f.len(),
                    )
                });
                partial = files.len() > end;
                for f in files.into_iter().skip(offset).take(LIMIT) {
                    hits.push(json!({"file":f,"line":1}))
                }
            }
            "types" | "derived" => {
                let mut rows = self
                    .index_types()
                    .iter()
                    .filter(|h| {
                        accepts(&h.file)
                            && if mode == "derived" {
                                h.preview.split_once(':').is_some_and(|(_, bases)| {
                                    bases
                                        .split(|c: char| !c.is_alphanumeric() && c != '_')
                                        .any(|b| b == q)
                                })
                            } else {
                                h.name.to_lowercase().contains(&key)
                            }
                    })
                    .collect::<Vec<_>>();
                rows.sort_by_cached_key(|h| {
                    (
                        h.name != q,
                        !h.name.to_lowercase().starts_with(&key),
                        h.name.len(),
                    )
                });
                partial = rows.len() > end;
                hits = rows
                    .into_iter()
                    .skip(offset)
                    .take(LIMIT)
                    .map(|h| json!(h))
                    .collect()
            }
            "implementation" => {
                let header = string(args, "file")?;
                self.path(header)?;
                let module = module_dir(header);
                let (owner, method) = q.rsplit_once("::").context("Expected type and method")?;
                hits = self.collect_sources(
                    |f| f.ends_with(".cpp") && module_dir(f) == module,
                    8,
                    |file, src, hits| {
                        if src.contains(q)
                            && symbols::parse(file, src).is_ok_and(|u| u.implements(owner, method))
                        {
                            hits.push(json!({"file":file}))
                        }
                    },
                );
                partial = hits.len() >= 8;
            }
            "calls" => {
                ensure!(
                    q.chars().count() >= 2 && q.chars().all(|c| c.is_alphanumeric() || c == '_'),
                    "함수 이름을 입력하세요."
                );
                hits = self.collect_sources(accepts, end + 1, |file, src, rows| {
                    if src.contains(q)
                        && let Ok(unit) = symbols::parse(file, src)
                    {
                        unit.call_sites(q, rows, end + 1)
                    }
                });
                partial = hits.len() > end;
                hits = hits.into_iter().skip(offset).take(LIMIT).collect();
            }
            "text" => {
                ensure!(q.chars().count() >= 2, "두 글자 이상 입력하세요.");
                hits = self.collect_sources(accepts, end + 1, |file, src, hits| {
                    text_hits(file, src, q, hits, end + 1)
                });
                partial = hits.len() > end;
                hits = hits.into_iter().skip(offset).take(LIMIT).collect();
            }
            _ => bail!("Unknown source search"),
        }
        Ok(json!({"hits":hits,"limited":partial,"total":self.files().len()}))
    }
}

fn module_dir(file: &str) -> &str {
    for separator in ["/Public/", "/Classes/", "/Private/", "/Internal/"] {
        if let Some((path, _)) = file.split_once(separator) {
            return path;
        }
    }
    file.rsplit_once('/').map_or("", |(path, _)| path)
}
fn header(file: &str) -> bool {
    file.ends_with(".h") || file.ends_with(".hpp")
}
static TYPE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r"(?m)^[\t ]*(?:class|struct|enum(?:\s+class)?)\s+(?:\w+_API\s+)?([A-Za-z_]\w*)\s*(?:final\s*)?(?::[^{;]{1,600})?\s*\{"
).unwrap()
});

fn type_hits(file: &str, source: &str, out: &mut Vec<Hit>) {
    let mut offset = 0;
    let mut line = 1;
    for cap in TYPE.captures_iter(source) {
        let name = cap.get(1).unwrap();
        let before = &source[offset..name.start()];
        line += before.bytes().filter(|&b| b == b'\n').count();
        offset = name.start();
        let column = source[..offset].rsplit('\n').next().unwrap_or("").len();
        let preview = cap[0]
            .trim_end_matches('{')
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        out.push(Hit {
            file: file.into(),
            name: name.as_str().into(),
            line,
            column,
            preview,
        })
    }
}

fn page_offset(args: &Value) -> Result<usize> {
    let n = args["offset"].as_u64().unwrap_or_default();
    ensure!(n <= 100_000, "검색 범위를 좁혀 주세요.");
    Ok(n as usize)
}
fn text_hits(file: &str, src: &str, q: &str, hits: &mut Vec<Value>, limit: usize) {
    if !src.contains(q) {
        return;
    }
    let ident = |c: char| c == '_' || c.is_alphanumeric();
    let word = q.chars().all(ident);
    for (i, row) in src.lines().enumerate() {
        for (column, _) in row.match_indices(q) {
            if word
                && (row[..column].chars().next_back().is_some_and(ident)
                    || row[column + q.len()..].chars().next().is_some_and(ident))
            {
                continue;
            }
            hits.push(json!({"file":file,"name":q,"line":i+1,"column":column,
                "preview":row.trim().chars().take(240).collect::<String>()}));
            if hits.len() >= limit {
                return;
            }
        }
    }
}

pub fn project_text(s: &Solution, a: &Value) -> Result<Value> {
    let q = string(a, "query")?;
    let offset = page_offset(a)?;
    let end = offset + LIMIT;
    ensure!(
        !q.trim().is_empty() && q.len() <= 180,
        "검색어가 필요합니다."
    );
    let mut seen = BTreeSet::new();
    let mut hits = vec![];
    for (i, p) in s.projects.iter().enumerate() {
        for f in &p.files {
            if !symbols::supported(f) || !seen.insert(f) || f.starts_with("Intermediate/") {
                continue;
            }
            if let Some(buffer) = a["buffers"][f].as_str() {
                text_hits(f, buffer, q, &mut hits, end + 1)
            } else if let Ok(path) = s.file(i, f)
                && let Ok(doc) = document::read(&path)
            {
                text_hits(f, &doc.text, q, &mut hits, end + 1)
            }
            if hits.len() > end {
                return Ok(json!({"hits":&hits[offset..end],"limited":true}));
            }
        }
    }
    Ok(json!({"hits":hits.get(offset..).unwrap_or_default(),"limited":false}))
}

static COMMENTS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)/\*.*?\*/|//[^\n]*").unwrap());
static RULES: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r"(?s)\b(PublicDependencyModuleNames|PrivateDependencyModuleNames|DynamicallyLoadedModuleNames)\s*\.\s*Add(?:Range)?\s*\(([^;]+)\)\s*;"
).unwrap()
});
static LITERAL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#""([A-Za-z_][A-Za-z_0-9.]*)""#).unwrap());

fn module(file: &str, text: &str) -> Module {
    let leaf = file.rsplit('/').next().unwrap_or(file);
    let name = leaf[..leaf.len() - ".Build.cs".len()].to_string();
    let mut deps: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for cap in RULES.captures_iter(&COMMENTS.replace_all(text, " ")) {
        let scope = match &cap[1] {
            "PublicDependencyModuleNames" => "Public",
            "PrivateDependencyModuleNames" => "Private",
            _ => "Dynamic",
        };
        for m in LITERAL.captures_iter(&cap[2]) {
            if m[1] != name {
                deps.entry(m[1].into()).or_default().insert(scope.into());
            }
        }
    }
    Module {
        name,
        file: file.into(),
        deps,
    }
}

pub fn modules(s: &Solution, a: &Value) -> Result<Value> {
    let mut project = vec![];
    let mut seen = BTreeSet::new();
    for (i, p) in s.projects.iter().enumerate() {
        for f in p.files.iter().filter(|f| build_file(f)) {
            if !seen.insert(f) {
                continue;
            }
            if let Some(src) = a["buffers"][f].as_str() {
                project.push(module(f, src))
            } else if let Ok(doc) = document::read(&s.file(i, f)?) {
                project.push(module(f, &doc.text))
            }
        }
    }
    let engine = s.engine.as_ref().map(|e| {
        e.modules.get_or_init(|| {
            e.collect_sources(build_file, usize::MAX, |f, src, rows| {
                rows.push(module(f, src))
            })
        })
    });
    Ok(json!({"project":project,"engine":engine}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_literal_build_rules() {
        let m = module(
            "Game/Test.Build.cs",
            r#"
        PublicDependencyModuleNames.AddRange(new string[] { "Core", "Engine" });
        // PrivateDependencyModuleNames.Add("Secret");
        PrivateDependencyModuleNames.Add("Slate");
        DynamicallyLoadedModuleNames.AddRange(new[] {"Optional"});
        "#,
        );
        assert_eq!(m.name, "Test");
        assert_eq!(m.deps.len(), 4);
        assert!(m.deps["Slate"].contains("Private"));
        assert!(m.deps["Optional"].contains("Dynamic"));
    }
    #[test]
    fn catalog_only_allows_source_files() -> Result<()> {
        let d = tempfile::tempdir()?;
        let dir = d.path().join("Engine/Source/Runtime/Demo");
        fs::create_dir_all(dir.join("Public"))?;
        fs::create_dir_all(dir.join("Private"))?;
        fs::create_dir_all(dir.join("ThirdParty"))?;
        fs::write(
            dir.join("Public/Example.h"),
            "class DEMO_API UExample : public UParent\n{\npublic:\n void Tick();\n};",
        )?;
        fs::write(dir.join("Private/Example.cpp"), "void UExample::Tick() {}")?;
        fs::write(dir.join("ThirdParty/Secret.h"), "ignored")?;
        let e = Engine::new(d.path()).unwrap();
        assert_eq!(e.files().len(), 2);
        assert!(
            e.path("UE:/Source/Runtime/Demo/../Demo/Public/Example.h")
                .is_err()
        );
        assert!(
            e.path("UE:/Source/Runtime/Demo/ThirdParty/Secret.h")
                .is_err()
        );
        let files = e.lookup("UExample");
        assert_eq!(files.len(), 1);
        assert_eq!(e.units(files[0])?.as_array().unwrap().len(), 2);
        assert_eq!(
            e.query("engineSearch", &json!({"mode":"derived","query":"UParent"}))?["hits"][0]["name"],
            "UExample"
        );
        Ok(())
    }
    #[test]
    fn refs_include_byte_positions() {
        let mut hits = vec![];
        text_hits(
            "test.cpp",
            "한글 Run(); Run(); DoRun();",
            "Run",
            &mut hits,
            LIMIT,
        );
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[1]["column"], 14)
    }
}
