use playdqmj1_audio::AudioQuality;
use playdqmj1_song::song::MAX_STEPS;
use serde::de::{DeserializeOwned, Error};
use serde::{Deserialize, Deserializer};
use serde_json::{Map, Value};

use crate::fault::{Fault, Reason};

pub const STEPS: (i64, i64) = (0, MAX_STEPS as i64);
const LARGEST_WHOLE: f64 = (1u64 << 53) as f64;
pub const PLACES: (i64, i64) = (0, MAX_STEPS as i64 - 1);

#[derive(Debug)]
pub struct Fields<T>(pub T);

impl<'de, T: DeserializeOwned> Deserialize<'de> for Fields<T> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let fields = Map::deserialize(deserializer)?;
        let read = serde_json::from_value(Value::Object(fields));
        read.map(Self).map_err(D::Error::custom)
    }
}

fn whole(value: Value) -> Value {
    match value {
        Value::Number(number) if number.is_f64() => {
            let is_whole = |value: &f64| value.fract() == 0.0 && value.abs() < LARGEST_WHOLE;
            let whole = number.as_f64().filter(is_whole);
            whole.map_or(Value::Number(number), |value| (value as i64).into())
        }
        Value::Array(items) => Value::Array(items.into_iter().map(whole).collect()),
        Value::Object(fields) => {
            let fields = fields.into_iter();
            Value::Object(fields.map(|(name, value)| (name, whole(value))).collect())
        }
        other => other,
    }
}

pub fn read<T: DeserializeOwned>(params: Value) -> Result<T, Fault> {
    let read = Fields::deserialize(whole(params));
    read.map(|Fields(params)| params)
        .map_err(|err| Fault::parameters(err.to_string()))
}

pub fn within<T: TryFrom<i64>>(
    name: &str,
    value: i64,
    (low, high): (i64, i64),
) -> Result<T, Fault> {
    let refused = || {
        let message = format!("{name} is {value}, not between {low} and {high}");
        Fault::new(Reason::OutOfRange, message)
    };
    if !(low..=high).contains(&value) {
        return Err(refused());
    }
    T::try_from(value).map_err(|_| refused())
}

pub fn some_within<T: TryFrom<i64>>(
    name: &str,
    value: Option<i64>,
    range: (i64, i64),
) -> Result<Option<T>, Fault> {
    value.map(|value| within(name, value, range)).transpose()
}

pub fn track_id(value: i64) -> Result<u32, Fault> {
    u32::try_from(value).map_err(|_| Fault::unknown_track(value))
}

pub fn event_id(value: i64) -> Result<u32, Fault> {
    let message = || format!("the track has no such event {value}");
    u32::try_from(value).map_err(|_| Fault::new(Reason::UnknownEvent, message()))
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Given<T> {
    #[default]
    Missing,
    Null,
    Value(T),
}

impl<'de, T: Deserialize<'de>> Deserialize<'de> for Given<T> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let given = Option::deserialize(deserializer)?;
        Ok(given.map_or(Self::Null, Self::Value))
    }
}

pub fn required<'de, D: Deserializer<'de>, T: Deserialize<'de>>(value: D) -> Result<T, D::Error> {
    T::deserialize(value)
}

pub fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    value: D,
) -> Result<Option<T>, D::Error> {
    T::deserialize(value).map(Some)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Nothing {}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Quality {
    Classic,
    High,
    Ultra,
}

impl Quality {
    pub const fn id(self) -> &'static str {
        match self {
            Self::Classic => "classic",
            Self::High => "high",
            Self::Ultra => "ultra",
        }
    }
}

impl From<Quality> for AudioQuality {
    fn from(quality: Quality) -> Self {
        match quality {
            Quality::Classic => Self::Classic,
            Quality::High => Self::High,
            Quality::Ultra => Self::Ultra,
        }
    }
}

impl From<AudioQuality> for Quality {
    fn from(quality: AudioQuality) -> Self {
        match quality {
            AudioQuality::Classic => Self::Classic,
            AudioQuality::High => Self::High,
            AudioQuality::Ultra => Self::Ultra,
        }
    }
}
