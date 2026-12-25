use crate::files::{self, File, export, finished, options, samples};
use playdqmj1_audio::AudioQuality;
use playdqmj1_music_export::{
    Channels, Container, ExportError, MAX_SECONDS, SoundFormat, SoundOptions,
};
use playdqmj1_song::Pace;
use playdqmj1_song::pace::{seconds_of, ticks_within};

const CONSOLE: u32 = 32_768;
const STUDIO: u32 = 48_000;
const ONCE: &[u8] = &[0x81, 2, 60, 127, 96, 0xFF];
const REPEATED: &[u8] = &[0xC7, 0, 0x81, 2, 60, 127, 96, 0x80, 96, 0x94, 4, 0, 0];

fn seconds(wav: &[u8], rate: u32) -> f64 {
    (wav.len() - 44) as f64 / 4.0 / f64::from(rate)
}

#[test]
fn the_header_describes_the_samples() -> Result<(), String> {
    let wav = finished(REPEATED, &options(STUDIO, 2, 1.0))?;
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
    let length = seconds(&wav, STUDIO);
    assert!((2.98..3.02).contains(&length), "{length}");
    Ok(())
}

#[test]
fn a_sample_is_rounded_to_the_nearest_of_16_bits() {
    let step = 1.0 / 32_768.0;
    for (sample, expected) in [
        (0.0, 0),
        (1.4 * step, 1),
        (1.6 * step, 2),
        (-1.6 * step, -2),
        (0.5, 16_384),
        (-1.0, i16::MIN),
        (1.0, i16::MAX),
        (-1.5, i16::MIN),
    ] {
        let wav = Container::Wav.encode(&[sample]);
        assert_eq!(wav, i16::to_le_bytes(expected), "{sample}");
        let aiff = Container::Aiff.encode(&[sample]);
        assert_eq!(aiff, i16::to_be_bytes(expected), "{sample}");
    }
}

#[test]
fn a_file_holds_the_whole_of_the_last_loop() -> Result<(), String> {
    let song = files::song_of(REPEATED)?;
    for (rate, loops) in [(CONSOLE, 1), (CONSOLE, 2), (44_100, 3), (STUDIO, 4)] {
        let steps = u64::from(song.steps()) * u64::from(loops);
        let tick = Pace::new(&song, 0).tick_within(steps, ticks_within(MAX_SECONDS));
        let exact = seconds_of(tick.ok_or("a song too long")?) * f64::from(rate);
        assert!(exact.fract() > 0.0, "{exact}");
        let told = files::estimated(REPEATED, &options(rate, loops, 0.0))?;
        let told = told.map_err(|err| err.to_string())?.seconds * f64::from(rate);
        assert!(
            (0.0..1.0).contains(&(told.round() - exact)),
            "{told} {exact}"
        );
    }
    Ok(())
}

fn sides(wav: &[u8]) -> [Vec<i32>; 2] {
    let sounds = samples(&wav[44..], i16::from_le_bytes);
    let side = |at: usize| sounds.iter().skip(at).step_by(2).copied().collect();
    [side(0), side(1)]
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
    let options = options(CONSOLE, loops, fade_seconds);
    Ok(sides(&finished(bytecode, &options)?))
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
    let seconds = |bytecode: &[u8], loops, fade| {
        let told = files::estimated(bytecode, &options(CONSOLE, loops, fade))?;
        Ok::<_, String>(told.map_err(|err| err.to_string())?.seconds)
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
    let long = beside_a_loop(&lasting(96 * 1_795));
    assert!(export(&long, &options(CONSOLE, 1, 4.0))?.is_ok());
    let refused = export(&long, &options(CONSOLE, 1, 6.0))?;
    assert_eq!(refused.err(), Some(ExportError::TooLong));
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
        |bytecode, options: &SoundOptions| Ok::<_, String>(export(bytecode, options)?.err());
    assert_eq!(
        refused(&[0xFF], &options(CONSOLE, 1, 0.0))?,
        Some(ExportError::Empty)
    );
    let long = options(CONSOLE, MAX_SECONDS + 1, 0.0);
    assert_eq!(refused(REPEATED, &long)?, Some(ExportError::TooLong));
    Ok(())
}

#[test]
fn a_song_that_ends_alone_has_the_header_of_what_was_written() -> Result<(), String> {
    for container in [Container::Wav, Container::Aiff] {
        let mut options = options(CONSOLE, 1, 0.0);
        options.format = SoundFormat::Pcm(container);
        let told = files::estimated(ONCE, &options)?.map_err(|err| err.to_string())?;
        let file = finished(ONCE, &options)?;
        assert!(!told.exact && (file.len() as u64) < told.bytes);
        let File { frames, sound, .. } = files::read(&file)?;
        assert_eq!(frames, sound.len() / 2);
        let seconds = frames as f64 / f64::from(CONSOLE);
        assert!((1.0..1.2).contains(&seconds), "{seconds}");
        assert!(sound.iter().any(|sample| *sample != 0));
    }
    Ok(())
}

#[test]
fn both_containers_hold_the_same_sound_at_each_rate() -> Result<(), String> {
    for rate in [CONSOLE, 44_100, STUDIO] {
        for channels in [Channels::Mono, Channels::Stereo] {
            let mut options = options(rate, 1, 0.5);
            options.channels = channels;
            let wav = files::read(&finished(REPEATED, &options)?)?;
            options.format = SoundFormat::Pcm(Container::Aiff);
            let aiff = files::read(&finished(REPEATED, &options)?)?;
            assert!(wav == aiff, "{rate} {channels:?}");
            assert_eq!((wav.rate, wav.channels), (rate, channels.count()));
            assert_eq!(wav.sound.len(), wav.frames * wav.channels);
        }
    }
    Ok(())
}

#[test]
fn one_channel_is_the_mean_of_the_two() -> Result<(), String> {
    let panned = [
        0xC0, 90, 0xC7, 0, 0x81, 2, 60, 127, 96, 0x80, 96, 0x94, 6, 0, 0,
    ];
    for quality in [AudioQuality::Classic, AudioQuality::Ultra] {
        let mut options = options(STUDIO, 1, 0.5);
        options.quality = quality;
        let both = files::read(&finished(&panned, &options)?)?;
        options.channels = Channels::Mono;
        let one = files::read(&finished(&panned, &options)?)?;
        let pairs = both.sound.as_chunks::<2>().0;
        assert_eq!((one.channels, one.sound.len()), (1, pairs.len()));
        assert!(
            pairs
                .iter()
                .any(|[left, right]| (left - right).abs() > 1_000)
        );
        for (one, [left, right]) in one.sound.iter().zip(pairs) {
            assert!((2 * one - left - right).abs() <= 2, "{one} {left} {right}");
        }
    }
    Ok(())
}
