use playdqmj1_music_export::{Channels, Container, SoundOptions, estimate as weigh};
use serde::Deserialize;
use serde_json::{Map, Value};

use super::manual::export_format;
use super::parameters::{Nothing, Quality, read};
use super::to_value;
use crate::fault::{Fault, Reason};
use crate::session::Session;
use crate::view::EstimateView;

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Format {
    Wav,
    Aiff,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Sound {
    format: Format,
    sample_rate: u32,
    channels: u8,
    quality: Quality,
    loops: u32,
    fade_seconds: f64,
    per_track: bool,
}

#[derive(Debug)]
pub struct Order {
    pub format: String,
    pub extension: String,
    pub mime: String,
    pub options: Map<String, Value>,
    pub sound: SoundOptions,
}

pub fn admitted(rule: &Value) -> String {
    if let Some(values) = rule["enum"].as_array() {
        let values: Vec<String> = values.iter().map(Value::to_string).collect();
        return format!("one of {}", values.join(", "));
    }
    match (&rule["minimum"], &rule["maximum"]) {
        (Value::Number(low), Value::Number(high)) => format!("between {low} and {high}"),
        _ => format!("a {}", rule["type"].as_str().unwrap_or("value")),
    }
}

fn check(name: &str, rule: &Value, value: &Value) -> Result<(), Fault> {
    let is_typed = match rule["type"].as_str() {
        Some("integer") => value.is_i64() || value.is_u64(),
        Some("number") => value.is_number(),
        Some("boolean") => value.is_boolean(),
        Some("string") => value.is_string(),
        _ => true,
    };
    let number = value.as_f64().unwrap_or_default();
    let is_within = rule["enum"].as_array().is_none_or(|v| v.contains(value))
        && rule["minimum"].as_f64().is_none_or(|low| number >= low)
        && rule["maximum"].as_f64().is_none_or(|high| number <= high);
    let message = || format!("{name} is {value}, not {}", admitted(rule));
    match (is_typed, is_within) {
        (false, _) => Err(Fault::parameters(message())),
        (_, false) => Err(Fault::new(Reason::OutOfRange, message())),
        _ => Ok(()),
    }
}

fn resolved(
    params: Value,
    shown: impl Fn(&str) -> String,
) -> Result<(Value, Map<String, Value>), Fault> {
    let mut options: Map<String, Value> = read(params)?;
    let format = options.get("format").and_then(Value::as_str);
    let format = format.ok_or_else(|| {
        let name = shown("format");
        Fault::parameters(format!("{name} is not given as text"))
    })?;
    let entry = export_format(format)?.ok_or_else(|| {
        let message = format!("there is no export to {format}");
        Fault::new(Reason::Unsupported, message)
    })?;
    let rules = entry["options"]["properties"].as_object();
    let rules = rules.ok_or_else(|| Fault::parameters("the format has no options"))?;
    if let Some(name) = options.keys().find(|name| !rules.contains_key(*name)) {
        let known: Vec<String> = rules.keys().map(|name| shown(name)).collect();
        let message = format!(
            "{format} takes no {}, only {}",
            shown(name),
            known.join(", ")
        );
        return Err(Fault::parameters(message));
    }
    for (name, rule) in rules {
        match (options.get(name), rule.get("default")) {
            (Some(value), _) => check(&shown(name), rule, value)?,
            (None, Some(default)) => drop(options.insert(name.clone(), default.clone())),
            (None, None) => {}
        }
    }
    Ok((entry, options))
}

pub fn check_export(options: Value, shown: impl Fn(&str) -> String) -> Result<(), Fault> {
    resolved(options, shown).map(drop)
}

impl Order {
    fn read(session: &Session, params: Value) -> Result<Self, Fault> {
        let (entry, mut options) = resolved(params, str::to_owned)?;
        let heard = Quality::from(session.transport.quality);
        options
            .entry("quality")
            .or_insert_with(|| heard.id().into());
        let sound: Sound = read(Value::Object(options.clone()))?;
        let text = |name: &str| entry[name].as_str().unwrap_or_default().to_owned();
        Ok(Self {
            format: text("format"),
            extension: text("extension"),
            mime: text("mime"),
            options,
            sound: SoundOptions {
                container: match sound.format {
                    Format::Wav => Container::Wav,
                    Format::Aiff => Container::Aiff,
                },
                sample_rate: sound.sample_rate,
                channels: Channels::from_count(sound.channels)
                    .ok_or_else(|| Fault::parameters("a sound has one or two channels"))?,
                quality: sound.quality.into(),
                loops: sound.loops,
                fade_seconds: sound.fade_seconds,
                per_track: sound.per_track,
            },
        })
    }
}

pub fn start(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let order = Order::read(session, params)?;
    session.start_export(order)?;
    to_value(&session.export.view())
}

pub fn estimate(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let order = Order::read(session, params)?;
    let song = &session.editor.song;
    let estimate = weigh(song, &order.sound, &order.extension)?;
    to_value(&EstimateView {
        seconds: estimate.seconds,
        bytes: estimate.bytes,
        exact: estimate.exact,
    })
}

pub fn status(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Nothing {} = read(params)?;
    to_value(&session.export.view())
}

pub fn cancel(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Nothing {} = read(params)?;
    session.cancel_export();
    to_value(&session.export.view())
}
