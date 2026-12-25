use serde_json::{Value, json};

use crate::desk::{Desk, status, voices};

fn long_song() -> Result<Desk, String> {
    let mut desk = Desk::new()?;
    let note = json!([{"at": 0, "key": 60, "velocity": 100, "length": 1_900}]);
    let track = desk.song_with(&note)?;
    desk.call("track.update", &json!({"track": track, "steps": 2_000}))?;
    Ok(desk)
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
    let file = r#"{"format":"playdqmj1-song","version":2,"title":"","bank":{"source":"rom",
        "region":"EUR","id":1,"sequence":null},"player":{"volume":1,"voice_priority":1,"voices":1},"tracks":[]}"#;
    assert_eq!(desk.reason("song.open", &json!({"file": file})), "no_rom");
    assert_eq!(status(&mut desk)?, before);
    Ok(())
}

fn on_its_fourth_turn() -> Result<(Desk, i64), String> {
    let mut desk = Desk::new()?;
    let note = json!([{"at": 0, "key": 60, "velocity": 100, "length": 40}]);
    let track = desk.song_with(&note)?;
    let update = json!({"track": track, "steps": 192, "loop_start": 0});
    desk.call("track.update", &update)?;
    desk.call("transport.play", &json!({}))?;
    desk.hear(6.6);
    Ok((desk, track))
}

fn place(desk: &mut Desk) -> Result<i64, String> {
    let at = status(desk)?["at"].as_i64();
    at.ok_or_else(|| String::from("no position"))
}

fn changes(track: i64) -> [(&'static str, Value); 6] {
    [
        ("track.update", json!({"track": track, "steps": 250})),
        ("song.undo", json!({})),
        ("song.redo", json!({})),
        ("track.update", json!({"track": track, "loop_start": 30})),
        ("track.update", json!({"track": track, "loop_start": null})),
        ("song.undo", json!({})),
    ]
}

#[test]
fn a_paused_position_stays_when_the_loop_changes() -> Result<(), String> {
    let (mut desk, track) = on_its_fourth_turn()?;
    desk.call("transport.pause", &json!({}))?;
    let at = place(&mut desk)?;
    assert!((54..=58).contains(&at), "{at}");
    for (method, params) in changes(track) {
        desk.call(method, &params)?;
        assert_eq!(place(&mut desk)?, at, "{method} {params}");
    }
    desk.call("track.update", &json!({"track": track, "loop_start": null}))?;
    desk.call("transport.play", &json!({}))?;
    desk.hear(0.5);
    let playing = status(&mut desk)?;
    let found = playing["at"].as_i64().unwrap_or_default();
    assert_eq!(playing["state"], "playing");
    assert!((at + 44..=at + 49).contains(&found), "{at} {playing}");
    Ok(())
}

#[test]
fn a_playing_position_goes_on_when_the_loop_changes() -> Result<(), String> {
    let (mut desk, track) = on_its_fourth_turn()?;
    let mut before = place(&mut desk)?;
    assert!((54..=58).contains(&before), "{before}");
    for (method, params) in changes(track) {
        desk.call(method, &params)?;
        assert_eq!(place(&mut desk)?, before, "{method} {params}");
        for _ in 0..10 {
            desk.hear(0.02);
            let now = place(&mut desk)?;
            assert!(
                (0..=5).contains(&(now - before)),
                "{params}: {before} {now}"
            );
            before = now;
        }
    }
    let longer = json!({"track": track, "steps": 220});
    desk.call("track.update", &longer)?;
    desk.call("song.undo", &json!({}))?;
    let paused = desk.call("transport.pause", &json!({}))?;
    assert_eq!(paused["at"], before);
    Ok(())
}

#[test]
fn a_change_beside_the_loop_keeps_the_turn_of_each_track() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let note = json!([{"at": 0, "key": 60, "velocity": 100, "length": 30}]);
    let short = desk.song_with(&note)?;
    let long = desk.call("track.add", &json!({"name": "", "program": 2}))?["id"].take();
    for (track, steps) in [(json!(short), 96), (long, 144)] {
        let update = json!({"track": track, "steps": steps, "loop_start": 0});
        desk.call("track.update", &update)?;
    }
    desk.call("transport.play", &json!({}))?;
    desk.hear(2.1);
    assert_eq!(voices(&mut desk)?.len(), 1);
    desk.call("transport.pause", &json!({}))?;
    desk.call("song.rename", &json!({"title": "b"}))?;
    desk.call("transport.play", &json!({}))?;
    desk.hear(0.05);
    assert_eq!(voices(&mut desk)?.len(), 1);
    Ok(())
}

#[test]
fn a_track_without_a_loop_goes_on_when_the_loop_beside_it_changes() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let looped = desk.song_with(&json!([]))?;
    let once = desk.call("track.add", &json!({"name": "", "program": 3}))?["id"].take();
    let notes: Vec<_> = (0..10)
        .map(|turn| json!({"at": turn * 96, "key": 70 + turn, "velocity": 100, "length": 90}))
        .collect();
    desk.call("note.add", &json!({"track": once, "notes": notes}))?;
    desk.call("track.update", &json!({"track": once, "steps": 960}))?;
    let update = json!({"track": looped, "steps": 96, "loop_start": 0});
    desk.call("track.update", &update)?;
    desk.call("transport.play", &json!({}))?;
    desk.hear(4.2);
    let keys = |desk: &mut Desk| -> Result<Vec<_>, String> {
        let heard = voices(desk)?;
        Ok(heard.iter().map(|voice| voice["key"].clone()).collect())
    };
    assert_eq!(keys(&mut desk)?, [74]);
    for change in [json!({"steps": 100}), json!({"loop_start": null})] {
        let mut change = change;
        change["track"] = json!(looped);
        desk.call("track.update", &change)?;
        desk.hear(0.2);
        assert_eq!(keys(&mut desk)?, [74], "{change}");
    }
    desk.call("transport.pause", &json!({}))?;
    desk.call("song.undo", &json!({}))?;
    desk.call("transport.play", &json!({}))?;
    desk.hear(0.2);
    assert_eq!(keys(&mut desk)?, [74]);
    Ok(())
}
