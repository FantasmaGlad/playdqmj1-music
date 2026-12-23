use std::sync::Arc;

use playdqmj1_audio::PreparedSequence;
use playdqmj1_audio::prepared::{Region, SequenceParts, Summary};
use playdqmj1_music_worklet::{MAX_FRAMES, WorkletPlayer};
use playdqmj1_song::Instruments;
use playdqmj1_song::wire::{Message, StudioReport};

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
