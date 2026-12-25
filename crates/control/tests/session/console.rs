use std::borrow::Cow;
use std::sync::Arc;

use playdqmj1_audio::driver::tables::LINEAR_DB;
use playdqmj1_audio::driver::{Driver, Setup};
use playdqmj1_audio::sounds::Sounds;
use playdqmj1_audio::{PreparedSequence, extract_sequence};
use playdqmj1_core::formats::audio::{Sdat, SeqInfo};
use playdqmj1_core::nds::Rom;
use serde_json::{Value, json};

use crate::cartridge::cartridge;
use crate::cartridges::sounds;
use crate::desk::{Desk, attached, with_the_rom};
use crate::manual::list;

fn told(err: impl std::fmt::Display) -> String {
    err.to_string()
}

fn exported(desk: &mut Desk, options: &Value) -> Result<Vec<u8>, String> {
    let estimate = desk.call("export.estimate", options)?;
    desk.call("export.start", options)?;
    let file = desk.finish_export();
    assert_eq!(estimate["bytes"], file.len());
    Ok(file)
}

fn sdat() -> Value {
    json!({"format": "nds"})
}

struct Files<'a> {
    info: SeqInfo,
    parts: Vec<&'a [u8]>,
}

fn files_of<'a>(sdat: &Sdat<'a>, id: usize) -> Result<Files<'a>, String> {
    let info = sdat.sequences()[id].ok_or("no sequence")?;
    let bank = sdat.banks()[usize::from(info.bank_id)].ok_or("no bank")?;
    let archives = bank.wave_archives.into_iter();
    let archives = archives.filter_map(|id| *sdat.wave_archives().get(usize::from(id))?);
    let ids = [bank.file_id]
        .into_iter()
        .chain(archives.map(|a| a.file_id));
    let parts = ids.map(|id| sdat.file_data(id));
    Ok(Files {
        info,
        parts: parts.collect::<Result<_, _>>().map_err(told)?,
    })
}

fn check_copy(origin: &Sdat<'_>, id: usize, copy: &Sdat<'_>) -> Result<(), String> {
    let (from, to) = (files_of(origin, id)?, files_of(copy, 0)?);
    assert!(from.parts.len() == 2 && from.parts == to.parts, "{id}");
    let expected = SeqInfo {
        file_id: 0,
        bank_id: 0,
        ..from.info
    };
    assert_eq!(to.info, expected, "{id}");
    let player = usize::from(from.info.player_id);
    let known = origin.players().map_err(told)?[player];
    assert!(known.is_some());
    assert_eq!(copy.players().map_err(told)?[player], known, "{id}");
    Ok(())
}

#[test]
fn a_song_of_the_game_keeps_its_bank_its_waves_and_its_records() -> Result<(), String> {
    let archive = sounds();
    let origin = Sdat::parse(&archive).map_err(told)?;
    let mut desk = Desk::new()?;
    attached(&mut desk, &cartridge(b'P', &archive));
    for id in [0, 1] {
        desk.call("song.open_game", &json!({"id": id}))?;
        let file = exported(&mut desk, &sdat())?;
        let copy = Sdat::parse(&file).map_err(told)?;
        check_copy(&origin, id, &copy)?;
        let saved = desk.call("song.save", &json!({}))?;
        desk.call("song.open", &saved)?;
        assert!(exported(&mut desk, &sdat())? == file, "{id}");
        let zip = exported(&mut desk, &json!({"format": "nds", "package": "zip"}))?;
        let status = desk.call("export.status", &json!({}))?;
        assert_eq!(status["name"], format!("Sequence {id}.zip"));
        assert_eq!(status["mime"], "application/zip");
        for part in files_of(&copy, 0)?.parts {
            assert!(zip.windows(part.len()).any(|bytes| bytes == part), "{id}");
        }
    }
    let bank = json!({"title": "New", "bank": {"source": "rom", "id": 0}});
    desk.call("song.new", &bank)?;
    let track = desk.call("track.add", &json!({"name": "", "program": 1}))?["id"].take();
    let note = json!({"at": 0, "key": 60, "velocity": 90, "length": 9});
    desk.call(
        "note.add",
        &json!({"track": track, "notes": vec![note; 13]}),
    )?;
    let file = exported(&mut desk, &sdat())?;
    check_copy(&origin, 0, &Sdat::parse(&file).map_err(told)?)?;
    let estimate = desk.call("export.estimate", &sdat())?;
    assert_eq!(estimate["losses"], json!([{"cause": "voice", "count": 1}]));
    assert_eq!(desk.call("budget.get", &json!({}))?["lost"], json!([]));
    Ok(())
}

fn without_players(mut archive: Vec<u8>) -> Vec<u8> {
    const PLAYERS: usize = 0x40 + 24;
    let list = archive[PLAYERS..].first_chunk().copied();
    let first = 0x40 + list.map_or(0, u32::from_le_bytes) as usize + 4;
    archive[first..first + 4].fill(0);
    archive
}

#[test]
fn a_song_needs_the_records_of_its_sequence() -> Result<(), String> {
    let mut desk = Desk::new()?;
    attached(&mut desk, &cartridge(b'P', &sounds()));
    desk.call("song.open_game", &json!({"id": 1}))?;
    let mut saved = desk.call("song.save", &json!({}))?;
    let file = saved["file"].as_str().unwrap_or_default();
    assert!(file.contains(r#""sequence":1"#), "{file}");
    saved["file"] = json!(file.replace(r#""sequence":1"#, r#""sequence":7"#));
    let error = desk.ask("song.open", &saved)["error"].take();
    assert_eq!(error["message"], "the game has no song 7 on the bank 0");
    desk.call("song.open_game", &json!({"id": 0}))?;
    attached(&mut desk, &cartridge(b'P', &without_players(sounds())));
    for method in ["export.estimate", "export.start"] {
        let error = desk.ask(method, &sdat())["error"].take();
        assert_eq!(
            error["message"],
            "the ROM cannot be read: it lacks a player"
        );
    }
    desk.call("export.estimate", &json!({"format": "wav"}))?;
    Ok(())
}

const LONGEST_COMPARED: u32 = 200_000;

fn writes(sequence: PreparedSequence, ticks: u32) -> Result<Vec<(u32, u16, u32)>, String> {
    let summary = sequence.summary();
    let (sequence, mut sounds, mut driver) = (Arc::new(sequence), Sounds::new(), Driver::new());
    let slot = sounds.insert(Arc::clone(&sequence)).ok_or("no room")?;
    let setup = Setup {
        slot,
        voices: summary.voices,
        priority: summary.voice_priority,
    };
    driver.prepare(0, setup, &sequence);
    driver.attenuate(0, LINEAR_DB[usize::from(summary.volume)]);
    driver.start(0);
    let mut found = Vec::new();
    for tick in 0..ticks {
        driver.tick(&sounds, &mut |write| {
            found.push((tick, write.offset, write.value));
        });
    }
    Ok(found)
}

fn read(archive: &[u8], sdat: &Sdat<'_>, id: usize) -> Result<PreparedSequence, String> {
    let bytes = |range| archive.get(range).map(Cow::Borrowed);
    extract_sequence(sdat.index(), id, bytes).map_err(told)
}

#[test]
#[ignore = "requires a EUR ROM in PLAYDQMJ1_ROM_EUR"]
fn each_music_exported_as_it_is_plays_as_the_game_plays_it() -> Result<(), String> {
    let (mut desk, bytes) = with_the_rom()?;
    let rom = Rom::parse(&bytes).map_err(told)?;
    let archive = rom.nitrofs().file_by_path(rom.profile().sdat_path);
    let archive = archive.ok_or("no archive")?.map_err(told)?;
    let origin = Sdat::parse(archive).map_err(told)?;
    let musics = desk.call("rom.songs", &json!({"kind": "music"}))?;
    assert_eq!(list(&musics).len(), 24);
    for music in list(&musics) {
        let id = music["id"].as_u64().unwrap_or_default() as usize;
        desk.call("song.open_game", &json!({"id": id}))?;
        let estimate = desk.call("export.estimate", &sdat())?;
        let two_turns = estimate["seconds"].as_f64().unwrap_or_default() * 2.0 * 192.0;
        let ticks = two_turns as u32 + 1;
        assert!(ticks < LONGEST_COMPARED, "{id}: {estimate}");
        let file = exported(&mut desk, &sdat())?;
        let copy = Sdat::parse(&file).map_err(told)?;
        check_copy(&origin, id, &copy)?;
        let name = &origin.sequence_symbols()[id];
        assert_eq!(&copy.sequence_symbols()[0], name);
        let expected = writes(read(archive, &origin, id)?, ticks)?;
        let found = writes(read(&file, &copy, 0)?, ticks)?;
        assert!(expected.len() > 1_000 && found == expected, "{id}");
    }
    Ok(())
}
