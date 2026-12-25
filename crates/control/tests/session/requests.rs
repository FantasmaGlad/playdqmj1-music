use playdqmj1_music_control::Reason;
use serde_json::{Value, json};

use crate::desk::Desk;

fn code(answer: &str) -> i64 {
    let answer: Value = serde_json::from_str(answer).unwrap_or_default();
    answer["error"]["code"].as_i64().unwrap_or_default()
}

#[test]
fn a_request_that_is_not_json_rpc_is_answered_with_an_error() -> Result<(), String> {
    let mut desk = Desk::new()?;
    for (request, expected) in [
        ("", -32_700),
        ("{", -32_700),
        ("[]", -32_600),
        ("7", -32_600),
        (r#"{"jsonrpc":"1.0","id":1,"method":"song.get"}"#, -32_600),
        (r#"{"jsonrpc":"2.0","id":1}"#, -32_600),
        (r#"{"jsonrpc":"2.0","id":[],"method":"song.get"}"#, -32_600),
        (r#"{"jsonrpc":"2.0","id":1,"method":"song.gets"}"#, -32_601),
        (
            r#"{"jsonrpc":"2.0","id":1,"method":"song.get","params":{"a":1}}"#,
            -32_602,
        ),
        (
            r#"{"jsonrpc":"2.0","id":1,"method":"track.add","params":{"name":"a"}}"#,
            -32_602,
        ),
        (
            r#"{"jsonrpc":"2.0","id":1,"method":"song.loop","params":{}}"#,
            -32_602,
        ),
        (
            r#"{"jsonrpc":"2.0","id":1,"method":"song.loop","params":{"steps":96}}"#,
            -32_602,
        ),
        (r#"{"jsonrpc":"2.0","id":1,"method":"song.get"}"#, 0),
    ] {
        assert_eq!(code(&desk.session.request(request)), expected, "{request}");
    }
    Ok(())
}

#[test]
fn a_refusal_names_its_reason_and_changes_nothing() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let track = desk.song_with(&json!([{"at": 0, "key": 60, "velocity": 1, "length": 1}]))?;
    let before = desk.call("song.get", &json!({}))?;
    let rom = json!({"source": "rom", "id": 0});
    let note = |key: i64| json!([{"at": 0, "key": key, "velocity": 1, "length": 1}]);
    let file = r#"{"format":"playdqmj1-song","version":2,"title":"","bank":{"source":"rom",
        "region":"EUR","id":1,"sequence":null},"player":{"volume":1,"voice_priority":1,"voices":1},"tracks":[]}"#;
    for (method, params, reason) in [
        ("song.open_game", json!({"id": 1}), Reason::NoRom),
        ("song.new", json!({"title": "", "bank": rom}), Reason::NoRom),
        ("song.open", json!({"file": file}), Reason::NoRom),
        ("rom.instruments", json!({"bank": rom}), Reason::NoRom),
        ("song.open", json!({"file": "{}"}), Reason::InvalidFile),
        ("track.remove", json!({"track": 900}), Reason::UnknownTrack),
        ("track.remove", json!({"track": -1}), Reason::UnknownTrack),
        ("note.list", json!({"track": 900}), Reason::UnknownTrack),
        (
            "transport.preview",
            json!({"track": 900, "key": 1, "velocity": 0}),
            Reason::UnknownTrack,
        ),
        (
            "note.remove",
            json!({"track": track, "ids": [900]}),
            Reason::UnknownEvent,
        ),
        (
            "note.add",
            json!({"track": track, "notes": note(128)}),
            Reason::OutOfRange,
        ),
        (
            "note.add",
            json!({"track": track, "notes": note(-1)}),
            Reason::OutOfRange,
        ),
        (
            "transport.seek",
            json!({"at": 1i64 << 40}),
            Reason::OutOfRange,
        ),
        ("song.loop", json!({"start": 768}), Reason::OutOfRange),
        (
            "song.rename",
            json!({"title": "x".repeat(65)}),
            Reason::OutOfRange,
        ),
        (
            "setting.set",
            json!({"track": track, "at": 0, "name": "notes_wait", "value": 1}),
            Reason::Unsupported,
        ),
        (
            "export.start",
            json!({"format": "midi", "sample_rate": 48_000, "loops": 1, "fade_seconds": 0}),
            Reason::Unsupported,
        ),
        (
            "export.start",
            json!({"format": "wav", "sample_rate": 22_050, "loops": 1, "fade_seconds": 0}),
            Reason::OutOfRange,
        ),
    ] {
        assert_eq!(
            desk.reason(method, &params),
            json!(reason.id()),
            "{method} {params}"
        );
    }
    assert_eq!(desk.call("song.get", &json!({}))?, before);
    Ok(())
}

#[test]
fn a_loop_without_a_start_is_refused_and_a_null_one_is_removed() -> Result<(), String> {
    let mut desk = Desk::new()?;
    desk.song_with(&json!([{"at": 0, "key": 60, "velocity": 1, "length": 96}]))?;
    let looped = desk.call("song.loop", &json!({"start": 48}))?;
    assert_eq!(looped["tracks"][0]["loop_start"], 48);
    for params in [json!({}), json!({"steps": 96})] {
        assert_eq!(desk.ask("song.loop", &params)["error"]["code"], -32_602);
        assert_eq!(desk.call("song.get", &json!({}))?, looped);
    }
    let straight = desk.call("song.loop", &json!({"start": null}))?;
    assert_eq!(straight["tracks"][0]["loop_start"], Value::Null);
    Ok(())
}

#[test]
fn a_song_tells_its_tempo_from_the_first_step() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let track = desk.song_with(&json!([]))?;
    let tempos =
        |desk: &mut Desk| Ok::<_, String>(desk.call("song.get", &json!({}))?["tempos"].take());
    let driver = json!({"at": 0, "bpm": 120, "written": false});
    assert_eq!(tempos(&mut desk)?, json!([driver]));
    let set = |at, value| json!({"track": track, "at": at, "name": "tempo", "value": value});
    desk.call("setting.set", &set(96, 200))?;
    let faster = json!({"at": 96, "bpm": 200, "written": true});
    assert_eq!(tempos(&mut desk)?, json!([driver, faster]));
    desk.call("setting.set", &set(0, 90))?;
    let slow = json!({"at": 0, "bpm": 90, "written": true});
    assert_eq!(tempos(&mut desk)?, json!([slow, faster]));
    Ok(())
}

#[test]
fn a_saved_song_is_opened_again_and_each_change_is_announced() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let track = desk.song_with(&json!([{"at": 5, "key": 60, "velocity": 9, "length": 7}]))?;
    let file = desk.call("song.save", &json!({}))?["file"].take();
    desk.events();
    desk.call("song.rename", &json!({"title": "Other"}))?;
    assert_eq!(desk.events(), ["song.changed"]);
    desk.call("song.get", &json!({}))?;
    desk.call("track.update", &json!({"track": track}))?;
    assert_eq!(desk.events(), Vec::<String>::new());
    let song = desk.call("song.open", &json!({"file": file}))?;
    assert_eq!(song["title"], "Test");
    assert_eq!(song["can_undo"], false);
    assert_eq!(desk.events(), ["transport.changed", "song.changed"]);
    let again = desk.call("song.save", &json!({}))?["file"].take();
    assert_eq!(again, file);
    Ok(())
}
