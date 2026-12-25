const LONGEST_NAME: usize = 64;
const NAMELESS: &str = "song";
const FORBIDDEN: &str = r#"<>:"/\|?*"#;
const DEVICES: [&str; 6] = ["con", "prn", "aux", "nul", "com", "lpt"];

const FORMATS: [(char, char); 21] = [
    ('\u{ad}', '\u{ad}'),
    ('\u{600}', '\u{605}'),
    ('\u{61c}', '\u{61c}'),
    ('\u{6dd}', '\u{6dd}'),
    ('\u{70f}', '\u{70f}'),
    ('\u{890}', '\u{891}'),
    ('\u{8e2}', '\u{8e2}'),
    ('\u{180e}', '\u{180e}'),
    ('\u{200b}', '\u{200f}'),
    ('\u{202a}', '\u{202e}'),
    ('\u{2060}', '\u{2064}'),
    ('\u{2066}', '\u{206f}'),
    ('\u{feff}', '\u{feff}'),
    ('\u{fff9}', '\u{fffb}'),
    ('\u{110bd}', '\u{110bd}'),
    ('\u{110cd}', '\u{110cd}'),
    ('\u{13430}', '\u{1343f}'),
    ('\u{1bca0}', '\u{1bca3}'),
    ('\u{1d173}', '\u{1d17a}'),
    ('\u{e0001}', '\u{e0001}'),
    ('\u{e0020}', '\u{e007f}'),
];

fn is_refused(sign: char) -> bool {
    let is_format = |&(first, last): &(char, char)| (first..=last).contains(&sign);
    sign.is_whitespace()
        || sign.is_control()
        || FORBIDDEN.contains(sign)
        || FORMATS.iter().any(is_format)
}

fn is_device(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or(name).trim_end();
    let stem = stem.to_ascii_lowercase();
    let numbered = stem.strip_suffix(|last: char| matches!(last, '1'..='9'));
    match numbered {
        Some(stem) => DEVICES[4..].contains(&stem),
        None => DEVICES[..4].contains(&stem.as_str()),
    }
}

fn cleaned(name: &str) -> String {
    let words = name.split(is_refused).filter(|word| !word.is_empty());
    let mut left = LONGEST_NAME;
    let words = words.collect::<Vec<_>>().join(" ");
    let kept = words.chars().take_while(|sign| {
        let fits = sign.len_utf16() <= left;
        left -= sign.len_utf16().min(left);
        fits
    });
    let kept: String = kept.collect();
    kept.trim_end_matches(['.', ' ']).to_owned()
}

pub fn file_name(title: &str) -> String {
    let name = cleaned(title);
    if name.is_empty() {
        return NAMELESS.to_owned();
    }
    if is_device(&name) {
        return cleaned(&format!("_{name}"));
    }
    name
}

pub fn track_name(number: usize, name: &str) -> String {
    let name = format!("{number:02} {}", cleaned(name));
    name.trim_end().to_owned()
}
