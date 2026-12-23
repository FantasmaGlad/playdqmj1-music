use playdqmj1_song::live::PREVIEW_SECONDS;
use serde_json::{Value, json};

use crate::desk::Desk;

const PREVIEW_PLAYERS: u32 = 0xFF << 16;

fn press(track: &Value, key: u8, velocity: u8) -> Value {
    json!({"track": track, "key": key, "velocity": velocity})
}

fn voices(desk: &mut Desk) -> Result<usize, String> {
    let status = desk.call("transport.status", &json!({}))?;
    Ok(status["voices"].as_array().map_or(0, Vec::len))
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

#[test]
fn a_key_that_is_never_released_ends_alone() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let track = json!(desk.song_with(&json!([]))?);
    desk.call("transport.preview", &press(&track, 60, 100))?;
    desk.hear(f64::from(PREVIEW_SECONDS) - 1.0);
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
