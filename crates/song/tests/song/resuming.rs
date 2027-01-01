use playdqmj1_song::chase::Chase;
use playdqmj1_song::repeat::place_of;
use playdqmj1_song::resume::{Listener, resumed};
use playdqmj1_song::song::{Event, Kind, MAX_STEPS, Note, Track};
use playdqmj1_song::{Name, Pace, Song, Value};

use crate::bench::{Bench, Heard};
use crate::{from_step, opened};

const PIECES: &[(&str, &[u8])] = &[
    (
        "slides over a note and over a time, and a sweep",
        &[
            0xC7, 0, 0x81, 2, 0xC3, 2, 0xC9, 50, 60, 100, 40, 0x80, 30, 0xCF, 20, 65, 100, 60,
            0x80, 20, 0xCF, 0, 0xCE, 0, 0xE3, 0x2C, 1, 0xC3, 0, 0xC1, 90, 55, 100, 50, 0x80, 45,
            0xE3, 0, 0, 70, 100, 30, 0x80, 40, 0xFF,
        ],
    ),
    (
        "notes that share a voice, then notes that do not",
        &[
            0xC7, 0, 0x81, 3, 0xC8, 1, 60, 100, 10, 0x80, 20, 0x81, 5, 64, 70, 10, 0x80, 25, 67,
            120, 90, 0x80, 30, 0xC8, 0, 62, 100, 30, 0x80, 9, 65, 100, 30, 0x80, 40, 0x94, 2, 0, 0,
        ],
    ),
    (
        "a note longer than the loop that repeats it",
        &[0xC7, 0, 0x81, 1, 50, 100, 100, 0x80, 48, 0x94, 4, 0, 0],
    ),
    (
        "a note on the last step of a loop, and one before it",
        &[
            0xC7, 0, 0x81, 4, 40, 100, 70, 0x80, 24, 60, 100, 9, 0x80, 48, 62, 100, 9, 0x94, 9, 0,
            0,
        ],
    ),
    (
        "settings that change while a note is held",
        &[
            0xC7, 0, 0x81, 2, 60, 100, 90, 0x80, 10, 0xC1, 60, 0xC4, 40, 0x80, 10, 0xC2, 80, 0xD5,
            100, 0x80, 10, 0x81, 6, 0xC3, 7, 64, 90, 40, 0x80, 70, 0xFF,
        ],
    ),
    (
        "a first note that slides, from the key that the console starts with",
        &[
            0xC7, 0, 0x81, 2, 0xCF, 50, 0xCE, 1, 84, 100, 100, 0x80, 110, 0xFF,
        ],
    ),
    (
        "a loop that ends on another transposition than it starts with",
        &[
            0xC7, 0, 0x81, 2, 0xCF, 40, 0xCE, 1, 0x80, 20, 60, 100, 40, 0x80, 48, 0xC3, 12, 0x94,
            8, 0, 0,
        ],
    ),
    (
        "a track that ends before its note, beside one that goes on",
        &[
            0xFE, 3, 0, 0x93, 1, 18, 0, 0, 0xC7, 0, 0x81, 2, 60, 100, 90, 0x80, 30, 0xFF, 0xC7, 0,
            0x81, 7, 72, 100, 120, 0x80, 0x81, 0, 0xFF,
        ],
    ),
    (
        "a tied note that slides over a time, after one that slides over its length",
        &[
            0xC7, 0, 0x81, 2, 0xC8, 1, 53, 100, 30, 0xCF, 20, 0xCE, 1, 67, 100, 96, 0x80, 96, 0xFF,
        ],
    ),
    (
        "tied notes that slide over a time, around one that slides over its length",
        &[
            0xC7, 0, 0x81, 2, 0xCF, 20, 0xCE, 1, 0xC8, 1, 40, 100, 30, 0x80, 10, 0xCF, 0, 55, 100,
            30, 0x80, 10, 0xCF, 30, 75, 100, 90, 0x80, 90, 0xFF,
        ],
    ),
];

fn keys_at(track: &Track, step: u64) -> Vec<(u16, u8)> {
    let mut listener = Listener::default();
    listener.listen(track, step + 1);
    listener.keys(track, step)
}

fn close(whole: &[Heard], found: &[Heard]) -> bool {
    let near = |(a, b): (&Heard, &Heard)| {
        a.duty == b.duty && a.level == b.level && a.period.abs_diff(b.period) * 100 <= a.period
    };
    whole.len() == found.len() && whole.iter().zip(found).all(near)
}

fn voices_after(song: &Song, from: u64, steps: &[u64]) -> Result<Vec<Vec<Heard>>, String> {
    let mut bench = Bench::playing(from_step(song, from)?)?;
    let mut pace = Pace::new(song, from);
    let mut now = 0;
    let mut heard = Vec::new();
    for step in steps {
        let tick = pace.tick_of(*step) as u32 + 2;
        bench.advance(tick - now);
        now = tick;
        heard.push(bench.voices());
    }
    Ok(heard)
}

#[test]
fn a_song_played_from_any_step_sounds_as_the_whole_song() -> Result<(), String> {
    for (name, bytecode) in PIECES {
        let song = opened(bytecode).map_err(|err| format!("{name}: {err}"))?;
        let every: Vec<u64> = (0..500).collect();
        let whole = voices_after(&song, 0, &every)?;
        assert!(whole.iter().any(|voices| !voices.is_empty()), "{name}");
        for from in 1..400u64 {
            let steps = [0, 1, 2, 5, 13, 40, 90].map(|after| from + after);
            let found = voices_after(&song, from, &steps)?;
            for (step, found) in steps.iter().zip(found) {
                let whole = &whole[*step as usize];
                assert!(
                    close(whole, &found),
                    "{name}, from {from} at {step}: {found:?} instead of {whole:?}"
                );
            }
        }
    }
    Ok(())
}

#[test]
fn the_keys_of_a_step_are_those_that_sound() -> Result<(), String> {
    let song = opened(PIECES[1].1).map_err(|err| err.to_string())?;
    let track = &song.tracks[0];
    let keys = [0, 19, 20, 74, 75, 83, 84, 104, 105, 113].map(|step| keys_at(track, step));
    let expected: [&[(u16, u8)]; 10] = [
        &[(3, 60)],
        &[(3, 60)],
        &[(3, 64)],
        &[(3, 67)],
        &[(5, 62)],
        &[(5, 62)],
        &[(5, 62), (5, 65)],
        &[(5, 62), (5, 65)],
        &[(5, 65)],
        &[(5, 65)],
    ];
    assert_eq!(keys, expected);
    assert_eq!(keys_at(track, 124), [(3, 60)]);
    let ended = opened(PIECES[7].1).map_err(|err| err.to_string())?;
    let at = |step| [0, 1].map(|rank| keys_at(&ended.tracks[rank], step).len());
    assert_eq!(
        [at(29), at(30), at(119), at(120)],
        [[1, 1], [0, 1], [0, 1], [0, 0]]
    );
    Ok(())
}

#[test]
fn a_song_followed_step_by_step_has_the_keys_of_each_step() -> Result<(), String> {
    for (name, bytecode) in PIECES {
        let song = opened(bytecode).map_err(|err| format!("{name}: {err}"))?;
        for track in &song.tracks {
            let mut listener = Listener::default();
            let steps = (0..400u64).chain((400..9_000).step_by(131)).chain(20..60);
            for step in steps {
                listener.listen(track, step + 1);
                assert_eq!(
                    listener.keys(track, step),
                    keys_at(track, step),
                    "{name} {step}"
                );
                let chase = Chase::of(track, place_of(track, step + 1));
                if place_of(track, step + 1).is_some() {
                    assert_eq!(listener.chase(), &chase, "{name} {step}");
                }
            }
        }
    }
    Ok(())
}

#[test]
fn a_note_without_settings_is_resumed_with_those_of_a_track_that_starts() -> Result<(), String> {
    let song = opened(&[0xC7, 0, 60, 100, 90, 0x80, 100, 0xFF]).map_err(|err| err.to_string())?;
    let resumed = resumed(&song, 40);
    let [(_, sounding)] = resumed.as_slice() else {
        return Err(format!("{resumed:?}"));
    };
    let settings: Vec<(Name, Value)> = sounding.launch.settings().collect();
    let expected = [
        (Name::Program, 0),
        (Name::Transpose, 0),
        (Name::Priority, 64),
        (Name::Attack, 255),
        (Name::Decay, 255),
        (Name::Sustain, 255),
        (Name::Release, 255),
        (Name::PortamentoTime, 0),
        (Name::Sweep, 0),
    ];
    assert_eq!(
        settings,
        expected.map(|(name, value)| (name, Value::Fixed(value)))
    );
    Ok(())
}

#[test]
fn a_loop_of_one_step_full_of_settings_is_followed_in_a_bounded_time() -> Result<(), String> {
    let mut song = opened(&[0xC7, 0, 60, 100, 1, 0xFF]).map_err(|err| err.to_string())?;
    let track = &mut song.tracks[0];
    track.head.steps = 1;
    let event = |id, kind| Event { id, at: 0, kind };
    let pan = Kind::Setting {
        name: Name::Pan,
        value: Value::Fixed(64),
    };
    let long = Kind::Note(Note {
        key: 60,
        velocity: 100,
        length: MAX_STEPS,
    });
    track.events = vec![event(1, Kind::Loop), event(2, long)];
    track.events.extend((3..60_000).map(|id| event(id, pan)));
    let keys = keys_at(track, u64::from(MAX_STEPS) * 8);
    assert!(!keys.is_empty() && keys.iter().all(|key| *key == (0, 60)));
    Ok(())
}

#[test]
fn a_long_note_is_still_heard_after_many_short_ones() -> Result<(), String> {
    let mut bytecode = vec![0xC7, 0, 40, 100, 0x81, 0x40];
    for key in 50..80 {
        bytecode.extend([key, 100, 2, 0x80, 4]);
    }
    bytecode.push(0xFF);
    let song = opened(&bytecode).map_err(|err| err.to_string())?;
    let track = &song.tracks[0];
    assert_eq!(keys_at(track, 117), [(0, 40), (0, 79)]);
    assert_eq!(keys_at(track, 119), [(0, 40)]);
    Ok(())
}

#[test]
fn a_resumed_note_keeps_the_settings_that_it_started_with() -> Result<(), String> {
    let bytecode = [
        0xC7, 0, 0xD0, 90, 0xD3, 60, 0xC6, 9, 0x81, 4, 60, 100, 90, 0x80, 10, 0xD0, 0xFF, 0xD1, 80,
        0xD3, 20, 0xC6, 3, 0x81, 1, 0x80, 90, 0xFF,
    ];
    let song = opened(&bytecode).map_err(|err| err.to_string())?;
    let resumed = resumed(&song, 40);
    let [(_, sounding)] = resumed.as_slice() else {
        return Err(format!("{resumed:?}"));
    };
    assert_eq!((sounding.key, sounding.note.length), (60, 50));
    let settings: Vec<(Name, Value)> = sounding.launch.settings().collect();
    for (name, value) in [
        (Name::Program, 4),
        (Name::Priority, 9),
        (Name::Attack, 90),
        (Name::Decay, 255),
        (Name::Release, 60),
    ] {
        assert!(settings.contains(&(name, Value::Fixed(value))), "{name:?}");
    }
    let mut bench = Bench::playing(from_step(&song, 40)?)?;
    bench.advance(400);
    let volumes = bench.writes.iter().filter(|write| write.offset % 16 == 0);
    assert!(volumes.count() > 20, "the attack and the release are heard");
    Ok(())
}

#[test]
fn no_more_notes_are_resumed_than_the_song_has_voices() -> Result<(), String> {
    let mut bytecode = vec![0xC7, 0];
    for key in 40..70 {
        bytecode.extend([key, 100, 90, 0x80, 1]);
    }
    bytecode.push(0xFF);
    let mut song = opened(&bytecode).map_err(|err| err.to_string())?;
    let keys = |song: &Song| -> Vec<u8> {
        let resumed = resumed(song, 29);
        resumed.iter().map(|(_, sounding)| sounding.key).collect()
    };
    assert_eq!(keys(&song), (53..69).collect::<Vec<u8>>());
    song.player.voices = 0x0700;
    assert_eq!(keys(&song), [66, 67, 68]);
    song.tracks[0].head.muted = true;
    assert_eq!(keys(&song), Vec::<u8>::new());
    Ok(())
}
