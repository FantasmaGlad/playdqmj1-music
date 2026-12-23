use serde::Deserialize;
use serde_json::{Value, json};

use crate::fault::Fault;

pub const MAX_REQUEST: usize = 48 << 20;
const UNREADABLE: i32 = -32_700;
const INVALID_REQUEST: i32 = -32_600;
const UNKNOWN_METHOD: i32 = -32_601;
const INVALID_PARAMETERS: i32 = -32_602;
const REFUSED: i32 = -32_000;

#[derive(Debug, Deserialize)]
struct Request {
    jsonrpc: String,
    #[serde(default)]
    id: Value,
    method: String,
    #[serde(default)]
    params: Value,
}

#[derive(Debug, PartialEq)]
pub struct Call {
    pub id: Value,
    pub method: String,
    pub params: Value,
}

fn error(id: &Value, code: i32, message: &str) -> String {
    json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}}).to_string()
}

pub fn read(text: &str) -> Result<Call, String> {
    if text.len() > MAX_REQUEST {
        return Err(error(
            &Value::Null,
            INVALID_REQUEST,
            "the request is too large",
        ));
    }
    let value: Value = serde_json::from_str(text)
        .map_err(|err| error(&Value::Null, UNREADABLE, &err.to_string()))?;
    let id = value.get("id").cloned().unwrap_or_default();
    let is_id = matches!(id, Value::Null | Value::String(_) | Value::Number(_));
    let id = if is_id { id } else { Value::Null };
    let invalid = |why: &str| error(&id, INVALID_REQUEST, why);
    let request: Request =
        serde_json::from_value(value).map_err(|err| invalid(&err.to_string()))?;
    if request.jsonrpc != "2.0" || !is_id {
        return Err(invalid("the request is not JSON-RPC 2.0"));
    }
    Ok(Call {
        id: request.id,
        method: request.method,
        params: match request.params {
            Value::Null => json!({}),
            params => params,
        },
    })
}

pub fn unknown_method(id: &Value, method: &str) -> String {
    let shown: String = method.chars().take(64).collect();
    error(id, UNKNOWN_METHOD, &format!("there is no method {shown}"))
}

pub fn answer(id: &Value, result: Result<Value, Fault>) -> String {
    let fault = match result {
        Ok(result) => return json!({"jsonrpc": "2.0", "id": id, "result": result}).to_string(),
        Err(fault) => fault,
    };
    let Some(reason) = fault.reason else {
        return error(id, INVALID_PARAMETERS, &fault.message);
    };
    let data = json!({"reason": reason.id()});
    let error = json!({"code": REFUSED, "message": fault.message, "data": data});
    json!({"jsonrpc": "2.0", "id": id, "error": error}).to_string()
}

pub fn notification(method: &str, params: &Value) -> String {
    json!({"jsonrpc": "2.0", "method": method, "params": params}).to_string()
}
