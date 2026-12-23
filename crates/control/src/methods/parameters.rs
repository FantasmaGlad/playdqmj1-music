use playdqmj1_song::song::MAX_STEPS;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Deserializer};
use serde_json::Value;

use crate::fault::{Fault, Reason};

pub const STEPS: (i64, i64) = (0, MAX_STEPS as i64);

pub fn read<T: DeserializeOwned>(params: Value) -> Result<T, Fault> {
    serde_json::from_value(params).map_err(|err| Fault::parameters(err.to_string()))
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

pub fn identifier(value: i64) -> u32 {
    u32::try_from(value).unwrap_or(0)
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

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Nothing {}
