use playdqmj1_audio::AudioQuality;
use playdqmj1_music_export::{MAX_SECONDS, SampleRate, WavError, WavExport, WavOptions};
use playdqmj1_song::live::{VoiceNames, prepare};
use playdqmj1_song::song::Bank;
use playdqmj1_song::{Instruments, Player, Song, open};

const ONCE: &[u8] = &[0x81, 2, 60, 127, 96, 0xFF];
const REPEATED: &[u8] = &[0xC7, 0, 0x81, 2, 60, 127, 96, 0x80, 96, 0x94, 4, 0, 0];

const fn options(sample_rate: SampleRate, loops: u32, fade_seconds: f64) -> WavOptions {
    WavOptions {
        sample_rate,
        quality: AudioQuality::Classic,
        loops,
        fade_seconds,
    }
}

fn export(bytecode: &[u8], options: &WavOptions) -> Result<Result<WavExport, WavError>, String> {
    let mut song = Song::new(String::new(), Bank::Console, Player::default());
    open(&mut song, bytecode).map_err(|err| err.to_string())?;
    let mut names = VoiceNames::default();
    let sequence = prepare(&song, 0, &Instruments::console(), &mut names);
    let sequence = sequence.map_err(|err| err.to_string())?;
    let sequence = sequence.ok_or("a refused song")?;
    Ok(WavExport::new(&song, sequence, options))
}

fn finished(bytecode: &[u8], options: &WavOptions, slice: usize) -> Result<Vec<u8>, String> {
    let mut export = export(bytecode, options)?.map_err(|err| err.to_string())?;
    let mut before = 0.0;
    while !export.is_done() {
        export.advance(slice);
        assert!(export.progress() >= before);
        before = export.progress();
    }
    assert!((before - 1.0).abs() < f64::EPSILON);
    export
        .into_bytes()
        .ok_or_else(|| String::from("an export that is done has no bytes"))
}

fn seconds(wav: &[u8], rate: SampleRate) -> f64 {
    (wav.len() - 44) as f64 / 4.0 / f64::from(rate.hertz())
}

#[test]
fn the_size_of_the_slices_does_not_change_the_sound() -> Result<(), String> {
    let options = options(SampleRate::Console, 1, 0.0);
    let whole = finished(ONCE, &options, usize::MAX)?;
    let sliced = finished(ONCE, &options, 1_000)?;
    assert_eq!(sliced.len(), whole.len());
    assert!(sliced == whole);
    let length = seconds(&whole, SampleRate::Console);
    assert!((1.0..1.2).contains(&length), "{length}");
    assert!(whole[44..].iter().any(|&byte| byte != 0));
    Ok(())
}

#[test]
fn the_header_describes_the_samples() -> Result<(), String> {
    let wav = finished(REPEATED, &options(SampleRate::Studio, 2, 1.0), 4_096)?;
    let word = |at: usize| {
        wav[at..]
            .first_chunk()
            .map(|word| u32::from_le_bytes(*word))
    };
    assert_eq!((&wav[..4], &wav[8..16]), (&b"RIFF"[..], &b"WAVEfmt "[..]));
    assert_eq!(wav[20..24], [1, 0, 2, 0]);
    assert_eq!([word(24), word(28)], [Some(48_000), Some(192_000)]);
    assert_eq!(wav[32..40], [4, 0, 16, 0, b'd', b'a', b't', b'a']);
    assert_eq!(word(4), Some(wav.len() as u32 - 8));
    assert_eq!(word(40), Some(wav.len() as u32 - 44));
    let length = seconds(&wav, SampleRate::Studio);
    assert!((2.98..3.02).contains(&length), "{length}");
    Ok(())
}

fn sides(wav: &[u8]) -> [Vec<i32>; 2] {
    let frames = wav[44..].as_chunks::<4>().0;
    let side = |at: usize| {
        let samples = frames
            .iter()
            .map(|f| i16::from_le_bytes([f[at], f[at + 1]]));
        samples.map(i32::from).collect()
    };
    [side(0), side(2)]
}

fn peak(side: &[i32], from: f64, to: f64) -> i32 {
    let at = |seconds: f64| ((seconds * 32_768.0) as usize).min(side.len());
    let heard = side[at(from)..at(to)].iter();
    heard.map(|sample| sample.abs()).max().unwrap_or(0)
}

fn level(side: &[i32]) -> i32 {
    let held = side[3_000..13_000].iter();
    held.map(|sample| sample.abs()).sum::<i32>() / 10_000
}

fn heard(bytecode: &[u8], loops: u32, fade_seconds: f64) -> Result<[Vec<i32>; 2], String> {
    let options = options(SampleRate::Console, loops, fade_seconds);
    Ok(sides(&finished(bytecode, &options, 4_096)?))
}

#[test]
fn each_side_has_its_notes_at_the_level_of_the_console() -> Result<(), String> {
    let at = |pan| [0xC0, pan, 0x81, 2, 60, 127, 48, 0xFF];
    let [left, right] = heard(&at(0), 1, 0.0)?;
    let loudest = level(&left);
    assert!((31_500..=32_768).contains(&loudest), "{loudest}");
    assert_eq!(peak(&right, 0.0, 9.0), 0);
    let [left, right] = heard(&at(127), 1, 0.0)?;
    assert_eq!((peak(&left, 0.0, 9.0), level(&right)), (0, loudest));
    let centre = heard(&at(64), 1, 0.0)?.map(|side| level(&side));
    let is_half = |level: &i32| (level * 2 - loudest).abs() * 20 < loudest;
    assert!(centre.iter().all(is_half), "{centre:?} {loudest}");
    Ok(())
}

#[test]
fn a_loop_follows_its_opening_and_fades_evenly() -> Result<(), String> {
    let opened_by_silence = [
        0xC7, 0, 0x81, 2, 0x80, 96, 60, 127, 96, 0x80, 96, 0x94, 6, 0, 0,
    ];
    let [left, _] = heard(&opened_by_silence, 3, 2.0)?;
    let length = left.len() as f64 / 32_768.0;
    assert!((5.98..6.02).contains(&length), "{length}");
    assert_eq!(peak(&left, 0.0, 0.95), 0);
    let full = peak(&left, 1.2, 1.8);
    assert!(full > 10_000);
    assert!(peak(&left, 3.2, 3.9) >= full);
    for (at, share) in [(4.5, 0.75), (5.0, 0.5), (5.5, 0.25)] {
        let faded = f64::from(peak(&left, at - 0.01, at + 0.01)) / f64::from(full);
        assert!((faded - share).abs() < 0.03, "{at}: {faded}");
    }
    assert!(peak(&left, 5.99, 7.0) * 50 < full);
    Ok(())
}

#[test]
fn the_last_notes_are_kept_until_they_are_silent_or_ten_seconds() -> Result<(), String> {
    let released_at = |release| [0xD3, release, 0x81, 2, 60, 127, 48, 0xFF];
    let [quick, _] = heard(&released_at(40), 1, 0.0)?;
    let length = quick.len() as f64 / 32_768.0;
    assert!((6.3..6.7).contains(&length), "{length}");
    assert!(peak(&quick, length - 0.2, length) < 200);
    let [slow, _] = heard(&released_at(0), 1, 0.0)?;
    let length = slow.len() as f64 / 32_768.0;
    assert!((10.49..10.52).contains(&length), "{length}");
    let before = peak(&slow, length - 1.05, length - 1.0);
    assert!(before > 5_000, "{before}");
    assert!(peak(&slow, length - 0.01, length) * 50 < before);
    Ok(())
}

fn lasting(steps: u32) -> Vec<u8> {
    let parts = [14, 7, 0].map(|shift: u32| (steps >> shift & 0x7F) as u8);
    let first = parts.iter().position(|part| *part != 0).unwrap_or(2);
    let [parts @ .., last] = &parts[first..] else {
        return Vec::new();
    };
    let parts = parts.iter().map(|part| part | 0x80);
    [0x81, 2, 0x80]
        .into_iter()
        .chain(parts)
        .chain([*last, 0xFF])
        .collect()
}

#[test]
fn a_file_lasts_1800_seconds_with_its_fade() -> Result<(), String> {
    let console = SampleRate::Console;
    let seconds = |bytecode: &[u8], loops, fade| {
        let export = export(bytecode, &options(console, loops, fade))?;
        let mut export = export.map_err(|err| err.to_string())?;
        export.advance(32_768);
        Ok::<_, String>((1.0 / export.progress()).round())
    };
    let whole = |found: Result<f64, String>, expected: f64| {
        let found = found?;
        assert!((found - expected).abs() < 1.5, "{found} {expected}");
        Ok::<_, String>(())
    };
    whole(seconds(&lasting(96 * 100), 1, 0.0), 110.0)?;
    whole(seconds(&lasting(96 * 1_795), 1, 0.0), 1_800.0)?;
    whole(seconds(REPEATED, 1_739, 60.0), 1_799.0)?;
    let long = "a sound file lasts at most 1800 seconds";
    assert_eq!(seconds(&lasting(96 * 1_802), 1, 0.0), Err(long.to_owned()));
    assert_eq!(seconds(REPEATED, 1_742, 60.0), Err(long.to_owned()));
    Ok(())
}

fn beside_a_loop(second: &[u8]) -> Vec<u8> {
    const LOOPED: &[u8] = &[
        0xFE, 3, 0, 0x93, 1, 21, 0, 0, 0xC7, 0, 0x81, 2, 60, 127, 40, 0x80, 96, 0x94, 12, 0, 0,
    ];
    [LOOPED, second].concat()
}

#[test]
fn a_track_without_a_loop_is_kept_until_it_ends() -> Result<(), String> {
    let once = [&lasting(480)[..5], &[72, 127, 48, 0x80, 48, 0xFF]].concat();
    let song = beside_a_loop(&[&[0xC7, 0], &once[..]].concat());
    for (loops, fade, expected) in [(1, 0.0, 5.5), (2, 1.0, 6.5), (8, 1.0, 9.0)] {
        let [left, _] = heard(&song, loops, fade)?;
        let length = left.len() as f64 / 32_768.0;
        assert!((length - expected).abs() < 0.02, "{loops}: {length}");
        assert!(peak(&left, 5.45, 5.49) > 10_000, "{loops}");
    }
    let console = SampleRate::Console;
    let long = beside_a_loop(&lasting(96 * 1_795));
    assert!(export(&long, &options(console, 1, 4.0))?.is_ok());
    let refused = export(&long, &options(console, 1, 6.0))?;
    assert_eq!(refused.err(), Some(WavError::TooLong));
    Ok(())
}

#[test]
fn loops_of_two_lengths_last_the_turns_of_the_one_that_ends_last() -> Result<(), String> {
    let song = beside_a_loop(&[0xC7, 0, 0x81, 2, 0x80, 0x81, 16, 0x94, 23, 0, 0]);
    for (loops, expected) in [(1, 1.5), (2, 3.0), (3, 4.5)] {
        let [left, _] = heard(&song, loops, 0.0)?;
        let length = left.len() as f64 / 32_768.0;
        assert!((length - expected).abs() < 0.02, "{loops}: {length}");
    }
    Ok(())
}

#[test]
fn a_song_without_a_length_or_too_long_is_refused() -> Result<(), String> {
    let refused =
        |bytecode, options: &WavOptions| Ok::<_, String>(export(bytecode, options)?.err());
    let console = SampleRate::Console;
    assert_eq!(
        refused(&[0xFF], &options(console, 1, 0.0))?,
        Some(WavError::Empty)
    );
    let long = options(console, MAX_SECONDS + 1, 0.0);
    assert_eq!(refused(REPEATED, &long)?, Some(WavError::TooLong));
    let unfinished = export(REPEATED, &options(console, 1, 0.0))?;
    let unfinished = unfinished.map_err(|err| err.to_string())?;
    assert_eq!(unfinished.into_bytes(), None);
    Ok(())
}
