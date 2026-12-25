use playdqmj1_music_export::{
    Bitrate, Channels, Container, Package, SoundFormat, SoundOptions, estimate as weigh,
};
use serde::Deserialize;
use serde_json::{Map, Value};

use super::manual::export_format;
use super::parameters::{Nothing, Quality, read};
use super::to_value;
use crate::fault::{Fault, Reason};
use crate::session::Session;
use crate::view::{EstimateView, LossView};

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Packing {
    Sdat,
    Zip,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Console {
    package: Packing,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "format", rename_all = "snake_case")]
enum Format {
    Wav(Sound),
    Aiff(Sound),
    Flac(Sound),
    Mp3(Mp3),
    Nds(Console),
}

#[derive(Debug, Deserialize)]
struct Sound {
    sample_rate: u32,
    channels: u8,
    quality: Quality,
    loops: u32,
    fade_seconds: f64,
    per_track: bool,
    #[serde(default)]
    artist: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
enum BitrateMode {
    Constant,
    Variable,
}

#[derive(Debug, Deserialize)]
struct Mp3 {
    bitrate: u16,
    bitrate_mode: BitrateMode,
    #[serde(flatten)]
    sound: Sound,
}

impl Sound {
    fn content(self, format: SoundFormat) -> Result<Content, Fault> {
        Ok(Content::Sound(SoundOptions {
            format,
            sample_rate: self.sample_rate,
            channels: Channels::from_count(self.channels)
                .ok_or_else(|| Fault::parameters("a sound has one or two channels"))?,
            quality: self.quality.into(),
            loops: self.loops,
            fade_seconds: self.fade_seconds,
            per_track: self.per_track,
            artist: self.artist,
        }))
    }
}

impl Format {
    fn content(self) -> Result<Content, Fault> {
        match self {
            Self::Wav(sound) => sound.content(SoundFormat::Pcm(Container::Wav)),
            Self::Aiff(sound) => sound.content(SoundFormat::Pcm(Container::Aiff)),
            Self::Flac(sound) => sound.content(SoundFormat::Flac),
            Self::Mp3(mp3) => mp3.sound.content(SoundFormat::Mp3(Bitrate {
                kilobits: mp3.bitrate,
                is_variable: mp3.bitrate_mode == BitrateMode::Variable,
            })),
            Self::Nds(console) => Ok(Content::Console(match console.package {
                Packing::Sdat => Package::Sdat,
                Packing::Zip => Package::Zip,
            })),
        }
    }
}

#[derive(Debug)]
pub enum Content {
    Sound(SoundOptions),
    Console(Package),
}

#[derive(Debug)]
pub struct Order {
    pub format: String,
    pub extension: String,
    pub mime: String,
    pub options: Map<String, Value>,
    pub content: Content,
}

pub fn admitted(rule: &Value) -> String {
    if let Some(values) = rule["enum"].as_array() {
        let values: Vec<String> = values.iter().map(Value::to_string).collect();
        return format!("one of {}", values.join(", "));
    }
    if let Some(most) = rule["maxLength"].as_u64() {
        return format!("a line of at most {most} characters");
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
    let is_line = |most: u64| {
        let text = value.as_str().unwrap_or_default();
        text.chars().count() as u64 <= most && !text.chars().any(char::is_control)
    };
    let number = value.as_f64().unwrap_or_default();
    let is_within = rule["enum"].as_array().is_none_or(|v| v.contains(value))
        && rule["minimum"].as_f64().is_none_or(|low| number >= low)
        && rule["maximum"].as_f64().is_none_or(|high| number <= high)
        && rule["maxLength"].as_u64().is_none_or(is_line);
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
        if entry["options"]["properties"].get("quality").is_some() {
            let heard = Quality::from(session.transport.quality);
            options
                .entry("quality")
                .or_insert_with(|| heard.id().into());
        }
        let format: Format = read(Value::Object(options.clone()))?;
        let text = |name: &str| entry[name].as_str().unwrap_or_default().to_owned();
        Ok(Self {
            format: text("format"),
            extension: text("extension"),
            mime: text("mime"),
            options,
            content: format.content()?,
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
    let estimate = match &order.content {
        Content::Sound(sound) => weigh(&session.editor.song, sound, &order.extension)?,
        Content::Console(package) => session.console_file(*package)?.estimate,
    };
    let losses = estimate.losses.iter().map(|loss| LossView {
        cause: loss.cause.id(),
        count: loss.count,
    });
    to_value(&EstimateView {
        seconds: estimate.seconds,
        bytes: estimate.bytes,
        exact: estimate.exact,
        approximate: estimate.approximate,
        losses: losses.collect(),
        truncated: estimate.truncated,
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
