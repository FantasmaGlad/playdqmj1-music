use playdqmj1_song::song::{HIGHEST_KEY, MAX_STEPS};
use playdqmj1_song::{
    Event, LoopStart, Name, Note, NoteUpdate, Placed, TrackUpdate, Value as SettingValue,
};
use serde::Deserialize;
use serde_json::Value;

use super::parameters::{Given, STEPS, identifier, read, some_within, within};
use super::{to_value, track_of};
use crate::fault::{Fault, Reason};
use crate::session::Session;
use crate::view::{NoteView, RevisionView, SettingView, TrackView};

const LENGTHS: (i64, i64) = (1, MAX_STEPS as i64);
const KEYS: (i64, i64) = (0, HIGHEST_KEY as i64);
const VELOCITIES: (i64, i64) = (1, 127);
const PROGRAMS: (i64, i64) = (0, u16::MAX as i64);

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Add {
    name: String,
    program: i64,
}

fn view(session: &Session, track: u32) -> Result<Value, Fault> {
    to_value(&TrackView::of(track_of(&session.editor.song, track)?))
}

fn revision(session: &Session) -> Result<Value, Fault> {
    to_value(&RevisionView {
        revision: session.editor.revision(),
    })
}

pub fn add(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Add { name, program } = read(params)?;
    let program = within("program", program, PROGRAMS)?;
    let track = session.editor.add_track(name, program)?;
    view(session, track)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Update {
    track: i64,
    name: Option<String>,
    program: Option<i64>,
    muted: Option<bool>,
    solo: Option<bool>,
    #[serde(default)]
    loop_start: Given<i64>,
    steps: Option<i64>,
}

pub fn update(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let update: Update = read(params)?;
    let track = identifier(update.track);
    let change = TrackUpdate {
        name: update.name,
        program: some_within("program", update.program, PROGRAMS)?,
        muted: update.muted,
        solo: update.solo,
        loop_start: match update.loop_start {
            Given::Missing => None,
            Given::Null => Some(LoopStart::Never),
            Given::Value(at) => Some(LoopStart::At(within("loop_start", at, STEPS)?)),
        },
        steps: some_within("steps", update.steps, STEPS)?,
    };
    session.editor.update_track(track, change)?;
    view(session, track)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Remove {
    track: i64,
}

pub fn remove(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Remove { track } = read(params)?;
    session.editor.remove_track(identifier(track))?;
    revision(session)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct List {
    track: i64,
    from: Option<i64>,
    to: Option<i64>,
}

pub fn list_notes(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let List { track, from, to } = read(params)?;
    let track = track_of(&session.editor.song, identifier(track))?;
    let from = some_within("from", from, STEPS)?.unwrap_or(0);
    let to = some_within("to", to, STEPS)?.unwrap_or(MAX_STEPS);
    let events = track.events.iter();
    let notes = events
        .filter(|event| (from..=to).contains(&event.at))
        .filter_map(NoteView::of);
    to_value(&notes.collect::<Vec<_>>())
}

fn notes(session: &Session, track: u32, ids: &[u32]) -> Result<Value, Fault> {
    let track = track_of(&session.editor.song, track)?;
    let known: std::collections::HashMap<u32, &Event> =
        track.notes().map(|(event, _)| (event.id, event)).collect();
    let notes = ids.iter().filter_map(|id| NoteView::of(known.get(id)?));
    to_value(&notes.collect::<Vec<_>>())
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct NewNote {
    at: i64,
    key: i64,
    velocity: i64,
    length: i64,
}

impl NewNote {
    fn placed(&self) -> Result<Placed, Fault> {
        Ok(Placed {
            at: within("at", self.at, STEPS)?,
            note: Note {
                key: within("key", self.key, KEYS)?,
                velocity: within("velocity", self.velocity, VELOCITIES)?,
                length: within("length", self.length, LENGTHS)?,
            },
        })
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct AddNotes {
    track: i64,
    notes: Vec<NewNote>,
}

pub fn add_notes(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let AddNotes { track, notes: new } = read(params)?;
    let track = identifier(track);
    let placed = new.iter().map(NewNote::placed);
    let placed = placed.collect::<Result<Vec<_>, _>>()?;
    let ids = session.editor.add_notes(track, &placed)?;
    notes(session, track, &ids)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ChangedNote {
    id: i64,
    at: Option<i64>,
    key: Option<i64>,
    velocity: Option<i64>,
    length: Option<i64>,
}

impl ChangedNote {
    fn update(&self) -> Result<NoteUpdate, Fault> {
        Ok(NoteUpdate {
            id: identifier(self.id),
            at: some_within("at", self.at, STEPS)?,
            key: some_within("key", self.key, KEYS)?,
            velocity: some_within("velocity", self.velocity, VELOCITIES)?,
            length: some_within("length", self.length, LENGTHS)?,
        })
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct UpdateNotes {
    track: i64,
    notes: Vec<ChangedNote>,
}

pub fn update_notes(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let UpdateNotes {
        track,
        notes: changed,
    } = read(params)?;
    let track = identifier(track);
    let updates = changed.iter().map(ChangedNote::update);
    let updates = updates.collect::<Result<Vec<_>, _>>()?;
    session.editor.update_notes(track, &updates)?;
    let ids: Vec<u32> = updates.iter().map(|update| update.id).collect();
    notes(session, track, &ids)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct RemoveEvents {
    track: i64,
    ids: Vec<i64>,
}

fn remove_events(
    session: &mut Session,
    params: Value,
    is_its: fn(&Event) -> bool,
) -> Result<Value, Fault> {
    let RemoveEvents { track, ids } = read(params)?;
    let ids: Vec<u32> = ids.into_iter().map(identifier).collect();
    session
        .editor
        .remove_events(identifier(track), &ids, is_its)?;
    revision(session)
}

pub fn remove_notes(session: &mut Session, params: Value) -> Result<Value, Fault> {
    remove_events(session, params, |event| event.note().is_some())
}

pub fn remove_settings(session: &mut Session, params: Value) -> Result<Value, Fault> {
    remove_events(session, params, |event| event.setting().is_some())
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct SetSetting {
    track: i64,
    at: i64,
    name: String,
    value: Option<i64>,
    min: Option<i64>,
    max: Option<i64>,
}

const NOTES_WAIT: &str = "notes_wait";

fn setting(set: &SetSetting) -> Result<(Name, SettingValue), Fault> {
    if set.name == NOTES_WAIT {
        let message = "notes_wait has no meaning in a song: each note has its place";
        return Err(Fault::new(Reason::Unsupported, message));
    }
    let name = Name::from_id(&set.name)
        .ok_or_else(|| Fault::parameters(format!("there is no setting {}", set.name)))?;
    let traits = name.traits();
    let range = (i64::from(traits.low), i64::from(traits.high));
    let value = match (set.value, set.min, set.max) {
        (Some(value), None, None) => SettingValue::Fixed(within(traits.id, value, range)?),
        (None, Some(min), Some(max)) => SettingValue::Drawn {
            min: within("min", min, range)?,
            max: within("max", max, range)?,
        },
        _ => {
            return Err(Fault::parameters(
                "a setting takes a value, or a min and a max",
            ));
        }
    };
    Ok((name, value))
}

pub fn set_setting(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let set: SetSetting = read(params)?;
    let (name, value) = setting(&set)?;
    let track = identifier(set.track);
    let at = within("at", set.at, STEPS)?;
    let id = session.editor.set(track, at, name, value)?;
    let track = track_of(&session.editor.song, track)?;
    let event = track.events.iter().find(|event| event.id == id);
    to_value(&event.and_then(SettingView::of))
}
