use crate::document;
use anyhow::{Context, Result, ensure};
use glob::Pattern;
use quick_xml::{Reader, XmlVersion, events::Event};
use regex::Regex;
use serde::Serialize;
use std::{
    collections::{BTreeSet, HashMap},
    fs,
    path::{Component, Path, PathBuf},
};
use walkdir::WalkDir;

#[derive(Serialize, Debug)]
pub struct Project {
    pub name: String,
    pub path: String,
    pub lang: String,
    pub files: Vec<String>,
    pub warning: Option<String>,
    pub skipped: Vec<String>,
}

#[derive(Serialize, Debug)]
pub struct Solution {
    pub name: String,
    pub path: String,
    pub projects: Vec<Project>,
    pub edges: BTreeSet<(usize, usize)>,
    #[serde(skip)]
    pub root: PathBuf,
    #[serde(skip)]
    pub engine: Option<std::sync::Arc<crate::unreal::Engine>>,
}

fn clean(path: &Path) -> PathBuf {
    let mut p = PathBuf::new();
    for part in path.components() {
        match part {
            Component::ParentDir => {
                p.pop();
            }
            Component::CurDir => {}
            other => p.push(other.as_os_str()),
        }
    }
    p
}

pub fn display(path: &Path) -> String {
    path.to_string_lossy()
        .trim_start_matches(r"\\?\")
        .to_string()
}
fn relative(root: &Path, p: &Path) -> String {
    display(p.strip_prefix(root).unwrap_or(p)).replace('\\', "/")
}
fn ext(p: &Path) -> String {
    p.extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase()
}
fn key(p: &Path) -> String {
    display(&clean(p)).replace('\\', "/").to_lowercase()
}

fn resolve(dir: &Path, root: &Path, s: &str) -> Option<PathBuf> {
    let value = s
        .trim()
        .replace("$(SolutionDir)", &(display(root) + "/"))
        .replace("$(ProjectDir)", &(display(dir) + "/"))
        .replace("$(MSBuildProjectDirectory)", &display(dir))
        .replace('\\', "/");
    if value.is_empty() || value.starts_with("//") || value.contains("$(") {
        return None;
    }
    Some(clean(&dir.join(value)))
}

fn readable(root: &Path, requested: &Path) -> Result<PathBuf> {
    ensure!(requested.starts_with(root), "솔루션 폴더 밖의 파일입니다.");
    let real = requested
        .canonicalize()
        .context("파일을 찾지 못했습니다.")?;
    ensure!(
        real.starts_with(root.canonicalize()?) && real.is_file(),
        "솔루션 폴더 밖의 링크입니다."
    );
    Ok(real)
}

// Read the XML format as data only. Normalize projects and explicit build
// dependencies into the same records as the legacy solution reader.
fn xml_records(xml: &str) -> Result<String> {
    let mut reader = Reader::from_str(xml);
    let mut result = String::new();
    let mut root = false;
    let mut active = false;
    loop {
        let event = reader.read_event()?;
        let empty = matches!(event, Event::Empty(_));
        match event {
            Event::Start(e) | Event::Empty(e) => {
                let tag = e.local_name();
                if tag.as_ref() == b"Solution" {
                    root = true;
                }
                if matches!(tag.as_ref(), b"Project" | b"BuildDependency") {
                    let attr = e
                        .try_get_attribute("Path")?
                        .or(e.try_get_attribute("Project")?)
                        .context("Missing SLNX project path")?;
                    let path = attr
                        .decoded_and_normalized_value(XmlVersion::Implicit1_0, reader.decoder())?
                        .replace('\\', "/");
                    ensure!(
                        !path.contains(['"', '\n', '\r']),
                        "Invalid SLNX project path"
                    );
                    if tag.as_ref() == b"Project" {
                        let name = Path::new(&path)
                            .file_stem()
                            .context("Invalid SLNX path")?
                            .to_string_lossy();
                        result.push_str(&format!(
                            "Project(\"XML\") = \"{name}\", \"{path}\", \"{path}\"\n"
                        ));
                        active = !empty;
                    } else if active {
                        result.push_str(&format!("ProjectSection(ProjectDependencies)\n{path} = {path}\nEndProjectSection\n"));
                    }
                }
            }
            Event::End(e) if e.local_name().as_ref() == b"Project" => active = false,
            Event::Eof => break,
            _ => (),
        }
    }
    ensure!(root && reader.buffer_position() > 0, "Invalid SLNX");
    Ok(result)
}

impl Solution {
    pub fn stamp(&self) -> u64 {
        use std::hash::{DefaultHasher, Hash, Hasher};
        let mut h = DefaultHasher::new();
        for file in
            std::iter::once(&self.path).chain(self.projects.iter().flat_map(|p| p.files.iter()))
        {
            file.hash(&mut h);
            if let Ok(m) = fs::metadata(self.root.join(file)) {
                (m.len(), m.modified().ok()).hash(&mut h);
            }
        }
        h.finish()
    }
    pub fn file(&self, i: usize, file: &str) -> Result<PathBuf> {
        let p = self.projects.get(i).context("프로젝트가 없습니다.")?;
        ensure!(
            p.files.iter().any(|f| f == file),
            "현재 프로젝트에 포함되지 않은 파일입니다."
        );
        readable(&self.root, &self.root.join(file))
    }

    pub fn open(path: &Path) -> Result<Self> {
        ensure!(
            matches!(ext(path).as_str(), "sln" | "slnx"),
            "Visual Studio .sln / .slnx 파일을 선택하세요."
        );
        let path = PathBuf::from(display(
            &path.canonicalize().context("솔루션을 찾지 못했습니다.")?,
        ));
        let root = path.parent().context("솔루션 경로 오류")?.to_owned();
        ensure!(
            fs::metadata(&path)?.len() < 32 * 1024 * 1024,
            "솔루션 파일이 너무 큽니다."
        );
        let (src, _) = document::decode(&fs::read(&path)?)?;
        let src = if ext(&path) == "slnx" {
            xml_records(&src)?
        } else {
            src
        };
        let declaration = Regex::new(
            r#"(?i)^Project\s*\(\s*"([^"]+)"\s*\)\s*=\s*"((?:[^"]|"")*)"\s*,\s*"([^"]+)"\s*,\s*"([^"]+)""#,
        )?;
        let mut projects = Vec::<Project>::new();
        let mut ids = HashMap::new();
        let mut paths = HashMap::new();
        let mut pending = vec![];
        let mut refs = vec![];
        let mut active = None;
        let mut deps = false;
        for row in src.lines().map(str::trim) {
            if let Some(c) = declaration.captures(row) {
                active = None;
                deps = false;
                let typ = c[1].to_ascii_uppercase();
                if typ.starts_with("{2150E333-") || typ.starts_with("{66A26720-") {
                    continue;
                }
                let idx = projects.len();
                ids.insert(c[4].to_ascii_uppercase(), idx);
                active = Some(idx);
                let file = resolve(&root, &root, &c[3]);
                let name = c[2].replace("\"\"", "\"");
                let mut p = Project {
                    name,
                    path: c[3].replace('\\', "/"),
                    lang: "기타".into(),
                    files: vec![],
                    warning: None,
                    skipped: vec![],
                };
                if let Some(file) = file {
                    paths.insert(key(&file), idx);
                    let extension = ext(&file);
                    p.lang = match extension.as_str() {
                        "csproj" => "C#",
                        "vcxproj" | "vcproj" => "C++",
                        "fsproj" => "F#",
                        "vbproj" => "VB",
                        "shproj" => "공유",
                        "pyproj" => "Python",
                        "esproj" | "jsproj" => "JS",
                        _ => "기타",
                    }
                    .into();
                    if extension.ends_with("proj") {
                        match load_project(&root, &file, &mut p) {
                            Ok(targets) => refs.extend(targets.into_iter().map(|t| (idx, t))),
                            Err(err) => p.warning = Some(format!("{err:#}")),
                        }
                    } else {
                        p.warning = Some("지원하지 않는 프로젝트 형식".into());
                    }
                } else {
                    p.warning = Some("해석할 수 없는 프로젝트 경로".into());
                }
                projects.push(p);
            } else if row.starts_with("ProjectSection(ProjectDependencies)") {
                deps = true;
            } else if row == "EndProjectSection" {
                deps = false;
            } else if row == "EndProject" {
                active = None;
                deps = false;
            } else if deps && let (Some(i), Some((id, _))) = (active, row.split_once('=')) {
                pending.push((i, id.trim().to_ascii_uppercase()));
            }
        }
        ensure!(
            !projects.is_empty(),
            "읽을 수 있는 프로젝트가 없는 솔루션입니다."
        );
        let mut edges = BTreeSet::new();
        for (a, id) in pending {
            if let Some(&b) = ids.get(&id)
                && a != b
            {
                edges.insert((a, b));
            }
        }
        for (a, file) in refs {
            if let Some(&b) = paths.get(&key(&file))
                && a != b
            {
                edges.insert((a, b));
            }
        }
        Ok(Self {
            name: path.file_name().unwrap().to_string_lossy().into(),
            path: display(&path),
            root,
            projects,
            edges,
            engine: None,
        })
    }
}

fn source(path: &Path) -> bool {
    matches!(
        ext(path).as_str(),
        "cs" | "cpp"
            | "cc"
            | "c"
            | "h"
            | "hpp"
            | "cxx"
            | "hxx"
            | "inl"
            | "ixx"
            | "m"
            | "mm"
            | "vb"
            | "fs"
            | "fsi"
            | "fsx"
            | "xaml"
            | "razor"
            | "cshtml"
            | "usf"
            | "ush"
            | "shader"
            | "hlsl"
            | "cginc"
            | "js"
            | "jsx"
            | "ts"
            | "tsx"
            | "py"
            | "xml"
            | "resx"
            | "props"
            | "targets"
            | "uproject"
            | "uplugin"
            | "asmdef"
            | "md"
            | "css"
            | "html"
    )
}

fn load_project(root: &Path, file: &Path, project: &mut Project) -> Result<Vec<PathBuf>> {
    let actual = readable(root, file)?;
    ensure!(
        fs::metadata(&actual)?.len() <= 128 * 1024 * 1024,
        "프로젝트 파일이 128 MiB를 넘습니다."
    );
    let dir = file.parent().unwrap();
    let project_path = relative(root, file);
    project.files.push(project_path.clone());
    let data = fs::read(&actual)?;
    let (xml, _) = document::decode(&data)?;
    let mut reader = Reader::from_str(&xml);
    let mut files = BTreeSet::new();
    let mut refs = vec![];
    let mut sdk = false;
    let mut skip_defaults = false;
    let mut flag = false;
    let mut includes = Vec::<Pattern>::new();
    let mut excludes = Vec::<Pattern>::new();
    let mut outside = 0;
    loop {
        match reader.read_event()? {
            Event::Start(e) | Event::Empty(e) => {
                let t = e.local_name();
                let tag = t.as_ref();
                if tag == b"Project" {
                    sdk = e.try_get_attribute("Sdk")?.is_some();
                    continue;
                }
                if tag == b"Sdk" {
                    sdk = true;
                    continue;
                }
                if matches!(tag, b"EnableDefaultCompileItems" | b"EnableDefaultItems") {
                    flag = true;
                    continue;
                }
                if !matches!(
                    tag,
                    b"ProjectReference"
                        | b"Compile"
                        | b"ClCompile"
                        | b"ClInclude"
                        | b"None"
                        | b"Content"
                        | b"Page"
                        | b"ApplicationDefinition"
                        | b"AdditionalFiles"
                        | b"CustomBuild"
                        | b"ShaderCompile"
                        | b"FxCompile"
                ) {
                    continue;
                }
                for a in e.attributes() {
                    let a = a?;
                    let attr = a.key.as_ref();
                    if !matches!(attr, b"Include" | b"Remove" | b"Exclude") {
                        continue;
                    }
                    let value =
                        a.decoded_and_normalized_value(XmlVersion::Implicit1_0, reader.decoder())?;
                    for item in value.split(';') {
                        let Some(path) = resolve(dir, root, item) else {
                            if attr == b"Include" && !item.is_empty() {
                                project.skipped.push(format!("Unresolved · {item}"));
                            }
                            continue;
                        };
                        if tag == b"ProjectReference" {
                            if attr == b"Include" {
                                refs.push(path);
                            }
                            continue;
                        }
                        if !path.starts_with(root) {
                            if attr == b"Include" {
                                outside += 1;
                                project.skipped.push(format!("Outside solution · {item}"));
                            }
                            continue;
                        }
                        let rel = relative(root, &path);
                        if attr != b"Include" {
                            if let Ok(glob) = Pattern::new(&rel) {
                                excludes.push(glob);
                            }
                        } else if rel.contains(['*', '?']) {
                            if let Ok(glob) = Pattern::new(&rel) {
                                includes.push(glob);
                            }
                        } else if source(&path) {
                            if path.is_file() {
                                files.insert(rel);
                            } else {
                                project.skipped.push(format!("Missing · {rel}"));
                            }
                        }
                    }
                }
            }
            Event::Text(e) if flag => {
                skip_defaults |= e.decode()?.trim().eq_ignore_ascii_case("false");
            }
            Event::End(_) => flag = false,
            Event::Eof => break,
            _ => {}
        }
    }
    let implicit = sdk && !skip_defaults && matches!(project.lang.as_str(), "C#" | "VB");
    let opts = glob::MatchOptions {
        case_sensitive: false,
        require_literal_separator: true,
        require_literal_leading_dot: false,
    };
    if implicit || !includes.is_empty() {
        let walker = WalkDir::new(dir)
            .follow_links(false)
            .into_iter()
            .filter_entry(|e| {
                if e.depth() == 0 || !e.file_type().is_dir() {
                    return true;
                }
                let n = e.file_name().to_string_lossy().to_ascii_lowercase();
                !n.starts_with('.')
                    && !matches!(
                        n.as_str(),
                        "bin"
                            | "obj"
                            | "node_modules"
                            | "library"
                            | "temp"
                            | "logs"
                            | "intermediate"
                            | "saved"
                            | "binaries"
                            | "packages"
                            | "builds"
                            | "target"
                    )
            });
        for entry in walker
            .flatten()
            .filter(|e| e.file_type().is_file() && source(e.path()))
        {
            let p = entry.path();
            let rel = relative(root, p);
            let default = match project.lang.as_str() {
                "C#" => matches!(ext(p).as_str(), "cs" | "xaml" | "razor" | "cshtml"),
                "VB" => ext(p) == "vb",
                _ => false,
            };
            if (implicit && default) || includes.iter().any(|g| g.matches_with(&rel, opts)) {
                files.insert(rel);
            }
        }
    }
    files.retain(|f| !excludes.iter().any(|g| g.matches_with(f, opts)));
    if outside > 0 {
        project.warning = Some("솔루션 외부의 소스 파일은 제외했습니다.".into());
    }
    if project.warning.is_none() && !project.skipped.is_empty() {
        project.warning = Some(format!("제외된 항목 {}", project.skipped.len()));
    }
    let mut list: Vec<_> = files.into_iter().collect();
    list.sort_by_key(|s| {
        let lower = s.to_lowercase();
        let bucket = if lower.starts_with("source/") {
            0
        } else if lower.starts_with("plugins/") {
            3
        } else if lower.starts_with("intermediate/") {
            4
        } else {
            1
        };
        (bucket, lower)
    });
    list.push(project_path);
    project.files = list;
    Ok(refs)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn xml_solution() {
        let d = tempfile::tempdir().unwrap();
        let f = d.path().join("a.slnx");
        fs::write(&f,r#"<Solution><Folder Name="/code/"><Project Path="a.csproj"><BuildDependency Project="b.csproj"/></Project><Project Path="b.csproj"/></Folder></Solution>"#).unwrap();
        let s = Solution::open(&f).unwrap();
        assert_eq!(s.projects.len(), 2);
        assert!(s.edges.contains(&(0, 1)));
    }
    #[test]
    fn detects_both_edge_sources_and_deduplicates() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        fs::create_dir(root.join("App")).unwrap();
        fs::write(
            root.join("S.sln"),
            r#"Project("{2150E333-1}") = "Folder", "Folder", "{F}"
EndProject
Project("{A}") = "My, App", "App\a.csproj", "{A}"
  ProjectSection(ProjectDependencies) = postProject
    {b} = {B}
    {C} = {C}
  EndProjectSection
EndProject
Project("{B}") = "Lib", "lib.vcxproj", "{B}"
EndProject
Project("{C}") = "Missing", "gone.fsproj", "{C}"
EndProject"#,
        )
        .unwrap();
        fs::write(root.join("App/a.csproj"),r#"<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><ProjectReference Include="..\lib.vcxproj"/><Compile Remove="No.cs"/></ItemGroup></Project>"#).unwrap();
        fs::write(
            root.join("lib.vcxproj"),
            r#"<Project><ItemGroup><ClInclude Include="a.h"/></ItemGroup></Project>"#,
        )
        .unwrap();
        for name in ["App/C.cs", "App/No.cs", "a.h", "secret.cs"] {
            fs::write(root.join(name), "").unwrap();
        }
        let s = Solution::open(&root.join("S.sln")).unwrap();
        assert_eq!(s.projects.len(), 3);
        assert_eq!(s.edges, BTreeSet::from([(0, 1), (0, 2)]));
        assert_eq!(s.projects[0].files, ["App/C.cs", "App/a.csproj"]);
        assert!(s.file(1, "a.h").is_ok());
        assert!(s.file(0, "secret.cs").is_err());
        assert!(s.projects[2].warning.is_some());
    }
    #[test]
    fn xml_only_and_cycles() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        let mut sln = String::new();
        for (a, b) in [("a", "b"), ("b", "a")] {
            sln += &format!("Project(\"T\") = \"{a}\", \"{a}.csproj\", \"{a}\"\nEndProject\n");
            fs::write(root.join(format!("{a}.csproj")),format!(r#"<Project><ItemGroup><ProjectReference Include="{b}.csproj"/></ItemGroup></Project>"#)).unwrap();
        }
        fs::write(root.join("S.sln"), sln).unwrap();
        assert_eq!(
            Solution::open(&root.join("S.sln")).unwrap().edges,
            BTreeSet::from([(0, 1), (1, 0)])
        );
    }
}
