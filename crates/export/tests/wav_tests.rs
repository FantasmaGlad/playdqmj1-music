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
