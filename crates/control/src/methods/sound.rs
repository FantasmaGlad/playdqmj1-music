use playdqmj1_audio::{AudioCommand, AudioQuality, MasterVolume};
use playdqmj1_music_export::{SampleRate, WavOptions};
use playdqmj1_song::live::FIRST_PREVIEW_PLAYER;
use playdqmj1_song::song::HIGHEST_KEY;
use playdqmj1_song::wire::Message;
use serde::Deserialize;
use serde_json::{Value, json};

use super::parameters::{Nothing, STEPS, present, read, some_within, track_id, within};
use super::{to_value, track_of};
use crate::fault::{Fault, Reason};
use crate::session::Session;
use crate::transport::{Start, State};
use crate::view::{BudgetView, LostView};

const MOST_LOOPS: i64 = 100;
const LONGEST_FADE: f64 = 60.0;
const STEP_PERCENT: u8 = 100 / MasterVolume::MAX_STEP;

fn view(session: &mut Session) -> Result<Value, Fault> {
    to_value(&session.transport_view())
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Play {
    #[serde(default, deserialize_with = "present")]
    from: Option<i64>,
}

pub fn play(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Play { from } = read(params)?;
    let from: Option<u32> = some_within("from", from, STEPS)?;
    let step = match from {
        Some(from) => u64::from(from),
        None if session.transport.state == State::Playing => return view(session),
        None => session.transport.step(),
    };
    session.play_from(Start::now(step))?;
    session.transport_changed();
    view(session)
}

pub fn pause(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Nothing {} = read(params)?;
    if session.transport.pause() {
        session.send([Message::StopSong]);
        session.transport_changed();
    }
    view(session)
}

pub fn stop(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Nothing {} = read(params)?;
    session.stop_all();
    session.transport_changed();
    view(session)
}

pub fn status(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Nothing {} = read(params)?;
    view(session)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Seek {
    at: i64,
}

pub fn seek(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Seek { at } = read(params)?;
    let at: u32 = within("at", at, STEPS)?;
    if session.transport.state == State::Playing {
        session.play_from(Start::now(at.into()))?;
    } else {
        session.transport.wait_at(at.into());
    }
    session.transport_changed();
    view(session)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Preview {
    track: i64,
    key: i64,
    velocity: i64,
}

pub fn preview(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Preview {
        track,
        key,
        velocity,
    } = read(params)?;
    let track = track_id(track)?;
    let key = within("key", key, (0, i64::from(HIGHEST_KEY)))?;
    let velocity: u8 = within("velocity", velocity, (0, 127))?;
    if velocity == 0
        && let Some(slot) = session.transport.release(track, key)
    {
        session.send([Message::Audio(AudioCommand::Stop {
            player: FIRST_PREVIEW_PLAYER + slot,
            frames: 0,
        })]);
        return Ok(json!({}));
    }
    track_of(&session.editor.song, track)?;
    if velocity > 0 {
        session.preview(track, key, velocity)?;
    }
    Ok(json!({}))
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Quality {
    Classic,
    High,
    Ultra,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Set {
    #[serde(default, deserialize_with = "present")]
    volume: Option<i64>,
    #[serde(default, deserialize_with = "present")]
    quality: Option<Quality>,
}

pub fn set(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Set { volume, quality } = read(params)?;
    let volume: Option<u8> = some_within("volume", volume, (0, 100))?;
    if let Some(volume) = volume {
        let step = (volume + STEP_PERCENT / 2) / STEP_PERCENT;
        session.transport.volume = MasterVolume::from_step(step).unwrap_or_default();
    }
    if let Some(quality) = quality {
        session.transport.quality = match quality {
            Quality::Classic => AudioQuality::Classic,
            Quality::High => AudioQuality::High,
            Quality::Ultra => AudioQuality::Ultra,
        };
    }
    session.send_settings();
    session.transport_changed();
    view(session)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct StartExport {
    format: String,
    sample_rate: i64,
    loops: i64,
    fade_seconds: f64,
}

pub fn start_export(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let started = start(session, params);
    session.export.keep_refusal(started)?;
    to_value(&session.export.view())
}

fn start(session: &mut Session, params: Value) -> Result<(), Fault> {
    let StartExport {
        format,
        sample_rate,
        loops,
        fade_seconds,
    } = read(params)?;
    if format != "wav" {
        let message = format!("there is no export to {format}");
        return Err(Fault::new(Reason::Unsupported, message));
    }
    let rate = u32::try_from(sample_rate).ok();
    let sample_rate = rate
        .and_then(SampleRate::from_hertz)
        .ok_or_else(|| Fault::new(Reason::OutOfRange, "sample_rate is not 32768 or 48000"))?;
    if !(0.0..=LONGEST_FADE).contains(&fade_seconds) {
        let message = "fade_seconds is not between 0 and 60";
        return Err(Fault::new(Reason::OutOfRange, message));
    }
    let options = WavOptions {
        sample_rate,
        quality: match sample_rate {
            SampleRate::Console => AudioQuality::Classic,
            SampleRate::Studio => session.transport.quality,
        },
        loops: within("loops", loops, (1, MOST_LOOPS))?,
        fade_seconds,
    };
    session.start_export(&options)
}

pub fn export_status(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Nothing {} = read(params)?;
    session.advance_export();
    to_value(&session.export.view())
}

pub fn cancel_export(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Nothing {} = read(params)?;
    session.cancel_export();
    to_value(&session.export.view())
}

pub fn budget(session: &mut Session, params: Value) -> Result<Value, Fault> {
    let Nothing {} = read(params)?;
    let budget = session.budget()?;
    let lost = budget.lost.iter().map(|lost| LostView {
        track: lost.track,
        id: lost.note,
    });
    to_value(&BudgetView {
        voices_peak: budget.voices_peak,
        voices_limit: budget.voices_limit,
        lost: lost.collect(),
        bytecode_bytes: budget.bytecode_bytes,
        truncated: budget.truncated,
        halted: budget.halted,
    })
}
