use playdqmj1_audio::MasterVolume;
use playdqmj1_song::wire::StudioReport;
use playdqmj1_song::{FrameClock, Pace, file};
use serde_json::{Value, json};

use crate::desk::{Desk, RATE, status};

fn note(at: u32, key: u8, length: u32) -> Value {
    json!({"at": at, "key": key, "velocity": 100, "length": length})
}

#[test]
fn a_position_agrees_with_the_first_frame_of_a_note() -> Result<(), String> {
    for (at, wait) in [(0, 0), (1, 1), (37, 700), (95, 5_000), (96, 12_345)] {
        let mut desk = Desk::new()?;
        desk.song_with(&json!([note(at, 60, 96)]))?;
        for _ in 0..wait {
            desk.worklet.render(1);
        }
        desk.call("transport.play", &json!({}))?;
        let busy = |report: &StudioReport| report.voices.iter().any(|voice| voice.is_busy);
        let mut report = None;
        for _ in 0..RATE * 2 {
            desk.worklet.render(1);
            report = desk.report();
            if report.as_ref().is_some_and(busy) {
                break;
            }
        }
        let report = report.filter(busy).ok_or("the note is not heard")?;
        let saved = desk.call("song.save", &json!({}))?["file"].take();
        let song = file::load(saved.as_str().unwrap_or_default()).map_err(|e| e.to_string())?;
        let frames = report
            .player
            .metrics
            .map_or(0, |metrics| metrics.frames_rendered);
        let started = report.started.ok_or("the song has not started")?;
        assert_eq!(started, u64::from(wait as u32));
        let expected = Pace::new(&song, 0).tick_of(at.into()) + 2;
        let clock = FrameClock::new(RATE);
        assert_eq!(clock.ticks(started, frames), expected, "{at} {wait}");
        assert_eq!(
            clock.ticks(started, frames - 1),
            expected - 1,
            "{at} {wait}"
        );
    }
    Ok(())
}

#[test]
fn a_song_plays_pauses_goes_on_and_ends() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let track = desk.song_with(&json!([note(0, 60, 700)]))?;
    desk.call("track.update", &json!({"track": track, "steps": 768}))?;
    assert_eq!(status(&mut desk)?["state"], "stopped");
    desk.call("transport.play", &json!({}))?;
    desk.hear(1.0);
    let playing = status(&mut desk)?;
    let at = playing["at"].as_i64().unwrap_or_default();
    assert!((93..=96).contains(&at), "{playing}");
    let seconds = playing["seconds"].as_f64().unwrap_or_default();
    assert!((seconds - 1.0).abs() < 0.04, "{playing}");
    let voices = playing["voices"].as_array().map_or(0, Vec::len);
    assert_eq!(voices, 1);
    let voice = &playing["voices"][0];
    assert_eq!(
        (&voice["track"], &voice["key"]),
        (&json!(track), &json!(60))
    );
    let paused = desk.call("transport.pause", &json!({}))?;
    assert_eq!(
        (&paused["state"], &paused["at"]),
        (&json!("paused"), &json!(at))
    );
    desk.hear(1.0);
    assert_eq!(status(&mut desk)?["at"], json!(at));
    assert_eq!(status(&mut desk)?["voices"], json!([]));
    desk.call("transport.play", &json!({}))?;
    desk.hear(1.0);
    let further = status(&mut desk)?["at"].as_i64().unwrap_or_default();
    assert!((at + 93..=at + 97).contains(&further), "{further}");
    desk.call("transport.seek", &json!({"at": 700}))?;
    desk.events();
    desk.hear(1.0);
    assert_eq!(status(&mut desk)?["state"], "stopped");
    assert_eq!(status(&mut desk)?["at"], 0);
    assert_eq!(desk.events(), ["transport.changed"]);
    Ok(())
}

#[test]
fn a_change_is_heard_without_starting_again_nor_losing_a_note() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let notes: Vec<Value> = (0..60u32)
        .map(|index| note(index * 12, 60 + index as u8, 6))
        .collect();
    let track = desk.song_with(&json!(notes))?;
    desk.call("transport.play", &json!({}))?;
    let mut heard = Vec::new();
    let mut positions = Vec::new();
    for round in 0..450 {
        desk.hear(0.016);
        let status = status(&mut desk)?;
        positions.push(status["at"].as_i64().unwrap_or_default());
        for voice in status["voices"].as_array().into_iter().flatten() {
            if let Some(key) = voice["key"].as_i64()
                && heard.last() != Some(&key)
            {
                heard.push(key);
            }
        }
        if round % 50 == 20 {
            let pan = json!({"track": track, "at": 0, "name": "pan", "value": round % 128});
            desk.call("setting.set", &pan)?;
        }
    }
    let expected: Vec<i64> = (60..).take(heard.len()).collect();
    assert_eq!(heard, expected);
    assert!(heard.len() > 55, "{}", heard.len());
    assert!(
        positions.last().is_some_and(|at| *at >= 680),
        "{positions:?}"
    );
    let longest = positions.windows(2).map(|pair| pair[1] - pair[0]);
    let steps: Vec<i64> = longest.collect();
    assert!(steps.iter().all(|step| (0..=5).contains(step)), "{steps:?}");
    Ok(())
}

#[test]
fn a_change_of_a_note_not_yet_played_is_played() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let track = desk.song_with(&json!([note(0, 50, 20), note(192, 60, 40)]))?;
    desk.call("transport.play", &json!({}))?;
    desk.hear(1.0);
    let notes = json!({"track": track, "notes": [note(144, 72, 40)]});
    desk.call("note.add", &notes)?;
    desk.hear(0.7);
    assert_eq!(status(&mut desk)?["voices"][0]["key"], 72);
    desk.call("track.update", &json!({"track": track, "muted": true}))?;
    desk.hear(0.4);
    assert_eq!(status(&mut desk)?["voices"], json!([]));
    assert_eq!(status(&mut desk)?["state"], "playing");
    Ok(())
}

#[test]
fn a_note_changed_while_it_sounds_has_its_new_name() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let track = desk.song_with(&json!([note(0, 60, 700)]))?;
    desk.call("transport.play", &json!({}))?;
    desk.hear(0.5);
    assert_eq!(status(&mut desk)?["voices"][0]["key"], 60);
    let id = desk.call("note.list", &json!({"track": track}))?[0]["id"].take();
    let changed = json!({"track": track, "notes": [{"id": id, "key": 72}]});
    desk.call("note.update", &changed)?;
    desk.hear(0.5);
    let status = status(&mut desk)?;
    assert_eq!(status["voices"].as_array().map_or(0, Vec::len), 1);
    assert_eq!(status["voices"][0]["key"], 72, "{status}");
    Ok(())
}

#[test]
fn a_song_that_repeats_comes_back_to_its_loop() -> Result<(), String> {
    let mut desk = Desk::new()?;
    desk.song_with(&json!([note(0, 60, 20), note(96, 64, 20)]))?;
    desk.call("song.loop", &json!({"start": 48, "steps": 144}))?;
    desk.call("transport.play", &json!({}))?;
    desk.hear(1.1 + 10.0);
    let status = status(&mut desk)?;
    let at = status["at"].as_i64().unwrap_or_default();
    assert_eq!(status["state"], "playing");
    assert!((102..=108).contains(&at), "{at}");
    assert_eq!(status["voices"][0]["key"], 64);
    Ok(())
}

#[test]
fn a_loop_that_changes_its_tempo_does_not_grow_as_it_plays() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let track = desk.song_with(&json!([note(0, 60, 1)]))?;
    for (at, value) in [(0, 999), (1, 998), (2, 999), (3, 998)] {
        let tempo = json!({"track": track, "at": at, "name": "tempo", "value": value});
        desk.call("setting.set", &tempo)?;
    }
    desk.call("song.loop", &json!({"start": 0, "steps": 4}))?;
    desk.call("transport.play", &json!({}))?;
    let mut size = |seconds| {
        desk.hear(seconds);
        let playing = status(&mut desk)?;
        assert_eq!(playing["state"], "playing");
        Ok::<_, String>(format!("{:?}", desk.session).len())
    };
    let (early, late) = (size(1.0)?, size(10.0)?);
    assert!(late < early + 1_000, "{early} {late}");
    Ok(())
}

#[test]
fn a_key_sounds_until_it_is_released_and_nine_keys_take_eight_places() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let track = desk.song_with(&json!([]))?;
    let key = |key, velocity| json!({"track": track, "key": key, "velocity": velocity});
    desk.call("transport.preview", &key(60, 100))?;
    desk.call("transport.preview", &key(64, 100))?;
    desk.hear(1.0);
    let keys = |status: &Value| -> Vec<i64> {
        let voices = status["voices"].as_array().into_iter().flatten();
        let mut keys: Vec<i64> = voices.filter_map(|voice| voice["key"].as_i64()).collect();
        keys.sort_unstable();
        keys
    };
    assert_eq!(keys(&status(&mut desk)?), [60, 64]);
    assert_eq!(status(&mut desk)?["state"], "stopped");
    desk.call("transport.preview", &key(60, 0))?;
    desk.hear(0.2);
    assert_eq!(keys(&status(&mut desk)?), [64]);
    desk.call("transport.preview", &key(64, 0))?;
    for held in 40..49 {
        desk.call("transport.preview", &key(held, 100))?;
    }
    for held in 40..49 {
        desk.call("transport.preview", &key(held, 0))?;
    }
    desk.hear(0.2);
    assert_eq!(status(&mut desk)?["voices"], json!([]));
    Ok(())
}

#[test]
fn a_volume_set_before_the_sound_opens_reaches_it() -> Result<(), String> {
    let mut desk = Desk::new()?;
    desk.song_with(&json!([note(0, 60, 96)]))?;
    let set = desk.call(
        "transport.set",
        &json!({"volume": 52, "quality": "classic"}),
    )?;
    assert_eq!(
        (&set["volume"], &set["quality"]),
        (&json!(50), &json!("classic"))
    );
    desk.call("transport.play", &json!({}))?;
    let heard = |desk: &mut Desk| {
        let report = desk.report().ok_or("no report")?;
        let volume = report.player.master_volume.map(MasterVolume::percent);
        Ok::<_, String>((volume, report.player.rejected_commands))
    };
    assert_eq!(heard(&mut desk)?, (Some(50), 0));
    desk.call("transport.set", &json!({"volume": 0}))?;
    assert_eq!(heard(&mut desk)?, (Some(0), 0));
    Ok(())
}

fn exported(desk: &mut Desk, params: &Value) -> Result<(Vec<u8>, usize), String> {
    let started = desk.call("export.start", params)?;
    assert_eq!(started["state"], "running");
    assert_eq!(desk.reason("export.start", params), json!("busy"));
    let (mut slices, mut progress) = (0, 0.0);
    loop {
        let status = desk.call("export.status", &json!({}))?;
        slices += 1;
        let now = status["progress"].as_f64().unwrap_or_default();
        assert!(now >= progress && now <= 1.0);
        progress = now;
        if status["state"] == "done" {
            let bytes = desk.session.take_export().ok_or("no sound file")?;
            assert_eq!(status["bytes"], json!(bytes.len()));
            assert_eq!(desk.session.take_export(), None);
            return Ok((bytes, slices));
        }
    }
}

fn samples(wav: &[u8]) -> Vec<[i16; 2]> {
    let frames = wav[44..].as_chunks::<4>().0.iter();
    let frames = frames.map(|f| [[f[0], f[1]], [f[2], f[3]]].map(i16::from_le_bytes));
    frames.collect()
}

#[test]
fn a_sound_file_holds_the_song_its_loops_and_its_fade() -> Result<(), String> {
    let mut desk = Desk::new()?;
    desk.song_with(&json!([note(0, 60, 96)]))?;
    let params = |rate, loops, fade| json!({"format": "wav", "sample_rate": rate, "loops": loops, "fade_seconds": fade});
    let (once, slices) = exported(&mut desk, &params(32_768, 1, 3))?;
    assert!(slices > 1);
    assert_eq!((&once[..4], &once[8..16]), (&b"RIFF"[..], &b"WAVEfmt "[..]));
    let word = |at: usize| {
        once[at..]
            .first_chunk()
            .map(|word| u32::from_le_bytes(*word))
    };
    assert_eq!(word(4), Some(once.len() as u32 - 8));
    assert_eq!(word(24), Some(32_768));
    assert_eq!(word(40), Some(once.len() as u32 - 44));
    let seconds = samples(&once).len() as f64 / 32_768.0;
    assert!((8.0..8.2).contains(&seconds), "{seconds}");
    desk.call("song.loop", &json!({"start": 0, "steps": 96}))?;
    let (looped, _) = exported(&mut desk, &params(48_000, 3, 2))?;
    let looped = samples(&looped);
    let seconds = looped.len() as f64 / 48_000.0;
    assert!((4.95..5.05).contains(&seconds), "{seconds}");
    let peak = |range: core::ops::Range<usize>| {
        let samples = looped[range].iter().flatten();
        samples.map(|sample| sample.unsigned_abs()).max()
    };
    let (start, middle) = (peak(40_000..90_000), peak(190_000..195_000));
    assert!(start > middle && middle > Some(0), "{start:?} {middle:?}");
    assert!(peak(looped.len() - 480..looped.len()) < Some(200));
    desk.call("export.start", &params(48_000, 1, 2))?;
    let cancelled = desk.call("export.cancel", &json!({}))?;
    assert_eq!(cancelled["state"], "idle");
    assert_eq!(desk.session.take_export(), None);
    let long = desk.call("export.start", &params(48_000, 100, 2))?;
    assert_eq!(long["state"], "running");
    Ok(())
}
