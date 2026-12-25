use playdqmj1_song::Bank;
use serde::Deserialize;
use serde_json::Value;

use super::parameters::{Fields, Nothing, read, within};
use super::to_value;
use crate::fault::Fault;
use crate::session::Session;
use crate::view::{GameSongView, InstrumentView, RomStatus};

pub fn status(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Nothing {} = read(params)?;
    to_value(&RomStatus::of(session.rom.as_ref()))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
enum SongKind {
    Music,
    Effect,
    All,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Songs {
    kind: SongKind,
}

pub fn songs(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Songs { kind } = read(params)?;
    let rom = session.rom.as_ref().ok_or_else(Fault::no_rom)?;
    let songs = rom.songs.iter().filter(|song| match kind {
        SongKind::Music => song.is_music,
        SongKind::Effect => !song.is_music,
        SongKind::All => true,
    });
    to_value(&songs.map(GameSongView::of).collect::<Vec<_>>())
}

#[derive(Debug, Deserialize)]
#[serde(tag = "source", rename_all = "snake_case", deny_unknown_fields)]
pub enum BankChoice {
    Console {},
    Rom { id: i64 },
}

impl BankChoice {
    pub fn bank(&self, session: &Session) -> Result<Bank, Fault> {
        match *self {
            Self::Console {} => Ok(Bank::Console),
            Self::Rom { id } => {
                let id = within("id", id, (0, i64::from(u16::MAX)))?;
                let rom = session.rom.as_ref().ok_or_else(Fault::no_rom)?;
                Ok(Bank::Rom {
                    region: rom.region,
                    id,
                    sequence: None,
                })
            }
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Instruments {
    bank: Fields<BankChoice>,
}

pub fn instruments(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Instruments { bank } = read(params)?;
    let instruments = session.instruments_of(bank.0.bank(session)?)?;
    let list = instruments.list().map(|instrument| InstrumentView {
        program: instrument.program,
        kind: instrument.kind.id(),
        low_key: instrument.low_key,
        high_key: instrument.high_key,
    });
    to_value(&list.collect::<Vec<_>>())
}
