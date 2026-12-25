use std::collections::BTreeSet;
use std::fmt;

use playdqmj1_core::nds::{REGION_PROFILES, Region};
use serde::{Deserialize, Serialize};

use crate::setting::{Name, Value};
use crate::song::{
    Bank, Event, Head, Kind, MAX_EVENTS, MAX_STEPS, MAX_TRACKS, Note, Player, Song, Track, is_name,
};

pub const FORMAT: &str = "playdqmj1-song";
pub const VERSION: u32 = 2;
pub const MAX_FILE: usize = 16 << 20;
const LARGEST_ID: u32 = u32::MAX / 2;
const LARGEST_KEPT_ID: u32 = LARGEST_ID / 2;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FileError {
    TooLarge,
    Unreadable(String),
    OtherFormat,
    OtherVersion(u32),
    Invalid(&'static str),
}

impl fmt::Display for FileError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::TooLarge => f.write_str("the file is larger than 16 MiB"),
            Self::Unreadable(why) => write!(f, "the file is not a song: {why}"),
            Self::OtherFormat => f.write_str("the file is not a song"),
            Self::OtherVersion(version) => {
                write!(f, "the file has version {version}, this one is {VERSION}")
            }
            Self::Invalid(what) => write!(f, "the song has {what}"),
        }
    }
}

impl std::error::Error for FileError {}

#[derive(Debug, Serialize, Deserialize)]
struct Identity {
    format: String,
    version: u32,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct FileSong {
    format: String,
    version: u32,
    title: String,
    bank: FileBank,
    player: FilePlayer,
    tracks: Vec<FileTrack>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "source", rename_all = "snake_case", deny_unknown_fields)]
enum FileBank {
    Console,
    Rom {
        region: String,
        id: u16,
        #[serde(deserialize_with = "Option::deserialize")]
        sequence: Option<u16>,
    },
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct FilePlayer {
    volume: u8,
    voice_priority: u8,
    voices: u16,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct FileTrack {
    id: u32,
    name: String,
    muted: bool,
    solo: bool,
    steps: u32,
    events: Vec<FileEvent>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(untagged)]
enum FileEvent {
    Note(FileNote),
    Fixed(FileFixed),
    Drawn(FileDrawn),
    Loop(FileLoop),
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct FileNote {
    at: u32,
    key: u8,
    velocity: u8,
    length: u32,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct FileFixed {
    at: u32,
    name: String,
    value: i32,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct FileDrawn {
    at: u32,
    name: String,
    min: i16,
    max: i16,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct FileLoop {
    at: u32,
    repeats: bool,
}

impl FileEvent {
    fn of(event: &Event) -> Self {
        let at = event.at;
        match event.kind {
            Kind::Note(Note {
                key,
                velocity,
                length,
            }) => Self::Note(FileNote {
                at,
                key,
                velocity,
                length,
            }),
            Kind::Setting { name, value } => {
                let name = name.id().to_owned();
                match value {
                    Value::Fixed(value) => Self::Fixed(FileFixed { at, name, value }),
                    Value::Drawn { min, max } => Self::Drawn(FileDrawn { at, name, min, max }),
                }
            }
            Kind::Loop => Self::Loop(FileLoop { at, repeats: true }),
        }
    }

    fn read(self) -> Result<(u32, Kind), FileError> {
        let setting = |at, name: &str, value| {
            let name = Name::from_id(name);
            let name = name.ok_or(FileError::Invalid("a setting that does not exist"))?;
            if !name.accepts(value) {
                return Err(FileError::Invalid("a setting out of its range"));
            }
            Ok((at, Kind::Setting { name, value }))
        };
        match self {
            Self::Note(note) => {
                let place = note.at;
                let note = Note {
                    key: note.key,
                    velocity: note.velocity,
                    length: note.length,
                };
                if !note.is_valid() {
                    return Err(FileError::Invalid("a note out of range"));
                }
                Ok((place, Kind::Note(note)))
            }
            Self::Fixed(fixed) => setting(fixed.at, &fixed.name, Value::Fixed(fixed.value)),
            Self::Drawn(drawn) => {
                let (min, max) = (drawn.min, drawn.max);
                setting(drawn.at, &drawn.name, Value::Drawn { min, max })
            }
            Self::Loop(repeat) if repeat.repeats => Ok((repeat.at, Kind::Loop)),
            Self::Loop(_) => Err(FileError::Invalid("a loop that does not repeat")),
        }
    }
}

pub fn save(song: &Song) -> Result<String, FileError> {
    let tracks = song.tracks.iter().map(|track| FileTrack {
        id: track.id,
        name: track.head.name.clone(),
        muted: track.head.muted,
        solo: track.head.solo,
        steps: track.head.steps,
        events: track.events.iter().map(FileEvent::of).collect(),
    });
    let file = FileSong {
        format: FORMAT.to_owned(),
        version: VERSION,
        title: song.title.clone(),
        bank: match song.bank {
            Bank::Console => FileBank::Console,
            Bank::Rom {
                region,
                id,
                sequence,
            } => FileBank::Rom {
                region: region.code().to_owned(),
                id,
                sequence,
            },
        },
        player: FilePlayer {
            volume: song.player.volume,
            voice_priority: song.player.voice_priority,
            voices: song.player.voices,
        },
        tracks: tracks.collect(),
    };
    serde_json::to_string(&file).map_err(|err| FileError::Unreadable(err.to_string()))
}

pub fn load(text: &str) -> Result<Song, FileError> {
    if text.len() > MAX_FILE {
        return Err(FileError::TooLarge);
    }
    let unreadable = |err: serde_json::Error| FileError::Unreadable(err.to_string());
    let identity: Identity = serde_json::from_str(text).map_err(unreadable)?;
    if identity.format != FORMAT {
        return Err(FileError::OtherFormat);
    }
    if identity.version != VERSION {
        return Err(FileError::OtherVersion(identity.version));
    }
    let mut file: FileSong = serde_json::from_str(text).map_err(unreadable)?;
    check(&file)?;
    if file.tracks.iter().any(|track| track.id > LARGEST_KEPT_ID) {
        for (id, track) in (1..).zip(&mut file.tracks) {
            track.id = id;
        }
    }
    let player = Player {
        volume: file.player.volume,
        voice_priority: file.player.voice_priority,
        voices: file.player.voices,
    };
    let mut song = Song::new(file.title, bank(file.bank)?, player);
    song.next_id = file
        .tracks
        .iter()
        .map(|track| track.id + 1)
        .max()
        .unwrap_or(1);
    for track in file.tracks {
        let track = read_track(&mut song, track)?;
        song.tracks.push(track);
    }
    Ok(song)
}

fn check(file: &FileSong) -> Result<(), FileError> {
    let events: usize = file.tracks.iter().map(|track| track.events.len()).sum();
    let ids: BTreeSet<u32> = file.tracks.iter().map(|track| track.id).collect();
    let checks = [
        (
            is_name(&file.title),
            "a title longer than 64 characters, or with a control character",
        ),
        (
            file.tracks.iter().all(|track| is_name(&track.name)),
            "a track name longer than 64 characters, or with a control character",
        ),
        (
            file.player.volume <= 127 && file.player.voice_priority <= 127,
            "a player out of range",
        ),
        (file.player.voices != 0, "no voice"),
        (file.tracks.len() <= MAX_TRACKS, "more than 16 tracks"),
        (events <= MAX_EVENTS, "more than 65536 events"),
        (
            ids.len() == file.tracks.len(),
            "two tracks with the same identifier",
        ),
        (
            ids.iter().all(|id| (1..=LARGEST_ID).contains(id)),
            "a track identifier out of range",
        ),
    ];
    let refused = checks.into_iter().find(|(holds, _)| !holds);
    refused.map_or(Ok(()), |(_, what)| Err(FileError::Invalid(what)))
}

fn bank(bank: FileBank) -> Result<Bank, FileError> {
    let region_of = |code: &str| -> Option<Region> {
        let regions = REGION_PROFILES.iter().map(|profile| profile.region);
        regions.into_iter().find(|region| region.code() == code)
    };
    match bank {
        FileBank::Console => Ok(Bank::Console),
        FileBank::Rom {
            region,
            id,
            sequence,
        } => region_of(&region)
            .map(|region| Bank::Rom {
                region,
                id,
                sequence,
            })
            .ok_or(FileError::Invalid("a region that does not exist")),
    }
}

fn read_track(song: &mut Song, track: FileTrack) -> Result<Track, FileError> {
    let (mut events, mut last, mut start) = (Vec::with_capacity(track.events.len()), 0, None);
    for event in track.events {
        let (at, kind) = event.read()?;
        if at < last || at > track.steps {
            return Err(FileError::Invalid("events out of order"));
        }
        last = at;
        if kind == Kind::Loop && start.replace(at).is_some() {
            return Err(FileError::Invalid("a track with two loops"));
        }
        let id = song.take_id();
        events.push(Event { id, at, kind });
    }
    if track.steps > MAX_STEPS || start.is_some_and(|start| start >= track.steps) {
        return Err(FileError::Invalid(
            "a track that is too long or never moves",
        ));
    }
    Ok(Track {
        id: track.id,
        head: Head {
            name: track.name,
            muted: track.muted,
            solo: track.solo,
            steps: track.steps,
        },
        events,
    })
}
