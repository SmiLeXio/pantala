//! Lightweight SQL statement classification for server-side read-only enforcement.
//! Mirrors `src/lib/dbSql.ts` so the frontend's confirmation hints and the
//! backend's guard agree on what counts as a write statement.

fn is_word_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || c == '$'
}

fn strip_sql(sql: &str) -> String {
    let chars: Vec<char> = sql.chars().collect();
    let n = chars.len();
    let mut out = String::with_capacity(sql.len());
    let mut i = 0;
    while i < n {
        let ch = chars[i];
        let next = if i + 1 < n { Some(chars[i + 1]) } else { None };
        if ch == '-' && next == Some('-') {
            i += 2;
            while i < n && chars[i] != '\n' {
                i += 1;
            }
            out.push(' ');
            continue;
        }
        if ch == '#' {
            i += 1;
            while i < n && chars[i] != '\n' {
                i += 1;
            }
            out.push(' ');
            continue;
        }
        if ch == '/' && next == Some('*') {
            i += 2;
            while i + 1 < n && !(chars[i] == '*' && chars[i + 1] == '/') {
                if chars[i] == '\n' {
                    out.push('\n');
                }
                i += 1;
            }
            i = (i + 2).min(n);
            out.push(' ');
            continue;
        }
        if ch == '\'' || ch == '"' || ch == '`' {
            let quote = ch;
            i += 1;
            out.push(' ');
            while i < n {
                if chars[i] == '\\' && i + 1 < n && quote != '`' {
                    if chars[i + 1] == '\n' {
                        out.push('\n');
                    }
                    i += 2;
                    continue;
                }
                if chars[i] == quote {
                    if i + 1 < n && chars[i + 1] == quote {
                        i += 2;
                        continue;
                    }
                    i += 1;
                    break;
                }
                if chars[i] == '\n' {
                    out.push('\n');
                }
                i += 1;
            }
            out.push(' ');
            continue;
        }
        if ch == '$' {
            // Dollar-quoted strings: $tag$ ... $tag$
            let mut j = i + 1;
            while j < n && is_word_char(chars[j]) && chars[j] != '$' {
                j += 1;
            }
            if j < n && chars[j] == '$' {
                let tag: String = chars[i..=j].iter().collect();
                let rest: String = chars[j + 1..].iter().collect();
                if let Some(rel) = rest.find(&tag) {
                    let end = j + 1 + rest[..rel].chars().count() + tag.chars().count();
                    for c in &chars[i..end] {
                        if *c == '\n' {
                            out.push('\n');
                        }
                    }
                    out.push(' ');
                    i = end;
                    continue;
                }
            }
        }
        out.push(ch);
        i += 1;
    }
    out
}

fn tokens_of(sql: &str) -> Vec<(String, usize)> {
    let stripped = strip_sql(sql);
    let chars: Vec<char> = stripped.chars().collect();
    let mut tokens = Vec::new();
    let mut depth: usize = 0;
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == '(' {
            depth += 1;
            i += 1;
            continue;
        }
        if c == ')' {
            depth = depth.saturating_sub(1);
            i += 1;
            continue;
        }
        if c.is_ascii_alphabetic() || c == '_' {
            let mut j = i + 1;
            while j < chars.len() && (chars[j].is_ascii_alphanumeric() || chars[j] == '_' || chars[j] == '$') {
                j += 1;
            }
            let word: String = chars[i..j].iter().collect();
            tokens.push((word.to_ascii_uppercase(), depth));
            i = j;
            continue;
        }
        i += 1;
    }
    tokens
}

const WRITE_KEYWORDS: &[&str] = &[
    "INSERT", "UPDATE", "DELETE", "REPLACE", "MERGE", "UPSERT", "CREATE", "ALTER", "DROP",
    "TRUNCATE", "RENAME", "GRANT", "REVOKE", "VACUUM", "ATTACH", "DETACH", "REINDEX", "COMMENT",
    "COPY", "CALL", "DO", "LOCK", "UNLOCK", "LOAD", "SET", "USE", "BEGIN", "COMMIT", "ROLLBACK",
    "SAVEPOINT", "RELEASE", "START",
];

const READ_KEYWORDS: &[&str] = &[
    "SELECT", "SHOW", "DESCRIBE", "DESC", "EXPLAIN", "PRAGMA", "VALUES", "TABLE", "WITH",
];

fn is_write_keyword(word: &str) -> bool {
    WRITE_KEYWORDS.contains(&word)
}

/// True when the statement may mutate data or schema. Unknown leading keywords
/// fail safe and are treated as writes.
pub fn is_write_statement(sql: &str) -> bool {
    let all = tokens_of(sql);
    let top: Vec<String> = all
        .iter()
        .filter(|(_, d)| *d == 0)
        .map(|(w, _)| w.clone())
        .collect();
    let Some(first) = top.first() else {
        return false;
    };
    if is_write_keyword(first) {
        return true;
    }
    if first == "WITH" {
        // Data-modifying CTEs (`WITH x AS (DELETE ...) SELECT ...`) hide the write
        // keyword inside parentheses, so scan every token depth for write verbs.
        if all.iter().skip(1).any(|(w, _)| is_write_keyword(w)) {
            return true;
        }
        for word in top.iter().skip(1) {
            if word == "SELECT" || word == "VALUES" || word == "TABLE" {
                return false;
            }
        }
        return false;
    }
    if !READ_KEYWORDS.contains(&first.as_str()) {
        return true;
    }
    if first == "EXPLAIN" {
        return top.iter().any(|w| is_write_keyword(w));
    }
    false
}

#[cfg(test)]
mod tests {
    use super::is_write_statement;

    #[test]
    fn classifies_read_and_write_statements() {
        assert!(!is_write_statement("SELECT * FROM users"));
        assert!(!is_write_statement("  -- comment\n  show tables"));
        assert!(!is_write_statement("EXPLAIN SELECT * FROM users"));
        assert!(!is_write_statement("WITH x AS (SELECT 1) SELECT * FROM x"));
        assert!(!is_write_statement("PRAGMA table_info(users)"));
        assert!(!is_write_statement("SELECT 'DELETE FROM users'"));
        assert!(!is_write_statement("SELECT 1 /* UPDATE */"));
        assert!(is_write_statement("INSERT INTO users(name) VALUES ('a')"));
        assert!(is_write_statement("update users set active = 0 where id = 1"));
        assert!(is_write_statement("DELETE FROM users"));
        assert!(is_write_statement("CREATE TABLE t (id INT)"));
        assert!(is_write_statement("WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x"));
        assert!(is_write_statement("EXPLAIN ANALYZE DELETE FROM t"));
        assert!(is_write_statement("VACUUM"));
        // Unknown statements fail safe.
        assert!(is_write_statement("SOMETHING NEW"));
    }
}
