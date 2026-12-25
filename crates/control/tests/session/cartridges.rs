use std::ops::Range;

use playdqmj1_music_control::RomSource;
use serde_json::{Value, json};

use crate::cartridge::{Sequence, archive, cartridge, sign};
use crate::desk::{Desk, attached, voices};
use crate::manual::list;

const SQUARE: &[u8] = &[
    0xC7, 0, 0x81, 0, 60, 100, 0x81, 0x40, 0x80, 0x81, 0x40, 0xFF,
];
const WAVE: &[u8] = &[
    0xC7, 0, 0x81, 1, 64, 100, 0x81, 0x40, 0x80, 0x81, 0x40, 0xFF,
];
const UNREADABLE: &[u8] = &[0xB0, 0, 1, 0, 0xFF];

pub fn sounds() -> Vec<u8> {
    archive(&[
        Sequence {
            player: 0,
            bytecode: SQUARE,
        },
        Sequence {
            player: 4,
            bytecode: WAVE,
        },
        Sequence {
            player: 0,
            bytecode: UNREADABLE,
        },
    ])
}

fn playing(id: u32) -> Result<Desk, String> {
    let mut desk = Desk::new()?;
    attached(&mut desk, &cartridge(b'P', &sounds()));
    desk.call("song.open_game", &json!({"id": id}))?;
    desk.call("transport.play", &json!({}))?;
    desk.hear(0.3);
    assert_eq!(voices(&mut desk)?.len(), 1);
    Ok(desk)
}

#[test]
fn a_cartridge_lists_its_songs_and_counts_those_it_cannot_read() -> Result<(), String> {
    let mut desk = Desk::new()?;
    for (code, region) in [(b'P', "EUR"), (b'E', "USA"), (b'J', "JPN")] {
        let status = attached(&mut desk, &cartridge(code, &sounds()))["result"].take();
        let game = format!("AJR{}", char::from(code));
        let expected = json!({"loaded": true, "region": region, "game_code": game,
            "songs": 2, "unreadable_songs": 1});
        assert_eq!(status, expected);
    }
    for (kind, ids) in [("music", vec![0]), ("effect", vec![1]), ("all", vec![0, 1])] {
        let songs = desk.call("rom.songs", &json!({"kind": kind}))?;
        let found = list(&songs).iter().map(|song| song["id"].as_i64());
        assert_eq!(found.collect::<Option<Vec<_>>>(), Some(ids), "{kind}");
    }
    let bank = json!({"bank": {"source": "rom", "id": 0}});
    let instruments = desk.call("rom.instruments", &bank)?;
    let kinds: Vec<&Value> = list(&instruments).iter().map(|its| &its["kind"]).collect();
    assert_eq!(kinds, ["square", "wave"]);
    for (id, reason) in [
        (2, "unsupported"),
        (3, "unknown_song"),
        (65_535, "unknown_song"),
    ] {
        assert_eq!(desk.reason("song.open_game", &json!({"id": id})), reason);
    }
    let absent = json!({"bank": {"source": "rom", "id": 1}});
    assert_eq!(desk.reason("rom.instruments", &absent), "out_of_range");
    Ok(())
}

#[test]
fn a_refused_cartridge_leaves_the_one_before_and_its_voices() -> Result<(), String> {
    for id in [0, 1] {
        let mut desk = playing(id)?;
        let before = voices(&mut desk)?;
        assert!(before[0]["track"].is_i64() && before[0]["key"].is_i64());
        let refused = attached(&mut desk, &vec![0; 4_096]);
        assert_eq!(refused["error"]["data"]["reason"], "invalid_file");
        assert_eq!(desk.call("rom.status", &json!({}))?["songs"], 2);
        attached(&mut desk, &cartridge(b'P', &sounds()));
        assert_eq!(voices(&mut desk)?, before);
        let missing = json!({"title": "", "bank": {"source": "rom", "id": 9}});
        assert_eq!(desk.reason("song.new", &missing), "out_of_range");
        assert_eq!(voices(&mut desk)?, before);
        let file = desk.call("song.save", &json!({}))?;
        desk.call("song.open", &file)?;
        for voice in voices(&mut desk)? {
            assert_eq!(
                (&voice["track"], &voice["key"]),
                (&Value::Null, &Value::Null)
            );
        }
    }
    Ok(())
}

#[test]
fn a_change_that_a_new_cartridge_cannot_play_says_why() -> Result<(), String> {
    let mut desk = playing(0)?;
    desk.call("budget.get", &json!({}))?;
    attached(&mut desk, &cartridge(b'E', &sounds()));
    assert_eq!(desk.reason("budget.get", &json!({})), "no_rom");
    desk.hear(0.1);
    assert_eq!(voices(&mut desk)?.len(), 1);
    desk.events();
    desk.call("song.rename", &json!({"title": "b"}))?;
    let stopped = core::iter::from_fn(|| desk.session.take_event()).last();
    let stopped: Value = serde_json::from_str(&stopped.unwrap_or_default()).unwrap_or_default();
    let expected = json!({"state": "stopped", "reason": "no_rom",
        "message": "the song needs the EUR ROM"});
    assert_eq!(stopped["params"], expected);
    assert_eq!(desk.reason("transport.play", &json!({})), "no_rom");
    assert_eq!(desk.reason("budget.get", &json!({})), "no_rom");
    let file = desk.call("song.save", &json!({}))?;
    assert_eq!(desk.reason("song.open", &file), "no_rom");
    Ok(())
}

struct Clamped(Vec<u8>);

impl RomSource for Clamped {
    fn len(&self) -> usize {
        self.0.len()
    }

    fn bytes(&self, range: Range<usize>) -> Vec<u8> {
        let end = range.end.min(self.0.len());
        self.0[range.start.min(end)..end].to_vec()
    }
}

#[test]
fn a_cartridge_that_ends_too_early_is_refused_where_it_ends() -> Result<(), String> {
    let whole = cartridge(b'P', &sounds());
    let mut session = Desk::new()?.session;
    let mut message = |rom: Vec<u8>| {
        let answer = session.attach_rom(&Clamped(rom));
        let answer: Value = serde_json::from_str(&answer).unwrap_or_default();
        answer["error"]["message"].as_str().map(str::to_owned)
    };
    assert_eq!(message(whole.clone()), None);
    for (at, value) in [
        (0x44, 0x4000_0000u32),
        (0x4C, 0x4000_0000),
        (0x40, 0xFFFF_FFF0),
    ] {
        let mut rom = whole.clone();
        rom[at..at + 4].copy_from_slice(&value.to_le_bytes());
        sign(&mut rom);
        let early = "the ROM cannot be read: it ends too early";
        assert_eq!(message(rom).as_deref(), Some(early), "{at:x}");
    }
    Ok(())
}

fn word(bytes: &[u8], at: usize) -> usize {
    let word = bytes[at..].first_chunk();
    word.map_or(0, |word| u32::from_le_bytes(*word) as usize)
}

#[test]
fn a_cartridge_cut_anywhere_is_refused() -> Result<(), String> {
    const HEADER_LEN: usize = 0x40;
    let (sounds, mut session) = (sounds(), Desk::new()?.session);
    let whole = cartridge(b'P', &sounds);
    let mut cause = |rom: Vec<u8>| {
        let answer = session.attach_rom(&Clamped(rom));
        let answer: Value = serde_json::from_str(&answer).unwrap_or_default();
        let message = answer["error"]["message"].as_str()?;
        message
            .strip_prefix("the ROM cannot be read: ")
            .map(str::to_owned)
    };
    assert_eq!(cause(whole.clone()), None);
    for len in 0..whole.len() {
        assert!(cause(whole[..len].to_vec()).is_some(), "{len} bytes");
    }
    let tables = HEADER_LEN..word(&sounds, 0x20) + word(&sounds, 0x24);
    for len in 0..sounds.len() {
        let followed = [&cartridge(b'P', &sounds[..len])[..], &sounds[len..]].concat();
        let found = cause(followed);
        assert!(found.is_some(), "a sound archive of {len} bytes");
        if tables.contains(&len) {
            let early = "its sound archive ends too early";
            assert_eq!(found.as_deref(), Some(early), "{len}");
        }
    }
    Ok(())
}

#[test]
fn a_cartridge_whose_sound_files_overlap_is_refused() -> Result<(), String> {
    let mut sounds = sounds();
    let table = word(&sounds, 0x20) + 12;
    for entry in 0..5 {
        let at = table + entry * 16;
        let size = (sounds.len() - word(&sounds, at)) as u32;
        sounds[at + 4..at + 8].copy_from_slice(&size.to_le_bytes());
    }
    let refused = attached(&mut Desk::new()?, &cartridge(b'P', &sounds));
    let message = refused["error"]["message"].as_str().unwrap_or_default();
    assert!(message.ends_with("its sound files overlap"), "{refused}");
    Ok(())
}
