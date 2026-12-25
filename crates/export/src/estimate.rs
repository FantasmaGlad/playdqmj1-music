#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Cause {
    Noise,
    Square,
    Voice,
}

impl Cause {
    pub const fn id(self) -> &'static str {
        match self {
            Self::Noise => "noise",
            Self::Square => "square",
            Self::Voice => "voice",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Loss {
    pub cause: Cause,
    pub count: usize,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Estimate {
    pub seconds: f64,
    pub bytes: u64,
    pub exact: bool,
    pub approximate: bool,
    pub losses: Vec<Loss>,
    pub truncated: bool,
}
