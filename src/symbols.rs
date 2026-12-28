mod control;
mod highlight;
use crate::{document, solution::Solution};
use anyhow::{Context, Result, ensure};
pub use control::blueprint;
use regex::Regex;
use serde::Serialize;
use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
    sync::LazyLock,
};
use tree_sitter::{Node, Parser};

#[derive(Serialize, Debug, Default)]
pub struct Member {
    name: String,
    kind: &'static str,
    ty: String,
    args: String,
    access: &'static str,
    line: usize,
    end: usize,
    body: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    name_pos: Option<(usize, usize)>,
    calls: BTreeSet<String>,
    invocations: Vec<Invocation>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    addresses: Vec<(String, String, usize, usize)>,
    #[serde(skip_serializing_if = "String::is_empty")]
    reflection: String,
    qualified: Vec<(String, String, usize, usize)>,
    sites: BTreeMap<String, usize>,
    uses: BTreeMap<String, Vec<usize>>,
    locals: Vec<(String, String, usize)>,
    steps: Vec<Step>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    refs: Vec<(String, usize, usize, &'static str, usize)>,
    #[serde(skip_serializing_if = "String::is_empty")]
    doc: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    declaration: String,
}

#[derive(Serialize, Debug)]
struct Invocation {
    name: String,
    receiver: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    arguments: Vec<String>,
    argc: usize,
    line: usize,
    column: usize,
    utf16: usize,
}
#[derive(Serialize, Debug)]
struct Step {
    line: usize,
    column: usize,
    end: usize,
    kind: &'static str,
    label: String,
    depth: u32,
}
#[derive(Serialize, Debug)]
pub struct Class {
    name: String,
    kind: String,
    line: usize,
    bases: Vec<String>,
    members: Vec<Member>,
}
#[derive(Serialize, Debug)]
pub struct Unit {
    pub file: String,
    pub classes: Vec<Class>,
    pub partial: bool,
    includes: Vec<(String, usize)>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    roles: Vec<(usize, &'static str)>,
}

fn text<'a>(n: Node, s: &'a str) -> &'a str {
    s.get(n.byte_range()).unwrap_or("")
}
fn field<'a>(n: Node, k: &str, s: &'a str) -> &'a str {
    n.child_by_field_name(k).map_or("", |c| text(c, s))
}
fn kids(n: Node) -> Vec<Node> {
    let mut c = n.walk();
    n.named_children(&mut c).collect()
}
fn inner<'a>(node: Node<'a>, kind: &str) -> Option<Node<'a>> {
    kids(node).into_iter().find(|c| c.kind() == kind)
}
fn tidy(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}
fn ln(n: Node) -> usize {
    n.start_position().row + 1
}

// Blank reflection annotations, preserving newlines and byte offsets for editor navigation.
static ANNOTATION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"\b(?:UCLASS|USTRUCT|UINTERFACE|UENUM|UPROPERTY|UFUNCTION|UPARAM|UMETA|UE_DEPRECATED|GENERATED_[A-Z_]*BODY|DECLARE_[A-Za-z0-9_]+)\s*\(|\b(?:[A-Z0-9_]+_API|FORCEINLINE|FORCEINLINE_DEBUGGABLE|UE_NODISCARD|PURE_VIRTUAL_API)\b"#).unwrap()
});
fn clean_cpp(src: &str) -> String {
    let mut b = src.as_bytes().to_vec();
    let mut last = 0;
    for m in ANNOTATION.find_iter(src) {
        if m.start() < last {
            continue;
        }
        let mut end = m.end();
        if m.as_str().ends_with('(') {
            let (mut depth, mut quote, mut esc) = (1, false, false);
            for &c in &b[end..] {
                end += 1;
                if quote && esc {
                    esc = false;
                    continue;
                }
                if quote && c == b'\\' {
                    esc = true;
                    continue;
                }
                if c == b'"' {
                    quote = !quote;
                }
                if !quote {
                    if c == b'(' {
                        depth += 1;
                    }
                    if c == b')' {
                        depth -= 1;
                    }
                    if depth == 0 {
                        break;
                    }
                }
            }
            if depth != 0 {
                continue;
            }
        }
        for c in &mut b[m.start()..end] {
            if *c != b'\n' && *c != b'\r' {
                *c = b' '
            }
        }
        last = end;
    }
    String::from_utf8(b).unwrap()
}
fn simple_node(mut cursor: Node) -> Node {
    for _ in 0..15 {
        if let Some(inner) = cursor
            .child_by_field_name("declarator")
            .or_else(|| cursor.child_by_field_name("name"))
        {
            cursor = inner
        } else if cursor.kind() == "reference_declarator"
            && let Some(c) = cursor.named_child(0)
        {
            cursor = c
        } else {
            break;
        }
    }
    cursor
}
fn simple(n: Node, s: &str) -> String {
    text(simple_node(n), s).to_owned()
}
fn access(n: Node, s: &str, default: &'static str) -> &'static str {
    for k in kids(n).into_iter().filter(|v| v.kind() == "modifier") {
        match text(k, s) {
            "public" => return "+",
            "private" => return "-",
            "protected" => return "#",
            "internal" => return "~",
            _ => {}
        }
    }
    default
}
fn scan_body(n: Node, s: &str, m: &mut Member, depth: u32) {
    if depth > 80 {
        return;
    }
    let kind = match n.kind() {
        "if_statement" | "switch_statement" | "case_statement" | "switch_section" => "분기",
        "while_statement" | "do_statement" | "for_statement" | "for_range_loop"
        | "foreach_statement" => "반복",
        "declaration" | "local_declaration_statement" => "선언",
        "return_statement" | "co_return_statement" => "반환",
        "break_statement" | "continue_statement" | "throw_statement" | "goto_statement" => "이동",
        "expression_statement" | "arrow_expression_clause" => {
            match n.named_child(0).map(|c| c.kind()) {
                Some(
                    "assignment_expression"
                    | "update_expression"
                    | "postfix_unary_expression"
                    | "prefix_unary_expression",
                ) => "대입",
                Some("call_expression" | "invocation_expression" | "await_expression") => "호출",
                _ => "실행",
            }
        }
        _ => "",
    };
    if !kind.is_empty() {
        let block = matches!(kind, "분기" | "반복");
        let label = if block {
            let parts = text(n, s).lines().next().unwrap_or_default().trim();
            parts.trim_end_matches('{').trim().to_owned()
        } else {
            tidy(text(n, s))
        };
        let mut short = label.chars().take(130).collect::<String>();
        if short.len() < label.len() {
            short.push('…');
        }
        m.steps.push(Step {
            kind,
            label: short,
            line: ln(n),
            column: n.start_position().column,
            end: if block {
                ln(n)
            } else {
                n.end_position().row + 1
            },
            depth,
        });
    }
    match n.kind() {
        "pointer_expression" if text(n, s).starts_with('&') => {
            // Delegate bindings and timers frequently take a member's address.
            if let Some(q) = n.child_by_field_name("argument")
                && q.kind() == "qualified_identifier"
                && let (Some(owner), Some(name)) = (
                    q.child_by_field_name("scope"),
                    q.child_by_field_name("name"),
                )
            {
                m.addresses.push((
                    tidy(text(owner, s)),
                    tidy(text(name, s)),
                    ln(name),
                    name.start_position().column,
                ));
            }
        }
        "call_expression" | "invocation_expression" => {
            if let Some(fun) = n.child_by_field_name("function") {
                let v = fun
                    .child_by_field_name("field")
                    .or_else(|| fun.child_by_field_name("name"))
                    .unwrap_or(fun);
                let t = simple(v, s)
                    .split('<')
                    .next()
                    .unwrap_or_default()
                    .to_owned();
                if !t.is_empty() && t.len() < 100 {
                    m.sites.entry(t.clone()).or_insert(ln(v));
                    let receiver = ["expression", "argument", "scope"]
                        .iter()
                        .find_map(|k| fun.child_by_field_name(k))
                        .or_else(|| {
                            if fun.kind() == "conditional_access_expression" {
                                fun.child_by_field_name("condition")
                            } else {
                                None
                            }
                        })
                        .map(|r| tidy(text(r, s)))
                        .unwrap_or_default();
                    let argc = n.child_by_field_name("arguments").map_or(0, |a| {
                        kids(a).iter().filter(|c| c.kind() != "comment").count()
                    });
                    let column = v.start_position().column;
                    let utf16 = s[v.start_byte() - column..v.start_byte()]
                        .encode_utf16()
                        .count();
                    m.invocations.push(Invocation {
                        name: t.clone(),
                        receiver,
                        arguments: n
                            .child_by_field_name("arguments")
                            .map(|a| {
                                kids(a)
                                    .into_iter()
                                    .filter(|c| c.kind() != "comment")
                                    .take(12)
                                    .map(|arg| tidy(text(arg, s)).chars().take(160).collect())
                                    .collect()
                            })
                            .unwrap_or_default(),
                        argc,
                        line: ln(v),
                        column,
                        utf16,
                    });
                    m.calls.insert(t);
                }
            }
        }
        "member_access_expression" | "field_expression" => {
            if let Some(v) = n
                .child_by_field_name("field")
                .or_else(|| n.child_by_field_name("name"))
            {
                let receiver = n
                    .child_by_field_name("expression")
                    .or_else(|| n.child_by_field_name("argument"));
                if let Some(r) = receiver {
                    m.qualified.push((
                        simple(v, s),
                        tidy(text(r, s)),
                        ln(v),
                        v.start_position().column,
                    ));
                }
            }
        }
        "identifier" | "field_identifier" => {
            let lines = m.uses.entry(text(n, s).to_owned()).or_default();
            if lines.last() != Some(&ln(n)) {
                lines.push(ln(n))
            }
        }
        "declaration" | "variable_declaration" => {
            let ty = field(n, "type", s);
            for d in declarators(n) {
                let name = simple(d, s);
                if !name.is_empty() && name.len() < 120 {
                    m.locals.push((name, tidy(ty), ln(d)));
                }
            }
        }
        _ => {}
    }
    let mut walk = n.walk();
    for c in n.named_children(&mut walk) {
        scan_body(c, s, m, depth + 1)
    }
}
fn declarators(n: Node) -> Vec<Node> {
    if n.kind() == "variable_declaration" {
        return kids(n)
            .into_iter()
            .filter(|a| a.kind() == "variable_declarator")
            .collect();
    }
    let mut c = n.walk();
    n.children_by_field_name("declarator", &mut c).collect()
}
// The identifier may follow attributes, a multiline return type or a C++ qualifier.
fn method_identifier<'a>(n: Node<'a>, decl: Option<Node<'a>>) -> Option<Node<'a>> {
    decl.map(simple_node)
        .or_else(|| n.child_by_field_name("name"))
}
fn method(n: Node, decl: Option<Node>, s: &str, acc: &'static str) -> Member {
    let d = decl.unwrap_or(n);
    let identifier = method_identifier(n, decl);
    let name = identifier.map_or("", |node| text(node, s)).to_owned();
    let ty = if let Some(t) = n.child_by_field_name("returns") {
        text(t, s)
    } else {
        field(n, "type", s)
    };
    let body = n.child_by_field_name("body");
    let mut member = Member {
        name,
        kind: "method",
        name_pos: identifier.map(|node| (ln(node), node.start_position().column)),
        ty: tidy(ty),
        args: tidy(field(d, "parameters", s)),
        access: acc,
        line: ln(n),
        end: n.end_position().row + 1,
        body: body.is_some(),
        ..Default::default()
    };
    if let Some(b) = body {
        scan_body(b, s, &mut member, 0);
        member.refs = control::references(b, d, s);
    }
    member
}
fn function_decl(mut d: Node) -> Option<Node> {
    loop {
        if d.kind() == "function_declarator" {
            return Some(d);
        }
        if matches!(
            d.kind(),
            "pointer_declarator"
                | "reference_declarator"
                | "init_declarator"
                | "attributed_declarator"
        ) {
            d = d
                .child_by_field_name("declarator")
                .or_else(|| d.named_child(0))?;
        } else {
            return None;
        }
    }
}
fn members(n: Node, s: &str, vis: &mut &'static str, out: &mut Vec<Member>) {
    for item in kids(n) {
        let acc = access(item, s, vis);
        match item.kind() {
            "access_specifier" => {
                *vis = match text(item, s) {
                    "public" => "+",
                    "protected" => "#",
                    _ => "-",
                }
            }
            "template_declaration"
            | "preproc_if"
            | "preproc_ifdef"
            | "preproc_else"
            | "preproc_elif" => members(item, s, vis, out),
            "method_declaration" | "constructor_declaration" | "destructor_declaration" => {
                out.push(method(item, None, s, acc))
            }
            "property_declaration" | "event_declaration" => out.push(Member {
                name: field(item, "name", s).to_owned(),
                kind: "property",
                ty: tidy(field(item, "type", s)),
                access: acc,
                line: ln(item),
                end: item.end_position().row + 1,
                ..Default::default()
            }),
            "field_declaration"
            | "event_field_declaration"
            | "declaration"
            | "function_definition" => {
                let var = inner(item, "variable_declaration").unwrap_or(item);
                for d in declarators(var) {
                    if let Some(fun) = function_decl(d) {
                        out.push(method(item, Some(fun), s, acc));
                    } else {
                        let name = simple(d, s);
                        if name.is_empty() || name.len() > 180 {
                            continue;
                        }
                        let mut ty = tidy(field(var, "type", s));
                        if d.kind() == "pointer_declarator" {
                            ty.push('*')
                        }
                        if d.kind() == "reference_declarator" {
                            ty.push('&')
                        }
                        out.push(Member {
                            name,
                            kind: "field",
                            ty,
                            access: acc,
                            line: ln(d),
                            end: item.end_position().row + 1,
                            ..Default::default()
                        });
                    }
                }
            }
            _ => {}
        }
    }
}
fn declarations(n: Node, s: &str, classes: &mut Vec<Class>, fallback: &str, depth: usize) {
    if depth > 64 {
        return;
    }
    match n.kind() {
        "class_specifier"
        | "struct_specifier"
        | "class_declaration"
        | "struct_declaration"
        | "record_declaration"
        | "interface_declaration" => {
            let Some(body) = n
                .child_by_field_name("body")
                .or_else(|| inner(n, "declaration_list"))
                .or_else(|| inner(n, "parameter_list"))
            else {
                return;
            };
            let name = field(n, "name", s);
            if name.is_empty() {
                return;
            }
            let mut ty = Class {
                name: name.to_owned(),
                kind: n.kind().split('_').next().unwrap().into(),
                line: ln(n),
                members: vec![],
                bases: vec![],
            };
            for c in kids(n) {
                if matches!(c.kind(), "base_class_clause" | "base_list") {
                    for base in kids(c)
                        .into_iter()
                        .filter(|k| !matches!(k.kind(), "access_specifier" | "comment"))
                    {
                        let label = tidy(text(base, s));
                        if !label.is_empty() {
                            ty.bases.push(label);
                        }
                    }
                }
                if c.kind() == "parameter_list" {
                    let record = n.kind() == "record_declaration";
                    for p in kids(c).into_iter().filter(|p| p.kind() == "parameter") {
                        ty.members.push(Member {
                            name: field(p, "name", s).into(),
                            ty: tidy(field(p, "type", s)),
                            kind: if record { "property" } else { "parameter" },
                            access: if record { "+" } else { "-" },
                            line: ln(p),
                            end: ln(p),
                            ..Default::default()
                        });
                    }
                }
            }
            let mut vis = if n.kind() == "struct_specifier" || n.kind() == "interface_declaration" {
                "+"
            } else {
                "-"
            };
            members(body, s, &mut vis, &mut ty.members);
            ty.members.retain(|m| !m.name.is_empty());
            classes.push(ty);
            for node in kids(body).into_iter().filter(|c| {
                matches!(
                    c.kind(),
                    "class_specifier"
                        | "struct_specifier"
                        | "class_declaration"
                        | "struct_declaration"
                        | "record_declaration"
                )
            }) {
                declarations(node, s, classes, fallback, depth + 1)
            }
        }
        "declaration" | "variable_declaration" => {
            if let Some(t) = n.child_by_field_name("type")
                && matches!(t.kind(), "class_specifier" | "struct_specifier")
            {
                declarations(t, s, classes, fallback, depth + 1);
                return;
            }
            if let Some(decl) = inner(n, "variable_declaration") {
                declarations(decl, s, classes, fallback, depth + 1);
                return;
            }
            let ty = tidy(field(n, "type", s));
            if ty.is_empty() {
                return;
            }
            for d in declarators(n) {
                let name = simple(d, s);
                if name.is_empty() || name.len() > 120 || name.contains(['(', ')', ';', '\n']) {
                    continue;
                }
                let m = if let Some(fun) = function_decl(d) {
                    method(n, Some(fun), s, "+")
                } else {
                    Member {
                        name,
                        kind: "field",
                        ty: ty.clone(),
                        access: "+",
                        line: ln(d),
                        end: ln(d),
                        ..Default::default()
                    }
                };
                let group = classes
                    .iter()
                    .position(|c| c.name == fallback && c.kind == "module")
                    .unwrap_or_else(|| {
                        classes.push(Class {
                            name: fallback.into(),
                            kind: "module".into(),
                            line: ln(n),
                            bases: vec![],
                            members: vec![],
                        });
                        classes.len() - 1
                    });
                classes[group].members.push(m)
            }
        }
        "function_definition" | "local_function_statement" => {
            let d = n.child_by_field_name("declarator").and_then(function_decl);
            let m = method(n, d, s, "+");
            if m.name.is_empty() {
                return;
            }
            let full = d.map_or("", |f| field(f, "declarator", s));
            let owner = full
                .rsplit_once("::")
                .map(|(path, _)| path.rsplit("::").next().unwrap())
                .unwrap_or(fallback);
            let index = classes
                .iter()
                .position(|c| c.name == owner)
                .unwrap_or_else(|| {
                    classes.push(Class {
                        name: owner.into(),
                        kind: if full.contains("::") {
                            "impl"
                        } else {
                            "module"
                        }
                        .into(),
                        line: ln(n),
                        bases: vec![],
                        members: vec![],
                    });
                    classes.len() - 1
                });
            classes[index].members.push(m)
        }
        "comment"
        | "preproc_def"
        | "preproc_function_def"
        | "preproc_include"
        | "compound_statement" => {}
        _ => {
            for c in kids(n) {
                declarations(c, s, classes, fallback, depth + 1)
            }
        }
    }
}
pub fn supported(file: &str) -> bool {
    matches!(
        file.rsplit('.')
            .next()
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str(),
        "h" | "hpp" | "hxx" | "cpp" | "cxx" | "cc" | "c" | "inl" | "cs"
    )
}
fn syntax(file: &str, src: &str) -> Result<(String, tree_sitter::Tree)> {
    ensure!(
        src.len() <= 4 * 1024 * 1024,
        "분석 가능한 파일은 4 MiB까지입니다."
    );
    let cs = file.to_ascii_lowercase().ends_with(".cs");
    let language = if cs {
        tree_sitter_c_sharp::LANGUAGE
    } else {
        tree_sitter_cpp::LANGUAGE
    };
    let mut parser = Parser::new();
    parser.set_language(&language.into())?;
    let code = if cs { src.to_owned() } else { clean_cpp(src) };
    let tree = parser.parse(&code, None).context("소스 구문 분석 실패")?;
    Ok((code, tree))
}

fn leading_note(lines: &[&str], line: usize) -> String {
    let mut found = Vec::new();
    for previous in lines[..(line - 1).min(lines.len())].iter().rev().take(10) {
        let v = previous.trim();
        if v.starts_with("UFUNCTION(")
            || v.starts_with("UPROPERTY(")
            || v.starts_with('[')
            || v == "*/"
        {
            continue;
        }
        if !(v.starts_with("//") || v.starts_with('*') || v.starts_with("/*")) {
            break;
        }
        let part = v
            .trim_matches(|c| matches!(c, '/' | '*' | ' '))
            .trim_start_matches("<summary>")
            .trim_end_matches("</summary>")
            .trim();
        if !part.is_empty() {
            found.push(part)
        }
        if v.starts_with("/*") {
            break;
        }
    }
    found.reverse();
    let note = found.join(" ");
    if note.chars().any(|c| ('가'..='힣').contains(&c)) {
        note.chars().take(160).collect()
    } else {
        String::new()
    }
}

pub fn parse(file: &str, src: &str) -> Result<Unit> {
    parse_unit(file, src, false)
}

impl Unit {
    pub fn call_sites(&self, name: &str, out: &mut Vec<serde_json::Value>, limit: usize) {
        for c in &self.classes {
            for member in &c.members {
                let mut emit = |line: usize, column: usize, label: &str| {
                    if out.len() < limit {
                        out.push(serde_json::json!({"file":self.file,"name":name,"line":line,"column":column,"preview":format!("{}::{}  →  {label}",c.name,member.name)}))
                    }
                };
                for s in member.invocations.iter().filter(|s| s.name == name) {
                    let prefix = if s.receiver.is_empty() {
                        String::new()
                    } else {
                        format!("{} · ", s.receiver)
                    };
                    emit(
                        s.line,
                        s.column,
                        &format!("{prefix}{name}({})", s.arguments.join(", ")),
                    )
                }
                for (owner, target, line, col) in &member.addresses {
                    if target == name {
                        emit(*line, *col, &format!("&{owner}::{target}"))
                    }
                }
            }
        }
    }
    pub fn implements(&self, owner: &str, method: &str) -> bool {
        self.classes.iter().any(|c| {
            c.kind == "impl"
                && c.name == owner
                && c.members.iter().any(|m| m.name == method && m.body)
        })
    }
}

pub fn editor_parse(file: &str, src: &str) -> Result<Unit> {
    parse_unit(file, src, true)
}

fn reflection(lines: &[&str], line: usize, name: &str) -> String {
    let Some(row) = lines.get(line.saturating_sub(1)) else {
        return String::new();
    };
    let prior = &lines[line.saturating_sub(10)..line.saturating_sub(1)];
    let mut leading = prior.join("\n");
    leading.push('\n');
    leading.push_str(row.split_once(name).map_or(*row, |x| x.0));
    let recent = leading.rsplit([';', '{', '}']).next().unwrap_or("");
    static MACRO: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?s)(?:UFUNCTION|UPROPERTY)\s*\((?:[^()]|\([^()]*\))*\)").unwrap()
    });
    MACRO
        .find_iter(recent)
        .last()
        .filter(|m| {
            !recent[..m.start()]
                .rsplit('\n')
                .next()
                .unwrap_or("")
                .contains("//")
        })
        .map(|m| tidy(m.as_str()).chars().take(600).collect())
        .unwrap_or_default()
}

fn parse_unit(file: &str, src: &str, for_editor: bool) -> Result<Unit> {
    let mut unit = Unit {
        file: file.to_owned(),
        classes: vec![],
        partial: false,
        includes: vec![],
        roles: vec![],
    };
    if !supported(file) {
        return Ok(unit);
    }
    let (code, tree) = syntax(file, src)?;
    unit.partial = tree.root_node().has_error();
    let lines: Vec<_> = src.lines().collect();
    for (i, line) in lines.iter().enumerate() {
        if let Some(path) = line
            .trim_start()
            .strip_prefix('#')
            .and_then(|s| s.trim_start().strip_prefix("include"))
        {
            let path = path.trim_start();
            if path.starts_with(['"', '<'])
                && let Some(end) = path[1..].find(['"', '>'])
            {
                unit.includes
                    .push((path[1..1 + end].replace('\\', "/"), i + 1))
            }
        }
    }
    let stem = Path::new(file)
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy();
    declarations(tree.root_node(), &code, &mut unit.classes, &stem, 0);
    if for_editor {
        unit.roles = highlight::collect(tree.root_node(), src);
    }
    for c in &mut unit.classes {
        for m in &mut c.members {
            m.doc = leading_note(&lines, m.line);
            if !file.ends_with(".cs") {
                m.reflection = reflection(&lines, m.line, &m.name);
            }
            if m.kind != "method"
                && let Some(line) = lines.get(m.line - 1)
                && line.contains(&m.name)
            {
                m.declaration = line.trim().chars().take(160).collect()
            }
        }
    }
    Ok(unit)
}

pub fn index(sln: &Solution) -> Result<serde_json::Value> {
    let mut files = BTreeMap::new();
    let mut skipped = vec![];
    for (i, p) in sln.projects.iter().enumerate() {
        skipped.extend(p.skipped.iter().map(|s| format!("{} · {s}", p.name)));
        if let Some(w) = &p.warning
            && p.skipped.is_empty()
        {
            skipped.push(format!("{} · {w}", p.name));
        }
        for f in &p.files {
            if supported(f) && !f.starts_with("Intermediate/") {
                files.entry(f).or_insert(i);
            } else if !f.ends_with("proj") {
                skipped.push(format!("Type / generated · {f}"));
            }
        }
    }
    let rows: Vec<_> = files.into_iter().collect();
    let threads = std::thread::available_parallelism().map_or(3, |n| n.get().clamp(1, 6));
    let cache = crate::cache::path("project", &sln.path);
    type Snapshot = BTreeMap<String, (String, serde_json::Value)>;
    let mut saved: Snapshot = crate::cache::read(&cache);
    let mut reused = 0;
    let mut units = vec![];
    let mut failures = vec![];
    let mut warnings = vec![];
    let mut current = Snapshot::new();
    std::thread::scope(|scope| -> Result<()> {
        let mut workers = vec![];
        let old = &saved;
        for batch in rows.chunks(rows.len().div_ceil(threads).max(1)) {
            workers.push(scope.spawn(move || {
                batch
                    .iter()
                    .map(|&(f, i)| {
                        let result = (|| -> Result<_> {
                            let doc = document::read(&sln.file(i, f)?)?;
                            let fresh = old.get(f).is_some_and(|(hash, u)| {
                                *hash == doc.hash && u["file"] == *f && u["classes"].is_array()
                            });
                            let unit = if fresh {
                                None
                            } else {
                                Some(serde_json::to_value(parse(f, &doc.text)?)?)
                            };
                            Ok((unit, doc.hash, doc.eol == "혼합"))
                        })();
                        (f, result)
                    })
                    .collect::<Vec<_>>()
            }));
        }
        for worker in workers {
            for (file, result) in worker
                .join()
                .map_err(|_| anyhow::anyhow!("Parser thread failed"))?
            {
                match result {
                    Ok((u, hash, mixed)) => {
                        if u.is_none() {
                            reused += 1
                        }
                        current.insert(file.clone(), (hash, u.unwrap_or_default()));
                        if mixed {
                            warnings.push(format!("Mixed EOL / read only · {file}"));
                        }
                    }
                    Err(e) => failures.push(format!("{file} · {e:#}")),
                }
            }
        }
        Ok(())
    })?;
    for (file, (_, u)) in &mut current {
        if u.is_null() {
            *u = saved.remove(file).unwrap().1
        }
        if u["partial"] == true {
            warnings.push(format!("Partial syntax · {file}"))
        }
    }
    if current.len() != reused || !saved.is_empty() {
        crate::cache::put(&cache, &current)
    }
    units.extend(current.into_values().map(|v| v.1));
    Ok(
        serde_json::json!({"units":units,"report":{"reused":reused,"parsed":units.len(),"skipped":skipped,"failures":failures,"warnings":warnings}}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn primary_parameter() {
        let u = parse(
            "a.cs",
            "class Endpoint(Service api) { public void Handle()=>api.Go(); }",
        )
        .unwrap();
        assert_eq!(u.classes[0].members[0].ty, "Service");
        assert_eq!(u.classes[0].members[1].invocations[0].receiver, "api");
    }
    #[test]
    fn method_identifier_positions_are_exact() {
        for (file, code, name, row) in [
            (
                "a.cs",
                "class A {\n [Obsolete]\n public void 실행() {} }",
                "실행",
                3,
            ),
            ("a.cpp", "void\n Counter::Add() {}", "Add", 2),
            (
                "a.h",
                "class A { void Tick(); void Tick(int); };",
                "Tick",
                1,
            ),
        ] {
            let unit = parse(file, code).unwrap();
            let m = unit.classes[0].members.last().unwrap();
            let col = code.lines().nth(row - 1).unwrap().rfind(name).unwrap();
            assert_eq!(m.name_pos, Some((row, col)));
            assert_eq!(m.name, name);
        }
    }
    #[test]
    fn receiver() {
        let u = parse(
            "a.cs",
            "class Caller { void Process(Store other) { other.Save(1); } }",
        )
        .unwrap();
        let x = &u.classes[0].members[0].invocations[0];
        assert_eq!(
            (x.receiver.as_str(), x.name.as_str(), x.argc),
            ("other", "Save", 1)
        );
    }
    #[test]
    fn unreal() {
        let u = parse(
            "Clock.h",
            r#"UCLASS()
class HUB_API UClock : public UBase {
GENERATED_BODY()
public:
UFUNCTION(BlueprintPure, Category="Timer")
int32 GetTime() const;
private:
UPROPERTY(meta=(BindWidget)) TObjectPtr<UTextBlock> Label;
int32 Current = 0;
};"#,
        )
        .unwrap();
        let c = &u.classes[0];
        assert_eq!(c.bases, ["UBase"]);
        assert_eq!(c.members.len(), 3, "{c:?}");
        assert_eq!(c.members[0].name, "GetTime");
        assert_eq!(c.members[0].line, 6);
        assert_eq!(c.members[1].access, "-");
        let impls = parse(
            "Clock.cpp",
            "int32 UClock::GetTime() const { int32 value=Current; Refresh(value); return value; }",
        )
        .unwrap();
        let f = &impls.classes[0].members[0];
        assert_eq!(impls.classes[0].name, "UClock");
        assert!(f.calls.contains("Refresh") && f.uses.contains_key("Current"));
        assert_eq!(f.locals[0].0, "value");
    }
    #[test]
    fn member_address_is_not_a_call() {
        let u = parse(
            "Clock.cpp",
            "void UClock::Start() { Bind(&UClock::Step); /* &UClock::Step */ }",
        )
        .unwrap();
        let start = &u.classes[0].members[0];
        assert_eq!(start.addresses, [("UClock".into(), "Step".into(), 1, 37)]);
        assert!(!start.calls.contains("Step"));
    }
    #[test]
    fn include_and_notes() {
        let u = parse("Foo.h", "#include \"Core/Thing.h\"\nclass C {\n// 플레이어 이름\nUPROPERTY()\nFString Name;\n};").unwrap();
        assert_eq!(u.includes, [("Core/Thing.h".into(), 1)]);
        let member = &u.classes[0].members[0];
        assert_eq!(member.doc, "플레이어 이름");
        assert_eq!(member.declaration, "FString Name;");
    }
    #[test]
    fn trace_lines_and_field_usage() {
        let s = "void A::Tick() {\n if (!Ready) {\n  return;\n }\n Value = 3;\n Refresh(Value);\n}";
        let u = parse("A.cpp", s).unwrap();
        let f = &u.classes[0].members[0];
        assert_eq!(f.uses["Value"], [5, 6]);
        assert_eq!(f.sites["Refresh"], 6);
        assert_eq!(
            f.steps.iter().map(|x| (x.kind, x.line)).collect::<Vec<_>>(),
            [("분기", 2), ("반환", 3), ("대입", 5), ("호출", 6)]
        );
    }
    #[test]
    fn separate_calls_on_one_line() {
        let src = r#"class C { void Run() { Log("시작"); Tick(); Tick(); } }"#;
        let u = parse("C.cs", src).unwrap();
        let steps = &u.classes[0].members[0].steps;
        assert_eq!(steps.len(), 3);
        assert_eq!(steps[1].column, src.find("Tick").unwrap());
        assert_eq!(steps[2].column, src.rfind("Tick").unwrap());
    }
    #[test]
    fn csharp() {
        let u=parse("Data.cs","namespace A; public class Cart : ICart { private decimal total; public int Id {get;set;} public void Add(int v){var x=v; total+=x; Update();} }").unwrap();
        let c = &u.classes[0];
        assert_eq!(c.members.len(), 3, "{c:?}");
        assert_eq!(c.members[1].name, "Id");
        assert!(c.members[2].calls.contains("Update"));
        assert_eq!(c.members[2].locals[0].0, "x");
        assert_eq!(c.members[0].ty, "decimal");
    }
}
