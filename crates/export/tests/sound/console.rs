use playdqmj1_core::formats::audio::sbnk::Sbnk;
use playdqmj1_core::formats::audio::sseq::Sseq;
use playdqmj1_core::formats::audio::swar::Swar;
use playdqmj1_core::formats::audio::{PlayerInfo, Sdat, SeqInfo};
use playdqmj1_music_export::{
    Cause, ConsoleFile, ConsoleSounds, ExportError, FileExport, Loss, Package,
};
use playdqmj1_song::song::{Bank, Kind};
use playdqmj1_song::{Instruments, Name, OwnPrograms, Player, Song, Value, compile, open};

use crate::files::{song_of, written};
use crate::tracks::{entries, song_with};

fn told(err: impl std::fmt::Display) -> String {
    err.to_string()
}

fn made(song: &Song, package: Package) -> Result<ConsoleFile, ExportError> {
    let sounds = ConsoleSounds::generators(song.player)?;
    sounds.write(song, &Instruments::console(), package)
}

#[test]
fn the_generators_are_the_bank_of_a_creation_on_the_player_of_the_music() -> Result<(), String> {
    let mut song = song_with(&["Lead", "Bass"], true);
    song.player.volume = 90;
    let file = made(&song, Package::Sdat).map_err(told)?;
    let sdat = Sdat::parse(&file.bytes).map_err(told)?;
    let info = SeqInfo {
        file_id: 0,
        bank_id: 0,
        volume: 90,
        channel_priority: 64,
        player_priority: 0,
        player_id: 0,
    };
    assert_eq!(sdat.sequences(), [Some(info)]);
    let player = PlayerInfo {
        sequences: 1,
        voices: 0x0FFF,
        heap: 0,
    };
    assert_eq!(sdat.players().map_err(told)?, [Some(player)]);
    let bank = Sbnk::parse(sdat.file_data(1).map_err(told)?).map_err(told)?;
    let console = Instruments::console();
    assert_eq!(bank.instruments().len(), console.list().count());
    for (program, record) in (0..).zip(bank.instruments()) {
        let instrument = record.ok_or("an absent instrument")?.instrument();
        let instrument = instrument.map_err(told)?;
        for key in [0, 60, 127] {
            assert_eq!(
                instrument.resolve(key).copied(),
                console.resolve(program, key)
            );
        }
    }
    let waves = Swar::parse(sdat.file_data(2).map_err(told)?).map_err(told)?;
    assert_eq!(waves.waves(), []);
    let sequence = sdat.file_data(0).map_err(told)?;
    assert_eq!(sequence.len() % 4, 0);
    let bytecode = Sseq::parse(sequence).map_err(told)?.bytecode();
    let own = compile(&song, 0, &mut OwnPrograms).map_err(told)?;
    let (kept, padding) = bytecode.split_at(own.len());
    assert_eq!(kept, own);
    assert!(padding.len() < 4 && padding.iter().all(|byte| *byte == 0));
    let mut again = Song::new(String::new(), Bank::Console, Player::default());
    open(&mut again, bytecode).map_err(told)?;
    assert_eq!(again.repeated(), song.repeated());
    Ok(())
}

#[test]
fn a_name_is_the_one_of_the_game_then_the_title_then_a_fixed_one() -> Result<(), String> {
    for (game, title, inside, outside) in [
        (Some("BGM_020"), "Mine", "BGM_020", "BGM_020"),
        (None, "Été: à la mer", "t : la mer", "Été à la mer"),
        (None, "音楽", "SONG", "音楽"),
        (Some("音"), "a\u{7f}b", "a b", "音"),
        (None, "", "SONG", "song"),
    ] {
        let mut song = song_with(&["Lead"], false);
        title.clone_into(&mut song.title);
        let mut sounds = ConsoleSounds::generators(song.player).map_err(told)?;
        sounds.name = game;
        let write = |package| sounds.write(&song, &Instruments::console(), package);
        let archive = write(Package::Sdat).map_err(told)?.bytes;
        let sdat = Sdat::parse(&archive).map_err(told)?;
        assert_eq!(sdat.sequence_symbols(), [Some(inside.to_owned())]);
        let files = entries(&write(Package::Zip).map_err(told)?.bytes)?;
        let expected = ["sseq", "sbnk", "swar"].map(|kind| format!("{outside}.{kind}"));
        let names: Vec<&String> = files.iter().map(|(name, _)| name).collect();
        assert_eq!(names, expected.iter().collect::<Vec<_>>());
        for (id, (name, bytes)) in (0..).zip(&files) {
            assert_eq!(sdat.file_data(id).map_err(told)?, bytes, "{name}");
        }
    }
    Ok(())
}

#[test]
fn each_wave_archive_keeps_its_place() -> Result<(), String> {
    let song = song_with(&["Lead"], false);
    let mut sounds = ConsoleSounds::generators(song.player).map_err(told)?;
    let empty = sounds.wave_archives[0].take();
    sounds.wave_archives[1].clone_from(&empty);
    sounds.wave_archives[3] = empty;
    let write = |package| sounds.write(&song, &Instruments::console(), package);
    let archive = write(Package::Sdat).map_err(told)?.bytes;
    let sdat = Sdat::parse(&archive).map_err(told)?;
    let places = sdat.banks()[0].map(|bank| bank.wave_archives);
    assert_eq!(places, Some([0xFFFF, 0, 0xFFFF, 1]));
    let files = entries(&write(Package::Zip).map_err(told)?.bytes)?;
    let names: Vec<&str> = files.iter().map(|(name, _)| name.as_str()).collect();
    let expected = [
        "Tracks.sseq",
        "Tracks.sbnk",
        "Tracks 2.swar",
        "Tracks 4.swar",
    ];
    assert_eq!(names, expected);
    Ok(())
}

#[test]
fn a_whole_file_is_one_piece_and_its_size_is_known() -> Result<(), String> {
    let song = song_with(&["Lead"], true);
    for package in [Package::Sdat, Package::Zip] {
        let file = made(&song, package).map_err(told)?;
        assert_eq!(file.estimate.bytes, file.bytes.len() as u64);
        assert!(file.estimate.exact && !file.estimate.truncated);
        assert!((file.estimate.seconds - 1.0).abs() < 0.02);
        let export = FileExport::whole(file.bytes.clone());
        assert!(!export.is_done() && export.bytes() == 0 && export.progress() == 0.0);
        assert!(written(export)? == file.bytes);
    }
    let mut long = song;
    long.tracks[0].head.steps = 57_700;
    let file = made(&long, Package::Sdat).map_err(told)?;
    assert!(file.estimate.truncated && file.estimate.seconds > 600.0);
    Ok(())
}

#[test]
fn a_loss_is_counted_by_its_cause_with_the_voices_of_a_music() {
    let names = ["a", "b", "c", "d", "e", "f", "noise"];
    let mut song = song_with(&names, false);
    for (index, track) in song.tracks.iter_mut().enumerate() {
        let id = 1_000 + index as u32;
        let program = if index == 6 { 8 } else { 1 };
        let program = Kind::Setting {
            name: Name::Program,
            value: Value::Fixed(program),
        };
        track.events.insert(
            0,
            playdqmj1_song::Event {
                id,
                at: 0,
                kind: program,
            },
        );
    }
    let losses = |song: &Song| made(song, Package::Sdat).map(|file| file.estimate.losses);
    let loss = |cause, count| Loss { cause, count };
    let expected = vec![loss(Cause::Noise, 1), loss(Cause::Square, 2)];
    assert_eq!(losses(&song), Ok(expected));
    song.tracks[6].head.muted = true;
    assert_eq!(losses(&song), Ok(vec![loss(Cause::Square, 2)]));
    song.tracks.truncate(4);
    assert_eq!(losses(&song), Ok(Vec::new()));
}

#[test]
fn a_song_that_the_console_cannot_play_is_refused() -> Result<(), String> {
    let refused = |song: &Song| made(song, Package::Sdat).err();
    let empty = Song::new(String::new(), Bank::Console, Player::default());
    assert_eq!(refused(&empty), Some(ExportError::Empty));
    let turn = [0xC0, 1].repeat(6_000);
    let halted = song_of(&[&turn[..], &[0x80, 48, 0xFF]].concat())?;
    assert_eq!(refused(&halted), Some(ExportError::Halted));
    let played = song_of(&[&turn[..2_000], &[0x80, 48, 0xFF]].concat())?;
    assert_eq!(refused(&played), None);
    let mut crowded = song_with(&["a"], false);
    crowded.tracks = vec![crowded.tracks[0].clone(); 17];
    let message = refused(&crowded).map(|err| err.to_string());
    let expected = "a song has at most 16 tracks";
    assert_eq!(message.as_deref(), Some(expected));
    Ok(())
}

#[test]
fn each_file_takes_whole_blocks_of_the_memory_of_a_music() -> Result<(), String> {
    const LARGEST: usize = 759_296;
    let song = song_with(&["a"], false);
    let mut sounds = ConsoleSounds::generators(song.player).map_err(told)?;
    let archive = sounds.write(&song, &Instruments::console(), Package::Sdat);
    let archive = archive.map_err(told)?.bytes;
    let sdat = Sdat::parse(&archive).map_err(told)?;
    let sequence = sdat.file_data(0).map_err(told)?.len();
    let bank = sdat.file_data(1).map_err(told)?.len();
    assert!(!sequence.is_multiple_of(32) && !bank.is_multiple_of(32));
    let others = sequence.next_multiple_of(32) + bank.next_multiple_of(32);
    let empty = sounds.wave_archives[0].take().ok_or("no archive")?;
    assert_eq!(empty.len(), 60);
    let mut write = |first: usize, second: usize| {
        for (place, size) in [first, second].into_iter().enumerate() {
            let mut waves = empty.to_vec();
            waves.resize(size, 0);
            sounds.wave_archives[place] = Some(waves.into());
        }
        let file = sounds.write(&song, &Instruments::console(), Package::Sdat);
        file.map(|_| ())
    };
    let room = LARGEST - others - 64;
    let over = Err(ExportError::NoRoom(LARGEST + 32));
    assert_eq!(write(room, 60), Ok(()));
    assert_eq!(write(room - 31, 64), Ok(()));
    assert_eq!(write(room + 1, 60), over);
    assert_eq!(write(room, 65), over);
    Ok(())
}

#[test]
fn a_creation_keeps_its_priority_and_a_player_without_a_mask_has_every_voice() -> Result<(), String>
{
    let mut song = song_with(&["a", "b", "c", "d", "e", "f"], false);
    song.player.voice_priority = 33;
    let file = made(&song, Package::Sdat).map_err(told)?;
    let sdat = Sdat::parse(&file.bytes).map_err(told)?;
    let priorities: Vec<_> = sdat
        .sequences()
        .iter()
        .flatten()
        .map(|info| info.channel_priority)
        .collect();
    assert_eq!(priorities, [33]);
    let lost = |file: &ConsoleFile| {
        file.estimate
            .losses
            .iter()
            .map(|its| its.count)
            .sum::<usize>()
    };
    assert_eq!(lost(&file), 2);
    let mut sounds = ConsoleSounds::generators(song.player).map_err(told)?;
    sounds.player.voices = 0;
    let file = sounds.write(&song, &Instruments::console(), Package::Sdat);
    assert_eq!(lost(&file.map_err(told)?), 0);
    Ok(())
}
