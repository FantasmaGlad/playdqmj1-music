use std::process::Command;

use crate::files::{self, File, options, written};
use playdqmj1_audio::AudioQuality;
use playdqmj1_music_export::{ExportError, FileExport, SoundOptions, estimate, file_name};
use playdqmj1_song::song::{Bank, Head, Kind, Note};
use playdqmj1_song::{Event, Instruments, Player, Song, Track};

const CONSOLE_STEP: i32 = 1 << (16 - 10);
const ROUNDED_FILES: i32 = 3 + 1;

pub fn song_with(names: &[&str], loops: bool) -> Song {
    let mut song = Song::new(String::from("Tracks"), Bank::Console, Player::default());
    for (index, name) in names.iter().enumerate() {
        let id = song.take_id();
        let mut event = |at, kind| Event {
            id: song.take_id(),
            at,
            kind,
        };
        let note = Note {
            key: 48 + 5 * index as u8,
            velocity: 90,
            length: 30 + 10 * index as u32,
        };
        let mut events = vec![event(0, Kind::Loop), event(12, Kind::Note(note))];
        events.retain(|event| loops || event.kind != Kind::Loop);
        song.tracks.push(Track {
            id,
            head: Head {
                name: (*name).to_owned(),
                muted: false,
                solo: false,
                steps: 96,
            },
            events,
        });
    }
    song
}

fn per_track() -> SoundOptions {
    SoundOptions {
        per_track: true,
        ..options(32_768, 2, 0.5)
    }
}

fn finished(song: &Song, options: &SoundOptions) -> Result<Vec<u8>, String> {
    let export = FileExport::new(song, &Instruments::console(), options, "wav");
    written(export.map_err(|err| err.to_string())?)
}

fn crc(bytes: &[u8]) -> u32 {
    let turn = |crc: u32, _| (crc >> 1) ^ (0xEDB8_8320 * (crc & 1));
    !bytes.iter().fold(u32::MAX, |crc, byte| {
        (0..8).fold(crc ^ u32::from(*byte), turn)
    })
}

fn word(bytes: &[u8], at: usize, len: usize) -> usize {
    let word = bytes[at..at + len].iter().rev();
    word.fold(0, |word, byte| word << 8 | usize::from(*byte))
}

pub fn entries(zip: &[u8]) -> Result<Vec<(String, Vec<u8>)>, String> {
    let end = zip.len() - 22;
    assert_eq!(&zip[end..end + 4], b"PK\x05\x06");
    let (count, len) = (word(zip, end + 10, 2), word(zip, end + 12, 4));
    let mut at = word(zip, end + 16, 4);
    assert_eq!(at + len, end);
    let (mut found, mut next) = (Vec::new(), 0);
    for _ in 0..count {
        assert_eq!(&zip[at..at + 4], b"PK\x01\x02");
        let name_len = word(zip, at + 28, 2);
        let local = word(zip, at + 42, 4);
        assert_eq!((local, &zip[local..local + 4]), (next, &b"PK\x03\x04"[..]));
        assert_eq!(zip[at + 6..at + 32], zip[local + 4..local + 30]);
        assert_eq!(word(zip, at + 8, 2) & 0x800, 0x800);
        let name = &zip[at + 46..][..name_len];
        assert_eq!(&zip[local + 30..][..name_len], name);
        let size = word(zip, at + 20, 4);
        assert_eq!(size, word(zip, at + 24, 4));
        let bytes = &zip[local + 30 + name_len..][..size];
        assert_eq!(crc(bytes) as usize, word(zip, at + 16, 4));
        let name = String::from_utf8(name.to_vec()).map_err(|err| err.to_string())?;
        found.push((name, bytes.to_vec()));
        next = local + 30 + name_len + size;
        at += 46 + name_len;
    }
    assert_eq!(at, end);
    Ok(found)
}

#[test]
fn the_tracks_last_as_long_as_the_song_and_add_up_to_it() -> Result<(), String> {
    for loops in [false, true] {
        for (quality, rounding) in [
            (AudioQuality::Classic, 3 * CONSOLE_STEP),
            (AudioQuality::Ultra, ROUNDED_FILES / 2),
        ] {
            let song = song_with(&["Low", "Middle", "High"], loops);
            let mut options = per_track();
            options.quality = quality;
            let stems = entries(&finished(&song, &options)?)?;
            options.per_track = false;
            let mix = files::read(&finished(&song, &options)?)?;
            let names: Vec<&str> = stems.iter().map(|(name, _)| name.as_str()).collect();
            assert_eq!(names, ["01 Low.wav", "02 Middle.wav", "03 High.wav"]);
            let mut sum = vec![0; mix.sound.len()];
            for (name, bytes) in &stems {
                let File { frames, sound, .. } = files::read(bytes)?;
                assert_eq!(frames, mix.frames, "{name} {loops}");
                assert!(sound.iter().any(|sample| sample.abs() > 1_000), "{name}");
                for (sum, sample) in sum.iter_mut().zip(sound) {
                    *sum += sample;
                }
            }
            let mut pairs = sum.iter().zip(&mix.sound);
            let far = pairs.find(|(sum, mix)| (*sum - *mix).abs() > rounding);
            assert_eq!(far, None, "{loops} {quality:?}");
        }
    }
    Ok(())
}

#[test]
fn only_the_tracks_that_are_heard_have_a_file_under_their_own_number() -> Result<(), String> {
    let mut song = song_with(&["a", "b", "c"], true);
    let named = |song: &Song| {
        let entries = entries(&finished(song, &per_track())?)?;
        let names = entries.into_iter().map(|(name, _)| name);
        Ok::<_, String>(names.collect::<Vec<_>>())
    };
    song.tracks[0].head.muted = true;
    assert_eq!(named(&song)?, ["02 b.wav", "03 c.wav"]);
    song.tracks[2].head.solo = true;
    assert_eq!(named(&song)?, ["03 c.wav"]);
    song.tracks[2].head.solo = false;
    song.tracks[1].head.muted = true;
    song.tracks[2].head.muted = true;
    let refused = estimate(&song, &per_track(), "wav");
    assert_eq!(refused, Err(ExportError::Silent));
    Ok(())
}

#[test]
fn a_track_alone_leaves_out_the_other_ones_that_are_solo() -> Result<(), String> {
    let stems = |solo: bool| {
        let mut song = song_with(&["a", "b"], true);
        for track in &mut song.tracks {
            track.head.solo = solo;
        }
        entries(&finished(&song, &per_track())?)
    };
    let (alone, both) = (stems(false)?, stems(true)?);
    assert_ne!(alone[0].1, alone[1].1);
    assert_eq!(alone, both);
    Ok(())
}

#[test]
fn each_track_sounds_with_the_instruments_that_are_given() -> Result<(), String> {
    let none = Instruments::default();
    for loops in [false, true] {
        let song = song_with(&["a", "b", "c"], loops);
        let export = FileExport::new(&song, &none, &per_track(), "wav");
        let zip = written(export.map_err(|err| err.to_string())?)?;
        for (name, bytes) in entries(&zip)? {
            let File { sound, .. } = files::read(&bytes)?;
            assert_eq!(sound, vec![0; sound.len().max(1)], "{name} {loops}");
        }
    }
    Ok(())
}

#[test]
fn a_file_is_refused_from_4_gib_and_not_before() -> Result<(), String> {
    const TRACKS: usize = 13;
    const FRAME: u64 = 4 * TRACKS as u64;
    const LARGEST: u64 = (4 << 30) - 1;
    let song = song_with(&[""; TRACKS], true);
    let told = |fade_seconds: f64| {
        let options = SoundOptions {
            per_track: true,
            ..options(48_000, 1_700, fade_seconds)
        };
        estimate(&song, &options, "wav").map(|told| told.bytes)
    };
    let without_fade = told(0.0).map_err(|err| err.to_string())?;
    let mut fade = (LARGEST - without_fade) / FRAME - 3;
    let mut last = 0;
    let refused = loop {
        match told(fade as f64 / 48_000.0) {
            Ok(bytes) => last = bytes,
            Err(err) => break err,
        }
        fade += 1;
    };
    assert!(last <= LARGEST && last + FRAME > LARGEST, "{last}");
    assert_eq!(refused, ExportError::TooLarge(last + FRAME));
    Ok(())
}

#[test]
fn a_muted_track_keeps_its_length_in_the_file() -> Result<(), String> {
    let mut song = song_with(&["heard", "muted"], false);
    let seconds = |song: &Song| {
        let told = estimate(song, &options(32_768, 1, 0.0), "wav");
        told.map(|told| told.seconds).map_err(|err| err.to_string())
    };
    let before = seconds(&song)?;
    song.tracks[1].head.steps += 96 * 5;
    song.tracks[1].head.muted = true;
    assert!((seconds(&song)? - before - 5.0).abs() < 0.02);
    Ok(())
}

#[test]
fn a_file_per_track_is_read_by_other_programs_whatever_the_names() -> Result<(), String> {
    let same = ["Same"; 14];
    let names = [&same[..], &["../音 楽/", ""]].concat();
    let zip = finished(&song_with(&names, true), &per_track())?;
    let found: Vec<String> = entries(&zip)?.into_iter().map(|(name, _)| name).collect();
    assert_eq!((found.len(), found[0].as_str()), (16, "01 Same.wav"));
    assert_eq!(found[14..], ["15 .. 音 楽.wav", "16.wav"]);
    let mut distinct = found.clone();
    distinct.dedup();
    assert_eq!(distinct, found);
    if cfg!(not(target_os = "linux")) {
        return Ok(());
    }
    let path = std::env::temp_dir().join(format!("playdqmj1-music-{}.zip", std::process::id()));
    std::fs::write(&path, &zip).map_err(|err| err.to_string())?;
    for (program, arguments) in [
        ("python3", &["-I", "-m", "zipfile", "-t"][..]),
        ("unzip", &["-tq"]),
    ] {
        let tested = Command::new(program).args(arguments).arg(&path).output();
        let tested = tested.map_err(|err| format!("{program}: {err}"))?;
        assert!(tested.status.success(), "{tested:?}");
        let said = String::from_utf8_lossy(&tested.stdout).to_lowercase();
        assert!(!said.contains("corrupted"), "{said}");
    }
    std::fs::remove_file(&path).map_err(|err| err.to_string())
}

#[test]
fn a_song_that_cannot_be_prepared_is_refused_with_its_cause() {
    let mut song = song_with(&["a"; 16], true);
    let mut seventeenth = song.tracks[0].clone();
    seventeenth.id = song.take_id();
    song.tracks.push(seventeenth);
    let refused = FileExport::new(&song, &Instruments::console(), &per_track(), "wav");
    let cause = refused.err().map(|err| err.to_string());
    assert_eq!(cause.as_deref(), Some("a song has at most 16 tracks"));
}

#[test]
fn a_file_name_holds_nothing_that_a_system_refuses() {
    for (title, expected) in [
        ("A/B: C", "A B C"),
        ("..", "song"),
        ("", "song"),
        (" \u{202e}\u{feff}\t ", "song"),
        ("../../etc/passwd", ".. .. etc passwd"),
        ("C:\\Windows\\a\u{0}b", "C Windows a b"),
        ("ドラゴンの歌 第1番", "ドラゴンの歌 第1番"),
        ("a\u{200f}\u{ad}b\u{85}c", "a b c"),
        ("nul", "_nul"),
        ("Com1.last. ", "_Com1.last"),
        ("com0", "com0"),
        ("Console", "Console"),
        ("LPT9 ", "_LPT9"),
    ] {
        assert_eq!(file_name(title), expected, "{title:?}");
    }
    let long = "a".repeat(100);
    let device = file_name(&format!("con.{long}"));
    assert_eq!(device, format!("_con.{}", "a".repeat(59)));
    let cut = (56..70).map(|len| format!("com1.{}. b", "a".repeat(len)));
    let titles = ["A/B: C", "", " .. ", "nul.", "con .a", "_nul", "a. /"];
    for title in titles.map(str::to_owned).into_iter().chain(cut) {
        let name = file_name(&title);
        assert_eq!(file_name(&name), name, "{title:?}");
        assert!(name.encode_utf16().count() <= 64, "{name}");
    }
    assert_eq!(file_name(&long), "a".repeat(64));
    let (short, edge) = ("a".repeat(62), "a".repeat(63));
    assert_eq!(file_name(&format!("{edge}\u{1f3b5}b")), edge);
    let whole = format!("{short}\u{1f3b5}");
    assert_eq!(file_name(&whole), whole);
    assert!(file_name(&"音".repeat(100)).len() <= 192);
}
