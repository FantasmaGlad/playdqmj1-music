use std::fmt;

use playdqmj1_audio::ExtractError;
use playdqmj1_music_export::WavError;
use playdqmj1_song::file::FileError;
use playdqmj1_song::{CompileError, EditError, OpenError};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reason {
    NoRom,
    UnknownSong,
    UnknownTrack,
    UnknownEvent,
    OutOfRange,
    EmptySong,
    InvalidFile,
    Busy,
    Unsupported,
}

impl Reason {
    pub const ALL: [Self; 9] = [
        Self::NoRom,
        Self::UnknownSong,
        Self::UnknownTrack,
        Self::UnknownEvent,
        Self::OutOfRange,
        Self::EmptySong,
        Self::InvalidFile,
        Self::Busy,
        Self::Unsupported,
    ];

    pub const fn id(self) -> &'static str {
        match self {
            Self::NoRom => "no_rom",
            Self::UnknownSong => "unknown_song",
            Self::UnknownTrack => "unknown_track",
            Self::UnknownEvent => "unknown_event",
            Self::OutOfRange => "out_of_range",
            Self::EmptySong => "empty_song",
            Self::InvalidFile => "invalid_file",
            Self::Busy => "busy",
            Self::Unsupported => "unsupported",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fault {
    pub reason: Option<Reason>,
    pub message: String,
}

impl Fault {
    pub fn new(reason: Reason, message: impl Into<String>) -> Self {
        Self {
            reason: Some(reason),
            message: message.into(),
        }
    }

    pub fn parameters(message: impl Into<String>) -> Self {
        Self {
            reason: None,
            message: message.into(),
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
        Self::new(Reason::InvalidFile, err.to_string())
    }
}

impl From<ExtractError> for Fault {
    fn from(err: ExtractError) -> Self {
        Self::new(Reason::InvalidFile, err.to_string())
    }
}

impl From<WavError> for Fault {
    fn from(err: WavError) -> Self {
        let reason = match err {
            WavError::Empty => Reason::EmptySong,
            WavError::TooLong => Reason::OutOfRange,
            WavError::NoRoom | WavError::Refused => Reason::Unsupported,
        };
        Self::new(reason, err.to_string())
    }
}
