use std::collections::BTreeSet;
use std::ffi::{OsStr, OsString};
use std::path::PathBuf;

use playdqmj1_music_control::check_export;
use serde_json::{Map, Number, Value};

const SEE_HELP: &str = "see playdqmj1-music --help and playdqmj1-music export --help";
const OWN_OPTIONS: [&str; 5] = ["--rom", "--song", "--all", "--force", "--help"];
const COMMANDS: [&str; 4] = ["export", "help", "--help", "--version"];

#[derive(Debug, PartialEq)]
pub enum Source {
    Song { path: PathBuf, rom: Option<PathBuf> },
    Game { rom: PathBuf, id: i64 },
    Every { rom: PathBuf },
}

#[derive(Debug, PartialEq)]
pub struct Order {
    pub source: Source,
    pub output: PathBuf,
    pub options: Map<String, Value>,
    pub force: bool,
}

#[derive(Debug, PartialEq)]
pub enum Command {
    Requests,
    Help,
    Version,
    ExportHelp,
    Export(Order),
}

#[derive(Debug, Default)]
struct Given {
    rom: Option<PathBuf>,
    song: Option<i64>,
    all: bool,
    force: bool,
    options: Map<String, Value>,
    places: Vec<PathBuf>,
}

pub fn option_name(field: &str) -> String {
    format!("--{}", field.replace('_', "-"))
}

fn distance(one: &str, other: &str) -> usize {
    let mut row: Vec<usize> = (0..=other.chars().count()).collect();
    for (line, sign) in one.chars().enumerate() {
        let mut corner = std::mem::replace(&mut row[0], line + 1);
        for (at, other) in other.chars().enumerate() {
            let changed = corner + usize::from(sign != other);
            corner = row[at + 1];
            row[at + 1] = changed.min(corner + 1).min(row[at] + 1);
        }
    }
    row.last().copied().unwrap_or_default()
}

fn known_ones<'a>(text: &str, known: impl IntoIterator<Item = &'a str>) -> String {
    let known: Vec<&str> = known.into_iter().collect();
    let text = text.to_lowercase();
    let far = known.iter().map(|name| (distance(&text, name), *name));
    let near = far.filter(|(far, name)| far * 3 <= name.len()).min();
    let near = near.map(|(_, name)| format!(", did you mean {name}?"));
    format!("{}{}", known.join(", "), near.unwrap_or_default())
}

fn rules(exports: &Value) -> impl Iterator<Item = (&String, &Value)> {
    let entries = exports.as_array().into_iter().flatten();
    entries.flat_map(|entry| {
        entry["options"]["properties"]
            .as_object()
            .into_iter()
            .flatten()
    })
}

fn read_value(text: &str, rule: &Value) -> Value {
    if rule["type"] == "string" {
        return text.into();
    }
    serde_json::from_str::<Number>(text).map_or_else(|_| text.into(), Value::Number)
}

type Asked<'a> = (&'a str, Option<&'a str>);

fn option_of(argument: &OsStr) -> Result<Option<Asked<'_>>, String> {
    if !argument.as_encoded_bytes().starts_with(b"-") || argument == "-" {
        return Ok(None);
    }
    let text = argument.to_str().ok_or_else(|| {
        let argument = argument.display();
        format!("{argument} is not text: write such a value after its option and a space")
    })?;
    let split = text.split_once('=');
    Ok(Some(
        split.map_or((text, None), |(name, value)| (name, Some(value))),
    ))
}

fn next_value(name: &str, next: Option<OsString>) -> Result<OsString, String> {
    let is_value = |value: &OsString| !value.as_encoded_bytes().starts_with(b"--");
    next.filter(is_value)
        .ok_or_else(|| format!("{name} needs a value"))
}

impl Given {
    fn read(
        mut arguments: impl Iterator<Item = OsString>,
        exports: &Value,
    ) -> Result<Option<Self>, String> {
        let mut given = Self::default();
        let mut names = BTreeSet::new();
        while let Some(argument) = arguments.next() {
            let Some((name, joined)) = option_of(&argument)? else {
                given.places.push(argument.into());
                continue;
            };
            if ["--help", "-h"].contains(&name) {
                return Ok(None);
            }
            if !names.insert(name.to_owned()) {
                return Err(format!("{name} is given twice"));
            }
            if given.take_flag(name, exports) {
                if joined.is_some() {
                    return Err(format!("{name} takes no value"));
                }
                continue;
            }
            let value = || match joined {
                Some(value) => Ok(value.into()),
                None => next_value(name, arguments.next()),
            };
            given.take_value(name, value, exports)?;
        }
        Ok(Some(given))
    }

    fn take_flag(&mut self, name: &str, exports: &Value) -> bool {
        match name {
            "--all" => self.all = true,
            "--force" => self.force = true,
            _ => {
                let mut known = rules(exports).filter(|(_, rule)| rule["type"] == "boolean");
                let Some((field, _)) = known.find(|(field, _)| option_name(field) == name) else {
                    return false;
                };
                self.options.insert(field.clone(), Value::Bool(true));
            }
        }
        true
    }

    fn take_value(
        &mut self,
        name: &str,
        value: impl FnOnce() -> Result<OsString, String>,
        exports: &Value,
    ) -> Result<(), String> {
        let text = |value: OsString| {
            let text = value.into_string();
            text.map_err(|value| format!("{name} is {}", value.display()))
        };
        match name {
            "--rom" => self.rom = Some(value()?.into()),
            "--song" => {
                let id = text(value()?)?;
                let number = id.parse();
                self.song = Some(number.map_err(|_| format!("--song is {id}, not a number"))?);
            }
            _ => {
                let known = rules(exports).find(|(field, _)| option_name(field) == name);
                let (field, rule) = known.ok_or_else(|| unknown(name, exports))?;
                let value = read_value(&text(value()?)?, rule);
                self.options.insert(field.clone(), value);
            }
        }
        Ok(())
    }

    fn places(self) -> Result<(Source, PathBuf), &'static str> {
        let mut places = self.places.into_iter();
        let (source, wanted) = match (self.rom, self.song, self.all) {
            (_, Some(_), true) => return Err("--song and --all are not given together"),
            (None, Some(_), _) => return Err("--song needs --rom"),
            (None, _, true) => return Err("--all needs --rom"),
            (Some(rom), Some(id), false) => {
                (Source::Game { rom, id }, "the file to write is missing")
            }
            (Some(rom), None, true) => (Source::Every { rom }, "the folder is missing"),
            (rom, None, false) => {
                let wanted = match rom {
                    Some(_) => "--rom needs --song, --all or a song file before the file to write",
                    None => "the file to write is missing",
                };
                let path = places.next().ok_or("the song is missing")?;
                (Source::Song { path, rom }, wanted)
            }
        };
        Ok((source, places.next().ok_or(wanted)?))
    }

    fn order(mut self, exports: &Value) -> Result<Order, String> {
        let see_help = |cause: &str| format!("{cause}; {SEE_HELP}");
        let (force, mut options) = (self.force, std::mem::take(&mut self.options));
        let most = if self.all || self.song.is_some() {
            1
        } else {
            2
        };
        if let Some(more) = self.places.get(most) {
            return Err(see_help(&too_many(more.as_os_str())));
        }
        let (source, output) = self.places().map_err(see_help)?;
        let is_folder = matches!(source, Source::Every { .. });
        let extension = output.extension().filter(|_| !is_folder);
        let format = format_of(options.get("format"), extension, exports)?;
        options.insert(String::from("format"), format);
        let checked = check_export(Value::Object(options.clone()), option_name);
        checked.map_err(|fault| fault.message)?;
        Ok(Order {
            source,
            output,
            options,
            force,
        })
    }
}

fn too_many(argument: &OsStr) -> String {
    format!("{} is one argument too many", argument.display())
}

fn unknown(name: &str, exports: &Value) -> String {
    let known = rules(exports).map(|(name, _)| option_name(name));
    let known: BTreeSet<String> = known.chain(OWN_OPTIONS.map(str::to_owned)).collect();
    let known = known_ones(name, known.iter().map(String::as_str));
    format!("there is no option {name}, only {known}")
}

fn formats(exports: &Value) -> impl Iterator<Item = (&str, &str)> {
    let entries = exports.as_array().into_iter().flatten();
    entries.filter_map(|entry| Some((entry["format"].as_str()?, entry["extension"].as_str()?)))
}

fn format_of(
    given: Option<&Value>,
    extension: Option<&OsStr>,
    exports: &Value,
) -> Result<Value, String> {
    let known = |text: &str| known_ones(text, formats(exports).map(|(format, _)| format));
    if let Some(given) = given {
        return match given.as_str() {
            Some(text) if formats(exports).all(|(format, _)| format != text) => Err(format!(
                "there is no export to {text}, only {}",
                known(text)
            )),
            _ => Ok(given.clone()),
        };
    }
    let extension = extension.unwrap_or_default();
    let found = formats(exports).find(|(_, known)| extension.eq_ignore_ascii_case(known));
    found.map(|(format, _)| format.into()).ok_or_else(|| {
        let known = known(&extension.to_string_lossy());
        format!("--format names the format: {known}")
    })
}

pub fn read(arguments: impl Iterator<Item = OsString>, exports: &Value) -> Result<Command, String> {
    let mut arguments = arguments;
    let Some(first) = arguments.next() else {
        return Ok(Command::Requests);
    };
    let command = match first.to_str() {
        Some("export") => {
            let Some(given) = Given::read(arguments, exports)? else {
                return Ok(Command::ExportHelp);
            };
            return given.order(exports).map(Command::Export);
        }
        Some("--help" | "-h" | "help") => Command::Help,
        Some("--version") => Command::Version,
        _ => {
            let known = known_ones(&first.to_string_lossy(), COMMANDS);
            let first = first.display();
            return Err(format!(
                "there is no command {first}, only {known}; {SEE_HELP}"
            ));
        }
    };
    match arguments.next() {
        None => Ok(command),
        Some(more) => Err(format!("{}; {SEE_HELP}", too_many(&more))),
    }
}
