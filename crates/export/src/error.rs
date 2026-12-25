use std::fmt;

use playdqmj1_song::CompileError;

use crate::length::MAX_SECONDS;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExportError {
    Empty,
    Silent,
    TooLong,
    TooLarge(u64),
    Unplayable,
    Compile(CompileError),
}

impl fmt::Display for ExportError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Empty => f.write_str("the song has no step to play"),
            Self::Silent => f.write_str("every track of the song is muted"),
            Self::TooLong => write!(f, "a sound file lasts at most {MAX_SECONDS} seconds"),
            Self::TooLarge(bytes) => {
                write!(f, "the file would hold {bytes} bytes, not less than 4 GiB")
            }
            Self::Unplayable => f.write_str("the synthesizer refuses the song"),
            Self::Compile(err) => write!(f, "{err}"),
        }
    }
}

impl std::error::Error for ExportError {}

impl From<CompileError> for ExportError {
    fn from(err: CompileError) -> Self {
        Self::Compile(err)
    }
}
