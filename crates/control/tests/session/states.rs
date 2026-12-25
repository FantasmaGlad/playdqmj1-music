use playdqmj1_audio::AudioQuality;
use playdqmj1_music_export::{SampleRate, WavExport, WavOptions};
use playdqmj1_song::live::{VoiceNames, prepare};
use playdqmj1_song::wire::Message;
use playdqmj1_song::{Instruments, Song, file};
use serde_json::{Value, json};

use crate::desk::{Desk, RATE, status};
use crate::manual::list;

fn note(at: u32, key: u8, velocity: u8, length: u32) -> Value {
    json!({"at": at, "key": key, "velocity": velocity, "length": length})
}

fn wav(rate: u32) -> Value {
    json!({"format": "wav", "sample_rate": rate, "loops": 1, "fade_seconds": 0})
}

fn finished(desk: &mut Desk, params: &Value) -> Result<Vec<u8>, String> {
    let mut state = desk.call("export.start", params)?;
    while state["state"] == "running" {
        state = desk.call("export.status", &json!({}))?;
    }
    assert_eq!(state["state"], "done", "{state}");
    desk.session
        .take_export()
        .ok_or_else(|| String::from("no sound file"))
}

fn act(desk: &mut Desk, method: &str, params: &Value) -> Result<(), String> {
    match method {
        "none" => {}
        "end" => desk.hear(1.4),
        _ => drop(desk.call(method, params)?),
    }
    Ok(())
}

fn desk_that_is(before: &str) -> Result<Desk, String> {
    let mut desk = Desk::new()?;
    let track = desk.song_with(&json!([note(0, 60, 100, 90)]))?;
    desk.call("track.update", &json!({"track": track, "steps": 96}))?;
    if before != "stopped" {
        desk.call("transport.play", &json!({}))?;
        desk.hear(0.5);
    }
    if before == "paused" {
        desk.call("transport.pause", &json!({}))?;
    }
    assert_eq!(status(&mut desk)?["state"], before);
    Ok(desk)
}

#[test]
fn each_state_of_the_transport_follows_from_the_one_before() -> Result<(), String> {
    let console = json!({"title": "", "bank": {"source": "console"}});
    let (playing, paused, stopped) = (("playing", 48), ("paused", 48), ("stopped", 0));
    for (method, params, expected) in [
        (
            "transport.play",
            json!({}),
            [("playing", 0), playing, playing],
        ),
        ("transport.play", json!({"from": 30}), [("playing", 30); 3]),
        ("transport.pause", json!({}), [stopped, paused, paused]),
        ("transport.stop", json!({}), [stopped; 3]),
        (
            "transport.seek",
            json!({"at": 60}),
            [("stopped", 60), ("playing", 60), ("paused", 60)],
        ),
        (
            "song.rename",
            json!({"title": "b"}),
            [stopped, playing, paused],
        ),
        ("song.new", console, [stopped; 3]),
        ("end", json!({}), [stopped, stopped, paused]),
        ("none", json!({}), [stopped, playing, paused]),
    ] {
        for (before, (state, at)) in ["stopped", "playing", "paused"].into_iter().zip(expected) {
            let mut desk = desk_that_is(before)?;
            act(&mut desk, method, &params)?;
            let after = status(&mut desk)?;
            let found = after["at"].as_i64().unwrap_or_default();
            assert_eq!(after["state"], state, "{method} after {before}");
            assert!(
                (at - 2..=at).contains(&found),
                "{method} after {before}: {found}"
            );
            desk.hear(0.1);
            let sounds = !list(&status(&mut desk)?["voices"]).is_empty();
            assert!(!sounds || state == "playing", "{method} after {before}");
        }
    }
    Ok(())
}

#[test]
fn a_song_opened_while_another_plays_silences_it() -> Result<(), String> {
    let mut desk = Desk::new()?;
    desk.song_with(&json!([note(0, 60, 100, 700)]))?;
    let file = desk.call("song.save", &json!({}))?;
    desk.call("transport.play", &json!({}))?;
    desk.hear(0.3);
    desk.call("song.open", &file)?;
    desk.hear(0.1);
    let after = status(&mut desk)?;
    assert_eq!(
        (&after["state"], &after["voices"]),
        (&json!("stopped"), &json!([]))
    );
    let players = desk.report().and_then(|report| report.player.metrics);
    assert_eq!(players.map(|metrics| metrics.sequence_players), Some(0));
    Ok(())
}

fn orders(desk: &mut Desk) -> Vec<(u32, u64)> {
    let messages = core::iter::from_fn(|| desk.session.take_audio());
    let orders = messages.filter_map(|message| match message {
        Message::PlayAt { serial, frame, .. } => Some((serial, frame)),
        _ => None,
    });
    orders.collect()
}

fn silent_ask(desk: &mut Desk, method: &str, params: &Value) {
    let request = json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params});
    let answer = desk.session.request(&request.to_string());
    assert!(answer.contains("result"), "{answer}");
}

#[test]
fn only_the_last_order_to_play_is_sent() -> Result<(), String> {
    let mut desk = Desk::new()?;
    desk.song_with(&json!([note(0, 60, 100, 700)]))?;
    silent_ask(&mut desk, "transport.play", &json!({}));
    silent_ask(&mut desk, "transport.play", &json!({"from": 10}));
    silent_ask(&mut desk, "transport.seek", &json!({"at": 20}));
    assert_eq!(orders(&mut desk), [(3, 0)]);
    Ok(())
}

#[test]
fn a_change_waits_long_enough_for_the_sound_to_be_ready() -> Result<(), String> {
    let mut desk = Desk::new()?;
    desk.song_with(&json!([note(0, 60, 100, 700)]))?;
    desk.call("transport.play", &json!({}))?;
    desk.hear(0.5);
    let metrics = desk.report().and_then(|report| report.player.metrics);
    let rendered = metrics.map_or(0, |metrics| metrics.frames_rendered);
    silent_ask(&mut desk, "song.rename", &json!({"title": "b"}));
    let sent = orders(&mut desk);
    let [(2, frame)] = sent[..] else {
        return Err(format!("{sent:?}"));
    };
    let margin = u64::from(RATE / 10);
    let most = margin + u64::from(RATE / 10);
    assert!(
        (margin..most).contains(&(frame - rendered)),
        "{}",
        frame - rendered
    );
    assert_eq!(orders(&mut desk), []);
    Ok(())
}

#[test]
fn the_same_event_is_announced_once_until_it_is_read() -> Result<(), String> {
    let mut desk = Desk::new()?;
    for volume in [10, 20, 30] {
        desk.call("transport.set", &json!({"volume": volume}))?;
    }
    assert_eq!(desk.events(), ["transport.changed"]);
    desk.call("transport.set", &json!({"volume": 40}))?;
    assert_eq!(desk.events(), ["transport.changed"]);
    Ok(())
}

#[test]
fn a_report_that_cannot_be_read_is_counted_and_changes_nothing() -> Result<(), String> {
    let mut desk = Desk::new()?;
    desk.song_with(&json!([note(0, 60, 100, 700)]))?;
    desk.call("transport.play", &json!({}))?;
    desk.hear(0.2);
    let before = status(&mut desk)?;
    assert_eq!(before["malformed_reports"], 0);
    desk.session.report_audio(&[]);
    desk.session.report_audio(&[u32::MAX; 3]);
    let mut after = status(&mut desk)?;
    assert_eq!(after["malformed_reports"].take(), 2);
    let mut before = before;
    before["malformed_reports"].take();
    assert_eq!(after, before);
    Ok(())
}

#[test]
fn an_order_that_the_sound_refuses_is_counted() -> Result<(), String> {
    let mut desk = Desk::new()?;
    desk.song_with(&json!([note(0, 60, 100, 700)]))?;
    assert_eq!(status(&mut desk)?["refused_orders"], 0);
    assert!(!desk.worklet.apply(64, vec![0; 40]));
    desk.hear(0.1);
    assert_eq!(status(&mut desk)?["refused_orders"], 1);
    desk.call("transport.play", &json!({}))?;
    desk.hear(0.2);
    desk.call("transport.stop", &json!({}))?;
    desk.hear(0.1);
    assert_eq!(status(&mut desk)?["refused_orders"], 1);
    Ok(())
}

#[test]
fn a_position_in_seconds_follows_a_change_of_tempo() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let track = desk.song_with(&json!([note(0, 60, 100, 700)]))?;
    desk.call("transport.seek", &json!({"at": 96}))?;
    for (tempo, expected) in [(60, 2.0), (240, 0.5)] {
        let set = json!({"track": track, "at": 0, "name": "tempo", "value": tempo});
        desk.call("setting.set", &set)?;
        let seconds = status(&mut desk)?["seconds"].as_f64().unwrap_or_default();
        assert!((seconds - expected).abs() < 0.02, "{tempo} {seconds}");
    }
    Ok(())
}

#[test]
fn a_volume_is_rounded_to_the_nearest_step() -> Result<(), String> {
    let mut desk = Desk::new()?;
    for (asked, kept) in [
        (0, 0),
        (2, 0),
        (3, 5),
        (52, 50),
        (53, 55),
        (98, 100),
        (100, 100),
    ] {
        let set = desk.call("transport.set", &json!({"volume": asked}))?;
        assert_eq!(set["volume"], kept, "{asked}");
    }
    Ok(())
}

#[test]
fn a_voice_tells_how_loud_it_is() -> Result<(), String> {
    let mut levels = Vec::new();
    for velocity in [127, 90, 40] {
        let mut desk = Desk::new()?;
        desk.song_with(&json!([note(0, 60, velocity, 700)]))?;
        desk.call("transport.play", &json!({}))?;
        desk.hear(0.3);
        let level = status(&mut desk)?["voices"][0]["level"].as_f64();
        levels.push(level.ok_or("no voice")?);
    }
    assert!((levels[0] - 1.0).abs() < 1e-6, "{levels:?}");
    let ratio = |velocity: f64| (velocity / 127.0) * (velocity / 127.0);
    assert!((levels[1] - ratio(90.0)).abs() < 0.02, "{levels:?}");
    assert!((levels[2] - ratio(40.0)).abs() < 0.02, "{levels:?}");
    Ok(())
}

#[test]
fn a_voice_names_the_track_whose_note_sounds_now() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let first = desk.song_with(&json!([note(0, 60, 100, 20)]))?;
    let second = json!({"name": "Bass", "program": 2});
    let second = desk.call("track.add", &second)?["id"].take();
    let notes = json!({"track": second, "notes": [note(48, 60, 100, 40)]});
    desk.call("note.add", &notes)?;
    desk.call("transport.play", &json!({}))?;
    for (seconds, track) in [(0.1, json!(first)), (0.5, second)] {
        desk.hear(seconds);
        let status = status(&mut desk)?;
        assert_eq!(status["voices"][0]["track"], track, "{status}");
    }
    Ok(())
}

#[test]
fn a_lost_note_and_a_stolen_voice_are_counted_apart() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let track = desk.song_with(&json!([]))?;
    let set = json!({"track": track, "at": 48, "name": "priority", "value": 1});
    desk.call("setting.set", &set)?;
    let chord = |at, first: u8, keys: u8| (0..keys).map(move |by| note(at, first + by, 100, 90));
    let notes: Vec<Value> = chord(0, 40, 8).chain(chord(48, 60, 5)).collect();
    desk.call("note.add", &json!({"track": track, "notes": notes}))?;
    desk.call("transport.play", &json!({}))?;
    desk.hear(1.0);
    let status = status(&mut desk)?;
    let counts = (&status["stolen_voices"], &status["lost_notes"]);
    assert_eq!(counts, (&json!(2), &json!(5)), "{status}");
    Ok(())
}

#[test]
fn a_voice_is_shown_on_its_own_channel() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let track = desk.song_with(&json!([note(0, 60, 100, 700), note(0, 64, 90, 700)]))?;
    let noise = json!({"name": "Noise", "program": 8});
    let noise = desk.call("track.add", &noise)?["id"].take();
    let notes = json!({"track": noise, "notes": [note(0, 50, 100, 700)]});
    desk.call("note.add", &notes)?;
    desk.call("transport.play", &json!({}))?;
    desk.hear(0.2);
    let report = desk.report().ok_or("no report")?;
    let busy = (0..16).filter(|&channel| report.voices[channel].is_busy);
    let expected: Vec<(usize, bool)> = busy
        .map(|channel| (channel, report.voices[channel].duty == 2))
        .collect();
    let status = status(&mut desk)?;
    let shown = list(&status["voices"]).iter().map(|voice| {
        let channel = voice["channel"].as_u64().unwrap_or_default() as usize;
        (channel, voice["track"] == track)
    });
    assert_eq!(shown.collect::<Vec<_>>(), expected);
    assert_eq!(expected.len(), 3);
    Ok(())
}

#[test]
fn a_loop_brings_the_step_and_the_seconds_back() -> Result<(), String> {
    let mut desk = Desk::new()?;
    desk.song_with(&json!([note(0, 60, 100, 40)]))?;
    desk.call("song.loop", &json!({"start": 48, "steps": 96}))?;
    desk.call("transport.play", &json!({}))?;
    for _ in 0..30 {
        desk.hear(0.1);
        let status = status(&mut desk)?;
        let at = status["at"].as_f64().unwrap_or_default();
        let seconds = status["seconds"].as_f64().unwrap_or_default();
        assert!(at < 96.0 && (seconds - at / 96.0).abs() < 0.02, "{status}");
    }
    Ok(())
}

#[test]
fn an_export_that_starts_drops_the_file_before() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let track = desk.song_with(&json!([note(0, 60, 100, 40)]))?;
    desk.call("track.update", &json!({"track": track, "steps": 48}))?;
    for _ in 0..2 {
        let mut state = desk.call("export.start", &wav(32_768))?;
        assert_eq!(desk.session.take_export(), None);
        while state["state"] == "running" {
            state = desk.call("export.status", &json!({}))?;
        }
    }
    assert!(desk.session.take_export().is_some());
    Ok(())
}

#[test]
fn a_lost_note_is_named_by_the_budget() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let notes: Vec<Value> = (60..68).map(|key| note(0, key, 100, 9)).collect();
    let track = desk.song_with(&json!(notes))?;
    let budget = desk.call("budget.get", &json!({}))?;
    let lost = list(&budget["lost"]);
    assert_eq!(lost.len(), 2);
    assert!(
        lost.iter()
            .all(|lost| lost["track"] == track && lost["id"].is_u64())
    );
    Ok(())
}

#[test]
fn the_budget_follows_each_change() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let track = desk.song_with(&json!([note(0, 60, 100, 9)]))?;
    let peak = |desk: &mut Desk| {
        let budget = desk.call("budget.get", &json!({}))?;
        Ok::<_, String>(budget["voices_peak"].clone())
    };
    assert_eq!(peak(&mut desk)?, 1);
    let notes = json!({"track": track, "notes": [note(0, 62, 100, 9), note(0, 64, 100, 9)]});
    desk.call("note.add", &notes)?;
    assert_eq!(peak(&mut desk)?, 3);
    desk.call("song.undo", &json!({}))?;
    assert_eq!(peak(&mut desk)?, 1);
    Ok(())
}

#[test]
fn a_change_tells_what_can_be_undone_and_done_again() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let state = |answer: &Value| (answer["can_undo"].clone(), answer["can_redo"].clone());
    let pair = |undo: bool, redo: bool| (json!(undo), json!(redo));
    let fresh = desk.call("song.get", &json!({}))?;
    assert_eq!(state(&fresh), pair(false, false));
    let renamed = desk.call("song.rename", &json!({"title": "a"}))?;
    assert_eq!(state(&renamed), pair(true, false));
    let undone = desk.call("song.undo", &json!({}))?;
    assert_eq!(state(&undone), pair(false, true));
    let done = desk.call("song.redo", &json!({}))?;
    assert_eq!(state(&done), pair(true, false));
    Ok(())
}

#[test]
fn a_track_says_apart_that_it_is_muted_and_alone() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let track = desk.song_with(&json!([]))?;
    for (muted, solo) in [(true, false), (false, true)] {
        let update = json!({"track": track, "muted": muted, "solo": solo});
        let shown = desk.call("track.update", &update)?;
        assert_eq!(
            (&shown["muted"], &shown["solo"]),
            (&json!(muted), &json!(solo))
        );
    }
    Ok(())
}

#[test]
fn notes_are_listed_up_to_the_last_step_and_removed_apart_from_settings() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let notes = json!([
        note(10, 60, 100, 1),
        note(20, 61, 100, 1),
        note(30, 62, 100, 1)
    ]);
    let track = desk.song_with(&notes)?;
    let between = |from, to| json!({"track": track, "from": from, "to": to});
    let keys = |desk: &mut Desk, range: &Value| {
        let notes = desk.call("note.list", range)?;
        let keys = list(&notes).iter().map(|note| note["key"].clone());
        Ok::<_, String>(keys.collect::<Vec<_>>())
    };
    assert_eq!(keys(&mut desk, &between(10, 20))?, [60, 61]);
    assert_eq!(keys(&mut desk, &between(11, 19))?, Vec::<Value>::new());
    assert_eq!(keys(&mut desk, &between(20, 30))?, [61, 62]);
    let first = desk.call("note.list", &between(10, 10))?[0]["id"].take();
    let setting = json!({"track": track, "at": 10, "name": "pan", "value": 4});
    let setting = desk.call("setting.set", &setting)?["id"].take();
    let ids = |id: &Value| json!({"track": track, "ids": [id]});
    assert_eq!(desk.reason("note.remove", &ids(&setting)), "unknown_event");
    assert_eq!(desk.reason("setting.remove", &ids(&first)), "unknown_event");
    desk.call("note.remove", &ids(&first))?;
    desk.call("setting.remove", &ids(&setting))?;
    assert_eq!(keys(&mut desk, &between(0, 30))?, [61, 62]);
    Ok(())
}

fn song_of(desk: &mut Desk) -> Result<Song, String> {
    let saved = desk.call("song.save", &json!({}))?["file"].take();
    file::load(saved.as_str().unwrap_or_default()).map_err(|err| err.to_string())
}

#[test]
fn a_file_at_the_rate_of_the_console_sounds_as_the_console() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let track = desk.song_with(&json!([note(0, 60, 100, 40)]))?;
    desk.call("track.update", &json!({"track": track, "steps": 48}))?;
    let mut files = Vec::new();
    for quality in ["classic", "ultra"] {
        desk.call("transport.set", &json!({"quality": quality}))?;
        files.push([32_768, 48_000].map(|rate| finished(&mut desk, &wav(rate))));
    }
    let [Ok(classic), Ok(plain)] = &files[0] else {
        return Err(String::from("a classic file is refused"));
    };
    let [Ok(console), Ok(ultra)] = &files[1] else {
        return Err(String::from("an ultra file is refused"));
    };
    assert_eq!(classic, console);
    assert_ne!(plain, ultra);
    let song = song_of(&mut desk)?;
    let heard = |quality| {
        let options = WavOptions {
            sample_rate: SampleRate::Console,
            quality,
            loops: 1,
            fade_seconds: 0.0,
        };
        let sequence = prepare(
            &song,
            0,
            &Instruments::console(),
            &mut VoiceNames::default(),
        );
        let sequence = sequence.ok().flatten().ok_or("a refused song")?;
        let export = WavExport::new(&song, sequence, &options);
        let mut export = export.map_err(|err| err.to_string())?;
        export.advance(usize::MAX);
        export
            .into_bytes()
            .ok_or_else(|| String::from("no sound file"))
    };
    assert_eq!(console, &heard(AudioQuality::Classic)?);
    assert_ne!(console, &heard(AudioQuality::Ultra)?);
    Ok(())
}

#[test]
fn each_state_of_an_export_follows_from_the_one_before() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let state = |desk: &mut Desk| desk.call("export.status", &json!({}));
    assert_eq!(
        state(&mut desk)?,
        json!({"state": "idle", "progress": 0.0, "bytes": 0})
    );
    assert_eq!(desk.reason("export.start", &wav(48_000)), "out_of_range");
    assert_eq!(state(&mut desk)?["state"], "idle");
    let track = desk.song_with(&json!([note(0, 60, 100, 40)]))?;
    desk.call("track.update", &json!({"track": track, "steps": 48}))?;
    finished(&mut desk, &wav(48_000))?;
    assert_eq!(state(&mut desk)?["state"], "done");
    assert_eq!(desk.call("export.start", &wav(48_000))?["state"], "running");
    assert_eq!(desk.reason("export.start", &wav(48_000)), "busy");
    assert_eq!(desk.call("export.cancel", &json!({}))?["state"], "idle");
    let mut running = desk.call("export.start", &wav(48_000))?;
    while running["state"] == "running" {
        running = state(&mut desk)?;
    }
    assert_eq!(desk.call("export.cancel", &json!({}))?["bytes"], 0);
    assert_eq!(desk.session.take_export(), None);
    Ok(())
}

#[test]
fn another_song_drops_the_export_of_the_one_before() -> Result<(), String> {
    let console = json!({"title": "", "bank": {"source": "console"}});
    for is_finished in [false, true] {
        for method in ["song.new", "song.open"] {
            let mut desk = Desk::new()?;
            desk.song_with(&json!([note(0, 60, 100, 40)]))?;
            let saved = desk.call("song.save", &json!({}))?;
            let mut state = desk.call("export.start", &wav(32_768))?;
            while is_finished && state["state"] == "running" {
                state = desk.call("export.status", &json!({}))?;
            }
            assert_eq!(
                desk.reason("song.open", &json!({"file": ""})),
                "invalid_file"
            );
            assert_eq!(
                desk.call("export.status", &json!({}))?["state"],
                state["state"]
            );
            desk.events();
            let params = if method == "song.new" {
                &console
            } else {
                &saved
            };
            desk.call(method, params)?;
            let events = desk.events();
            assert!(events.contains(&"export.changed".to_owned()), "{events:?}");
            let left = desk.call("export.status", &json!({}))?;
            assert_eq!(left, json!({"state": "idle", "progress": 0.0, "bytes": 0}));
            assert_eq!(desk.session.take_export(), None, "{method}");
        }
    }
    Ok(())
}

#[test]
fn a_change_leaves_the_export_that_is_under_way() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let track = desk.song_with(&json!([note(0, 60, 100, 40)]))?;
    let before = finished(&mut desk, &wav(32_768))?;
    desk.call("export.start", &wav(32_768))?;
    let added = json!({"track": track, "notes": [note(48, 72, 100, 40)]});
    desk.call("note.add", &added)?;
    desk.call("track.update", &json!({"track": track, "steps": 96}))?;
    while desk.call("export.status", &json!({}))?["state"] == "running" {}
    assert_eq!(desk.session.take_export(), Some(before));
    Ok(())
}
