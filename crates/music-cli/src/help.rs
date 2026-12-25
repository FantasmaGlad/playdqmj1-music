use playdqmj1_music_control::admitted;
use serde_json::Value;

use crate::arguments::option_name;

type Told<'a> = (&'a String, &'a Value, Vec<&'a str>);

fn options(entries: &[Value]) -> Vec<Told<'_>> {
    let mut told: Vec<Told> = Vec::new();
    for entry in entries {
        let format = entry["format"].as_str().unwrap_or_default();
        let rules = entry["options"]["properties"].as_object();
        for (name, rule) in rules.into_iter().flatten().filter(|(n, _)| *n != "format") {
            match told.iter_mut().find(|t| (t.0, t.1) == (name, rule)) {
                Some((_, _, formats)) => formats.push(format),
                None => told.push((name, rule, vec![format])),
            }
        }
    }
    told
}

fn option_text((name, rule, formats): Told<'_>) -> String {
    let (name, formats) = (option_name(name), formats.join(", "));
    let value = match rule["type"].as_str() {
        Some("boolean") => String::new(),
        _ => format!(" <{}>", admitted(rule).replace('"', "")),
    };
    let default = match &rule["default"] {
        Value::Null | Value::Bool(_) => String::new(),
        value => format!(" {value} when left out.").replace('"', ""),
    };
    let help = rule["description"].as_str().unwrap_or_default();
    format!("  {name}{value}  ({formats})\n      {help}{default}\n")
}

pub fn of_exports(exports: &Value) -> String {
    let entries = exports.as_array().map_or(&[][..], Vec::as_slice);
    let formats = entries.iter().map(|entry| {
        let fields = ["format", "extension", "help"];
        let [format, extension, help] =
            fields.map(|field| entry[field].as_str().unwrap_or_default());
        format!("  {format}, a .{extension} file\n      {help}\n")
    });
    let formats: String = formats.collect();
    let options: String = options(entries).into_iter().map(option_text).collect();
    format!(
        "Formats, named by the extension of the file or by --format:\n\n{formats}\nOptions:\n\n{options}"
    )
}
