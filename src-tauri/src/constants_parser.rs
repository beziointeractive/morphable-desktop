/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

// Reading the frontend's constants file, for the generator in `build.rs`.
//
// In its own file rather than inside `build.rs` for one reason: **cargo does
// not run tests that live in a build script.** A build script is compiled as
// its own crate and executed before the crate proper, and `cargo test` never
// looks inside it — so every assertion written there would be dead text. These
// parsers decide what the registry writer registers, which launch arguments
// match, and which windows the host will agree to open, and each of the
// comments below names a way one of them has already been wrong.
//
// So the file is compiled twice, from one source: `build.rs` pulls it in with
// `include!`, and `main.rs` declares it as an ordinary module under
// `#[cfg(test)]`. The build script sees no `#[cfg(test)]` module, and the
// binary carries none of this — only the test binary does. The cost is that
// the functions must not reach for anything the build script cannot see, which
// is why the origin file name is passed in rather than read from a constant.

/// The source with every comment removed and every string literal untouched.
///
/// Applied before anything else looks at the text, because both parsers used to
/// read comments as if they were code and both were wrong about it in a way
/// that produced a *silently* wrong constant rather than a build failure:
///
///   - `parse_string_const` hunted quotes on the declaration's own line without
///     removing the trailing comment. One apostrophe in that comment panicked,
///     as documented — but two did not. `export const X = "mrp"; // don't touch
///     the user's file` yielded `t touch the user`, which would have been
///     written into the registry as the class for `.t touch the user` and left
///     no real project openable by double-click.
///   - Both parsers took the *first* textual occurrence of `export const NAME =`,
///     so an example written in a doc comment above the real declaration won.
///
/// Quotes are honoured while scanning, so a `//` inside a value is a value. The
/// three JavaScript string forms are all recognised, since the frontend uses
/// backticks freely elsewhere in the same file.
pub fn strip_comments(source: &str) -> String {
    let bytes = source.as_bytes();
    let mut out = String::with_capacity(source.len());
    let mut index = 0usize;

    while index < bytes.len() {
        let byte = bytes[index];

        if byte == b'/' && bytes.get(index + 1) == Some(&b'/') {
            while index < bytes.len() && bytes[index] != b'\n' {
                index += 1;
            }
            continue;
        }

        if byte == b'/' && bytes.get(index + 1) == Some(&b'*') {
            index += 2;
            while index < bytes.len() {
                if bytes[index] == b'*' && bytes.get(index + 1) == Some(&b'/') {
                    index += 2;
                    break;
                }
                // Newlines are kept so the line-bounded parser still sees one
                // declaration per line.
                if bytes[index] == b'\n' {
                    out.push('\n');
                }
                index += 1;
            }
            continue;
        }

        if byte == b'\'' || byte == b'"' || byte == b'`' {
            let quote = byte;
            out.push(byte as char);
            index += 1;
            while index < bytes.len() {
                if bytes[index] == b'\\' {
                    out.push_str(&source[index..(index + 2).min(source.len())]);
                    index += 2;
                    continue;
                }
                let ch = source[index..].chars().next().unwrap_or('\0');
                out.push(ch);
                index += ch.len_utf8();
                if ch as u32 == quote as u32 {
                    break;
                }
            }
            continue;
        }

        let ch = source[index..].chars().next().unwrap_or('\0');
        out.push(ch);
        index += ch.len_utf8();
    }

    out
}

/// Everything on the declaration's own line, after the `=`.
///
/// The search used to run to the end of the file, so a value written with
/// double quotes — or a declaration the generator could not find a quote in —
/// walked forward into the next statement, or into a prose comment containing
/// an apostrophe, and returned whatever lay between the next two quotes. That
/// produced a silently wrong constant compiled into the registry writer and the
/// launch-argument matcher. Bounding the search to one statement is what turns
/// that class of mistake into a build failure.
pub fn declaration_line<'a>(source: &'a str, anchor: &str, name: &str, origin: &str) -> &'a str {
    let start = source
        .find(anchor)
        .unwrap_or_else(|| panic!("{name} not found in {origin}; the native layer needs it"));

    let tail = &source[start + anchor.len()..];
    let end = tail.find('\n').unwrap_or(tail.len());
    &tail[..end]
}

/// Extract the value of `export const NAME = '...';`.
pub fn parse_string_const(source: &str, name: &str, origin: &str) -> String {
    let code = strip_comments(source);
    let anchor = format!("export const {} =", name);
    let line = declaration_line(&code, &anchor, name, origin);

    let open = line.find('\'').unwrap_or_else(|| {
        panic!(
            "{name} in {origin} is not a single-quoted string literal on \
             its own line. The generator reads this file literally; keep the \
             form `export const {name} = 'value';`."
        )
    });
    let rest = &line[open + 1..];
    let close = rest
        .find('\'')
        .unwrap_or_else(|| panic!("{name} in {origin} has an unterminated string literal"));

    let value = rest[..close].to_string();
    assert!(
        !value.contains('\\'),
        "{name} in {origin} contains a backslash. The generator reads this file \
         literally and does not interpret escapes; an escaped quote would end \
         the value early and compile half of it into the binary."
    );
    assert!(
        !value.is_empty(),
        "{name} in {origin} is empty. An empty extension makes the \
         registry writer create a bare `.` key and the launch matcher never match."
    );
    value
}

/// Everything outside `//` line comments, which is the only comment form this
/// file uses inside an object literal.
///
/// Load-bearing rather than tidy. The values extracted below become the window
/// allowlist the host enforces, and the house style puts prose doc comments
/// *inside* these literals — full of `window's`, `frontend's`, `nobody ever
/// sees`. Scanning the raw text meant a single apostrophe in a comment injected
/// an entry into that allowlist, and a `}` in one truncated it.
pub fn strip_line_comments(body: &str) -> String {
    body.lines()
        .map(|line| match line.find("//") {
            Some(at) => &line[..at],
            None => line,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// The body of `export const NAME = { ... }`, comments already removed.
///
/// The scan is bounded to the outermost braces by depth rather than by the
/// first `}`, which a nested object used to cut short — silently dropping every
/// label after it, and with it the ability to open those windows at all.
///
/// It steps over comments and quoted text as it goes, rather than stripping
/// comments afterwards. Stripping afterwards is what the previous version did,
/// and it left the half of that bug that mattered most: a `}` written inside a
/// comment still closed the object early, because the depth scan had already
/// run on the raw text. The house style puts prose *inside* these literals, so
/// that was one sentence away from dropping a window label — silently, since the
/// generator only checks that the list came back non-empty.
fn object_body(source: &str, name: &str, origin: &str) -> String {
    let code = strip_comments(source);
    let anchor = format!("export const {} =", name);
    let start = code
        .find(&anchor)
        .unwrap_or_else(|| panic!("{name} not found in {origin}"));

    let tail = &code[start..];
    let open = tail
        .find('{')
        .unwrap_or_else(|| panic!("{name} in {origin} is not an object literal"));

    let body = &tail[open..];
    let bytes = body.as_bytes();
    let mut depth = 0usize;
    let mut close = None;
    // Byte index to resume structural scanning at, once a comment or a string
    // has been stepped over.
    let mut resume_at = 0usize;

    for (at, ch) in body.char_indices() {
        if at < resume_at {
            continue;
        }
        match ch {
            // A comment runs to the end of its line and holds no structure.
            '/' if body[at..].starts_with("//") => {
                resume_at = body[at..]
                    .find('\n')
                    .map(|offset| at + offset)
                    .unwrap_or(body.len());
            }
            // Neither does a quoted value, which may legitimately carry a brace.
            '\'' | '"' | '`' => {
                let quote = ch as u8;
                let mut index = at + 1;
                while index < bytes.len() {
                    if bytes[index] == b'\\' {
                        index += 2;
                        continue;
                    }
                    if bytes[index] == quote {
                        break;
                    }
                    index += 1;
                }
                resume_at = (index + 1).min(body.len());
            }
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    close = Some(at);
                    break;
                }
            }
            _ => {}
        }
    }
    let close = close.unwrap_or_else(|| panic!("{name} in {origin} has no closing brace"));

    // `{` and `}` are both ASCII, so these are char boundaries.
    strip_line_comments(&body[1..close])
}

/// Extract every `key: 'value'` pair from `export const NAME = { ... }`.
///
/// Matched as pairs rather than as "every quoted run", so a stray quote cannot
/// contribute a value on its own.
pub fn parse_object_string_values(source: &str, name: &str, origin: &str) -> Vec<String> {
    parse_object_string_entries(source, name, origin)
        .into_iter()
        .map(|(_, value)| value)
        .collect()
}

/// The same pairs with their keys kept.
///
/// The array form alone gave the host `KNOWN_WINDOW_LABELS[1]` and nothing
/// else, which is why `main.rs` went on spelling "editor" and "launcher" as
/// literals: a positional index into a generated array is less honest than the
/// string it would replace.
pub fn parse_object_string_entries(
    source: &str,
    name: &str,
    origin: &str,
) -> Vec<(String, String)> {
    let body = object_body(source, name, origin);

    // `key: 'value'` only. Every colon that is followed by a quoted run on the
    // same line contributes one entry; anything else is not a member.
    let mut entries = Vec::new();
    for segment in body.split(',') {
        let Some((key, after_colon)) = segment.split_once(':') else {
            continue;
        };
        let trimmed = after_colon.trim();
        let Some(rest) = trimmed.strip_prefix('\'') else {
            continue;
        };
        let Some(end) = rest.find('\'') else {
            continue;
        };
        let value = &rest[..end];
        if !value.is_empty() {
            entries.push((key.trim().to_string(), value.to_string()));
        }
    }

    entries
}

/// A camelCase constant key as a Rust constant name.
///
/// `projectSettings` becomes `PROJECT_SETTINGS`. `key.to_uppercase()` — which
/// is what the dimensions below still use — would give `PROJECTSETTINGS`, one
/// unbroken word that no longer reads as the frontend name it was generated
/// from.
pub fn screaming_snake(key: &str) -> String {
    let mut out = String::with_capacity(key.len() + 4);
    for (index, ch) in key.chars().enumerate() {
        if ch.is_ascii_uppercase() && index > 0 {
            out.push('_');
        }
        out.extend(ch.to_uppercase());
    }
    out
}

/// Extract every `key: 123` pair from `export const NAME = { ... }`.
///
/// Whole numbers only, and the key is kept: these become window dimensions, and
/// a dimension that arrived under the wrong name would build the wrong window
/// rather than fail. A value the generator cannot read as a number is a build
/// failure for the same reason the string parsers are — a silently absent
/// dimension would fall back to a default nobody chose.
pub fn parse_object_number_values(source: &str, name: &str, origin: &str) -> Vec<(String, f64)> {
    let body = object_body(source, name, origin);

    let mut values = Vec::new();
    for segment in body.split(',') {
        let Some((key, after_colon)) = segment.split_once(':') else {
            continue;
        };
        let key = key.trim();
        let literal = after_colon.trim();
        if key.is_empty() || literal.is_empty() {
            continue;
        }
        // A key is a bare identifier here; anything quoted or bracketed is not
        // a member this generator understands.
        if !key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
            continue;
        }
        let parsed: f64 = literal.parse().unwrap_or_else(|_| {
            panic!("{name}.{key} in {origin} is not a plain number: {literal:?}")
        });
        values.push((key.to_string(), parsed));
    }

    values
}

#[cfg(test)]
mod tests {
    use super::*;

    const ORIGIN: &str = "constants.ts";

    #[test]
    fn reads_a_single_quoted_constant() {
        let source = "export const PROJECT_FILE_EXTENSION = 'mrp';\n";

        assert_eq!(
            parse_string_const(source, "PROJECT_FILE_EXTENSION", ORIGIN),
            "mrp"
        );
    }

    #[test]
    fn stops_at_the_end_of_the_declaration() {
        // The search used to run to the end of the file. A declaration whose own
        // line held no quote walked into the next statement and returned its
        // value — a wrong extension compiled into the registry writer, with no
        // sign that anything had gone astray.
        let source = "export const A = 'first';\nexport const B = 'second';\n";

        assert_eq!(parse_string_const(source, "A", ORIGIN), "first");
        assert_eq!(parse_string_const(source, "B", ORIGIN), "second");
    }

    #[test]
    fn survives_a_file_that_does_not_end_in_a_newline() {
        assert_eq!(
            parse_string_const("export const A = 'x';", "A", ORIGIN),
            "x"
        );
    }

    #[test]
    fn reads_a_declaration_written_with_windows_line_endings() {
        // The repository is checked out with CRLF, so this is the ordinary case
        // rather than an edge one: the carriage return sits inside the line the
        // parser slices, after the closing quote.
        let source = "export const A = 'mrp';\r\nexport const B = 'x';\r\n";

        assert_eq!(parse_string_const(source, "A", ORIGIN), "mrp");
    }

    #[test]
    #[should_panic(expected = "not found")]
    fn a_missing_constant_fails_the_build() {
        parse_string_const("export const OTHER = 'x';", "WANTED", ORIGIN);
    }

    #[test]
    #[should_panic(expected = "single-quoted")]
    fn a_double_quoted_constant_fails_the_build() {
        // Rather than walking on to find a quote somewhere else in the file.
        parse_string_const("export const A = \"x\";\n", "A", ORIGIN);
    }

    #[test]
    #[should_panic(expected = "is empty")]
    fn an_empty_constant_fails_the_build() {
        parse_string_const("export const A = '';\n", "A", ORIGIN);
    }

    #[test]
    fn reads_every_value_from_an_object() {
        let source =
            "export const WINDOW_LABELS = {\n  a: 'launcher',\n  b: 'editor',\n} as const;\n";

        assert_eq!(
            parse_object_string_values(source, "WINDOW_LABELS", ORIGIN),
            vec!["launcher".to_string(), "editor".to_string()]
        );
    }

    #[test]
    fn keeps_the_key_beside_each_value() {
        // The host names one window per label, so an entry that arrived under
        // the wrong key would build or raise the wrong window rather than fail.
        let source = "export const WINDOW_LABELS = {\n  launcher: 'launcher',\n  projectSettings: 'projectsettings',\n} as const;\n";

        assert_eq!(
            parse_object_string_entries(source, "WINDOW_LABELS", ORIGIN),
            vec![
                ("launcher".to_string(), "launcher".to_string()),
                ("projectSettings".to_string(), "projectsettings".to_string()),
            ]
        );
    }

    #[test]
    fn a_camel_case_key_becomes_a_readable_constant_name() {
        assert_eq!(screaming_snake("projectSettings"), "PROJECT_SETTINGS");
        assert_eq!(screaming_snake("editor"), "EDITOR");
        // Already-capitalised leading character must not open with a separator.
        assert_eq!(screaming_snake("Editor"), "EDITOR");
        assert_eq!(screaming_snake("editorMinWidth"), "EDITOR_MIN_WIDTH");
    }

    #[test]
    fn an_apostrophe_in_a_comment_contributes_no_window() {
        // The house style puts prose inside these literals. One apostrophe used
        // to inject an entry into the allowlist the host enforces.
        let source = "export const W = {\n  // the window's own label\n  a: 'editor',\n};\n";

        assert_eq!(
            parse_object_string_values(source, "W", ORIGIN),
            vec!["editor".to_string()]
        );
    }

    #[test]
    fn a_brace_in_a_comment_does_not_truncate_the_object() {
        // It used to, and every label after it was silently dropped — so those
        // windows simply never opened.
        let source =
            "export const W = {\n  a: 'editor',\n  // closes with } here\n  b: 'export',\n};\n";

        assert_eq!(
            parse_object_string_values(source, "W", ORIGIN),
            vec!["editor".to_string(), "export".to_string()]
        );
    }

    #[test]
    fn a_nested_object_does_not_truncate_the_scan() {
        let source =
            "export const W = {\n  a: 'editor',\n  nested: { x: 'ignored' },\n  b: 'export',\n};\n";
        let values = parse_object_string_values(source, "W", ORIGIN);

        assert!(values.contains(&"editor".to_string()));
        assert!(values.contains(&"export".to_string()));
    }

    #[test]
    fn reads_numbers_with_the_keys_they_were_written_under() {
        let source = "export const WINDOW_SIZES = {\n  editorWidth: 1600,\n  editorHeight: 900,\n} as const;\n";

        assert_eq!(
            parse_object_number_values(source, "WINDOW_SIZES", ORIGIN),
            vec![
                ("editorWidth".to_string(), 1600.0),
                ("editorHeight".to_string(), 900.0)
            ]
        );
    }

    #[test]
    fn ignores_a_commented_out_dimension() {
        let source = "export const S = {\n  a: 10,\n  // b: 20,\n  c: 30,\n};\n";

        assert_eq!(
            parse_object_number_values(source, "S", ORIGIN),
            vec![("a".to_string(), 10.0), ("c".to_string(), 30.0)]
        );
    }

    #[test]
    #[should_panic(expected = "not a plain number")]
    fn a_dimension_that_is_not_a_number_fails_the_build() {
        // Silently skipping it would leave the window at whatever default the
        // builder happens to carry.
        parse_object_number_values("export const S = {\n  a: '10',\n};\n", "S", ORIGIN);
    }

    #[test]
    fn a_brace_inside_a_quoted_value_does_not_close_the_object() {
        // The scan steps over quoted text, so a value carrying a brace is a
        // value rather than the end of the literal.
        let source = "export const W = {\n  a: 'ed}itor',\n  b: 'export',\n};\n";

        assert_eq!(
            parse_object_string_values(source, "W", ORIGIN),
            vec!["ed}itor".to_string(), "export".to_string()]
        );
    }

    #[test]
    fn a_comment_with_an_accent_does_not_split_a_character() {
        // The scan works in byte offsets, so a multi-byte character inside a
        // comment is the case that would panic on a slice boundary.
        let source = "export const W = {\n  // café — the } is prose\n  a: 'editor',\n};\n";

        assert_eq!(
            parse_object_string_values(source, "W", ORIGIN),
            vec!["editor".to_string()]
        );
    }

    #[test]
    fn a_comment_holding_two_apostrophes_does_not_become_the_value() {
        // One apostrophe panicked, as the comment above claimed. Two did not:
        // the scan found the pair inside the comment and returned what lay
        // between them. `PROJECT_EXTENSION` would have been `t touch the user`,
        // registered under a class for `.t touch the user`, and no real project
        // would have opened by double-click again.
        // Double-quoted, which is the shape that reached the comment: the
        // declaration itself then offers no apostrophe, so the search walked on
        // into the prose and took the pair it found there.
        let source = "export const A = \"mrp\"; // don't touch the user's file\n";

        let panicked = std::panic::catch_unwind(|| parse_string_const(source, "A", ORIGIN));
        assert!(
            panicked.is_err(),
            "a double-quoted value must fail the build"
        );
    }

    #[test]
    fn a_trailing_comment_never_supplies_the_value() {
        // Single-quoted and correct, with prose beside it — the value is the
        // one on the declaration, whatever the comment happens to contain.
        let source = "export const A = 'mrp'; // don't touch the user's file\n";

        assert_eq!(parse_string_const(source, "A", ORIGIN), "mrp");
    }

    #[test]
    fn an_example_in_a_doc_comment_does_not_outrank_the_declaration() {
        // The anchor was matched against raw text and the first hit won, so an
        // illustration written above the real line was the value that shipped.
        let source = "/** e.g. export const A = 'example'; */\nexport const A = 'mrp';\n";

        assert_eq!(parse_string_const(source, "A", ORIGIN), "mrp");
    }

    #[test]
    fn an_object_written_in_a_doc_comment_is_not_the_object() {
        let source =
            "/** e.g. export const W = { q: 'example' }; */\nexport const W = { a: 'editor' };\n";

        assert_eq!(
            parse_object_string_values(source, "W", ORIGIN),
            vec!["editor".to_string()]
        );
    }

    #[test]
    #[should_panic(expected = "backslash")]
    fn an_escaped_quote_fails_the_build() {
        // It used to end the value at the escape and compile half of it in.
        parse_string_const(r"export const A = 'it\'s';", "A", ORIGIN);
    }

    #[test]
    fn a_slash_inside_a_value_is_part_of_the_value() {
        // The mime type carries one, so this is the live case rather than a
        // hypothetical: stripping comments must not eat it.
        let source = "export const A = 'application/vnd.morphable.project';\n";

        assert_eq!(
            parse_string_const(source, "A", ORIGIN),
            "application/vnd.morphable.project"
        );
    }

    #[test]
    fn a_byte_order_mark_does_not_hide_the_first_declaration() {
        let source = "\u{feff}export const A = 'mrp';\n";

        assert_eq!(parse_string_const(source, "A", ORIGIN), "mrp");
    }

    #[test]
    fn a_block_comment_carrying_a_brace_does_not_truncate_the_object() {
        // The house style writes these as JSDoc, so a `}` inside one is the
        // ordinary way this would have gone wrong.
        let source = "export const W = {\n  a: 'editor',\n  /** the closing } of a scene */\n  b: 'export',\n};\n";

        assert_eq!(
            parse_object_string_values(source, "W", ORIGIN),
            vec!["editor".to_string(), "export".to_string()]
        );
    }

    #[test]
    fn the_generated_constants_are_the_ones_the_frontend_exports() {
        // The assertion the whole arrangement exists for. Everything above
        // tests the parser against fixtures; this tests it against the file it
        // actually reads, and compares the answer with what was compiled in —
        // so a label added to the frontend and not reaching the host, or a
        // parser that silently drops one, fails here rather than at runtime
        // when a window declines to open.
        let source = include_str!("../../src/lib/core/constants.ts");

        let mut parsed = parse_object_string_values(source, "WINDOW_LABELS", ORIGIN);
        let mut generated = crate::KNOWN_WINDOW_LABELS.to_vec();
        parsed.sort();
        generated.sort();
        assert_eq!(parsed, generated);

        assert_eq!(
            parse_string_const(source, "PROJECT_FILE_EXTENSION", ORIGIN),
            crate::PROJECT_EXTENSION
        );
        assert_eq!(
            parse_string_const(source, "PROJECT_FILE_MIME_TYPE", ORIGIN),
            crate::PROJECT_MIME_TYPE
        );
    }

    #[test]
    fn every_window_can_be_built_at_least_as_large_as_its_own_minimum() {
        // A window built narrower than its declared minimum and not resizable
        // can never be recovered by the user. The launcher command that did
        // exactly that is gone; this is what keeps the numbers honest.
        let source = include_str!("../../src/lib/core/constants.ts");
        let sizes = parse_object_number_values(source, "WINDOW_SIZES", ORIGIN);
        let value = |key: &str| sizes.iter().find(|(k, _)| k == key).map(|(_, v)| *v);

        assert!(value("editorWidth").unwrap() >= value("editorMinWidth").unwrap());
        assert!(value("editorHeight").unwrap() >= value("editorMinHeight").unwrap());
        assert_eq!(value("editorWidth"), Some(crate::WINDOW_EDITORWIDTH));
    }

    #[test]
    fn strips_only_what_follows_the_slashes() {
        assert_eq!(strip_line_comments("a: 1, // note\nb: 2,"), "a: 1, \nb: 2,");
    }
}
