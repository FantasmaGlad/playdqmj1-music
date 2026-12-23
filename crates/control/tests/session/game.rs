use serde_json::{Value, json};

use crate::desk::Desk;

fn with_the_rom() -> Result<Desk, String> {
    let path = std::env::var_os("PLAYDQMJ1_ROM_EUR").ok_or("PLAYDQMJ1_ROM_EUR is not set")?;
    let bytes = std::fs::read(&path).map_err(|err| format!("{}: {err}", path.display()))?;
    let mut desk = Desk::new()?;
    let answer: Value =
        serde_json::from_str(&desk.session.attach_rom(&bytes)).map_err(|err| err.to_string())?;
    let expected = json!({"loaded": true, "region": "EUR", "game_code": "AJRP", "songs": 180});
    assert_eq!(answer["result"], expected);
    Ok(desk)
}

#[test]
fn a_file_that_is_not_a_rom_is_refused() -> Result<(), String> {
    let mut desk = Desk::new()?;
    for bytes in [Vec::new(), vec![0; 100], vec![0xFF; 4_096]] {
        let answer: Value = serde_json::from_str(&desk.session.attach_rom(&bytes))
            .map_err(|err| err.to_string())?;
        assert_eq!(answer["error"]["data"]["reason"], "invalid_file");
    }
    let status = desk.call("rom.status", &json!({}))?;
    assert_eq!(status["loaded"], false);
    Ok(())
}

#[test]
#[ignore = "requires a EUR ROM in PLAYDQMJ1_ROM_EUR"]
fn every_song_of_the_game_opens_plays_and_is_saved() -> Result<(), String> {
    let mut desk = with_the_rom()?;
    let count = |desk: &mut Desk, kind: &str| {
        let songs = desk.call("rom.songs", &json!({"kind": kind}))?;
        Ok::<_, String>(songs.as_array().map_or(0, Vec::len))
    };
    let counts = (count(&mut desk, "all")?, count(&mut desk, "music")?);
    assert_eq!(counts, (180, 24));
    let songs = desk.call("rom.songs", &json!({"kind": "all"}))?;
    for listed in songs.as_array().into_iter().flatten() {
        let song = desk.call("song.open_game", &json!({"id": listed["id"]}))?;
        assert_eq!(song["steps"], listed["steps"]);
        assert_eq!(song["bank"]["id"], listed["bank"]);
        let instruments = desk.call("rom.instruments", &json!({"bank": song["bank"]}))?;
        assert!(instruments.as_array().is_some_and(|list| !list.is_empty()));
        let file = desk.call("song.save", &json!({}))?["file"].take();
        desk.call("song.open", &json!({"file": file}))?;
        assert_eq!(desk.call("song.save", &json!({}))?["file"], file);
    }
    Ok(())
}

#[test]
#[ignore = "requires a EUR ROM in PLAYDQMJ1_ROM_EUR"]
fn the_voices_of_a_music_name_their_track_and_their_key() -> Result<(), String> {
    let mut desk = with_the_rom()?;
    let songs = desk.call("rom.songs", &json!({"kind": "music"}))?;
    let mut voices = 0;
    for listed in songs.as_array().into_iter().flatten() {
        desk.call("song.open_game", &json!({"id": listed["id"]}))?;
        desk.hear(20.0);
        desk.call("transport.play", &json!({}))?;
        for _ in 0..180 {
            desk.hear(0.016);
            let status = desk.call("transport.status", &json!({}))?;
            for voice in status["voices"].as_array().into_iter().flatten() {
                let known = voice["track"].is_i64() && voice["key"].is_i64();
                assert!(known, "song {}: {status}", listed["id"]);
                voices += 1;
            }
        }
    }
    assert!(voices > 10_000, "{voices}");
    Ok(())
}
