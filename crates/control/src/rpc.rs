use playdqmj1_song::song::MAX_EVENTS;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::fault::Fault;
use crate::methods::present;

pub const MAX_REQUEST: usize = 48 << 20;
const MOST_VALUES: usize = 8 * MAX_EVENTS;
const LONGEST_REFUSAL: usize = 256;
const UNREADABLE: i32 = -32_700;
const INVALID_REQUEST: i32 = -32_600;
const UNKNOWN_METHOD: i32 = -32_601;
const INVALID_PARAMETERS: i32 = -32_602;
const REFUSED: i32 = -32_000;

#[derive(Debug, Deserialize)]
struct Request {
    jsonrpc: String,
    #[serde(default, deserialize_with = "present")]
    id: Option<Value>,
    method: String,
    #[serde(default = "no_parameters")]
    params: Value,
}

fn no_parameters() -> Value {
    json!({})
}

#[derive(Debug, PartialEq)]
pub struct Call {
    pub id: Option<Value>,
    pub method: String,
    pub params: Value,
}

fn clipped(message: &str) -> String {
    message.chars().take(LONGEST_REFUSAL).collect()
}

fn values_at_most(text: &str) -> usize {
    let (mut found, mut is_quoted, mut is_escaped) = (1, false, false);
    for byte in text.bytes() {
        match byte {
            _ if is_escaped => is_escaped = false,
            b'\\' => is_escaped = is_quoted,
            b'"' => is_quoted = !is_quoted,
            b',' | b'[' | b'{' if !is_quoted => found += 1,
            _ => {}
        }
    }
    found
}

fn error(id: &Value, code: i32, message: &str) -> String {
    let message = clipped(message);
    json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}}).to_string()
}

pub fn read(request: &[u8]) -> Result<Call, String> {
    if request.len() > MAX_REQUEST {
        return Err(error(
            &Value::Null,
            INVALID_REQUEST,
            "the request is too large",
        ));
    }
    let text = core::str::from_utf8(request);
    let text = text.map_err(|err| error(&Value::Null, UNREADABLE, &err.to_string()))?;
    if values_at_most(text) > MOST_VALUES {
        let message = "the request holds too many values";
        return Err(error(&Value::Null, INVALID_REQUEST, message));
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
        params: request.params,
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
    let error = json!({"code": REFUSED, "message": clipped(&fault.message), "data": data});
    json!({"jsonrpc": "2.0", "id": id, "error": error}).to_string()
}

pub fn notification(method: &str, params: &Value) -> String {
    json!({"jsonrpc": "2.0", "method": method, "params": params}).to_string()
}
