use serde_json::{Value, json};

use super::parameters::{Nothing, read};
use crate::fault::{Fault, Reason};
use crate::session::Session;

const MANUAL: &str = include_str!("../../schema/music-v2.json");

fn expand(value: Value, shapes: &Value) -> Value {
    match value {
        Value::Object(fields) => {
            if let Some(shape) = fields.get("$ref").and_then(Value::as_str) {
                let shape = shapes.get(shape).cloned().unwrap_or_default();
                return expand(shape, shapes);
            }
            let fields = fields.into_iter();
            Value::Object(fields.map(|(name, v)| (name, expand(v, shapes))).collect())
        }
        Value::Array(items) => Value::Array(items.into_iter().map(|v| expand(v, shapes)).collect()),
        other => other,
    }
}

fn manual() -> Result<Value, Fault> {
    let manual = serde_json::from_str(MANUAL);
    manual.map_err(|err| Fault::new(Reason::Unsupported, err.to_string()))
}

pub fn expanded(value: Value) -> Result<Value, Fault> {
    Ok(expand(value, &manual()?["shapes"]))
}

pub fn contract(_: &mut Session, params: Value) -> Result<Value, Fault> {
    let Nothing {} = read(params)?;
    let manual = manual()?;
    let [version, events, errors, reasons] =
        ["version", "events", "errors", "reasons"].map(|part| &manual[part]);
    let exports = expand(manual["exports"].clone(), &manual["shapes"]);
    Ok(
        json!({"version": version, "events": events, "errors": errors, "reasons": reasons,
        "exports": exports}),
    )
}

pub fn export_format(name: &str) -> Result<Option<Value>, Fault> {
    let manual = manual()?;
    let entries = manual["exports"].as_array().into_iter().flatten();
    let entry = entries.into_iter().find(|entry| entry["format"] == name);
    Ok(entry.map(|entry| expand(entry.clone(), &manual["shapes"])))
}

pub fn describe(_: &mut Session, params: Value) -> Result<Value, Fault> {
    let Nothing {} = read(params)?;
    let mut manual = manual()?;
    let methods = manual.get_mut("methods").map(Value::take);
    let shapes = manual.get("shapes").cloned().unwrap_or_default();
    Ok(expand(methods.unwrap_or_default(), &shapes))
}
