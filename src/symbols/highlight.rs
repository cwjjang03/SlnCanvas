//! Semantic hints for the open editor. The project index deliberately omits these.
//! The lexer fills in incomplete expressions, preprocessor text and Unreal annotations.
use super::*;

type Role = &'static str;

#[derive(Default)]
struct Scope<'a> {
    bindings: Vec<(&'a str, Role)>,
    offsets: Vec<(usize, Role)>,
    functions: usize,
}

fn is_name(parent: Node, id: Node, field: &str) -> bool {
    parent.child_by_field_name(field) == Some(id)
}

impl<'a> Scope<'a> {
    fn classify(&mut self, n: Node, name: &'a str) -> Option<Role> {
        let parent = n.parent()?;
        let mut target = n;
        let mut p = parent;
        while matches!(
            p.kind(),
            "pointer_declarator"
                | "reference_declarator"
                | "array_declarator"
                | "parenthesized_declarator"
                | "init_declarator"
                | "attributed_declarator"
        ) && (is_name(p, target, "declarator") || p.named_child(0) == Some(target))
        {
            target = p;
            p = p.parent()?;
        }
        let named = is_name(p, target, "name") || is_name(p, target, "declarator");
        let declared = match p.kind() {
            "parameter"
            | "parameter_declaration"
            | "optional_parameter_declaration"
            | "variadic_parameter_declaration"
            | "catch_declaration"
                if named =>
            {
                Some("parameter")
            }
            "lambda_expression" if is_name(p, target, "parameters") => Some("parameter"),
            "foreach_statement" if is_name(p, target, "left") => Some("local"),
            "for_range_loop" | "declaration_pattern" | "declaration_expression" if named => {
                Some("local")
            }
            "variable_declarator" | "declaration" if named && self.functions > 0 => Some("local"),
            _ => None,
        };
        if let Some(role) = declared {
            self.bindings.push((name, role));
            return Some(role);
        }
        match p.kind() {
            "method_declaration"
            | "local_function_statement"
            | "function_declarator"
            | "template_function"
            | "template_method"
                if named =>
            {
                return Some("function");
            }
            "namespace_definition"
            | "namespace_declaration"
            | "file_scoped_namespace_declaration"
            | "using_directive" => return Some("namespace"),
            "class_declaration"
            | "struct_declaration"
            | "record_declaration"
            | "constructor_declaration"
            | "delegate_declaration"
                if named =>
            {
                return Some("type");
            }
            "interface_declaration" | "enum_declaration" if named => return Some("interface"),
            "enum_member_declaration" | "enumerator" if named => return Some("enumerator"),
            "preproc_def" | "preproc_function_def" | "preproc_ifdef" if named => {
                return Some("macro");
            }
            "property_declaration" | "event_declaration" if named => return Some("property"),
            "variable_declarator" | "field_declaration" if named => return Some("field"),
            "base_list" | "type_argument_list" | "type_parameter" | "attribute"
                if n.kind() == "identifier" =>
            {
                return Some("type");
            }
            _ if is_name(p, target, "type") || is_name(p, target, "returns") => {
                return Some("type");
            }
            _ => (),
        }
        // Only the rightmost component of a qualified call is the callable.
        let mut expr = n;
        let mut member = false;
        while let Some(outer) = expr.parent() {
            match outer.kind() {
                "generic_name"
                | "member_access_expression"
                | "field_expression"
                | "qualified_identifier"
                | "member_binding_expression"
                    if is_name(outer, expr, "name")
                        || is_name(outer, expr, "field")
                        || (outer.kind() == "generic_name"
                            && outer.named_child(0) == Some(expr)) =>
                {
                    member |= outer.kind() != "generic_name";
                    expr = outer;
                }
                "invocation_expression" | "call_expression" if is_name(outer, expr, "function") => {
                    return Some("function");
                }
                "function_declarator" if is_name(outer, expr, "declarator") => {
                    return Some("function");
                }
                _ if is_name(outer, expr, "type") || is_name(outer, expr, "returns") => {
                    return Some("type");
                }
                _ => break,
            }
        }
        if member || n.kind() == "field_identifier" {
            return Some("field");
        }
        if n.kind() == "type_identifier" {
            return Some("type");
        }
        if n.kind() == "namespace_identifier" {
            return Some("qualifier");
        }
        self.bindings
            .iter()
            .rev()
            .find(|(id, _)| *id == name)
            .map(|v| v.1)
    }

    fn visit(&mut self, n: Node, src: &'a str, depth: usize) {
        if depth > 160 {
            return;
        }
        if matches!(
            n.kind(),
            "identifier"
                | "field_identifier"
                | "type_identifier"
                | "namespace_identifier"
                | "implicit_parameter"
        ) {
            let name = text(n, src);
            if !name.is_empty()
                && let Some(role) = self.classify(n, name)
            {
                self.offsets.push((n.start_byte(), role));
            }
            return;
        }
        let function = matches!(
            n.kind(),
            "function_definition"
                | "method_declaration"
                | "constructor_declaration"
                | "local_function_statement"
                | "lambda_expression"
                | "anonymous_method_expression"
                | "accessor_declaration"
        );
        let boundary = function
            || matches!(
                n.kind(),
                "block"
                    | "compound_statement"
                    | "if_statement"
                    | "for_statement"
                    | "foreach_statement"
                    | "for_range_loop"
                    | "while_statement"
                    | "switch_statement"
                    | "catch_clause"
                    | "field_declaration"
                    | "declaration"
                    | "delegate_declaration"
                    | "property_declaration"
            );
        let count = self.bindings.len();
        self.functions += usize::from(function);
        let mut cursor = n.walk();
        for child in n.named_children(&mut cursor) {
            self.visit(child, src, depth + 1);
        }
        self.functions -= usize::from(function);
        if boundary {
            if n.kind() == "declaration" && self.functions > 0 {
                // Local C++ declarations outlive the statement, prototype parameters do not.
                let mut i = count;
                while i < self.bindings.len() {
                    if self.bindings[i].1 == "parameter" {
                        self.bindings.remove(i);
                    } else {
                        i += 1;
                    }
                }
            } else {
                self.bindings.truncate(count);
            }
        }
    }
}

pub(super) fn collect(root: Node, src: &str) -> Vec<(usize, Role)> {
    let mut scope = Scope::default();
    scope.visit(root, src, 0);
    // Walk source order once. IntelliSense-like offsets in the view count UTF-16 code
    // units, whereas the parser counts UTF-8 bytes, including blanked annotations.
    let (mut byte, mut utf16) = (0, 0);
    for (start, _) in &mut scope.offsets {
        utf16 += src[byte..*start].encode_utf16().count();
        byte = *start;
        *start = utf16;
    }
    scope.offsets
}

#[cfg(test)]
mod tests {
    use super::*;
    fn check(file: &str, s: &str, expected: &[(&str, Role)]) {
        let hints = editor_parse(file, s).unwrap().roles;
        let mut rest = s;
        for &(needle, role) in expected {
            let start = s.len() - rest.len() + rest.find(needle).unwrap();
            let pos = s[..start].encode_utf16().count();
            assert!(
                hints.contains(&(pos, role)),
                "missing {needle} at {pos} ({role}), got {hints:?}"
            );
            rest = &s[start + needle.len()..];
        }
        assert!(parse(file, s).unwrap().roles.is_empty());
    }
    #[test]
    fn cpp_with_macros_and_unicode() {
        check(
            "A.cpp",
            "// 🌙\nUFUNCTION(Category=\"게임\")\nvoid A::Tick(const FName& Name){ int Count=1; this->Count=Count; Run(Name); }",
            &[
                ("Tick", "function"),
                ("FName", "type"),
                ("Name", "parameter"),
                ("Count", "local"),
                ("Count", "field"),
                ("Count", "local"),
                ("Run", "function"),
                ("Name", "parameter"),
            ],
        );
    }
    #[test]
    fn csharp_shadow_and_invocation() {
        check(
            "A.cs",
            "class Game { int score; int Sum(int score){var x=score; this.score=x; return Calc(x);} }",
            &[
                ("Game", "type"),
                ("score", "field"),
                ("Sum", "function"),
                ("score", "parameter"),
                ("x", "local"),
                ("score", "parameter"),
                ("score", "field"),
                ("x", "local"),
                ("Calc", "function"),
                ("x", "local"),
            ],
        );
    }
}
