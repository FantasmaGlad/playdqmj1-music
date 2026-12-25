use std::collections::BTreeSet;

use playdqmj1_audio::prepared::Summary;
use playdqmj1_song::song::Bank;
use playdqmj1_song::{
    Budget, Editor, Event, Instruments, LoopStart, Name, Note, OwnPrograms, Placed, Player, Song,
    TrackUpdate, Value, budget, compile,
};

use crate::bench::Bench;
use crate::{SUMMARY, with};

const MUSIC_VOICES: u16 = 0x0FFF;
const ONE_SQUARE_VOICE: u16 = 0x0100;
const SQUARE: u16 = 1;
const NOISE: u16 = 8;
const CHORD: [u8; 4] = [60, 64, 67, 72];

struct Part<'a> {
    program: u16,
    settings: &'a [(u32, Name, i32)],
    notes: &'a [(u32, u8, u32)],
    repeats: Option<u32>,
}

fn told(err: impl std::fmt::Display) -> String {
    err.to_string()
}

fn song_of(voices: u16, parts: &[Part<'_>]) -> Result<Song, String> {
    let player = Player {
        voices,
        ..Player::default()
    };
    let mut editor = Editor::new(Song::new(String::new(), Bank::Console, player));
    for part in parts {
        let track = editor.add_track(String::new(), part.program);
        let track = track.map_err(told)?;
        for &(at, name, value) in part.settings {
            let set = editor.set(track, at, name, Value::Fixed(value));
            set.map_err(told)?;
        }
        let notes = part.notes.iter().map(|&(at, key, length)| Placed {
            at,
            note: Note {
                key,
                velocity: 100,
                length,
            },
        });
        let notes: Vec<Placed> = notes.collect();
        editor.add_notes(track, &notes).map_err(told)?;
        let update = TrackUpdate {
            steps: part.repeats,
            loop_start: part.repeats.map(|_| LoopStart::At(0)),
            ..TrackUpdate::default()
        };
        editor.update_track(track, update).map_err(told)?;
    }
    Ok(editor.song)
}

fn checked(song: &Song) -> Result<Budget, String> {
    budget(song, &Instruments::console()).map_err(told)
}

fn lost(song: &Song) -> Result<Vec<(usize, u32)>, String> {
    let found = checked(song)?;
    assert!(!found.truncated && !found.halted);
    let places = found.lost.iter().map(|lost| {
        let rank = song.track_index(lost.track)?;
        let mut notes = song.tracks[rank].notes();
        let (event, _) = notes.find(|(event, _)| event.id == lost.note)?;
        Some((rank, event.at))
    });
    let places: Option<Vec<_>> = places.collect();
    places.ok_or_else(|| String::from("a lost note that the song does not have"))
}

pub const TURN: u32 = 1 << 24;

pub fn unrolled(song: &Song, turns: u32) -> Song {
    let mut played = song.clone();
    for (track, own) in played.tracks.iter_mut().zip(&song.tracks) {
        let Some(start) = own.loop_index() else {
            continue;
        };
        track.events.remove(start);
        for turn in 1..turns {
            let later = (own.head.steps - own.events[start].at) * turn;
            let again = own.events[start + 1..].iter();
            track.events.extend(again.map(|event| Event {
                id: event.id + turn * TURN,
                at: event.at + later,
                ..*event
            }));
            track.head.steps = own.head.steps + later;
        }
    }
    played
}

fn chord(at: u32, length: u32) -> [(u32, u8, u32); 4] {
    CHORD.map(|key| (at, key, length))
}

#[test]
fn a_tied_note_that_no_voice_plays_is_lost() -> Result<(), String> {
    let line = [(0, 60, 40), (48, 60, 40), (96, 60, 40), (144, 60, 40)];
    let part = |program| Part {
        program,
        settings: &[(0, Name::Tie, 1)],
        notes: &line,
        repeats: None,
    };
    let noise = song_of(MUSIC_VOICES, &[part(NOISE)])?;
    assert_eq!(lost(&noise)?, line.map(|(at, ..)| (0, at)));
    let crowd: Vec<Part<'_>> = (0..6).map(|_| part(SQUARE)).collect();
    let first = lost(&song_of(MUSIC_VOICES, &crowd)?)?;
    assert_eq!(first.iter().filter(|(_, at)| *at == 0).count(), 2);
    assert_eq!(lost(&song_of(u16::MAX, &crowd)?)?, []);
    Ok(())
}

#[test]
fn a_tied_note_is_lost_only_while_another_track_holds_the_voice() -> Result<(), String> {
    let tied = Part {
        program: SQUARE,
        settings: &[(0, Name::Priority, 0), (0, Name::Tie, 1)],
        notes: &[
            (0, 60, 9),
            (5, 62, 9),
            (20, 60, 9),
            (40, 60, 9),
            (50, 60, 9),
        ],
        repeats: None,
    };
    let other = Part {
        program: SQUARE,
        settings: &[],
        notes: &[(10, 72, 20)],
        repeats: None,
    };
    let song = song_of(ONE_SQUARE_VOICE, &[tied, other])?;
    assert_eq!(lost(&song)?, [(0, 20)]);
    Ok(())
}

#[test]
fn a_tie_that_lasts_past_the_loop_joins_the_notes_of_the_next_turn() -> Result<(), String> {
    let own = |priority| Part {
        program: SQUARE,
        settings: if priority == 0 {
            &[(0, Name::Priority, 0), (20, Name::Tie, 1)]
        } else {
            &[(20, Name::Tie, 1)]
        },
        notes: &[(0, 60, 5), (20, 62, 5)],
        repeats: Some(40),
    };
    let alone = song_of(ONE_SQUARE_VOICE, &[own(64)])?;
    assert_eq!(lost(&alone)?, []);
    let other = Part {
        program: SQUARE,
        settings: &[],
        notes: &[(35, 72, 10)],
        repeats: Some(40),
    };
    let song = song_of(ONE_SQUARE_VOICE, &[own(0), other])?;
    assert_eq!(lost(&song)?, [(0, 0)]);
    Ok(())
}

#[test]
fn a_note_that_the_end_of_the_loop_silences_is_lost_once() -> Result<(), String> {
    for (held, expected) in [(12, Vec::new()), (48, vec![(1, 6); 4])] {
        let ending = Part {
            program: SQUARE,
            settings: &[],
            notes: &chord(180, held),
            repeats: Some(192),
        };
        let start = Part {
            program: SQUARE,
            settings: &[(0, Name::Priority, 0)],
            notes: &chord(6, 24),
            repeats: Some(192),
        };
        let song = song_of(MUSIC_VOICES, &[ending, start])?;
        assert_eq!(lost(&song)?, expected, "{held}");
        let mut bench = bench_of(&song)?;
        bench.advance(192 * 2 * 2);
        let gates = bench.writes.iter();
        let gates = gates.filter(|write| write.offset % 16 == 3 && write.value & 0x80 != 0);
        assert_eq!(gates.count(), 16 - expected.len(), "{held}");
    }
    Ok(())
}

#[test]
fn a_note_that_only_the_second_turn_silences_is_lost() -> Result<(), String> {
    let long = Part {
        program: SQUARE,
        settings: &[],
        notes: &chord(12, 12),
        repeats: Some(192),
    };
    let short = Part {
        program: SQUARE,
        settings: &[(0, Name::Priority, 0)],
        notes: &chord(60, 12),
        repeats: Some(144),
    };
    let song = song_of(MUSIC_VOICES, &[long, short])?;
    assert_eq!(lost(&song)?, [(1, 60); 4]);
    Ok(())
}

#[test]
fn a_note_that_only_a_later_turn_silences_is_lost() -> Result<(), String> {
    let chorded = Part {
        program: SQUARE,
        settings: &[],
        notes: &chord(0, 48),
        repeats: Some(192),
    };
    let alone = Part {
        program: SQUARE,
        settings: &[(0, Name::Priority, 0)],
        notes: &[(60, 48, 24)],
        repeats: Some(240),
    };
    assert_eq!(lost(&song_of(MUSIC_VOICES, &[chorded, alone])?)?, [(1, 60)]);
    Ok(())
}

#[test]
fn loops_that_do_not_meet_again_in_time_are_checked_in_part() -> Result<(), String> {
    for (steps, truncated) in [([96, 144], false), ([4_001, 4_003], true)] {
        let parts = steps.map(|steps| Part {
            program: SQUARE,
            settings: &[],
            notes: &[(0, 60, 9)],
            repeats: Some(steps),
        });
        let song = song_of(MUSIC_VOICES, &parts)?;
        assert_eq!(checked(&song)?.truncated, truncated, "{steps:?}");
    }
    Ok(())
}

#[test]
fn an_instrument_that_lasts_past_the_loop_plays_the_notes_of_the_next_turn() -> Result<(), String> {
    let part = Part {
        program: SQUARE,
        settings: &[(20, Name::Program, NOISE.into())],
        notes: &[(0, 60, 5)],
        repeats: Some(40),
    };
    let mut song = song_of(MUSIC_VOICES, &[part])?;
    song.tracks[0].events.retain(|event| {
        let is_program = matches!(event.setting(), Some((Name::Program, _)));
        !is_program || event.at != 0
    });
    assert_eq!(lost(&song)?, [(0, 0)]);
    Ok(())
}

#[test]
fn a_loop_is_checked_in_part_when_its_second_turn_is_too_far() -> Result<(), String> {
    for (steps, truncated) in [(28_700, false), (28_900, true)] {
        let part = Part {
            program: SQUARE,
            settings: &[],
            notes: &[(0, 60, 9)],
            repeats: Some(steps),
        };
        let song = song_of(MUSIC_VOICES, &[part])?;
        assert_eq!(checked(&song)?.truncated, truncated, "{steps}");
    }
    Ok(())
}

fn bench_of(song: &Song) -> Result<Bench, String> {
    let summary = Summary {
        volume: song.player.volume,
        voice_priority: song.player.voice_priority,
        voices: song.player.voices,
        ..SUMMARY
    };
    let bytecode = compile(song, 0, &mut OwnPrograms).map_err(told)?;
    let played = with(&Instruments::console(), summary, &bytecode);
    Bench::playing(played.ok_or("a refused song")?)
}

fn drawn(random: &mut u32, below: u32) -> u32 {
    *random = random.wrapping_mul(1_103_515_245).wrapping_add(12_345);
    (*random >> 16) % below
}

fn song_at_random(random: &mut u32) -> Result<Song, String> {
    const TRACKS: u32 = 7;
    const PLACES: u32 = 24;
    let mut contents = Vec::new();
    for rank in 0..TRACKS {
        let release = 20 + drawn(random, 108).cast_signed();
        let mut settings = vec![(0, Name::Release, release), (0, Name::ModulationDepth, 100)];
        let mut notes = Vec::new();
        for place in 0..PLACES {
            let at = place * TRACKS + rank;
            if drawn(random, 2) == 0 {
                notes.push((at, 48 + drawn(random, 24) as u8, 1 + drawn(random, 60)));
            }
            let value = drawn(random, 2).cast_signed();
            match drawn(random, 8) {
                0 | 1 => settings.push((at, Name::Tie, value)),
                2 => settings.push((at, Name::Priority, value * 40)),
                3 => settings.push((at, Name::ModulationTarget, value + 1)),
                _ => {}
            }
        }
        contents.push((settings, notes));
    }
    let parts = contents.iter().map(|(settings, notes)| Part {
        program: SQUARE,
        settings,
        notes,
        repeats: Some(TRACKS * PLACES),
    });
    let mut song = song_of(MUSIC_VOICES, &parts.collect::<Vec<_>>())?;
    song.player.voice_priority = 0;
    Ok(song)
}

#[test]
fn the_notes_lost_until_the_loop_repeats_are_those_that_the_driver_counts() -> Result<(), String> {
    let (mut random, mut counted) = (1, 0);
    for index in 0..200 {
        let song = song_at_random(&mut random)?;
        let whole = unrolled(&song, 3);
        let mut bench = bench_of(&whole)?;
        bench.advance(whole.steps() * 2 + 2);
        let named_whole = checked(&whole)?.lost;
        assert_eq!(
            named_whole.len(),
            bench.lost_notes() as usize,
            "song {index}"
        );
        let named: BTreeSet<u32> = named_whole.iter().map(|lost| lost.note % TURN).collect();
        let found: BTreeSet<u32> = checked(&song)?.lost.iter().map(|its| its.note).collect();
        assert_eq!(found, named, "song {index}");
        counted += named_whole.len();
    }
    assert!(counted > 1_000, "{counted}");
    Ok(())
}
