use playdqmj1_audio::driver::Registers;
use playdqmj1_audio::driver::clock::{BUS_CLOCK_HZ, FRAME_CYCLES, TICK_CYCLES};
use playdqmj1_audio::{AudioPlayer, prepared::Summary};
use playdqmj1_song::song::{Bank, MAX_TRACKS};
use playdqmj1_song::wire::{StudioReport, voices_of};
use playdqmj1_song::{
    CompileError, Editor, Event, FrameClock, Instruments, Kind, Name, Note, OwnPrograms, Pace,
    Placed, Player, Song, Track, Value, budget, compile,
};

use crate::bench::Bench;
use crate::{SUMMARY, from_step, opened};

fn empty(player: Player) -> Song {
    Song::new(String::new(), Bank::Console, player)
}

fn add(editor: &mut Editor, settings: &[(u32, Name, i32)], notes: &[(u32, u8, u32)]) -> u32 {
    let track = editor.add_track(String::new(), 2).unwrap_or_default();
    let settings = settings.iter();
    let set = settings.map(|&(at, name, value)| editor.set(track, at, name, Value::Fixed(value)));
    assert_eq!(set.filter(Result::is_err).count(), 0);
    let notes = notes.iter().map(|&(at, key, length)| Placed {
        at,
        note: Note {
            key,
            velocity: 100,
            length,
        },
    });
    let notes: Vec<Placed> = notes.collect();
    assert!(editor.add_notes(track, &notes).is_ok());
    track
}

fn starts(bench: &Bench) -> Vec<u32> {
    let writes = bench.writes.iter();
    let starts = writes.filter(|write| write.offset % 16 == 3 && write.value & 0x80 != 0);
    starts.map(|write| write.tick).collect()
}

#[test]
fn of_two_tempos_at_one_step_the_last_track_wins() -> Result<(), String> {
    let mut editor = Editor::new(empty(Player::default()));
    add(&mut editor, &[(0, Name::Tempo, 60)], &[]);
    add(&mut editor, &[(0, Name::Tempo, 240)], &[(200, 60, 9)]);
    for from in [0, 10] {
        let mut pace = Pace::new(&editor.song, from);
        let ticks = pace.tick_of(from + 96) - pace.tick_of(from);
        assert!((95..=97).contains(&ticks), "{from}: {ticks}");
        let mut bench = Bench::playing(from_step(&editor.song, from)?)?;
        bench.advance(1_000);
        assert_eq!(starts(&bench), [pace.tick_of(200) as u32 + 2]);
    }
    Ok(())
}

#[test]
fn of_two_tempos_of_a_track_at_one_step_the_last_wins() -> Result<(), String> {
    let slow_then_fast = [
        0xC7, 0, 0xE1, 60, 0, 0xE1, 240, 0, 0x80, 0x64, 60, 100, 9, 0x80, 20, 0xFF,
    ];
    let song = opened(&slow_then_fast).map_err(|err| err.to_string())?;
    for from in [0, 10] {
        let mut pace = Pace::new(&song, from);
        let ticks = pace.tick_of(from + 80) - pace.tick_of(from);
        assert!((79..=81).contains(&ticks), "{from}: {ticks}");
        let mut bench = Bench::playing(from_step(&song, from)?)?;
        bench.advance(1_000);
        assert_eq!(starts(&bench), [pace.tick_of(100) as u32 + 2]);
    }
    Ok(())
}

#[test]
fn a_tempo_waits_for_the_tick_that_reads_its_step() -> Result<(), String> {
    for apart in 1..6 {
        for from in 8..14 {
            let mut editor = Editor::new(empty(Player::default()));
            let tempos = [
                (0, Name::Tempo, 480),
                (from, Name::Tempo, 470),
                (from + apart, Name::Tempo, 60),
            ];
            add(&mut editor, &tempos, &[(40, 60, 9)]);
            let tick = Pace::new(&editor.song, 0).tick_of(40) as u32;
            let mut bench = Bench::playing(from_step(&editor.song, 0)?)?;
            bench.advance(400);
            assert_eq!(starts(&bench), [tick + 2], "{from} {apart}");
        }
    }
    Ok(())
}

#[test]
fn the_tempo_of_a_loop_is_the_last_one_that_was_read() -> Result<(), String> {
    let bytecode = [
        0xFE, 3, 0, 0x93, 1, 19, 0, 0, 0x80, 90, 0xE1, 60, 0, 0x80, 10, 0x94, 8, 0, 0, 0x80, 50,
        0xE1, 200, 0, 0x80, 50, 0x94, 19, 0, 0,
    ];
    let song = opened(&bytecode).map_err(|err| err.to_string())?;
    let mut whole = Pace::new(&song, 0);
    for from in (1..900).step_by(13) {
        let mut pace = Pace::new(&song, from);
        for step in [1, 9, 30, 70, 100, 250] {
            let whole = whole.tick_of(from + step) - whole.tick_of(from);
            let found = pace.tick_of(from + step);
            assert!(whole.abs_diff(found) <= 1, "{from} {step}: {found} {whole}");
        }
    }
    Ok(())
}

#[test]
fn the_volume_of_the_song_is_kept_from_the_middle() {
    let mut editor = Editor::new(empty(Player::default()));
    add(
        &mut editor,
        &[(0, Name::Tempo, 130), (0, Name::PlayerVolume, 60)],
        &[(0, 60, 30), (48, 60, 30)],
    );
    let levels = [0, 40].map(|from| {
        let mut pace = Pace::new(&editor.song, from);
        let mut bench = Bench::playing(from_step(&editor.song, from)?)?;
        bench.advance(pace.tick_of(50) as u32);
        let voices = bench.voices().iter().map(|voice| voice.level).collect();
        Ok::<Vec<u8>, String>(voices)
    });
    assert_eq!(levels[0], levels[1]);
    assert!(levels[0].as_ref().is_ok_and(|voices| voices.len() == 1));
}

#[test]
fn a_change_on_the_last_step_of_a_track_is_read_from_there() -> Result<(), String> {
    let mut editor = Editor::new(empty(Player::default()));
    let first = add(&mut editor, &[(48, Name::Tempo, 240)], &[]);
    let shorter = playdqmj1_song::TrackUpdate {
        steps: Some(48),
        ..Default::default()
    };
    editor
        .update_track(first, shorter)
        .map_err(|err| err.to_string())?;
    add(&mut editor, &[], &[(144, 60, 9)]);
    let mut pace = Pace::new(&editor.song, 48);
    let mut bench = Bench::playing(from_step(&editor.song, 48)?)?;
    bench.advance(600);
    assert_eq!(starts(&bench), [pace.tick_of(144) as u32 + 2]);
    assert!(pace.tick_of(144) < 100);
    Ok(())
}

#[test]
fn a_song_of_more_than_sixteen_tracks_is_not_compiled() {
    let mut editor = Editor::new(empty(Player::default()));
    for _ in 0..MAX_TRACKS {
        add(&mut editor, &[], &[]);
    }
    assert!(editor.add_track(String::new(), 0).is_err());
    let mut song = editor.song;
    assert!(compile(&song, 0, &mut OwnPrograms).is_ok());
    let again = song.tracks[0].clone();
    song.tracks.push(Track { id: 9_000, ..again });
    let refused = compile(&song, 0, &mut OwnPrograms);
    assert_eq!(refused, Err(CompileError::TooManyTracks));
}

#[test]
fn a_change_starts_on_the_frame_that_waits_least_for_a_tick() {
    let clock = FrameClock::new(48_000);
    let (frame, tick) = (u64::from(FRAME_CYCLES), u64::from(TICK_CYCLES));
    let longest_wait = tick - 3 * (4 * tick - frame).min(frame % tick);
    for after in (0..2_000_000).step_by(9_973) {
        let start = clock.starting_frame(after);
        assert!(start >= after && start < after + 48_000 / 10, "{after}");
        let time = start * u64::from(BUS_CLOCK_HZ) / 48_000;
        let game_frame = time / frame * frame;
        let wait = game_frame.div_ceil(tick) * tick - game_frame;
        assert!(wait <= longest_wait, "{after}: {wait}");
    }
}

#[test]
fn a_song_without_a_mask_has_every_voice() {
    let summary = Summary {
        voices: 0,
        ..SUMMARY
    };
    assert_eq!(Player::of(&summary).voices, u16::MAX);
    let some = Summary {
        voices: 0x0300,
        ..SUMMARY
    };
    assert_eq!(Player::of(&some).voices, 0x0300);
}

#[test]
fn a_track_alone_is_heard_even_when_muted() {
    let mut editor = Editor::new(empty(Player::default()));
    for _ in 0..3 {
        add(&mut editor, &[], &[]);
    }
    let mut song = editor.song;
    let heard = |song: &Song| -> Vec<bool> {
        let tracks = song.tracks.iter();
        tracks.map(|track| song.is_heard(track)).collect()
    };
    song.tracks[0].head.muted = true;
    assert_eq!(heard(&song), [false, true, true]);
    song.tracks[0].head.solo = true;
    assert_eq!(heard(&song), [true, false, false]);
}

#[test]
fn a_song_repeats_from_the_earliest_loop_of_its_longest_tracks() {
    let mut editor = Editor::new(empty(Player::default()));
    for _ in 0..3 {
        add(&mut editor, &[], &[]);
    }
    let mut song = editor.song;
    for (track, (start, steps)) in song.tracks.iter_mut().zip([(30, 768), (10, 768), (5, 700)]) {
        track.head.steps = steps;
        let (id, kind) = (9_000, Kind::Loop);
        track.events.push(Event {
            id,
            at: start,
            kind,
        });
    }
    assert_eq!(song.repeated(), Some((10, 768)));
}

#[test]
fn a_note_that_meets_a_fading_voice_needs_a_priority() -> Result<(), String> {
    let lost = |voice_priority| {
        let player = Player {
            voices: 0x0100,
            voice_priority,
            ..Player::default()
        };
        let mut editor = Editor::new(empty(player));
        let settings = [(0, Name::Priority, 0), (0, Name::Release, 40)];
        add(&mut editor, &settings, &[(0, 60, 10), (14, 64, 10)]);
        let found = budget(&editor.song, &Instruments::console());
        found
            .map(|found| found.lost.len())
            .map_err(|err| err.to_string())
    };
    assert_eq!((lost(64)?, lost(0)?), (0, 1));
    Ok(())
}

#[test]
fn a_joined_note_is_not_lost_and_a_lost_one_is_named_once() -> Result<(), String> {
    let player = Player {
        voices: 0x0100,
        ..Player::default()
    };
    let console = Instruments::console();
    let mut joined = Editor::new(empty(player));
    let notes = [(0, 60, 10), (10, 62, 10), (20, 64, 10)];
    add(&mut joined, &[(0, Name::Tie, 1)], &notes);
    let found = budget(&joined.song, &console).map_err(|err| err.to_string())?;
    assert_eq!(found.lost, []);
    let bytecode = [
        0xFE, 3, 0, 0x93, 1, 19, 0, 0, 0xC7, 0, 60, 100, 10, 62, 100, 10, 0x80, 24, 0xFF, 0xC7, 0,
        0xC6, 0, 64, 100, 5, 0x80, 6, 0x94, 23, 0, 0,
    ];
    let mut song = opened(&bytecode).map_err(|err| err.to_string())?;
    song.player.voices = 0x0100;
    let found = budget(&song, &console).map_err(|err| err.to_string())?;
    let mut once = found.lost.clone();
    once.dedup();
    assert_ne!(once, []);
    assert_eq!(found.lost, once);
    Ok(())
}

#[test]
fn a_song_longer_than_the_budget_checks_is_told() -> Result<(), String> {
    let mut editor = Editor::new(empty(Player::default()));
    let track = add(&mut editor, &[], &[(0, 60, 10)]);
    for (steps, truncated) in [(57_500, false), (57_700, true)] {
        let update = playdqmj1_song::TrackUpdate {
            steps: Some(steps),
            ..Default::default()
        };
        editor
            .update_track(track, update)
            .map_err(|err| err.to_string())?;
        let found = budget(&editor.song, &Instruments::console());
        let found = found.map_err(|err| err.to_string())?;
        assert_eq!(found.truncated, truncated, "{steps}");
    }
    Ok(())
}

#[test]
fn a_report_keeps_the_period_of_a_silent_voice() {
    let mut voices = voices_of(&Registers::default());
    voices[3].period = 0x1_0000;
    let report = StudioReport {
        player: AudioPlayer::new(48_000).report(),
        serial: 7,
        started: Some(1 << 40),
        ended: Some(1 << 41),
        voices,
    };
    let read = StudioReport::from_words(&report.to_words());
    let read = read.map(|read| (read.serial, read.started, read.ended, read.voices[3].period));
    assert_eq!(read, Some((7, Some(1 << 40), Some(1 << 41), 0xFFFF)));
}
