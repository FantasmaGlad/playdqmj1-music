use playdqmj1_song::setting::{Name, Value};
use playdqmj1_song::{OpenError, Song, Track};

use crate::bench::Bench;
use crate::{from_step, on_the_console, opened};

const TICKS: u32 = 6_000;

pub const PIECES: &[(&str, &[u8])] = &[
    (
        "notes that wait, a call and a counted loop",
        &[
            0x81, 2, 60, 100, 24, 0xD4, 3, 62, 90, 12, 0x95, 21, 0, 0, 0xFC, 64, 80, 48, 0xFF, 0,
            0, 0xE1, 200, 0, 65, 70, 6, 0xFD,
        ],
    ),
    (
        "two tracks that repeat over their own length",
        &[
            0xFE, 3, 0, 0x93, 1, 27, 0, 0, 0xC7, 0, 0xE1, 150, 0, 0x81, 1, 60, 127, 30, 0x80, 48,
            0xC4, 40, 0x94, 15, 0, 0, 0xFF, 0xC7, 0, 0x81, 8, 0xA0, 0xC4, 0xCE, 0xFF, 50, 0, 70,
            99, 7, 0x80, 36, 0x94, 31, 0, 0,
        ],
    ),
    (
        "a track opened later, by a track of a higher rank",
        &[
            0xFE, 7, 0, 0x93, 2, 14, 0, 0, 0xC7, 0, 0x80, 100, 0xFF, 0, 0xC7, 0, 61, 100, 200, 0,
            0x93, 1, 31, 0, 0, 0x80, 90, 63, 100, 9, 0xFF, 0x81, 3, 67, 120, 10, 69, 120, 20, 0xFF,
        ],
    ),
    (
        "settings of every kind",
        &[
            0xC0, 10, 0xC1, 90, 0xC2, 110, 0xC3, 0xFE, 0xC4, 0xD8, 0xC5, 12, 0xC6, 80, 0xC9, 50,
            0xCF, 20, 72, 127, 24, 0xCE, 0, 0xCA, 9, 0xCB, 30, 0xCC, 1, 0xCD, 4, 0xE0, 5, 0, 0xE3,
            0x80, 0xFF, 0xD0, 100, 0xD1, 90, 0xD2, 80, 0xD3, 70, 0xD5, 100, 74, 127, 48, 0xC8, 1,
            76, 100, 24, 77, 100, 24, 0xC8, 0, 0x81, 7, 79, 100, 24, 0xFF,
        ],
    ),
    (
        "commands that find an empty or a full pile",
        &[
            0xFD, 0xFC, 0x95, 6, 0, 0, 0x95, 10, 0, 0, 0x95, 14, 0, 0, 0x95, 0, 0, 0, 60, 100, 9,
            0xFF,
        ],
    ),
    (
        "a call that a full pile ignores",
        &[
            0x95, 5, 0, 0, 0xFF, 0x95, 10, 0, 0, 0xFD, 0x95, 15, 0, 0, 0xFD, 0x95, 23, 0, 0, 60,
            100, 9, 0xFD, 70, 100, 9, 0xFD,
        ],
    ),
    (
        "switches given an even value",
        &[
            0xC7, 0, 0xC9, 40, 0xCE, 2, 60, 100, 9, 0x80, 20, 0xC8, 2, 62, 100, 9, 64, 100, 9,
            0x80, 20, 0xFF,
        ],
    ),
    (
        "a loop whose notes wait the first time only",
        &[60, 100, 10, 0xC7, 0, 62, 100, 10, 0x80, 20, 0x94, 0, 0, 0],
    ),
    (
        "a track opened just before a loop",
        &[
            0xFE, 3, 0, 0x93, 1, 17, 0, 0, 60, 100, 9, 0x80, 9, 0x94, 8, 0, 0, 72, 100, 30, 0xFF,
        ],
    ),
    (
        "a track opened by a higher one that another outlives",
        &[
            0xFE, 15, 0, 0x93, 2, 16, 0, 0, 0x93, 3, 24, 0, 0, 0x80, 2, 0xFF, 0x80, 4, 0x93, 1, 28,
            0, 0, 0xFF, 72, 100, 60, 0xFF, 60, 100, 9, 0xFF,
        ],
    ),
];

#[test]
fn an_opened_sequence_writes_the_same_registers() -> Result<(), String> {
    for (name, bytecode) in PIECES {
        let song = opened(bytecode).map_err(|err| format!("{name}: {err}"))?;
        let mut original = Bench::playing(on_the_console(bytecode)?)?;
        let mut again = Bench::playing(from_step(&song, 0)?)?;
        original.advance(TICKS);
        again.advance(TICKS);
        assert!(!original.writes.is_empty(), "{name}");
        assert_eq!(original.writes, again.writes, "{name}");
    }
    Ok(())
}

fn shape(song: &Song) -> Vec<(usize, u32, Option<u32>)> {
    let tracks = song.tracks.iter();
    tracks
        .map(|track| (track.notes().count(), track.head.steps, track.loop_start()))
        .collect()
}

#[test]
fn calls_and_counted_loops_are_unfolded_and_an_endless_one_is_kept() -> Result<(), OpenError> {
    let unfolded = opened(PIECES[0].1)?;
    assert_eq!(shape(&unfolded), [(8, 24 + 3 * 18 + 48, None)]);
    let tempo = |song: &Song| {
        let settings = song.tracks.iter().flat_map(Track::settings);
        let tempo = settings.filter(|(_, name, _)| *name == Name::Tempo);
        tempo.map(|(event, _, v)| (event.at, v)).collect::<Vec<_>>()
    };
    let expected = [36, 54, 72].map(|at| (at, Value::Fixed(200)));
    assert_eq!(tempo(&unfolded), expected);
    let repeated = opened(PIECES[1].1)?;
    assert_eq!(shape(&repeated), [(1, 48, Some(0)), (1, 36, Some(0))]);
    let later = opened(PIECES[2].1)?;
    assert_eq!(shape(&later), [(2, 31, None), (2, 90, None)]);
    Ok(())
}

#[test]
fn a_sequence_that_a_song_cannot_hold_is_refused() {
    let refused = |bytecode: &[u8]| opened(bytecode).err();
    let what = |bytecode: &[u8]| match refused(bytecode) {
        Some(OpenError::Unsupported { at, what }) => Some((at, what)),
        _ => None,
    };
    for (bytecode, expected) in [
        (&[0xA2, 0xFF][..], (0, "a condition")),
        (&[0xB0, 0, 1, 0, 0xFF], (0, "a variable")),
        (&[0xA1, 0xC1, 2, 0xFF], (0, "a variable")),
        (&[0xC1, 90, 0x94, 0, 0, 0], (0, "a loop without a wait")),
        (&[0xD4, 0, 0xFC], (2, "a loop without a wait")),
        (&[60, 100, 0, 0xFF], (0, "a note without an end")),
        (&[60, 200, 9, 0xFF], (0, "a velocity above 127")),
        (&[0xA0, 0x80, 1, 0, 2, 0], (0, "a length that changes")),
        (&[0xD7, 1, 0xFF], (0, "a muted track or a drawn command")),
        (&[0xE1, 0, 0, 0xFF], (0, "a setting out of its range")),
        (
            &[
                0xFE, 7, 0, 0x93, 2, 9, 0, 0, 0xFF, 0x80, 4, 0x93, 1, 17, 0, 0, 0xFF, 60, 100, 9,
                0xFF,
            ],
            (17, "a track opened as the last one ends"),
        ),
        (
            &[0xFE, 3, 0, 0x93, 1, 14, 0, 0, 0x80, 9, 0x94, 3, 0, 0, 0xFF],
            (3, "a track opened by a loop"),
        ),
        (
            &[0xFE, 3, 0, 0x93, 1, 13, 0, 0, 0x93, 1, 13, 0, 0, 0xFF],
            (13, "a track opened twice"),
        ),
    ] {
        assert_eq!(what(bytecode), Some(expected), "{bytecode:02x?}");
    }
    for cut in [&[][..], &[60, 100], &[0x94, 9, 0, 0], &[0x80, 9]] {
        assert!(matches!(refused(cut), Some(OpenError::Format(_))));
    }
    let settings = [0xD4, 200, 0xD4, 200, 0xC0, 1, 0xFC, 0x80, 1, 0xFC, 0xFF];
    let waits = [0xD4, 250, 0xD4, 250, 0x80, 1, 0x80, 1, 0xFC, 0xFC, 0xFF];
    for piece in [&settings[..], &waits] {
        let mut twice = vec![0xFE, 3, 0, 0x93, 1, 8, 0, 0];
        twice.extend(piece);
        assert!(opened(piece).is_ok());
        assert_eq!(refused(&twice), Some(OpenError::TooLarge));
    }
    assert_eq!(
        what(&[0xA0, 0xC4, 9, 0, 4, 0, 0xFF]),
        Some((0, "a setting out of its range"))
    );
    let nested = [
        0xD4, 200, 0xD4, 200, 0xD4, 200, 0xC1, 1, 0xFC, 0xFC, 0xFC, 0xFF,
    ];
    assert_eq!(refused(&nested), Some(OpenError::TooLarge));
    assert_eq!(
        refused(&[0x80, 0xFF, 0xFF, 0x7F, 0xFF]),
        Some(OpenError::TooLarge)
    );
}
