mod frames;

use frames::read;
use playdqmj1_music_mp3::{Mp3, Part, Refused, Settings};

const STUDIO: Settings = Settings {
    sample_rate: 48_000,
    channels: 2,
    bitrate: 320,
    is_variable: false,
};

fn melody(settings: Settings, frames: usize) -> Vec<f32> {
    let channels = usize::from(settings.channels);
    let sample = |at: usize| {
        let (frame, side) = (at / channels, at % channels);
        let seconds = frame as f32 / settings.sample_rate as f32;
        let pitch = [220.0, 331.0][side] * (1.0 + (seconds * 4.0).floor() / 7.0);
        (seconds * pitch * std::f32::consts::TAU).sin() * 0.6
    };
    (0..frames * channels).map(sample).collect()
}

fn encoded(settings: Settings, samples: &[f32], block: usize) -> Result<Vec<u8>, Refused> {
    let mut mp3 = Mp3::new(settings)?;
    let blocks = samples.chunks(block * usize::from(settings.channels));
    let last = blocks.len() - 1;
    let mut opened = None;
    let (mut head, mut file) = (Vec::new(), Vec::new());
    for (at, block) in blocks.enumerate() {
        let Part { head: told, sound } = mp3.encode(block, at == last)?;
        opened.get_or_insert(told.len());
        assert_eq!(told.is_empty(), at != 0 && at != last);
        file.extend(sound);
        head = told;
    }
    assert_eq!(opened, Some(head.len()));
    Ok([head, file].concat())
}

#[test]
fn a_file_lasts_as_long_as_its_sound_at_each_rate() -> Result<(), String> {
    for sample_rate in [44_100, 48_000] {
        for channels in [1, 2] {
            for (bitrate, is_variable) in [(320, false), (128, false), (192, true), (320, true)] {
                let settings = Settings {
                    sample_rate,
                    channels,
                    bitrate,
                    is_variable,
                };
                for frames in [1, 1_151, 4_096, 100_001] {
                    let samples = melody(settings, frames);
                    let file = encoded(settings, &samples, 4_096).map_err(|err| err.to_string())?;
                    let read = read(&file)?;
                    let expected = (sample_rate as usize, usize::from(channels), frames);
                    let found = (read.sample_rate, read.channels, read.samples);
                    assert_eq!(found, expected, "{settings:?}");
                    let is_kept = read.kilobits.iter().all(|each| *each == bitrate.into());
                    assert!(is_variable || is_kept, "{settings:?}");
                }
            }
        }
    }
    Ok(())
}

#[test]
fn a_variable_file_spends_more_when_more_is_asked() -> Result<(), Refused> {
    let mut before = 0;
    for bitrate in [128, 160, 192, 224, 256] {
        let settings = Settings {
            bitrate,
            is_variable: true,
            ..STUDIO
        };
        let len = encoded(settings, &melody(settings, 200_000), 4_096)?.len();
        assert!(len > before, "{bitrate}: {len} {before}");
        before = len;
    }
    Ok(())
}

#[test]
fn the_blocks_do_not_change_the_file() -> Result<(), Refused> {
    let samples = melody(STUDIO, 30_000);
    let whole = encoded(STUDIO, &samples, 30_000)?;
    for block in [100, 1_152, 4_096] {
        assert!(encoded(STUDIO, &samples, block)? == whole, "{block}");
    }
    Ok(())
}

#[test]
fn what_the_format_does_not_take_is_refused() {
    for refused in [
        Settings {
            sample_rate: 32_768,
            ..STUDIO
        },
        Settings {
            bitrate: 190,
            ..STUDIO
        },
        Settings {
            channels: 3,
            ..STUDIO
        },
        Settings {
            channels: 0,
            ..STUDIO
        },
    ] {
        assert!(Mp3::new(refused).is_err(), "{refused:?}");
    }
}
