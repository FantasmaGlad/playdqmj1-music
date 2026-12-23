use serde_json::Value;

use super::parameters::{Nothing, read};
use crate::fault::{Fault, Reason};
use crate::session::Session;

const MANUAL: &str = include_str!("../../schema/music-v1.json");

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

pub fn describe(_: &mut Session, params: Value) -> Result<Value, Fault> {
    let Nothing {} = read(params)?;
    let manual = serde_json::from_str::<Value>(MANUAL);
    let mut manual = manual.map_err(|err| Fault::new(Reason::Unsupported, err.to_string()))?;
    let methods = manual.get_mut("methods").map(Value::take);
    let shapes = manual.get("shapes").cloned().unwrap_or_default();
    Ok(expand(methods.unwrap_or_default(), &shapes))
}
