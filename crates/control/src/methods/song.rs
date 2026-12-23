use playdqmj1_song::file::{load, save as write};
use playdqmj1_song::{Editor, LoopStart, Player, Song};
use serde::Deserialize;
use serde_json::{Value, json};

use super::parameters::{Nothing, STEPS, read, required, some_within, within};
use super::rom::BankChoice;
use super::to_value;
use crate::fault::{Fault, Reason};
use crate::session::Session;
use crate::view::{HistoryView, SongView};

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct New {
    title: String,
    bank: BankChoice,
}

pub fn new(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let New { title, bank } = read(params)?;
    let song = Song::new(String::new(), bank.bank(session)?, Player::default());
    let mut titled = Editor::new(song);
    titled.rename(title)?;
    session.replace(titled.song)?;
    view(session)
}

fn view(session: &Session) -> Result<Value, Fault> {
    to_value(&SongView::of(&session.editor))
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct OpenGame {
    id: i64,
}

pub fn open_game(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let OpenGame { id } = read(params)?;
    let rom = session.rom.as_ref().ok_or_else(Fault::no_rom)?;
    let known: Result<u16, Fault> = within("id", id, (0, i64::from(u16::MAX)));
    let id =
        known.map_err(|_| Fault::new(Reason::UnknownSong, format!("the game has no song {id}")))?;
    let song = rom.open(id)?;
    session.replace(song)?;
    view(session)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Open {
    file: String,
}

pub fn open(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Open { file } = read(params)?;
    session.replace(load(&file)?)?;
    view(session)
}

pub fn save(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Nothing {} = read(params)?;
    Ok(json!({"file": write(&session.editor.song)?}))
}

pub fn get(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Nothing {} = read(params)?;
    view(session)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Rename {
    title: String,
}

pub fn rename(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Rename { title } = read(params)?;
    session.editor.rename(title)?;
    view(session)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Loop {
    #[serde(deserialize_with = "required")]
    start: Option<i64>,
    steps: Option<i64>,
}

pub fn repeat(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Loop { start, steps } = read(params)?;
    let start = match start {
        Some(start) => LoopStart::At(within("start", start, STEPS)?),
        None => LoopStart::Never,
    };
    let steps = some_within("steps", steps, STEPS)?;
    session.editor.repeat(start, steps)?;
    view(session)
}

fn history(editor: &Editor) -> Result<Value, Fault> {
    to_value(&HistoryView {
        revision: editor.revision(),
        can_undo: editor.can_undo(),
        can_redo: editor.can_redo(),
    })
}

pub fn undo(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Nothing {} = read(params)?;
    session.editor.undo();
    history(&session.editor)
}

pub fn redo(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Nothing {} = read(params)?;
    session.editor.redo();
    history(&session.editor)
}
