//! Minimal XML reader for JetBrains `dataSources.xml` and MySQL Workbench `connections.xml`.
//! These config files are plain, well-formed XML; we only need elements, attributes and text.

#[derive(Debug, Default, Clone)]
pub struct XmlNode {
    pub name: String,
    pub attrs: Vec<(String, String)>,
    pub text: String,
    pub children: Vec<XmlNode>,
}

impl XmlNode {
    pub fn attr(&self, key: &str) -> Option<&str> {
        self.attrs
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(key))
            .map(|(_, v)| v.as_str())
    }

    pub fn text_trim(&self) -> &str {
        self.text.trim()
    }

    pub fn child(&self, name: &str) -> Option<&XmlNode> {
        self.children.iter().find(|c| c.name.eq_ignore_ascii_case(name))
    }

    pub fn child_text(&self, name: &str) -> Option<String> {
        self.child(name)
            .map(|c| c.text_trim().to_string())
            .filter(|s| !s.is_empty())
    }

    pub fn find_all<'a>(&'a self, name: &str, out: &mut Vec<&'a XmlNode>) {
        if self.name.eq_ignore_ascii_case(name) {
            out.push(self);
        }
        for child in &self.children {
            child.find_all(name, out);
        }
    }

    pub fn descendants<'a>(&'a self, out: &mut Vec<&'a XmlNode>) {
        for child in &self.children {
            out.push(child);
            child.descendants(out);
        }
    }
}

fn decode_entities(input: &str) -> String {
    if !input.contains('&') {
        return input.to_string();
    }
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(idx) = rest.find('&') {
        out.push_str(&rest[..idx]);
        rest = &rest[idx + 1..];
        let Some(end) = rest.find(';') else {
            out.push('&');
            break;
        };
        let entity = &rest[..end];
        rest = &rest[end + 1..];
        match entity {
            "amp" => out.push('&'),
            "lt" => out.push('<'),
            "gt" => out.push('>'),
            "quot" => out.push('"'),
            "apos" => out.push('\''),
            _ if entity.starts_with("#x") || entity.starts_with("#X") => {
                if let Ok(code) = u32::from_str_radix(&entity[2..], 16) {
                    if let Some(ch) = char::from_u32(code) {
                        out.push(ch);
                    }
                }
            }
            _ if entity.starts_with('#') => {
                if let Ok(code) = entity[1..].parse::<u32>() {
                    if let Some(ch) = char::from_u32(code) {
                        out.push(ch);
                    }
                }
            }
            _ => {
                out.push('&');
                out.push_str(entity);
                out.push(';');
            }
        }
    }
    out.push_str(rest);
    out
}

pub fn parse(src: &str) -> Result<XmlNode, String> {
    let mut chars: Vec<char> = src.chars().collect();
    // Strip UTF-8 BOM if present.
    if chars.first() == Some(&'\u{feff}') {
        chars.remove(0);
    }
    let n = chars.len();
    let mut i = 0usize;
    let mut stack: Vec<XmlNode> = vec![XmlNode {
        name: "#document".into(),
        ..Default::default()
    }];

    let starts_with = |chars: &[char], i: usize, pat: &str| -> bool {
        let p: Vec<char> = pat.chars().collect();
        i + p.len() <= chars.len() && chars[i..i + p.len()] == p[..]
    };
    let collect = |chars: &[char], from: usize, to: usize| -> String {
        chars[from..to].iter().collect()
    };

    while i < n {
        if starts_with(&chars, i, "<?") {
            i += 2;
            while i + 1 < n && !(chars[i] == '?' && chars[i + 1] == '>') {
                i += 1;
            }
            i = (i + 2).min(n);
            continue;
        }
        if starts_with(&chars, i, "<!--") {
            i += 4;
            while i + 2 < n && !(chars[i] == '-' && chars[i + 1] == '-' && chars[i + 2] == '>') {
                i += 1;
            }
            i = (i + 3).min(n);
            continue;
        }
        if starts_with(&chars, i, "<![CDATA[") {
            i += 9;
            let start = i;
            while i + 2 < n && !(chars[i] == ']' && chars[i + 1] == ']' && chars[i + 2] == '>') {
                i += 1;
            }
            if let Some(parent) = stack.last_mut() {
                parent.text.push_str(&collect(&chars, start, i.min(n)));
            }
            i = (i + 3).min(n);
            continue;
        }
        if starts_with(&chars, i, "<!") {
            // DOCTYPE or similar: skip to the matching '>' (honoring brackets).
            i += 2;
            let mut depth = 1usize;
            while i < n && depth > 0 {
                if chars[i] == '[' {
                    depth += 1;
                } else if chars[i] == ']' {
                    depth = depth.saturating_sub(1);
                } else if chars[i] == '>' && depth == 1 {
                    break;
                }
                i += 1;
            }
            i = (i + 1).min(n);
            continue;
        }
        if starts_with(&chars, i, "</") {
            i += 2;
            let start = i;
            while i < n && chars[i] != '>' {
                i += 1;
            }
            let name = collect(&chars, start, i).trim().to_string();
            i = (i + 1).min(n);
            if stack.len() <= 1 {
                return Err(format!("意外的结束标签 </{}>", name));
            }
            let popped = stack.pop().unwrap();
            if !popped.name.eq_ignore_ascii_case(&name) {
                return Err(format!("标签不匹配：<{}> 与 </{}>", popped.name, name));
            }
            if let Some(parent) = stack.last_mut() {
                parent.children.push(popped);
            }
            continue;
        }
        if chars[i] == '<' {
            i += 1;
            let name_start = i;
            while i < n && !chars[i].is_whitespace() && chars[i] != '>' && chars[i] != '/' {
                i += 1;
            }
            let name: String = collect(&chars, name_start, i);
            if name.is_empty() {
                i += 1;
                continue;
            }
            let mut attrs: Vec<(String, String)> = Vec::new();
            let mut self_closing = false;
            loop {
                while i < n && chars[i].is_whitespace() {
                    i += 1;
                }
                if i >= n {
                    return Err(format!("标签 <{}> 未闭合", name));
                }
                if chars[i] == '>' {
                    i += 1;
                    break;
                }
                if chars[i] == '/' {
                    self_closing = true;
                    i += 1;
                    if i < n && chars[i] == '>' {
                        i += 1;
                    }
                    break;
                }
                let key_start = i;
                while i < n && !chars[i].is_whitespace() && chars[i] != '=' && chars[i] != '>' && chars[i] != '/' {
                    i += 1;
                }
                let key: String = collect(&chars, key_start, i);
                while i < n && chars[i].is_whitespace() {
                    i += 1;
                }
                let mut value = String::new();
                if i < n && chars[i] == '=' {
                    i += 1;
                    while i < n && chars[i].is_whitespace() {
                        i += 1;
                    }
                    if i < n && (chars[i] == '"' || chars[i] == '\'') {
                        let quote = chars[i];
                        i += 1;
                        let val_start = i;
                        while i < n && chars[i] != quote {
                            i += 1;
                        }
                        value = decode_entities(&collect(&chars, val_start, i));
                        if i < n {
                            i += 1;
                        }
                    } else {
                        let val_start = i;
                        while i < n && !chars[i].is_whitespace() && chars[i] != '>' {
                            i += 1;
                        }
                        value = decode_entities(&collect(&chars, val_start, i));
                    }
                }
                if !key.is_empty() {
                    attrs.push((key, value));
                }
            }
            let node = XmlNode {
                name,
                attrs,
                text: String::new(),
                children: Vec::new(),
            };
            stack.push(node);
            if self_closing {
                let finished = stack.pop().unwrap();
                if let Some(parent) = stack.last_mut() {
                    parent.children.push(finished);
                }
            }
            continue;
        }
        // Text node.
        let start = i;
        while i < n && chars[i] != '<' {
            i += 1;
        }
        let raw = collect(&chars, start, i);
        if let Some(parent) = stack.last_mut() {
            parent.text.push_str(&decode_entities(&raw));
        }
    }

    if stack.len() != 1 {
        return Err(format!("XML 未完整闭合（剩余标签：{}）", stack.last().map(|n| n.name.as_str()).unwrap_or("")));
    }
    let mut doc = stack.pop().unwrap();
    if doc.children.is_empty() {
        Ok(doc)
    } else {
        Ok(doc.children.remove(0))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_nested_elements_attributes_and_entities() {
        let src = r#"<?xml version="1.0"?>
        <data>
          <value type="object" key="connection_parameters" struct-name="db.mgmt.Connection">
            <value type="string" key="hostName">localhost&amp;x</value>
            <value type="string" key="name">A &lt;B&gt;</value>
          </value>
          <!-- comment -->
          <empty/>
        </data>"#;
        let root = parse(src).expect("parse xml");
        assert_eq!(root.name, "data");
        let mut values = Vec::new();
        root.find_all("value", &mut values);
        assert_eq!(values.len(), 3);
        assert_eq!(values[0].attr("key"), Some("connection_parameters"));
        assert_eq!(values[1].text_trim(), "localhost&x");
        assert_eq!(values[2].text_trim(), "A <B>");
        assert!(root.child("empty").is_some());
    }

    #[test]
    fn rejects_unclosed_tags() {
        assert!(parse("<a><b></a>").is_err());
    }
}
