use std::sync::Arc;

use playdqmj1_audio::prepared::{Region, SequenceParts, Summary};
use playdqmj1_audio::{AudioCommand, AudioQuality, MasterVolume, PreparedSequence};
use playdqmj1_music_worklet::{MAX_FRAMES, WorkletPlayer};
use playdqmj1_song::wire::{Message, StudioReport};
use playdqmj1_song::{FrameClock, Instruments};

const HELD_NOTE: [u8; 8] = [60, 127, 0xFF, 0x7F, 0x80, 0xFF, 0x7F, 0xFF];

fn play(serial: u32, frame: u64, bytecode: &[u8]) -> Result<(u8, Vec<u8>), String> {
    let summary = Summary {
        volume: 127,
        voice_priority: 64,
        ..Summary::default()
    };
    let patch = Instruments::console()
        .resolve(0, 60)
        .ok_or("no generator")?;
    let region = Region {
        low_key: 0,
        high_key: 127,
        patch,
    };
    let sequence = PreparedSequence::encode(&SequenceParts {
        summary,
        programs: vec![vec![region]],
        bytecode,
        ..SequenceParts::default()
    });
    let sequence = Arc::new(sequence.ok_or("a refused sequence")?);
    let message = Message::PlayAt {
        serial,
        frame,
        sequence,
    };
    Ok(message.into_parts())
}

fn report(player: &mut WorkletPlayer) -> Result<StudioReport, String> {
    StudioReport::from_words(&player.report()).ok_or_else(|| String::from("a refused report"))
}

#[test]
fn a_song_starts_at_its_frame_and_replaces_the_one_before() -> Result<(), String> {
    let mut player = WorkletPlayer::new(48_000)?;
    let (tag, payload) = play(1, 0, &HELD_NOTE)?;
    assert!(player.apply(tag, payload));
    player.render(128);
    let (tag, payload) = play(2, 1_000, &HELD_NOTE)?;
    assert!(player.apply(tag, payload));
    for _ in 0..6 {
        player.render(128);
        assert_eq!(report(&mut player)?.serial, 1);
    }
    player.render(MAX_FRAMES);
    let now = report(&mut player)?;
    assert_eq!((now.serial, now.started, now.ended), (2, Some(1_000), None));
    let (tag, payload) = Message::StopSong.into_parts();
    assert!(player.apply(tag, payload));
    let frames = 7 * 128 + MAX_FRAMES as u64;
    assert_eq!(report(&mut player)?.ended, Some(frames));
    player.render(128);
    assert_eq!(report(&mut player)?.ended, Some(frames));
    Ok(())
}

#[test]
fn a_song_that_ends_alone_says_when() -> Result<(), String> {
    let mut player = WorkletPlayer::new(48_000)?;
    let (tag, payload) = play(1, 0, &[0x80, 9, 0xFF])?;
    assert!(player.apply(tag, payload));
    player.render(128);
    assert_eq!(report(&mut player)?.ended, None);
    for _ in 0..100 {
        player.render(128);
    }
    let ended = report(&mut player)?.ended;
    assert!(ended.is_some_and(|frame| frame > 128), "{ended:?}");
    Ok(())
}

#[test]
fn a_song_stopped_before_its_frame_never_starts() -> Result<(), String> {
    let mut player = WorkletPlayer::new(48_000)?;
    let (tag, payload) = play(1, 500, &HELD_NOTE)?;
    assert!(player.apply(tag, payload));
    let (tag, payload) = Message::StopSong.into_parts();
    assert!(player.apply(tag, payload));
    player.render(MAX_FRAMES);
    let now = report(&mut player)?;
    assert_eq!((now.serial, now.started, now.ended), (0, None, None));
    assert!(now.voices.iter().all(|voice| !voice.is_busy));
    Ok(())
}

#[test]
fn a_silence_cuts_what_fades_and_keeps_the_settings() -> Result<(), String> {
    const BEFORE: u64 = 200 * 128;
    let mut player = WorkletPlayer::new(48_000)?;
    let stop_all = || Message::Audio(AudioCommand::StopAll).into_parts();
    for setting in [
        AudioCommand::SetQuality(AudioQuality::High),
        AudioCommand::SetMasterVolume(MasterVolume::from_step(7).unwrap_or_default()),
    ] {
        let (tag, payload) = Message::Audio(setting).into_parts();
        assert!(player.apply(tag, payload));
    }
    assert!(!player.apply(99, Vec::new()));
    let (tag, payload) = play(1, 0, &[0xD3, 0, 60, 127, 1, 0xFF])?;
    assert!(player.apply(tag, payload));
    for _ in 0..200 {
        player.render(128);
    }
    let fading = report(&mut player)?;
    assert!(fading.ended.is_some() && fading.voices.iter().any(|voice| voice.is_busy));
    let (tag, payload) = play(2, 1 << 40, &HELD_NOTE)?;
    assert!(player.apply(tag, payload));
    let (tag, payload) = stop_all();
    assert!(player.apply(tag, payload));
    player.render(MAX_FRAMES);
    let cut = report(&mut player)?;
    assert!(cut.voices.iter().all(|voice| !voice.is_busy));
    assert_eq!((cut.started, cut.ended), (fading.started, fading.ended));
    assert_eq!(cut.player.rejected_commands, 1);
    assert_eq!(cut.player.master_volume, MasterVolume::from_step(7));
    let metrics = cut.player.metrics.ok_or("no metrics")?;
    assert_eq!(metrics.quality, AudioQuality::High);
    assert_eq!(metrics.frames_rendered, BEFORE + MAX_FRAMES as u64);
    let (tag, payload) = stop_all();
    assert!(player.apply(tag, payload));
    let metrics = report(&mut player)?.player.metrics;
    let frames = metrics.map(|metrics| metrics.frames_rendered);
    assert_eq!(frames, Some(BEFORE + MAX_FRAMES as u64));
    let (tag, payload) = play(3, 0, &HELD_NOTE)?;
    assert!(player.apply(tag, payload));
    player.render(MAX_FRAMES);
    let again = report(&mut player)?;
    let start = BEFORE + MAX_FRAMES as u64;
    assert_eq!((again.serial, again.started), (3, Some(start)));
    player.render(MAX_FRAMES);
    let heard = report(&mut player)?;
    assert!(heard.voices.iter().any(|voice| voice.is_busy));
    Ok(())
}

fn ticks_to_a_late_note(player: &mut WorkletPlayer, started: u64) -> Result<[u64; 2], String> {
    const LATE_NOTE: [u8; 10] = [0x80, 9, 60, 127, 0xFF, 0x7F, 0x80, 0xFF, 0x7F, 0xFF];
    let (tag, payload) = play(2, 0, &LATE_NOTE)?;
    assert!(player.apply(tag, payload));
    let clock = FrameClock::new(48_000);
    for _ in 0..48_000 {
        player.render(1);
        let now = report(player)?;
        assert_eq!((now.serial, now.started), (2, Some(started)));
        if now.voices.iter().any(|voice| voice.is_busy) {
            let frames = now.player.metrics.map_or(0, |m| m.frames_rendered);
            return Ok([frames - 1, frames].map(|at| clock.ticks(started, at)));
        }
    }
    Err(String::from("the note is not heard"))
}

#[test]
fn a_song_after_a_silence_keeps_the_time_that_the_page_reads() -> Result<(), String> {
    let [before, first] = ticks_to_a_late_note(&mut WorkletPlayer::new(48_000)?, 0)?;
    assert_eq!(before + 1, first);
    for frames in (900..2_800).step_by(311) {
        let mut player = WorkletPlayer::new(48_000)?;
        let (tag, payload) = play(1, 0, &HELD_NOTE)?;
        assert!(player.apply(tag, payload));
        for _ in 0..frames {
            player.render(1);
        }
        let (tag, payload) = Message::Audio(AudioCommand::StopAll).into_parts();
        assert!(player.apply(tag, payload));
        player.render(1);
        let silent = report(&mut player)?;
        assert_eq!((silent.started, silent.ended), (Some(0), Some(frames)));
        let late = ticks_to_a_late_note(&mut player, frames + 1)?;
        assert_eq!(late, [before, first], "{frames}");
    }
    Ok(())
}

#[test]
fn a_silence_forgets_the_start_that_waits() -> Result<(), String> {
    for is_silenced in [false, true] {
        let mut player = WorkletPlayer::new(48_000)?;
        for (serial, frame) in [(1, 0), (2, 3 * MAX_FRAMES as u64)] {
            let (tag, payload) = play(serial, frame, &HELD_NOTE)?;
            assert!(player.apply(tag, payload));
            player.render(MAX_FRAMES);
        }
        if is_silenced {
            let (tag, payload) = Message::Audio(AudioCommand::StopAll).into_parts();
            assert!(player.apply(tag, payload));
        }
        for _ in 0..6 {
            player.render(MAX_FRAMES);
        }
        let later = report(&mut player)?;
        let is_heard = later.voices.iter().any(|voice| voice.is_busy);
        let expected = if is_silenced { (false, 1) } else { (true, 2) };
        assert_eq!((is_heard, later.serial), expected);
    }
    Ok(())
}

#[test]
fn a_song_that_the_driver_halts_stays_counted_after_a_silence() -> Result<(), String> {
    let mut player = WorkletPlayer::new(48_000)?;
    let (tag, payload) = play(1, 0, &[0x94, 0, 0, 0])?;
    assert!(player.apply(tag, payload));
    player.render(MAX_FRAMES);
    player.render(MAX_FRAMES);
    assert_eq!(report(&mut player)?.player.rejected_commands, 1);
    let (tag, payload) = play(2, 0, &HELD_NOTE)?;
    assert!(player.apply(tag, payload));
    player.render(MAX_FRAMES);
    let (tag, payload) = Message::Audio(AudioCommand::StopAll).into_parts();
    assert!(player.apply(tag, payload));
    let silent = report(&mut player)?.player;
    assert_eq!(silent.rejected_commands, 1);
    assert_eq!(
        silent.metrics.map(|metrics| metrics.frames_rendered),
        Some(3 * MAX_FRAMES as u64)
    );
    Ok(())
}

#[test]
fn a_song_replaced_a_hundred_times_still_starts() -> Result<(), String> {
    let mut player = WorkletPlayer::new(48_000)?;
    for serial in 1..=100 {
        let (tag, payload) = play(serial, 0, &HELD_NOTE)?;
        assert!(player.apply(tag, payload));
        player.render(MAX_FRAMES);
        player.render(MAX_FRAMES);
        let now = report(&mut player)?;
        assert_eq!((now.serial, now.player.rejected_commands), (serial, 0));
        assert!(now.voices.iter().any(|voice| voice.is_busy), "{serial}");
    }
    Ok(())
}

#[test]
fn a_malformed_message_is_counted_and_rendering_is_bounded() -> Result<(), String> {
    let mut player = WorkletPlayer::new(48_000)?;
    for (tag, payload) in [
        (1, vec![0; 64]),
        (64, vec![0; 40]),
        (65, vec![1]),
        (99, vec![]),
    ] {
        assert!(!player.apply(tag, payload));
    }
    assert_eq!(report(&mut player)?.player.rejected_commands, 4);
    assert_eq!(player.render(MAX_FRAMES * 4), MAX_FRAMES);
    for rate in [0, 7_999, 192_001] {
        assert!(WorkletPlayer::new(rate).is_err());
    }
    Ok(())
}
