use playdqmj1_audio::{AudioQuality, MasterVolume};
use serde_json::{Value, json};

use crate::desk::{self, Desk};
use crate::manual::list;

const PREVIEW_PLAYERS: u32 = 0xFF << 16;

fn press(track: &Value, key: u8, velocity: u8) -> Value {
    json!({"track": track, "key": key, "velocity": velocity})
}

fn voices(desk: &mut Desk) -> Result<usize, String> {
    Ok(desk::voices(desk)?.len())
}

fn previews(desk: &mut Desk) -> u32 {
    let metrics = desk.report().and_then(|report| report.player.metrics);
    metrics.map_or(0, |metrics| metrics.sequence_players & PREVIEW_PLAYERS)
}

fn another_track(desk: &mut Desk) -> Result<Value, String> {
    let track = json!({"name": "Bass", "program": 2});
    Ok(desk.call("track.add", &track)?["id"].take())
}

#[test]
fn a_key_is_silent_as_soon_as_its_track_is_gone() -> Result<(), String> {
    let console = json!({"title": "", "bank": {"source": "console"}});
    let file = r#"{"format":"playdqmj1-song","version":1,"title":"","bank":{"source":"console"},
        "player":{"volume":127,"voice_priority":64,"voices":65535},"tracks":[]}"#;
    for (method, params) in [
        ("track.remove", None),
        ("song.undo", Some(json!({}))),
        ("song.new", Some(console)),
        ("song.open", Some(json!({"file": file}))),
    ] {
        let mut desk = Desk::new()?;
        desk.song_with(&json!([]))?;
        let track = another_track(&mut desk)?;
        desk.call("transport.preview", &press(&track, 60, 100))?;
        desk.hear(0.2);
        assert_eq!(voices(&mut desk)?, 1, "{method}");
        desk.call(method, &params.unwrap_or_else(|| json!({"track": track})))?;
        desk.hear(0.1);
        assert_eq!(voices(&mut desk)?, 0, "{method}");
        assert_eq!(previews(&mut desk), 0, "{method}");
        let released = desk.call("transport.preview", &press(&track, 60, 0))?;
        assert_eq!(released, json!({}), "{method}");
    }
    Ok(())
}

#[test]
fn a_stop_silences_the_keys_and_the_notes_that_fade_slowly() -> Result<(), String> {
    for plays in [false, true] {
        let mut desk = Desk::new()?;
        let note = json!([{"at": 0, "key": 50, "velocity": 100, "length": 20}]);
        let track = json!(desk.song_with(&note)?);
        let slow = json!({"track": track, "at": 0, "name": "release", "value": 0});
        desk.call("setting.set", &slow)?;
        if plays {
            desk.call("transport.play", &json!({}))?;
        } else {
            desk.call("transport.preview", &press(&track, 60, 100))?;
        }
        desk.hear(0.5);
        assert_eq!(voices(&mut desk)?, 1);
        desk.call("transport.stop", &json!({}))?;
        desk.hear(0.1);
        assert_eq!(voices(&mut desk)?, 0, "{plays}");
        desk.call("transport.preview", &press(&track, 60, 0))?;
    }
    Ok(())
}

fn fading_slowly(desk: &mut Desk) -> Result<Value, String> {
    let note = json!([{"at": 0, "key": 50, "velocity": 100, "length": 40}]);
    let track = json!(desk.song_with(&note)?);
    desk.call("track.update", &json!({"track": track, "steps": 48}))?;
    let slow = json!({"track": track, "at": 0, "name": "release", "value": 0});
    desk.call("setting.set", &slow)?;
    Ok(track)
}

#[test]
fn nothing_that_fades_outlives_a_stop_a_new_song_or_a_new_start() -> Result<(), String> {
    let console = json!({"title": "", "bank": {"source": "console"}});
    for (method, params, left) in [
        ("transport.stop", json!({}), 0),
        ("song.new", console, 0),
        ("transport.play", json!({"from": 0}), 1),
    ] {
        let mut desk = Desk::new()?;
        let track = fading_slowly(&mut desk)?;
        desk.call("transport.play", &json!({}))?;
        desk.hear(0.7);
        let ended = desk.call("transport.status", &json!({}))?;
        assert_eq!(
            (&ended["state"], voices(&mut desk)?),
            (&json!("stopped"), 1)
        );
        desk.call("transport.preview", &press(&track, 60, 100))?;
        desk.hear(0.1);
        desk.call("transport.preview", &press(&track, 60, 0))?;
        desk.call("transport.preview", &press(&track, 62, 100))?;
        desk.hear(0.1);
        assert_eq!(voices(&mut desk)?, 3, "{method}");
        desk.call(method, &params)?;
        desk.hear(0.05);
        assert_eq!(voices(&mut desk)?, left, "{method}");
        assert_eq!(previews(&mut desk), 0, "{method}");
        desk.call("transport.preview", &press(&track, 62, 0))?;
    }
    Ok(())
}

#[test]
fn a_pause_cuts_a_note_whose_track_has_ended() -> Result<(), String> {
    let mut desk = Desk::new()?;
    fading_slowly(&mut desk)?;
    let long = another_track(&mut desk)?;
    desk.call("track.update", &json!({"track": long, "steps": 4_800}))?;
    desk.call("transport.play", &json!({}))?;
    desk.hear(0.7);
    let playing = desk.call("transport.status", &json!({}))?;
    assert_eq!(
        (&playing["state"], voices(&mut desk)?),
        (&json!("playing"), 1)
    );
    let paused = desk.call("transport.pause", &json!({}))?;
    desk.hear(0.1);
    assert_eq!(voices(&mut desk)?, 0);
    let still = desk.call("transport.status", &json!({}))?;
    assert_eq!(
        (&still["state"], &still["at"]),
        (&json!("paused"), &paused["at"])
    );
    assert!(still["at"].as_i64().is_some_and(|at| at > 50), "{still}");
    desk.call("transport.play", &json!({}))?;
    desk.hear(0.2);
    let resumed = desk.call("transport.status", &json!({}))?;
    assert!(resumed["at"].as_i64() > still["at"].as_i64(), "{resumed}");
    Ok(())
}

#[test]
fn a_song_starts_on_time_after_the_sound_was_cut() -> Result<(), String> {
    let mut desk = Desk::new()?;
    fading_slowly(&mut desk)?;
    desk.call("transport.set", &json!({"volume": 35, "quality": "high"}))?;
    desk.call("transport.play", &json!({}))?;
    desk.hear(0.7);
    for at in [0, 10] {
        desk.call("transport.play", &json!({"from": at}))?;
        desk.hear(0.2);
        let playing = desk.call("transport.status", &json!({}))?;
        let found = playing["at"].as_i64().unwrap_or_default();
        assert!((at + 17..=at + 20).contains(&found), "{playing}");
        let report = desk.report().ok_or("no report")?.player;
        let volume = report.master_volume.map(MasterVolume::percent);
        let quality = report.metrics.map(|metrics| metrics.quality);
        assert_eq!((volume, quality), (Some(35), Some(AudioQuality::High)));
    }
    Ok(())
}

#[test]
fn a_silenced_key_gives_its_name_to_no_voice() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let first = json!(desk.song_with(&json!([]))?);
    let second = another_track(&mut desk)?;
    let note = json!([{"at": 0, "key": 60, "velocity": 100, "length": 90}]);
    desk.call("note.add", &json!({"track": second, "notes": note}))?;
    desk.call("transport.preview", &press(&first, 60, 100))?;
    desk.hear(0.1);
    desk.call("transport.stop", &json!({}))?;
    desk.call("transport.play", &json!({}))?;
    desk.hear(0.1);
    let status = desk.call("transport.status", &json!({}))?;
    assert_eq!(status["voices"][0]["track"], second, "{status}");
    Ok(())
}

#[test]
fn a_voice_of_two_tracks_does_not_keep_the_name_it_had_before_a_stop() -> Result<(), String> {
    for method in ["transport.stop", "transport.pause"] {
        let mut desk = Desk::new()?;
        let note = json!([{"at": 0, "key": 60, "velocity": 100, "length": 190}]);
        let first = json!(desk.song_with(&note)?);
        let second = another_track(&mut desk)?;
        desk.call("note.add", &json!({"track": second, "notes": note}))?;
        desk.call("track.update", &json!({"track": first, "muted": true}))?;
        desk.call("transport.play", &json!({}))?;
        desk.hear(0.2);
        let alone = desk::voices(&mut desk)?;
        assert_eq!(alone.len(), 1);
        assert_eq!(alone[0]["track"], second);
        desk.call(method, &json!({}))?;
        desk.call("track.update", &json!({"track": first, "muted": false}))?;
        desk.call("transport.play", &json!({}))?;
        desk.hear(0.2);
        let both = desk::voices(&mut desk)?;
        assert_eq!(both.len(), 2, "{method}");
        for voice in both {
            assert_eq!(voice["track"], Value::Null, "{method} {voice}");
        }
    }
    Ok(())
}

#[test]
fn a_key_that_is_never_released_ends_alone() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let manual = desk.call("describe", &json!({}))?;
    let mut methods = list(&manual).iter();
    let help = methods.find(|method| method["name"] == "transport.preview");
    let help = help.and_then(|method| method["help"].as_str());
    let mut words = help.unwrap_or_default().split(' ');
    let seconds: f64 = words.find_map(|word| word.parse().ok()).ok_or("no limit")?;
    let track = json!(desk.song_with(&json!([]))?);
    desk.call("transport.preview", &press(&track, 60, 100))?;
    desk.hear(seconds - 1.0);
    assert_eq!(voices(&mut desk)?, 1);
    desk.hear(1.5);
    assert_eq!((voices(&mut desk)?, previews(&mut desk)), (0, 0));
    Ok(())
}

#[test]
fn a_released_key_ends_whatever_the_release_of_its_track() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let track = json!(desk.song_with(&json!([]))?);
    let slow = json!({"track": track, "at": 0, "name": "release", "value": 0});
    desk.call("setting.set", &slow)?;
    desk.call("transport.preview", &press(&track, 60, 100))?;
    desk.hear(0.3);
    desk.call("transport.preview", &press(&track, 60, 0))?;
    desk.hear(1.0);
    assert_eq!(voices(&mut desk)?, 1);
    desk.hear(9.2);
    assert_eq!(voices(&mut desk)?, 0);
    Ok(())
}

#[test]
fn a_new_key_takes_the_place_of_a_silent_one_before_a_key_that_sounds() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let track = json!(desk.song_with(&json!([]))?);
    let gone = another_track(&mut desk)?;
    for key in 40..47 {
        desk.call("transport.preview", &press(&track, key, 100))?;
    }
    desk.call("transport.preview", &press(&gone, 60, 100))?;
    desk.hear(0.1);
    assert_eq!(previews(&mut desk), PREVIEW_PLAYERS);
    desk.call("track.remove", &json!({"track": gone}))?;
    desk.hear(0.1);
    assert_eq!(previews(&mut desk).count_ones(), 7);
    desk.call("transport.preview", &press(&track, 47, 100))?;
    desk.hear(0.1);
    assert_eq!(previews(&mut desk), PREVIEW_PLAYERS);
    desk.call("transport.preview", &press(&track, 48, 100))?;
    desk.call("transport.preview", &press(&track, 40, 0))?;
    desk.hear(0.1);
    assert_eq!(previews(&mut desk), PREVIEW_PLAYERS);
    desk.call("transport.preview", &press(&track, 41, 0))?;
    desk.hear(0.1);
    assert_eq!(previews(&mut desk).count_ones(), 7);
    Ok(())
}

#[test]
fn a_key_that_no_instrument_plays_makes_no_sound() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let track = json!(desk.song_with(&json!([]))?);
    desk.call("track.update", &json!({"track": track, "program": 60_000}))?;
    desk.call("transport.preview", &press(&track, 60, 100))?;
    desk.hear(0.1);
    assert_eq!(voices(&mut desk)?, 0);
    Ok(())
}
