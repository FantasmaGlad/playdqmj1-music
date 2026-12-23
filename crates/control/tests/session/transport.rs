use serde_json::{Value, json};

use crate::desk::{Desk, with_the_rom};

fn long_song() -> Result<Desk, String> {
    let mut desk = Desk::new()?;
    let note = json!([{"at": 0, "key": 60, "velocity": 100, "length": 1_900}]);
    let track = desk.song_with(&note)?;
    desk.call("track.update", &json!({"track": track, "steps": 2_000}))?;
    Ok(desk)
}

fn status(desk: &mut Desk) -> Result<Value, String> {
    desk.call("transport.status", &json!({}))
}

fn voices(desk: &mut Desk) -> Result<usize, String> {
    Ok(status(desk)?["voices"].as_array().map_or(0, Vec::len))
}

#[test]
fn a_move_is_kept_before_the_sound_has_answered() -> Result<(), String> {
    let mut desk = long_song()?;
    desk.call("transport.play", &json!({}))?;
    desk.hear(1.0);
    let moved = desk.call("transport.seek", &json!({"at": 1_500}))?;
    assert_eq!(
        (&moved["state"], &moved["at"]),
        (&json!("playing"), &json!(1_500))
    );
    let paused = desk.call("transport.pause", &json!({}))?;
    assert_eq!(
        (&paused["state"], &paused["at"]),
        (&json!("paused"), &json!(1_500))
    );
    desk.hear(0.5);
    assert_eq!(status(&mut desk)?["at"], 1_500);
    let again = desk.call("transport.play", &json!({}))?;
    assert_eq!(again["at"], 1_500);
    desk.hear(0.5);
    let at = status(&mut desk)?["at"].as_i64().unwrap_or_default();
    assert!((1_544..=1_549).contains(&at), "{at}");
    let stopped = desk.call("transport.stop", &json!({}))?;
    assert_eq!(
        (&stopped["state"], &stopped["at"]),
        (&json!("stopped"), &json!(0))
    );
    assert_eq!(desk.call("transport.play", &json!({}))?["at"], 0);
    assert_eq!(
        desk.call("transport.play", &json!({"from": 300}))?["at"],
        300
    );
    Ok(())
}

#[test]
fn a_refused_song_leaves_the_voices_of_the_one_that_plays() -> Result<(), String> {
    let mut desk = long_song()?;
    desk.call("transport.play", &json!({}))?;
    desk.hear(0.5);
    let before = status(&mut desk)?;
    assert_eq!(before["voices"][0]["key"], 60);
    let rom = json!({"title": "", "bank": {"source": "rom", "id": 0}});
    assert_eq!(desk.reason("song.new", &rom), "no_rom");
    let file = r#"{"format":"playdqmj1-song","version":1,"title":"","bank":{"source":"rom",
        "region":"EUR","id":1},"player":{"volume":1,"voice_priority":1,"voices":1},"tracks":[]}"#;
    assert_eq!(desk.reason("song.open", &json!({"file": file})), "no_rom");
    assert_eq!(status(&mut desk)?, before);
    Ok(())
}

#[test]
#[ignore = "requires a EUR ROM in PLAYDQMJ1_ROM_EUR"]
fn a_rom_given_again_leaves_the_voices_that_sound() -> Result<(), String> {
    let (mut desk, bytes) = with_the_rom()?;
    let songs = desk.call("rom.songs", &json!({"kind": "music"}))?;
    desk.call("song.open_game", &json!({"id": songs[3]["id"]}))?;
    desk.call("transport.play", &json!({}))?;
    desk.hear(2.0);
    let before = status(&mut desk)?["voices"].take();
    assert!(voices(&mut desk)? > 1, "{before}");
    desk.session.attach_rom(&bytes);
    assert_eq!(status(&mut desk)?["voices"], before);
    Ok(())
}
