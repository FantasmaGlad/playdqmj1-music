use playdqmj1_song::{Bank, Pace, Player, Song, Track, open};

use crate::bench::{Bench, Write};
use crate::{SUMMARY, from_step, opened};

const PIECE: &[u8] = &[
    0xFE, 3, 0, 0x93, 1, 60, 0, 0, 0xC7, 0, 0xE1, 150, 0, 0x81, 2, 0xC1, 100, 60, 127, 20, 0x80,
    30, 0xC4, 30, 0xC3, 4, 62, 90, 40, 0x80, 41, 0xE1, 77, 0, 0xC1, 60, 64, 80, 10, 0x80, 20, 0xE1,
    0x2C, 1, 0xC3, 0, 65, 70, 5, 0x80, 25, 0xC0, 90, 0x94, 22, 0, 0, 0xFF, 0, 0, 0xC7, 0, 0x81, 5,
    0xD0, 90, 72, 100, 8, 0x80, 17, 0xD3, 40, 0xC5, 7, 0xC4, 0xF0, 74, 100, 8, 0x80, 22, 0x94, 66,
    0, 0,
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct Started {
    tick: u32,
    sound: u32,
    timer: u32,
}

fn starts(writes: &[Write]) -> Vec<Started> {
    let mut found = Vec::new();
    let mut controls = [0; 16];
    let mut timers = [0; 16];
    for write in writes {
        let channel = usize::from(write.offset / 16);
        match (write.offset % 16, write.size) {
            (0, 4) => controls[channel] = write.value,
            (8, _) => timers[channel] = write.value,
            (3, _) if write.value & 0x80 != 0 => found.push(Started {
                tick: write.tick,
                sound: controls[channel] & 0x077F_037F,
                timer: timers[channel],
            }),
            _ => {}
        }
    }
    found.sort_unstable();
    found
}

fn started(song: &Song, step: u64, ticks: u32) -> Result<Vec<Started>, String> {
    let mut bench = Bench::playing(from_step(song, step)?)?;
    bench.advance(ticks);
    Ok(starts(&bench.writes))
}

#[test]
fn each_step_is_read_at_the_tick_that_the_tempo_gives() -> Result<(), String> {
    let song = opened(PIECE).map_err(|err| err.to_string())?;
    let [first, second] = song.tracks.as_slice() else {
        return Err(String::from("the piece has two tracks"));
    };
    assert_eq!((first.loop_start(), first.head.steps), (Some(30), 116));
    assert_eq!((second.loop_start(), second.head.steps), (Some(0), 39));
    for from in (0..300).chain([1_000]) {
        let mut pace = Pace::new(&song, from);
        let mut expected = Vec::new();
        for track in &song.tracks {
            let (start, end) = (track.loop_start().unwrap_or(0), track.head.steps);
            let turns = 0..60u64;
            for (event, note) in track.notes() {
                let step = |turn| u64::from(event.at) + turn * u64::from(end - start);
                let turns = turns.clone().filter(|turn| *turn == 0 || event.at >= start);
                let is_heard = |step: &u64| *step + u64::from(note.length) > from;
                let heard = turns.map(step).filter(is_heard);
                expected.extend(heard.map(|step| step.max(from)));
            }
        }
        expected.sort_unstable();
        let expected: Vec<u32> = expected
            .into_iter()
            .map(|step| pace.tick_of(step) as u32 + 2)
            .filter(|tick| *tick <= 1_500)
            .collect();
        let found = started(&song, from, 1_500)?;
        let found: Vec<u32> = found.iter().map(|started| started.tick).collect();
        assert_eq!(found, expected, "from {from}");
    }
    Ok(())
}

fn held(track: &Track, step: u64) -> usize {
    let (start, end) = (track.loop_start().unwrap_or(0), track.head.steps);
    let starts = track.notes().flat_map(|(event, note)| {
        let turns = (0..40u64).filter(move |turn| *turn == 0 || event.at >= start);
        turns.map(move |turn| {
            let at = u64::from(event.at) + turn * u64::from(end - start);
            (at, at + u64::from(note.length))
        })
    });
    starts.filter(|(at, end)| *at < step && *end > step).count()
}

#[test]
fn a_song_played_from_the_middle_keeps_the_settings_before() -> Result<(), String> {
    let song = opened(PIECE).map_err(|err| err.to_string())?;
    let whole = started(&song, 0, 4_000)?;
    let mut pace = Pace::new(&song, 0);
    for from in (1..260).step_by(7).chain([30, 39, 78, 116, 202]) {
        let first = pace.tick_of(from) as u32;
        let found = started(&song, from, 900)?;
        for (track, duty) in song.tracks.iter().zip([2, 5]) {
            let sounds = |started: &[Started], ticks: core::ops::Range<u32>| {
                let its = started
                    .iter()
                    .filter(|s| ticks.contains(&s.tick) && s.sound >> 24 == duty);
                its.map(|s| (s.sound, s.timer)).collect::<Vec<_>>()
            };
            let (mut resumed, found) = (sounds(&found, 0..3), sounds(&found, 3..900));
            let heard = sounds(&whole, first + 2..4_000);
            let (now, heard) = heard.split_at(resumed.len() - held(track, from));
            for new in now {
                let known = resumed.iter().position(|its| its == new);
                resumed.remove(known.ok_or_else(|| format!("{new:?} from {from}"))?);
            }
            assert!(found.len() > 5, "{from}");
            assert_eq!(found, heard[..found.len()], "from {from}");
        }
    }
    Ok(())
}

#[test]
fn a_position_is_the_step_after_the_ticks_that_led_to_it() -> Result<(), String> {
    let song = opened(PIECE).map_err(|err| err.to_string())?;
    for from in [0, 40, 300] {
        let mut pace = Pace::new(&song, from);
        assert_eq!(pace.steps_after(0), from);
        for step in from..from + 700 {
            let tick = pace.tick_of(step);
            assert!(pace.steps_after(tick) <= step, "{from} {step}");
            assert!(pace.steps_after(tick + 1) > step, "{from} {step}");
        }
    }
    Ok(())
}

#[test]
fn a_tick_is_searched_no_further_than_asked() -> Result<(), String> {
    let song = opened(PIECE).map_err(|err| err.to_string())?;
    for step in (37..900).step_by(37) {
        let tick = Pace::new(&song, 0).tick_of(step);
        for (most, expected) in [
            (tick, Some(tick)),
            (tick + 90, Some(tick)),
            (tick - 1, None),
        ] {
            let found = Pace::new(&song, 0).tick_within(step, most);
            assert_eq!(found, expected, "{step} {most}");
        }
    }
    assert_eq!(Pace::new(&song, 0).tick_within(1 << 60, 100_000), None);
    Ok(())
}

#[test]
fn a_position_past_the_end_is_brought_back_into_the_loop() -> Result<(), String> {
    let song = opened(PIECE).map_err(|err| err.to_string())?;
    assert_eq!(song.repeated(), Some((30, 116)));
    let places = [0, 115, 116, 201, 202, 288].map(|step| song.fold(step));
    assert_eq!(places, [0, 115, 30, 115, 30, 30]);
    let mut once = Song::new(String::new(), Bank::Console, Player::of(&SUMMARY));
    open(&mut once, &[60, 100, 48, 0xFF]).map_err(|err| err.to_string())?;
    assert_eq!(
        [0, 48, 49, 900].map(|step| once.fold(step)),
        [0, 48, 48, 48]
    );
    Ok(())
}

#[test]
fn a_position_does_not_need_the_tempo_changes_that_were_played() -> Result<(), String> {
    let bytecode = [
        0xC7, 0, 0xE1, 60, 0, 0x80, 24, 0xE1, 0x2C, 1, 0x80, 48, 0xE1, 90, 0, 0x80, 7, 0x94, 2, 0,
        0,
    ];
    let song = opened(&bytecode).map_err(|err| err.to_string())?;
    let (mut whole, mut short) = (Pace::new(&song, 0), Pace::new(&song, 0));
    for ticks in 0..5_000 {
        assert_eq!(
            short.steps_after(ticks),
            whole.steps_after(ticks),
            "{ticks}"
        );
        short.forget_before(ticks);
        assert_eq!(
            short.steps_after(ticks),
            whole.steps_after(ticks),
            "{ticks}"
        );
    }
    let [first, forgotten, last] = [0, 1, 5_000].map(|ticks| short.steps_after(ticks));
    assert!(first <= forgotten && forgotten <= last);
    Ok(())
}
