pub(crate) mod export;
mod manual;
mod parameters;
mod rom;
mod song;
mod sound;
mod track;

pub use export::{admitted, check_export};
pub use manual::expanded;
pub(crate) use parameters::{Quality, present};
use playdqmj1_song::Song;
use serde::Serialize;
use serde_json::Value;

use crate::fault::{Fault, Reason};
use crate::session::Session;

pub(crate) type Run = fn(&mut Session, Value) -> Result<Value, Fault>;

#[derive(Debug, Clone, Copy)]
pub struct Method {
    pub name: &'static str,
    pub(crate) run: Run,
}

const fn method(name: &'static str, run: Run) -> Method {
    Method { name, run }
}

pub const METHODS: &[Method] = &[
    method("describe", manual::describe),
    method("contract", manual::contract),
    method("rom.status", rom::status),
    method("rom.songs", rom::songs),
    method("rom.instruments", rom::instruments),
    method("song.new", song::new),
    method("song.open_game", song::open_game),
    method("song.open", song::open),
    method("song.save", song::save),
    method("song.get", song::get),
    method("song.rename", song::rename),
    method("song.loop", song::repeat),
    method("song.undo", song::undo),
    method("song.redo", song::redo),
    method("track.add", track::add),
    method("track.update", track::update),
    method("track.remove", track::remove),
    method("note.list", track::list_notes),
    method("note.add", track::add_notes),
    method("note.update", track::update_notes),
    method("note.remove", track::remove_notes),
    method("setting.set", track::set_setting),
    method("setting.remove", track::remove_settings),
    method("transport.play", sound::play),
    method("transport.pause", sound::pause),
    method("transport.stop", sound::stop),
    method("transport.status", sound::status),
    method("transport.seek", sound::seek),
    method("transport.preview", sound::preview),
    method("transport.set", sound::set),
    method("export.start", export::start),
    method("export.estimate", export::estimate),
    method("export.status", export::status),
    method("export.cancel", export::cancel),
    method("budget.get", sound::budget),
];

pub fn find(name: &str) -> Option<&'static Method> {
    METHODS.iter().find(|method| method.name == name)
}

pub fn to_value(result: &impl Serialize) -> Result<Value, Fault> {
    let written = serde_json::to_value(result);
    written.map_err(|err| Fault::new(Reason::Unsupported, err.to_string()))
}

fn track_of(song: &Song, id: u32) -> Result<&playdqmj1_song::Track, Fault> {
    let track = song.track(id);
    track.ok_or_else(|| Fault::unknown_track(id))
}
