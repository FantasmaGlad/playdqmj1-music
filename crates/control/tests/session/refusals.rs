use std::collections::BTreeMap;

use serde_json::{Value, json};

use crate::cartridge::cartridge;
use crate::cartridges::sounds;
use crate::desk::{Desk, attached};
use crate::manual::list;

const FIRST_TRACK: i64 = -1;
const LONG: u32 = 96 * 1_700;

#[derive(Debug, Clone, Copy)]
enum Before {
    Nothing,
    Track,
    Exporting,
    Long,
    Muted,
    European,
    Playing,
    American,
    Damaged,
    Missing,
    Heavy,
}

type Case = (Before, &'static str, Value);

fn damaged_bank(mut archive: Vec<u8>) -> Vec<u8> {
    let bank = archive.windows(4).position(|bytes| bytes == b"SBNK");
    if let Some(at) = bank {
        archive[at..at + 4].copy_from_slice(b"none");
    }
    archive
}

fn missing_bank(mut archive: Vec<u8>) -> Vec<u8> {
    const INFO: usize = 0x40;
    const BANKS: usize = INFO + 16;
    let list = archive[BANKS..].first_chunk().copied();
    let first = INFO + list.map_or(0, u32::from_le_bytes) as usize + 4;
    archive[first..first + 4].fill(0);
    archive
}

fn heavy_waves(mut archive: Vec<u8>) -> Vec<u8> {
    const MORE: u32 = 759_296;
    let fat = archive.windows(4).position(|bytes| bytes == b"FAT ");
    let info = archive.windows(4).position(|bytes| bytes == b"SWAR");
    if let (Some(fat), Some(waves)) = (fat, info) {
        let last = fat + 12 + 16 * (usize::from(archive[fat + 8]) - 1);
        for size in [8, last + 4, waves + 8, waves + 20] {
            let known = archive[size..].first_chunk().copied();
            let grown = known.map_or(0, u32::from_le_bytes) + MORE;
            archive[size..size + 4].copy_from_slice(&grown.to_le_bytes());
        }
        archive.resize(archive.len() + MORE as usize, 0);
    }
    archive
}

fn set_up(desk: &mut Desk, before: Before) -> Result<(), String> {
    let rom = |desk: &mut Desk, region: u8, sounds: &[u8]| {
        drop(attached(desk, &cartridge(region, sounds)));
    };
    match before {
        Before::Nothing => {}
        Before::Track | Before::Exporting => {
            let note = json!({"at": 0, "key": 60, "velocity": 90, "length": 9});
            desk.song_with(&json!([note]))?;
        }
        Before::Muted => {
            let track = desk.song_with(&json!([]))?;
            desk.call("track.update", &json!({"track": track, "muted": true}))?;
        }
        Before::Long => {
            desk.call("track.add", &json!({"name": "", "program": 0}))?;
            desk.call("song.loop", &json!({"start": null, "steps": LONG}))?;
            for _ in 1..16 {
                desk.call("track.add", &json!({"name": "", "program": 0}))?;
            }
        }
        Before::Heavy => {
            rom(desk, b'P', &heavy_waves(sounds()));
            desk.call("song.open_game", &json!({"id": 0}))?;
        }
        _ => rom(desk, b'P', &sounds()),
    }
    match before {
        Before::Exporting => drop(desk.call("export.start", &wav("wav", 1))?),
        Before::Playing | Before::American | Before::Damaged | Before::Missing => {
            desk.call("song.open_game", &json!({"id": 0}))?;
            desk.call("transport.play", &json!({}))?;
        }
        _ => {}
    }
    match before {
        Before::American => rom(desk, b'E', &sounds()),
        Before::Damaged => rom(desk, b'P', &damaged_bank(sounds())),
        Before::Missing => rom(desk, b'P', &missing_bank(sounds())),
        _ => {}
    }
    Ok(())
}

fn wav(format: &str, loops: i64) -> Value {
    json!({"format": format, "sample_rate": 32_768, "loops": loops, "fade_seconds": 0})
}

fn console() -> Value {
    json!({"format": "nds"})
}

fn per_track() -> Value {
    json!({"format": "wav", "per_track": true})
}

fn saved(id: i64) -> Value {
    let bank = json!({"source": "rom", "region": "EUR", "id": id, "sequence": null});
    let player = json!({"volume": 127, "voice_priority": 64, "voices": 65_535});
    let song = json!({"format": "playdqmj1-song", "version": 2, "title": "", "bank": bank,
        "player": player, "tracks": []});
    json!({"file": song.to_string()})
}

fn older() -> Value {
    json!({"file": json!({"format": "playdqmj1-song", "version": 1}).to_string()})
}

fn of_songs() -> Vec<Case> {
    let bank = |id: i64| json!({"bank": {"source": "rom", "id": id}});
    let new = |id: i64| json!({"title": "", "bank": {"source": "rom", "id": id}});
    vec![
        (Before::Nothing, "rom.songs", json!({"kind": "all"})),
        (Before::Nothing, "rom.instruments", bank(0)),
        (Before::European, "rom.instruments", bank(9)),
        (Before::Damaged, "rom.instruments", bank(0)),
        (Before::Nothing, "song.new", new(0)),
        (Before::European, "song.new", new(9)),
        (Before::Damaged, "song.new", new(0)),
        (Before::Nothing, "song.open_game", json!({"id": 0})),
        (Before::European, "song.open_game", json!({"id": 9})),
        (Before::European, "song.open_game", json!({"id": 2})),
        (Before::Damaged, "song.open_game", json!({"id": 0})),
        (Before::Nothing, "song.open", saved(0)),
        (Before::European, "song.open", saved(9)),
        (Before::Nothing, "song.open", json!({"file": "{}"})),
        (Before::Nothing, "song.open", older()),
        (Before::Track, "song.rename", json!({"title": "\u{7}"})),
        (Before::Track, "song.loop", json!({"start": -1})),
    ]
}

fn of_tracks() -> Vec<Case> {
    let pan = |track: i64, at: i64| json!({"track": track, "at": at, "name": "pan", "value": 1});
    let waits = json!({"track": 1, "at": 0, "name": "notes_wait", "value": 1});
    let note = json!({"at": -1, "key": 60, "velocity": 90, "length": 9});
    let changed = |note: Value| json!({"track": 1, "notes": [note]});
    vec![
        (
            Before::Track,
            "track.add",
            json!({"name": "", "program": -1}),
        ),
        (
            Before::Track,
            "track.update",
            json!({"track": 1, "steps": -1}),
        ),
        (Before::Track, "track.update", json!({"track": 99})),
        (Before::Track, "track.remove", json!({"track": 99})),
        (Before::Track, "note.list", json!({"track": 1, "from": -1})),
        (Before::Track, "note.list", json!({"track": 99})),
        (Before::Track, "note.add", changed(note)),
        (Before::Track, "note.add", json!({"track": 99, "notes": []})),
        (Before::Track, "note.update", changed(json!({"id": 900}))),
        (
            Before::Track,
            "note.update",
            changed(json!({"id": 1, "at": -1})),
        ),
        (
            Before::Track,
            "note.update",
            json!({"track": 99, "notes": []}),
        ),
        (
            Before::Track,
            "note.remove",
            json!({"track": 1, "ids": [900]}),
        ),
        (
            Before::Track,
            "note.remove",
            json!({"track": 99, "ids": []}),
        ),
        (Before::Track, "setting.set", pan(1, -1)),
        (Before::Track, "setting.set", pan(99, 0)),
        (Before::Track, "setting.set", waits),
        (
            Before::Track,
            "setting.remove",
            json!({"track": 1, "ids": [900]}),
        ),
        (
            Before::Track,
            "setting.remove",
            json!({"track": 99, "ids": []}),
        ),
    ]
}

fn of_sounds() -> Vec<Case> {
    let key = |track: i64, key: i64| json!({"track": track, "key": key, "velocity": 90});
    let mut cases: Vec<Case> = vec![
        (Before::Track, "transport.play", json!({"from": -1})),
        (Before::Track, "transport.seek", json!({"at": -1})),
        (Before::Track, "transport.preview", key(1, 128)),
        (Before::Track, "transport.preview", key(99, 60)),
        (Before::Track, "transport.set", json!({"volume": 101})),
        (Before::Track, "export.start", wav("wav", 0)),
        (Before::Track, "export.start", wav("midi", 1)),
        (Before::Long, "export.start", per_track()),
        (Before::Muted, "export.start", per_track()),
        (Before::Muted, "export.estimate", per_track()),
        (Before::Track, "export.estimate", wav("wav", 0)),
        (Before::Track, "export.estimate", wav("midi", 1)),
        (Before::Nothing, "export.estimate", wav("wav", 1)),
        (Before::Long, "export.estimate", per_track()),
        (Before::Heavy, "export.start", console()),
        (Before::Heavy, "export.estimate", console()),
        (Before::Exporting, "export.start", wav("wav", 1)),
        (Before::Nothing, "export.start", wav("wav", 1)),
        (Before::Missing, "budget.get", json!({})),
    ];
    for (method, params) in [
        ("transport.play", json!({"from": 0})),
        ("transport.seek", json!({"at": 0})),
        ("transport.preview", key(FIRST_TRACK, 60)),
        ("export.start", wav("wav", 1)),
        ("export.estimate", console()),
        ("budget.get", json!({})),
    ] {
        cases.push((Before::American, method, params.clone()));
        cases.push((Before::Damaged, method, params));
    }
    cases
}

fn words(value: &Value) -> Vec<String> {
    let words = list(value).iter().filter_map(Value::as_str);
    let mut words: Vec<String> = words.map(str::to_owned).collect();
    words.sort_unstable();
    words
}

#[test]
fn each_method_is_refused_for_the_reasons_that_the_manual_gives_and_no_other() -> Result<(), String>
{
    let mut found: BTreeMap<&str, Vec<Value>> = BTreeMap::new();
    for (setup, method, mut params) in [of_songs(), of_tracks(), of_sounds()].concat() {
        let mut desk = Desk::new()?;
        set_up(&mut desk, setup)?;
        if params["track"] == FIRST_TRACK {
            params["track"] = desk.call("song.get", &json!({}))?["tracks"][0]["id"].take();
        }
        let reason = desk.reason(method, &params);
        assert!(reason.is_string(), "{method} {params}");
        found.entry(method).or_default().push(reason);
    }
    let manual = Desk::new()?.call("describe", &json!({}))?;
    for method in list(&manual) {
        let name = method["name"].as_str().unwrap_or_default();
        let mut provoked = words(&json!(found.remove(name).unwrap_or_default()));
        provoked.dedup();
        assert_eq!(provoked, words(&method["reasons"]), "{name}");
    }
    assert!(found.is_empty(), "{found:?}");
    Ok(())
}

#[test]
fn the_room_of_the_game_bounds_the_files_of_the_console_alone() -> Result<(), String> {
    let mut desk = Desk::new()?;
    set_up(&mut desk, Before::Heavy)?;
    let contract = desk.call("contract", &json!({}))?;
    let mut refused = 0;
    for entry in list(&contract["exports"]) {
        for method in ["export.estimate", "export.start"] {
            let format = json!({"format": entry["format"]});
            if entry["family"] != "console" {
                desk.call(method, &format)?;
                desk.call("export.cancel", &json!({}))?;
                continue;
            }
            let error = desk.ask(method, &format)["error"].take();
            assert_eq!(error["data"]["reason"], "no_room");
            let message = error["message"].as_str().unwrap_or_default();
            assert!(message.contains("759296"), "{message}");
            refused += 1;
        }
    }
    assert_eq!(refused, 2);
    let reasons = list(&contract["reasons"]);
    let told = reasons.iter().find(|its| its["reason"] == "no_room");
    let help = told.and_then(|its| its["help"].as_str());
    assert!(help.is_some_and(|help| help.contains("759296")));
    Ok(())
}

fn before(desk: &mut Desk, method: &str) -> Result<Value, String> {
    let setup = match method {
        "rom.songs" | "song.open_game" => Before::European,
        "transport.pause" | "transport.stop" | "transport.seek" => Before::Playing,
        "song.new" | "song.open" | "export.status" | "export.cancel" => Before::Exporting,
        _ => Before::Track,
    };
    set_up(desk, setup)?;
    if method == "song.open_game" {
        desk.call("song.open_game", &json!({"id": 0}))?;
        desk.call("export.start", &wav("wav", 1))?;
    }
    if matches!(method, "song.undo" | "song.redo") {
        desk.call("song.rename", &json!({"title": "b"}))?;
    }
    if method == "song.redo" {
        desk.call("song.undo", &json!({}))?;
    }
    if method == "setting.remove" {
        let setting = json!({"track": 1, "at": 0, "name": "pan", "value": 3});
        return Ok(desk.call("setting.set", &setting)?["id"].take());
    }
    if matches!(method, "note.update" | "note.remove") {
        return Ok(desk.call("note.list", &json!({"track": 1}))?[0]["id"].take());
    }
    Ok(Value::Null)
}

fn caused(desk: &mut Desk, method: &str, params: &Value) -> Result<Vec<String>, String> {
    desk.call(method, params)?;
    let mut events = desk.events();
    events.sort_unstable();
    events.dedup();
    Ok(events)
}

#[test]
fn each_method_causes_the_events_that_the_manual_gives_and_no_other() -> Result<(), String> {
    let manual = Desk::new()?.call("describe", &json!({}))?;
    for method in list(&manual) {
        let name = method["name"].as_str().unwrap_or_default();
        let mut desk = Desk::new()?;
        let id = before(&mut desk, name)?;
        let mut params = method["example"].clone();
        match name {
            "song.open_game" => params["id"] = json!(0),
            "note.remove" | "setting.remove" => params["ids"] = json!([id]),
            "note.update" => params["notes"][0]["id"] = id,
            _ => {}
        }
        desk.events();
        let events = caused(&mut desk, name, &params)?;
        assert_eq!(events, words(&method["events"]), "{name}");
    }
    Ok(())
}
