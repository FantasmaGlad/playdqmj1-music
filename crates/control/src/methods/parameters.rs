use playdqmj1_song::song::MAX_STEPS;
use serde::de::{DeserializeOwned, Error};
use serde::{Deserialize, Deserializer};
use serde_json::{Map, Value};

use crate::fault::{Fault, Reason};

pub const STEPS: (i64, i64) = (0, MAX_STEPS as i64);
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

pub fn read<T: DeserializeOwned>(params: Value) -> Result<T, Fault> {
    let read = Fields::deserialize(params);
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
