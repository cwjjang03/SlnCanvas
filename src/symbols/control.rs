use super::*;
use anyhow::bail;
type Reference = (String, usize, usize, &'static str, usize);

// Bind unqualified names to the closest visible declaration, with explicit this->x
// kept separate from a parameter/local named x. Columns are UTF-8 byte offsets.
pub(super) fn references(body: Node, decl: Node, s: &str) -> Vec<Reference> {
    fn names(n: Node, s: &str, bindings: &mut Vec<(String, usize)>) {
        for param in kids(n) {
            if let Some(id) = param
                .child_by_field_name("name")
                .or_else(|| param.child_by_field_name("declarator"))
            {
                bindings.push((simple(id, s), ln(id)));
            }
        }
    }
    fn walk(
        n: Node,
        s: &str,
        scope: &mut Vec<(String, usize)>,
        out: &mut Vec<Reference>,
        depth: u32,
    ) {
        if depth > 80 {
            return;
        }
        let before = scope.len();
        let block = matches!(
            n.kind(),
            "compound_statement"
                | "block"
                | "for_statement"
                | "if_statement"
                | "foreach_statement"
                | "for_range_loop"
                | "while_statement"
                | "switch_statement"
        );
        match n.kind() {
            "lambda_expression" | "local_function_statement" | "class_specifier" => return,
            "declaration" | "variable_declaration" => {
                for d in declarators(n) {
                    let name = simple(d, s);
                    scope.push((name, ln(d)));
                }
            }
            "identifier" | "field_identifier" => {
                let Some(parent) = n.parent() else { return };
                let name = text(n, s);
                if name.is_empty() || name.len() > 140 || name == "this" {
                    return;
                }
                let mut expr = n;
                let mut direct = false;
                if matches!(
                    parent.kind(),
                    "field_expression" | "member_access_expression"
                ) && (parent.child_by_field_name("name") == Some(n)
                    || parent.child_by_field_name("field") == Some(n))
                {
                    if !matches!(field(parent, "argument", s), "this" | "(*this)")
                        && field(parent, "expression", s) != "this"
                    {
                        return;
                    }
                    direct = true;
                    expr = parent;
                }
                let local = if direct {
                    0
                } else {
                    scope.iter().rev().find(|v| v.0 == name).map_or(0, |v| v.1)
                };
                while let Some(p) = expr
                    .parent()
                    .filter(|p| p.kind() == "parenthesized_expression")
                {
                    expr = p
                }
                let Some(p) = expr.parent() else { return };
                let kind = match p.kind() {
                    "call_expression" | "invocation_expression"
                        if p.child_by_field_name("function") == Some(expr) =>
                    {
                        return;
                    }
                    "assignment_expression" if p.child_by_field_name("left") == Some(expr) => {
                        if field(p, "operator", s) == "=" {
                            "쓰기"
                        } else {
                            "읽기·쓰기"
                        }
                    }
                    "update_expression" => "읽기·쓰기",
                    "prefix_unary_expression" | "postfix_unary_expression"
                        if text(p, s).contains("++") || text(p, s).contains("--") =>
                    {
                        "읽기·쓰기"
                    }
                    "variable_declarator"
                    | "declaration"
                    | "init_declarator"
                    | "pointer_declarator"
                    | "reference_declarator"
                        if local == ln(n)
                            && (p.child_by_field_name("name") == Some(n)
                                || p.child_by_field_name("declarator") == Some(n)
                                || p.named_child(0) == Some(n)) =>
                    {
                        "선언"
                    }
                    "argument" if text(p, s).starts_with("out ") => "쓰기",
                    "argument" if text(p, s).starts_with("ref ") => "읽기·쓰기",
                    _ => "읽기",
                };
                out.push((
                    name.to_owned(),
                    ln(n),
                    n.start_position().column,
                    kind,
                    local,
                ));
                return;
            }
            _ => {}
        }
        let mut cur = n.walk();
        for ch in n.named_children(&mut cur) {
            walk(ch, s, scope, out, depth + 1)
        }
        if block {
            scope.truncate(before)
        }
    }
    let mut out = Vec::new();
    let mut scope = Vec::new();
    if let Some(params) = decl.child_by_field_name("parameters") {
        names(params, s, &mut scope)
    }
    walk(body, s, &mut scope, &mut out, 0);
    out
}

#[derive(Debug, Serialize)]
pub struct Flow {
    nodes: Vec<Block>,
    start: usize,
    partial: bool,
}
#[derive(Debug, Serialize)]
struct Block {
    line: usize,
    column: usize,
    end: usize,
    until: usize,
    kind: &'static str,
    label: String,
    links: Vec<(usize, String)>,
}

fn matching<'a>(
    root: Node<'a>,
    s: &str,
    line: usize,
    name: &str,
    column: Option<usize>,
    depth: u32,
) -> Option<(Node<'a>, Node<'a>)> {
    if depth > 90 || ln(root) > line || root.end_position().row + 1 < line {
        return None;
    }
    if matches!(
        root.kind(),
        "function_definition"
            | "method_declaration"
            | "constructor_declaration"
            | "destructor_declaration"
            | "local_function_statement"
    ) {
        let decl = root
            .child_by_field_name("declarator")
            .and_then(function_decl);
        if let Some(id) = method_identifier(root, decl)
            && column.map_or_else(
                || ln(root) == line,
                |col| ln(id) == line && id.start_position().column == col,
            )
            && text(id, s) == name
            && let Some(b) = root.child_by_field_name("body")
        {
            return Some((root, b));
        }
    }
    for ch in kids(root) {
        if let Some(found) = matching(ch, s, line, name, column, depth + 1) {
            return Some(found);
        }
    }
    None
}

#[derive(Clone, Copy)]
struct Exit {
    next: usize,
    stop: Option<usize>,
    again: Option<usize>,
}
impl Exit {
    fn to(self, next: usize) -> Self {
        Self { next, ..self }
    }
}
struct Builder<'a> {
    s: &'a str,
    nodes: Vec<Block>,
    partial: bool,
}
impl Builder<'_> {
    fn push(&mut self, n: Node, kind: &'static str, label: &str, target: Option<usize>) -> usize {
        let id = self.nodes.len();
        self.nodes.push(Block {
            line: ln(n),
            column: n.start_position().column,
            end: n.end_position().row + 1,
            until: n.end_position().column,
            kind,
            label: tidy(label).chars().take(200).collect(),
            links: target.into_iter().map(|i| (i, String::new())).collect(),
        });
        id
    }
    fn test(&mut self, n: Node, yes: usize, no: usize, kind: &'static str, depth: u32) -> usize {
        if depth < 85 {
            if matches!(n.kind(), "condition_clause" | "parenthesized_expression")
                && n.named_child_count() == 1
                && let Some(inner) = n.named_child(0)
            {
                return self.test(inner, yes, no, kind, depth + 1);
            }
            if matches!(n.kind(), "unary_expression" | "prefix_unary_expression")
                && text(n, self.s).starts_with('!')
                && let Some(inner) = n.named_child(0)
            {
                return self.test(inner, no, yes, kind, depth + 1);
            }
            if n.kind() == "binary_expression"
                && let Some(a) = n.child_by_field_name("left")
                && let Some(b) = n.child_by_field_name("right")
            {
                match field(n, "operator", self.s) {
                    "||" => {
                        let right = self.test(b, yes, no, kind, depth + 1);
                        return self.test(a, yes, right, kind, depth + 1);
                    }
                    "&&" => {
                        let right = self.test(b, yes, no, kind, depth + 1);
                        return self.test(a, right, no, kind, depth + 1);
                    }
                    _ => {}
                }
            }
        }
        let id = self.push(n, kind, text(n, self.s), None);
        self.nodes[id].links = vec![(yes, "예".into()), (no, "아니요".into())];
        id
    }
    fn chain(&mut self, children: Vec<Node>, exit: Exit, depth: u32) -> usize {
        children
            .into_iter()
            .rev()
            .fold(exit.next, |next, n| self.stmt(n, exit.to(next), depth + 1))
    }
    fn stmt(&mut self, n: Node, x: Exit, depth: u32) -> usize {
        if depth > 80 || self.nodes.len() > 1500 {
            self.partial = true;
            return x.next;
        }
        let src = text(n, self.s);
        let next = Some(x.next);
        match n.kind() {
            "comment" | "empty_statement" => x.next,
            "compound_statement" | "block" | "else_clause" | "switch_body" => {
                self.chain(kids(n), x, depth)
            }
            "if_statement" => {
                let yes = n
                    .child_by_field_name("consequence")
                    .map_or(x.next, |c| self.stmt(c, x, depth + 1));
                let no = n
                    .child_by_field_name("alternative")
                    .map_or(x.next, |c| self.stmt(c, x, depth + 1));
                let cond = n.child_by_field_name("condition").unwrap_or(n);
                self.test(cond, yes, no, "분기", depth)
            }
            "while_statement" | "for_statement" | "for_range_loop" | "foreach_statement"
            | "do_statement" => {
                let condition = n.child_by_field_name("condition");
                let range = matches!(n.kind(), "for_range_loop" | "foreach_statement");
                let title = condition.map(|v| text(v, self.s)).unwrap_or(if range {
                    "다음 항목이 있나?"
                } else {
                    "계속 반복"
                });
                let check = self.push(condition.unwrap_or(n), "반복", title, None);
                let mut update = check;
                let mut cur = n.walk();
                let updates: Vec<_> = n.children_by_field_name("update", &mut cur).collect();
                for ch in updates.into_iter().rev() {
                    update = self.push(ch, "대입", text(ch, self.s), Some(update))
                }
                let inner = Exit {
                    next: update,
                    stop: next,
                    again: Some(update),
                };
                let body = n
                    .child_by_field_name("body")
                    .map_or(update, |v| self.stmt(v, inner, depth + 1));
                self.nodes[check].links.push((body, "예".into()));
                if condition.is_some() || range {
                    self.nodes[check].links.push((x.next, "아니요".into()))
                }
                let mut first = if n.kind() == "do_statement" {
                    body
                } else {
                    check
                };
                let init: Vec<_> = n.children_by_field_name("initializer", &mut cur).collect();
                for ch in init.into_iter().rev() {
                    first = self.push(ch, "초기화", text(ch, self.s), Some(first))
                }
                first
            }
            "switch_statement" => {
                let cond = n
                    .child_by_field_name("condition")
                    .or_else(|| n.child_by_field_name("value"))
                    .unwrap_or(n);
                let id = self.push(cond, "선택", text(cond, self.s), None);
                let mut fall = x.next;
                let mut default = false;
                if let Some(body) = n.child_by_field_name("body") {
                    for part in kids(body)
                        .into_iter()
                        .rev()
                        .filter(|p| matches!(p.kind(), "case_statement" | "switch_section"))
                    {
                        let label = text(part, self.s)
                            .split(':')
                            .next()
                            .unwrap_or("case")
                            .trim();
                        default |= label.starts_with("default");
                        let statements = kids(part)
                            .into_iter()
                            .filter(|k| {
                                k.kind().ends_with("statement")
                                    || matches!(k.kind(), "declaration" | "block")
                            })
                            .collect();
                        fall = self.chain(
                            statements,
                            Exit {
                                next: fall,
                                stop: next,
                                again: x.again,
                            },
                            depth,
                        );
                        self.nodes[id]
                            .links
                            .push((fall, label.chars().take(44).collect()));
                    }
                }
                self.nodes[id].links.reverse();
                if !default {
                    self.nodes[id].links.push((x.next, "그 외".into()))
                }
                id
            }
            "return_statement" | "co_return_statement" | "arrow_expression_clause" => {
                self.push(n, "반환", src, None)
            }
            "throw_statement" => self.push(n, "예외", src, None),
            "break_statement" => self.push(n, "탈출", src, x.stop),
            "continue_statement" => self.push(n, "다음 반복", src, x.again),
            "goto_statement" => {
                self.partial = true;
                self.push(n, "이동", src, None)
            }
            "declaration" | "local_declaration_statement" | "variable_declaration" => {
                self.push(n, "선언", src, next)
            }
            "expression_statement" => {
                let kind = match n.named_child(0).map(|v| v.kind()) {
                    Some(
                        "assignment_expression"
                        | "update_expression"
                        | "postfix_unary_expression"
                        | "prefix_unary_expression",
                    ) => "대입",
                    Some("call_expression" | "invocation_expression" | "await_expression") => {
                        "호출"
                    }
                    _ => "실행",
                };
                self.push(n, kind, src, next)
            }
            _ => {
                self.partial = true;
                self.push(n, "세부 생략", src, next)
            }
        }
    }
}

pub fn blueprint(
    file: &str,
    src: &str,
    name: &str,
    line: usize,
    column: Option<usize>,
) -> Result<Flow> {
    let (code, tree) = syntax(file, src)?;
    let Some((f, body)) = matching(tree.root_node(), &code, line, name, column, 0) else {
        bail!("해당 위치에서 함수 본문을 찾지 못했습니다. 다시 분석해 주세요.")
    };
    let mut b = Builder {
        s: &code,
        nodes: Vec::new(),
        partial: false,
    };
    let end = b.push(body, "종료", "함수 끝", None);
    b.nodes[end].line = body.end_position().row + 1;
    b.nodes[end].column = body.end_position().column.saturating_sub(1);
    let first = b.stmt(
        body,
        Exit {
            next: end,
            stop: None,
            again: None,
        },
        0,
    );
    let start = b.push(f, "시작", &format!("{name}()"), Some(first));
    if let Some(col) = column {
        b.nodes[start].line = line;
        b.nodes[start].column = col;
    }
    Ok(Flow {
        nodes: b.nodes,
        start,
        partial: b.partial,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pick_exact_overload_on_a_shared_line() {
        let code = "class A { void Run() { X(); } void Run(int n) { Y(); } }";
        let f = blueprint("A.cs", code, "Run", 1, code.rfind("Run")).unwrap();
        assert_eq!(f.nodes[f.nodes[f.start].links[0].0].label, "Y();");
    }
    #[test]
    fn short_circuit_and_early_return() {
        let f = blueprint(
            "A.cpp",
            "void A::Tick() { if(done || !Ready()) return; done=true; Send(); }",
            "Tick",
            1,
            None,
        )
        .unwrap();
        let a = &f.nodes[f.nodes[f.start].links[0].0];
        assert_eq!(a.label, "done");
        let b = &f.nodes[a.links[1].0];
        assert_eq!(b.label, "Ready()");
        assert_eq!(b.links[1].0, a.links[0].0);
        assert!(f.nodes[a.links[0].0].links.is_empty());
        assert_eq!(f.nodes[b.links[0].0].kind, "대입")
    }
    #[test]
    fn nested_if_else_joins_after_branches() {
        let f = blueprint(
            "Foo.cs",
            "class X { void Run(){ if (x && !y) Send(); else Wait(); Done(); } }",
            "Run",
            1,
            None,
        )
        .unwrap();
        let a = &f.nodes[f.nodes[f.start].links[0].0];
        assert_eq!(a.label, "x");
        let b = &f.nodes[a.links[0].0];
        assert_eq!(b.label, "y");
        assert_eq!(b.links[0].0, a.links[1].0);
        let send = &f.nodes[b.links[1].0];
        let wait = &f.nodes[b.links[0].0];
        assert_eq!(send.label, "Send();");
        assert_eq!(wait.label, "Wait();");
        assert_eq!(send.links, wait.links);
        assert_eq!(f.nodes[send.links[0].0].label, "Done();")
    }
    #[test]
    fn switch_and_fallthrough() {
        let f=blueprint("Foo.cpp","void X::Run(){ switch(n){ case 0: Add(); case 1: Save(); break; default: return; } Done(); }","Run",1,None).unwrap();
        let select = &f.nodes[f.nodes[f.start].links[0].0];
        assert_eq!(select.links.len(), 3);
        let add = &f.nodes[select.links[0].0];
        assert_eq!(add.label, "Add();");
        assert_eq!(add.links[0].0, select.links[1].0);
        let stop = f.nodes.iter().find(|n| n.kind == "탈출").unwrap();
        assert_eq!(f.nodes[stop.links[0].0].label, "Done();");
    }
    #[test]
    fn loops_have_back_edges() {
        let f = blueprint(
            "Test.cs",
            "class A { void Run(){while (Alive){if(Pause)continue; break;} Work();} }",
            "Run",
            1,
            None,
        )
        .unwrap();
        let cond = f.nodes[f.start].links[0].0;
        let cont = f.nodes.iter().find(|v| v.kind == "다음 반복").unwrap();
        assert_eq!(cont.links[0].0, cond);
        let stop = f.nodes.iter().find(|v| v.kind == "탈출").unwrap();
        assert_eq!(f.nodes[stop.links[0].0].label, "Work();")
    }
    #[test]
    fn distinguish_member_and_local() {
        let u = parse(
            "A.cpp",
            "void A::Run(){int value=0; value++; this->value=2; count+=value; Log(count);}",
        )
        .unwrap();
        let refs = &u.classes[0].members[0].refs;
        assert!(
            refs.iter()
                .any(|r| r.0 == "value" && r.3 == "쓰기" && r.4 == 0),
            "{refs:?}"
        );
        assert!(
            refs.iter()
                .any(|r| r.0 == "value" && r.3 == "읽기·쓰기" && r.4 == 1)
        );
        assert!(refs.iter().any(|r| r.0 == "count" && r.3 == "읽기·쓰기"))
    }
}
