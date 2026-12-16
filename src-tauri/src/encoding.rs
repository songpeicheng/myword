use chardetng::EncodingDetector;
use encoding_rs::{Encoding, GB18030, UTF_16BE, UTF_16LE, UTF_8};

/// Drops up to 3 trailing bytes if a fixed-size prefix slice split a multi-byte UTF-8 character.
fn trim_incomplete_utf8_tail(bytes: &[u8]) -> &[u8] {
    let max_drop = bytes.len().min(3);
    for drop in 0..=max_drop {
        let candidate = &bytes[..bytes.len() - drop];
        if std::str::from_utf8(candidate).is_ok() {
            return candidate;
        }
    }
    bytes
}

/// Decodes a prefix slice safely when `is_truncated` is true so split UTF-8 characters
/// at the slice boundary never fall back to GBK mojibake.
pub fn decode_prefix_bytes(bytes: &[u8], is_truncated: bool) -> (String, String, String) {
    if !is_truncated {
        return decode_bytes(bytes);
    }

    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        let trimmed = trim_incomplete_utf8_tail(&bytes[3..]);
        let (cow, _) = UTF_8.decode_without_bom_handling(trimmed);
        let raw = cow.into_owned();
        let eol = detect_eol(&raw);
        return (normalize_to_lf(&raw), "UTF-8 BOM".to_string(), eol);
    }
    if bytes.starts_with(&[0xFF, 0xFE]) {
        let payload = &bytes[2..];
        let even_len = payload.len() & !1;
        let (cow, _) = UTF_16LE.decode_without_bom_handling(&payload[..even_len]);
        let raw = cow.into_owned();
        let eol = detect_eol(&raw);
        return (normalize_to_lf(&raw), "UTF-16LE".to_string(), eol);
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let payload = &bytes[2..];
        let even_len = payload.len() & !1;
        let (cow, _) = UTF_16BE.decode_without_bom_handling(&payload[..even_len]);
        let raw = cow.into_owned();
        let eol = detect_eol(&raw);
        return (normalize_to_lf(&raw), "UTF-16BE".to_string(), eol);
    }

    let trimmed = trim_incomplete_utf8_tail(bytes);
    if let Ok(s) = std::str::from_utf8(trimmed) {
        let eol = detect_eol(s);
        return (normalize_to_lf(s), "UTF-8".to_string(), eol);
    }

    decode_bytes(bytes)
}

/// Decodes raw bytes into (LF-normalized content, encoding label, detected EOL).
pub fn decode_bytes(bytes: &[u8]) -> (String, String, String) {
    let (raw_text, encoding_label) = if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        let (cow, _) = UTF_8.decode_without_bom_handling(&bytes[3..]);
        (cow.into_owned(), "UTF-8 BOM".to_string())
    } else if bytes.starts_with(&[0xFF, 0xFE]) {
        let (cow, _) = UTF_16LE.decode_without_bom_handling(&bytes[2..]);
        (cow.into_owned(), "UTF-16LE".to_string())
    } else if bytes.starts_with(&[0xFE, 0xFF]) {
        let (cow, _) = UTF_16BE.decode_without_bom_handling(&bytes[2..]);
        (cow.into_owned(), "UTF-16BE".to_string())
    } else if let Ok(s) = std::str::from_utf8(bytes) {
        (s.to_string(), "UTF-8".to_string())
    } else {
        let mut detector = EncodingDetector::new();
        detector.feed(bytes, true);
        let guessed = detector.guess(Some(b"cn"), false);
        let label = match guessed.name() {
            "GBK" | "gb18030" => "GBK".to_string(),
            other => other.to_string(),
        };
        let actual_enc = if label == "GBK" { GB18030 } else { guessed };
        let (cow, _) = actual_enc.decode_without_bom_handling(bytes);
        (cow.into_owned(), label)
    };

    let eol = detect_eol(&raw_text);
    let normalized = normalize_to_lf(&raw_text);
    (normalized, encoding_label, eol)
}

/// Encodes LF-normalized content back to raw bytes preserving encoding and EOL.
pub fn encode_text(content: &str, encoding_label: &str, eol: &str) -> Vec<u8> {
    let lf = normalize_to_lf(content);
    let text = if eol.eq_ignore_ascii_case("CRLF") {
        lf.replace('\n', "\r\n")
    } else {
        lf
    };

    let upper = encoding_label.trim().to_ascii_uppercase();
    match upper.as_str() {
        "UTF-8" | "UTF8" | "" => text.into_bytes(),
        "UTF-8 BOM" | "UTF-8-BOM" => {
            let mut out = Vec::with_capacity(3 + text.len());
            out.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
            out.extend_from_slice(text.as_bytes());
            out
        }
        "GBK" | "GB18030" | "GB2312" => {
            let (cow, _, _) = GB18030.encode(&text);
            cow.into_owned()
        }
        "UTF-16LE" => {
            let mut out = Vec::with_capacity(2 + text.len() * 2);
            out.extend_from_slice(&[0xFF, 0xFE]);
            for unit in text.encode_utf16() {
                out.extend_from_slice(&unit.to_le_bytes());
            }
            out
        }
        "UTF-16BE" => {
            let mut out = Vec::with_capacity(2 + text.len() * 2);
            out.extend_from_slice(&[0xFE, 0xFF]);
            for unit in text.encode_utf16() {
                out.extend_from_slice(&unit.to_be_bytes());
            }
            out
        }
        _ => {
            if let Some(enc) = Encoding::for_label(encoding_label.as_bytes()) {
                let (cow, _, _) = enc.encode(&text);
                cow.into_owned()
            } else {
                text.into_bytes()
            }
        }
    }
}

pub fn detect_eol(text: &str) -> String {
    let mut crlf = 0usize;
    let mut lf_only = 0usize;
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\r' && i + 1 < bytes.len() && bytes[i + 1] == b'\n' {
            crlf += 1;
            i += 2;
        } else if bytes[i] == b'\n' {
            lf_only += 1;
            i += 1;
        } else {
            i += 1;
        }
    }
    if crlf > 0 && crlf >= lf_only {
        "CRLF".to_string()
    } else {
        "LF".to_string()
    }
}

pub fn normalize_to_lf(text: &str) -> String {
    if !text.contains('\r') {
        return text.to_string();
    }
    text.replace("\r\n", "\n").replace('\r', "\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_utf8_and_eol() {
        let raw = b"Hello\r\nWorld\r\n";
        let (text, enc, eol) = decode_bytes(raw);
        assert_eq!(text, "Hello\nWorld\n");
        assert_eq!(enc, "UTF-8");
        assert_eq!(eol, "CRLF");

        let reencoded = encode_text(&text, &enc, &eol);
        assert_eq!(reencoded, raw);
    }

    #[test]
    fn roundtrip_utf8_bom() {
        let mut raw = vec![0xEF, 0xBB, 0xBF];
        raw.extend_from_slice("中文标题\n正文内容".as_bytes());
        let (text, enc, eol) = decode_bytes(&raw);
        assert_eq!(text, "中文标题\n正文内容");
        assert_eq!(enc, "UTF-8 BOM");
        assert_eq!(eol, "LF");

        let reencoded = encode_text(&text, &enc, &eol);
        assert_eq!(reencoded, raw);
    }

    #[test]
    fn roundtrip_gbk_chinese() {
        let original = "项目会议纪要\r\n第一项：快速保存与中文编码兼容测试。\r\n";
        let (gbk_bytes, _, _) = GB18030.encode(original);
        let (text, enc, eol) = decode_bytes(&gbk_bytes);
        assert_eq!(enc, "GBK");
        assert_eq!(eol, "CRLF");
        assert_eq!(text, "项目会议纪要\n第一项：快速保存与中文编码兼容测试。\n");

        let reencoded = encode_text(&text, &enc, &eol);
        assert_eq!(reencoded, gbk_bytes.as_ref());
    }

    #[test]
    fn roundtrip_utf16le() {
        let original = "MyWord 记事本\n第二行";
        let encoded = encode_text(original, "UTF-16LE", "LF");
        let (text, enc, eol) = decode_bytes(&encoded);
        assert_eq!(enc, "UTF-16LE");
        assert_eq!(eol, "LF");
        assert_eq!(text, original);
    }

    #[test]
    fn prefix_slice_splitting_chinese_utf8_char_never_misdetects_gbk() {
        let mut content = String::from("# 零安装工时评估系统架构与防重计校验规范\n\n");
        while content.len() < 4200 {
            content.push_str("中文段落内容用于测试四千零九十六字节截断边界。");
        }
        let raw = content.as_bytes();
        // Test three consecutive cut points so at least two split a 3-byte Chinese UTF-8 char
        for cut in [4095usize, 4096usize, 4097usize] {
            let (decoded, enc, _) = decode_prefix_bytes(&raw[..cut], true);
            assert_eq!(enc, "UTF-8", "cut={} misdetected encoding as {}", cut, enc);
            assert!(
                decoded.starts_with("# 零安装工时评估系统架构与防重计校验规范"),
                "cut={} garbled title: {}",
                cut,
                decoded.lines().next().unwrap_or("")
            );
        }
    }
}
