use serde_json::{json, Value};

pub const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

pub fn int_json(value: i64) -> Value {
    if value.abs() <= MAX_SAFE_INTEGER {
        Value::Number(value.into())
    } else {
        Value::String(value.to_string())
    }
}

pub fn uint_json(value: u64) -> Value {
    if value <= MAX_SAFE_INTEGER as u64 {
        Value::Number(value.into())
    } else {
        Value::String(value.to_string())
    }
}

pub fn blob_json(bytes: &[u8]) -> Value {
    let preview_len = bytes.len().min(32);
    let hex: String = bytes[..preview_len]
        .iter()
        .map(|b| format!("{:02X}", b))
        .collect::<Vec<_>>()
        .join("");
    json!({
        "__blob": true,
        "length": bytes.len(),
        "hex": hex,
    })
}

pub fn escape_like(value: &str) -> String {
    let mut out = String::with_capacity(value.len() + 2);
    out.push('%');
    for ch in value.chars() {
        if matches!(ch, '%' | '_' | '\\') {
            out.push('\\');
        }
        out.push(ch);
    }
    out.push('%');
    out
}
