use playdqmj1_core::formats::audio::{Sdat, SdatIndex};
use playdqmj1_core::nds::{Rom, nds_crc16};
use serde_json::{Value, json};

use crate::desk::{Desk, with_the_rom};
use crate::manual::list;

const FAT_AT: usize = 0x20;
const FAT_HEAD: usize = 12;
const FAT_ENTRY: usize = 16;

fn archive(bytes: &[u8]) -> Result<(usize, SdatIndex), String> {
    let rom = Rom::parse(bytes).map_err(|err| err.to_string())?;
    let archive = rom.nitrofs().file_by_path(rom.profile().sdat_path);
    let archive = archive.ok_or("no sound archive")?;
    let archive = archive.map_err(|err| err.to_string())?;
    let start = archive.as_ptr() as usize - bytes.as_ptr() as usize;
    let index = Sdat::parse(archive).map_err(|err| err.to_string())?;
    Ok((start, index.into_index()))
}

fn attached(desk: &mut Desk, bytes: &Vec<u8>) -> Value {
    serde_json::from_str(&desk.session.attach_rom(bytes)).unwrap_or_default()
}

fn american(bytes: &[u8]) -> Vec<u8> {
    let mut bytes = bytes.to_vec();
    bytes[0x0F] = b'E';
    let crc = nds_crc16(&bytes[..0x15E]);
    bytes[0x15E..0x160].copy_from_slice(&crc.to_le_bytes());
    bytes
}

fn voices(desk: &mut Desk) -> Result<Vec<Value>, String> {
    let status = desk.call("transport.status", &json!({}))?;
    Ok(list(&status["voices"]).to_vec())
}

fn playing() -> Result<(Desk, Vec<u8>), String> {
    let (mut desk, bytes) = with_the_rom()?;
    let songs = desk.call("rom.songs", &json!({"kind": "music"}))?;
    desk.call("song.open_game", &json!({"id": songs[3]["id"]}))?;
    desk.call("transport.play", &json!({}))?;
    desk.hear(2.0);
    assert!(voices(&mut desk)?.len() > 1);
    Ok((desk, bytes))
}

#[test]
#[ignore = "requires a EUR ROM in PLAYDQMJ1_ROM_EUR"]
fn a_refused_file_leaves_the_rom_and_the_voices_that_sound() -> Result<(), String> {
    let (mut desk, bytes) = playing()?;
    let before = voices(&mut desk)?;
    let refused = attached(&mut desk, &vec![0; 4_096]);
    assert_eq!(refused["error"]["data"]["reason"], "invalid_file");
    assert_eq!(desk.call("rom.status", &json!({}))?["songs"], 180);
    attached(&mut desk, &bytes);
    assert_eq!(voices(&mut desk)?, before);
    Ok(())
}

#[test]
#[ignore = "requires a EUR ROM in PLAYDQMJ1_ROM_EUR"]
fn a_change_that_the_new_rom_cannot_play_stops_the_song_and_says_why() -> Result<(), String> {
    let (mut desk, bytes) = playing()?;
    let status = attached(&mut desk, &american(&bytes));
    assert_eq!(status["result"]["region"], "USA");
    desk.hear(0.1);
    assert!(voices(&mut desk)?.len() > 1);
    desk.events();
    desk.call("song.rename", &json!({"title": "b"}))?;
    let events = core::iter::from_fn(|| desk.session.take_event());
    let events: Vec<Value> = events
        .filter_map(|event| serde_json::from_str(&event).ok())
        .collect();
    let [changed, stopped] = events.as_slice() else {
        return Err(format!("{events:?}"));
    };
    assert_eq!(changed["method"], "song.changed");
    assert_eq!(stopped["method"], "transport.changed");
    let expected = json!({"state": "stopped", "reason": "no_rom",
        "message": "the song needs the EUR ROM"});
    assert_eq!(stopped["params"], expected);
    desk.hear(0.1);
    assert_eq!(voices(&mut desk)?, Vec::<Value>::new());
    for method in ["transport.play", "budget.get"] {
        assert_eq!(desk.reason(method, &json!({})), "no_rom", "{method}");
    }
    let file = desk.call("song.save", &json!({}))?;
    assert_eq!(desk.reason("song.open", &file), "no_rom");
    attached(&mut desk, &bytes);
    desk.call("transport.play", &json!({}))?;
    Ok(())
}

#[test]
#[ignore = "requires a EUR ROM in PLAYDQMJ1_ROM_EUR"]
fn a_song_that_goes_leaves_no_name_to_the_voices_that_fade() -> Result<(), String> {
    let (mut desk, _) = playing()?;
    let file = desk.call("song.save", &json!({}))?;
    desk.call("song.open", &file)?;
    for voice in voices(&mut desk)? {
        assert_eq!(
            (&voice["track"], &voice["key"]),
            (&Value::Null, &Value::Null)
        );
    }
    Ok(())
}

#[test]
#[ignore = "requires a EUR ROM in PLAYDQMJ1_ROM_EUR"]
fn effects_and_music_are_listed_apart() -> Result<(), String> {
    let (mut desk, _) = with_the_rom()?;
    for (kind, count) in [("music", 24), ("effect", 156)] {
        let songs = desk.call("rom.songs", &json!({"kind": kind}))?;
        assert_eq!(list(&songs).len(), count);
        assert!(list(&songs).iter().all(|song| song["kind"] == kind));
    }
    Ok(())
}

#[test]
#[ignore = "requires a EUR ROM in PLAYDQMJ1_ROM_EUR"]
fn a_song_that_cannot_be_read_is_counted_and_files_that_overlap_are_refused() -> Result<(), String>
{
    let (mut desk, bytes) = with_the_rom()?;
    let (start, index) = archive(&bytes)?;
    let first = index.sequences().iter().flatten().next();
    let file = first.ok_or("no sequence")?.file_id;
    let place = index.file_range(file).map_err(|err| err.to_string())?;
    let mut broken = bytes.clone();
    broken[start + place.start..][..4].copy_from_slice(b"none");
    let status = &attached(&mut desk, &broken)["result"];
    let songs = status["songs"].as_u64().unwrap_or_default();
    let unreadable = status["unreadable_songs"].as_u64().unwrap_or_default();
    assert!(unreadable > 0 && songs + unreadable == 180, "{status}");
    let mut overlapping = bytes;
    let word = |bytes: &[u8], at: usize| {
        let word = bytes[at..]
            .first_chunk()
            .map(|word| u32::from_le_bytes(*word));
        word.unwrap_or_default() as usize
    };
    let table = start + word(&overlapping, start + FAT_AT) + FAT_HEAD;
    for entry in 0..index.fat().len() {
        let at = table + entry * FAT_ENTRY;
        let size = index.total_len() - word(&overlapping, at);
        overlapping[at + 4..at + 8].copy_from_slice(&(size as u32).to_le_bytes());
    }
    let refused = attached(&mut desk, &overlapping);
    let message = refused["error"]["message"].as_str().unwrap_or_default();
    assert!(message.ends_with("its sound files overlap"), "{message}");
    Ok(())
}
