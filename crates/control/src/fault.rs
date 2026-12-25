use std::fmt;

use playdqmj1_audio::ExtractError;
use playdqmj1_music_export::ExportError;
use playdqmj1_song::file::FileError;
use playdqmj1_song::{CompileError, EditError, OpenError};

pub(crate) const INVALID_REQUEST: i32 = -32_600;
const UNKNOWN_METHOD: i32 = -32_601;
const INVALID_PARAMETERS: i32 = -32_602;
const REFUSED: i32 = -32_000;
const LONGEST_METHOD: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reason {
    NoRom,
    UnknownSong,
    UnknownTrack,
    UnknownEvent,
    OutOfRange,
    TooLarge,
    NoRoom,
    EmptySong,
    Silent,
    InvalidFile,
    OtherVersion,
    Busy,
    NoEncoder,
    Unsupported,
}

impl Reason {
    pub const ALL: [Self; 14] = [
        Self::NoRom,
        Self::UnknownSong,
        Self::UnknownTrack,
        Self::UnknownEvent,
        Self::OutOfRange,
        Self::TooLarge,
        Self::NoRoom,
        Self::EmptySong,
        Self::Silent,
        Self::InvalidFile,
        Self::OtherVersion,
        Self::Busy,
        Self::NoEncoder,
        Self::Unsupported,
    ];

    pub const fn id(self) -> &'static str {
        match self {
            Self::NoRom => "no_rom",
            Self::UnknownSong => "unknown_song",
            Self::UnknownTrack => "unknown_track",
            Self::UnknownEvent => "unknown_event",
            Self::OutOfRange => "out_of_range",
            Self::TooLarge => "too_large",
            Self::NoRoom => "no_room",
            Self::EmptySong => "empty_song",
            Self::Silent => "silent",
            Self::InvalidFile => "invalid_file",
            Self::OtherVersion => "other_version",
            Self::Busy => "busy",
            Self::NoEncoder => "no_encoder",
            Self::Unsupported => "unsupported",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fault {
    pub(crate) code: i32,
    pub reason: Option<&'static str>,
    pub message: String,
}

impl Fault {
    pub fn new(reason: Reason, message: impl Into<String>) -> Self {
        Self::of_the_host(reason.id(), message)
    }

    pub fn of_the_host(reason: &'static str, message: impl Into<String>) -> Self {
        Self {
            code: REFUSED,
            reason: Some(reason),
            message: message.into(),
        }
    }

    pub fn parameters(message: impl Into<String>) -> Self {
        Self {
            code: INVALID_PARAMETERS,
            reason: None,
            message: message.into(),
        }
    }

    pub fn unknown_method(name: &str) -> Self {
        let shown: String = name.chars().take(LONGEST_METHOD).collect();
        Self {
            code: UNKNOWN_METHOD,
            reason: None,
            message: format!("there is no method {shown}"),
        }
    }

    pub fn unknown_track(id: impl fmt::Display) -> Self {
        Self::new(Reason::UnknownTrack, format!("the song has no track {id}"))
    }

    pub fn no_rom() -> Self {
        Self::new(Reason::NoRom, "no ROM is loaded")
    }
}

impl fmt::Display for Fault {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for Fault {}

impl From<EditError> for Fault {
    fn from(err: EditError) -> Self {
        let reason = match err {
            EditError::UnknownTrack(_) => Reason::UnknownTrack,
            EditError::UnknownEvent(_) => Reason::UnknownEvent,
            EditError::OutOfRange(_) => Reason::OutOfRange,
        };
        Self::new(reason, err.to_string())
    }
}

impl From<OpenError> for Fault {
    fn from(err: OpenError) -> Self {
        Self::new(Reason::Unsupported, err.to_string())
    }
}

impl From<CompileError> for Fault {
    fn from(err: CompileError) -> Self {
        Self::new(Reason::Unsupported, err.to_string())
    }
}

impl From<FileError> for Fault {
    fn from(err: FileError) -> Self {
        let reason = match err {
            FileError::OtherVersion(_) => Reason::OtherVersion,
            _ => Reason::InvalidFile,
        };
        Self::new(reason, err.to_string())
    }
}

impl From<ExtractError> for Fault {
    fn from(err: ExtractError) -> Self {
        Self::new(Reason::InvalidFile, err.to_string())
    }
}

impl From<ExportError> for Fault {
    fn from(err: ExportError) -> Self {
        let reason = match err {
            ExportError::Empty => Reason::EmptySong,
            ExportError::Silent => Reason::Silent,
            ExportError::TooLong => Reason::OutOfRange,
            ExportError::TooLarge(_) => Reason::TooLarge,
            ExportError::NoRoom(_) => Reason::NoRoom,
            ExportError::Unplayable
            | ExportError::Unencodable
            | ExportError::Halted
            | ExportError::Compile(_) => Reason::Unsupported,
        };
        Self::new(reason, err.to_string())
    }
}
