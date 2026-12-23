use playdqmj1_core::formats::audio::sseq::Control;

pub const NOT_IMPOSED: i32 = 255;
pub const HIGHEST_IMPOSED: i32 = 127;
const SLOWEST_TEMPO: i32 = 1;
const FASTEST_TEMPO: i32 = 999;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Command {
    Program,
    Control(Control),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Traits {
    pub id: &'static str,
    pub command: Command,
    pub low: i32,
    pub high: i32,
    pub drawn: bool,
}

macro_rules! settings {
    ($($name:ident = $id:literal, $command:expr, $low:expr, $high:expr, $drawn:literal;)+) => {
        #[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
        pub enum Name {
            $($name,)+
        }

        impl Name {
            pub const ALL: &'static [Self] = &[$(Self::$name,)+];

            pub const fn traits(self) -> Traits {
                match self {
                    $(Self::$name => Traits {
                        id: $id,
                        command: $command,
                        low: $low,
                        high: $high,
                        drawn: $drawn,
                    },)+
                }
            }
        }
    };
}

const fn control(control: Control) -> Command {
    Command::Control(control)
}

settings! {
    Tie = "tie", control(Control::Tie), 0, 1, false;
    PortamentoKey = "portamento_key", control(Control::PortamentoKey), 0, 127, false;
    Portamento = "portamento", control(Control::Portamento), 0, 1, false;
    PortamentoTime = "portamento_time", control(Control::PortamentoTime), 0, 255, true;
    Program = "program", Command::Program, 0, 65_535, false;
    Tempo = "tempo", control(Control::Tempo), SLOWEST_TEMPO, FASTEST_TEMPO, false;
    PlayerVolume = "player_volume", control(Control::PlayerVolume), 0, 127, false;
    Volume = "volume", control(Control::Volume), 0, 127, true;
    Expression = "expression", control(Control::Expression), 0, 127, true;
    Pan = "pan", control(Control::Pan), 0, 127, true;
    Transpose = "transpose", control(Control::Transpose), -128, 127, false;
    Bend = "bend", control(Control::Bend), -128, 127, true;
    BendRange = "bend_range", control(Control::BendRange), 0, 127, true;
    Priority = "priority", control(Control::Priority), 0, 127, true;
    ModulationTarget = "modulation_target", control(Control::ModulationTarget), 0, 2, false;
    ModulationDepth = "modulation_depth", control(Control::ModulationDepth), 0, 255, true;
    ModulationSpeed = "modulation_speed", control(Control::ModulationSpeed), 0, 255, true;
    ModulationRange = "modulation_range", control(Control::ModulationRange), 0, 255, true;
    ModulationDelay = "modulation_delay", control(Control::ModulationDelay), 0, 65_535, true;
    Sweep = "sweep", control(Control::Sweep), -32_768, 32_767, true;
    Attack = "attack", control(Control::Attack), 0, NOT_IMPOSED, false;
    Decay = "decay", control(Control::Decay), 0, NOT_IMPOSED, false;
    Sustain = "sustain", control(Control::Sustain), 0, NOT_IMPOSED, false;
    Release = "release", control(Control::Release), 0, NOT_IMPOSED, false;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Value {
    Fixed(i32),
    Drawn { min: i16, max: i16 },
}

impl Name {
    pub const fn id(self) -> &'static str {
        self.traits().id
    }

    pub fn from_id(id: &str) -> Option<Self> {
        Self::ALL.iter().copied().find(|name| name.id() == id)
    }

    pub(crate) fn of_control(control: Control) -> Option<Self> {
        let is_its = |name: &Self| name.traits().command == Command::Control(control);
        Self::ALL.iter().copied().find(is_its)
    }

    pub const fn belongs_to_the_player(self) -> bool {
        matches!(self, Self::Tempo | Self::PlayerVolume)
    }

    const fn is_imposed(self) -> bool {
        matches!(
            self,
            Self::Attack | Self::Decay | Self::Sustain | Self::Release
        )
    }

    pub fn accepts(self, value: Value) -> bool {
        let traits = self.traits();
        let holds = |value: i32| {
            let imposed = !self.is_imposed() || value <= HIGHEST_IMPOSED || value == NOT_IMPOSED;
            (traits.low..=traits.high).contains(&value) && imposed
        };
        match value {
            Value::Fixed(value) => holds(value),
            Value::Drawn { min, max } => {
                traits.drawn && min <= max && holds(min.into()) && holds(max.into())
            }
        }
    }
}
