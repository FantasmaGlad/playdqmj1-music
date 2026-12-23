use std::sync::Arc;

use playdqmj1_audio::AudioCommand;
use playdqmj1_audio::prepared::{SequenceParts, Summary, Wave, WaveFormat};
use playdqmj1_audio::{PreparedSequence, prepared::Region};
use playdqmj1_core::formats::audio::sbnk::NotePatch;
use playdqmj1_core::formats::audio::wave::PcmWave;
use playdqmj1_song::live::{Voice, VoiceName, VoiceNames, prepare, preview};
use playdqmj1_song::song::{Bank, MAX_STEPS};
use playdqmj1_song::wire::Message;
use playdqmj1_song::{
    Editor, Event, InstrumentKind, Instruments, Kind, Name, Note, Placed, Player, Song, Value,
    budget,
};

use crate::{opened, with};

const fn square() -> NotePatch {
    NotePatch {
        kind: 2,
        wave: 0,
        wave_archive: 0,
        base_key: 60,
        attack: 127,
        decay: 127,
        sustain: 127,
        release: 127,
        pan: 64,
    }
}

fn wave_bank() -> Result<Instruments, String> {
    let wave = |timer| Wave {
        start: 0,
        address: u32::from(timer),
        length_words: 4,
        loop_words: 0,
        timer,
        format: WaveFormat::Pcm16,
        loops: true,
    };
    let region = |low_key, high_key, wave| Region {
        low_key,
        high_key,
        patch: NotePatch {
            kind: 1,
            wave,
            wave_archive: 0,
            base_key: 60,
            attack: 127,
            decay: 127,
            sustain: 127,
            release: 127,
            pan: 64,
        },
    };
    let mut parts = SequenceParts {
        programs: vec![vec![region(0, 59, 0), region(60, 127, 1)], Vec::new()],
        bytecode: &[0xFF],
        ..SequenceParts::default()
    };
    for timer in [500, 900] {
        let pcm = PcmWave {
            samples: vec![1_000; 8],
            loop_start: 0,
            loops: true,
            sample_rate: 32_000,
        };
        parts.push_wave(wave(timer), &pcm).ok_or("a refused wave")?;
    }
    let sequence = PreparedSequence::encode(&parts).ok_or("a refused bank")?;
    Ok(Instruments::of(&sequence, 2))
}

fn song(keys: &[u8], voices: u16) -> Result<(Song, u32), String> {
    let player = Player {
        voices,
        ..Player::default()
    };
    let mut editor = Editor::new(Song::new(String::new(), Bank::Console, player));
    let track = editor
        .add_track(String::new(), 0)
        .map_err(|e| e.to_string())?;
    let notes: Vec<Placed> = keys
        .iter()
        .map(|&key| Placed {
            at: 24,
            note: Note {
                key,
                velocity: 100,
                length: 24,
            },
        })
        .collect();
    editor.add_notes(track, &notes).map_err(|e| e.to_string())?;
    Ok((editor.song, track))
}

#[test]
fn a_wave_names_its_track_and_its_key() -> Result<(), String> {
    let (mut song, track) = song(&[40, 64], u16::MAX)?;
    let instruments = wave_bank()?;
    let mut names = VoiceNames::default();
    let prepared = |song: &Song, names: &mut VoiceNames| {
        let sequence = prepare(song, 0, &instruments, names).map_err(|e| e.to_string())?;
        sequence.ok_or_else(|| String::from("a refused song"))
    };
    let first = prepared(&song, &mut names)?;
    let voice_of = |sequence: &PreparedSequence, key| {
        let patch = sequence.resolve(0, key)?;
        let timer = sequence.wave(patch.wave)?.timer;
        Some((names.voice(patch.wave)?, timer))
    };
    let voice = |key| Voice::Named(VoiceName { track, key });
    assert_eq!(voice_of(&first, 40), Some((voice(40), 500)));
    assert_eq!(voice_of(&first, 64), Some((voice(64), 900)));
    assert_eq!(voice_of(&first, 41), None);
    let index = first.resolve(0, 64).map(|patch| patch.wave);
    song.tracks[0]
        .events
        .retain(|e| e.note().is_none_or(|n| n.key != 40));
    let second = prepared(&song, &mut names)?;
    assert_eq!(second.resolve(0, 64).map(|patch| patch.wave), index);
    let index = index.ok_or("no wave")?;
    names.retire();
    assert_eq!(names.voice(index), None);
    prepared(&song, &mut names)?;
    assert_eq!(names.voice(index), None);
    Ok(())
}

#[test]
fn each_wave_keeps_its_sound_when_the_names_run_out() -> Result<(), String> {
    const NAMES: usize = 16_384;
    let (song, _) = song(&[40, 64], u16::MAX)?;
    let instruments = wave_bank()?;
    let mut names = VoiceNames::default();
    let mut other = song.clone();
    let mut known = None;
    for id in 1_000..=1_000 + NAMES as u32 / 2 {
        other.tracks[0].id = id;
        let sequence = prepare(&other, 0, &instruments, &mut names);
        let sequence = sequence
            .map_err(|e| e.to_string())?
            .ok_or("a refused song")?;
        let sounds = [40, 64].map(|key| {
            let patch = sequence.resolve(0, key)?;
            Some((sequence.wave(patch.wave)?.timer, names.voice(patch.wave)))
        });
        let [Some((500, low)), Some((900, high))] = sounds else {
            return Err(format!("{id}: {sounds:?}"));
        };
        let is_named = id < 1_000 + NAMES as u32 / 2;
        assert_eq!(
            (low.is_some(), high.is_some()),
            (is_named, is_named),
            "{id}"
        );
        known = known.or(low);
    }
    let first = VoiceName {
        track: 1_000,
        key: 40,
    };
    assert_eq!(known, Some(Voice::Named(first)));
    Ok(())
}

#[test]
fn a_preview_plays_the_instrument_and_the_settings_of_its_track() -> Result<(), String> {
    let (mut song, _) = song(&[40], 0x0FFF)?;
    let mut editor = Editor::new(song.clone());
    let track = song.tracks[0].id;
    editor
        .set(track, 0, Name::Transpose, Value::Fixed(12))
        .map_err(|e| e.to_string())?;
    song = editor.song;
    let instruments = wave_bank()?;
    let sequence = preview(&song, &song.tracks[0], 0, (3, 50, 90), &instruments);
    let sequence = sequence
        .map_err(|e| e.to_string())?
        .ok_or("a refused key")?;
    let summary = sequence.summary();
    assert_eq!((summary.player, summary.voices), (19, 0x0FFF));
    let patch = sequence.resolve(0, 62).ok_or("no instrument")?;
    assert_eq!(patch.wave, 3);
    assert_eq!(sequence.wave(3).map(|wave| wave.timer), Some(900));
    let names = VoiceNames::default();
    assert_eq!(names.voice(3), Some(Voice::Preview(3)));
    Ok(())
}

#[test]
fn the_notes_that_find_no_voice_are_named() -> Result<(), String> {
    let console = Instruments::console();
    let (six, _) = song(&[60, 61, 62, 63, 64, 65], u16::MAX)?;
    let found = budget(&six, &console).map_err(|e| e.to_string())?;
    assert_eq!((found.voices_peak, found.voices_limit), (6, 16));
    assert!(found.lost.is_empty() && !found.truncated);
    let (four, track) = song(&[60, 61, 62, 63, 64, 65], 0x0FFF)?;
    let found = budget(&four, &console).map_err(|e| e.to_string())?;
    assert_eq!((found.voices_peak, found.voices_limit), (4, 12));
    assert_eq!(found.lost.len(), 2);
    assert!(found.lost.iter().all(|lost| lost.track == track));
    let mut muted = four;
    muted.tracks[0].head.muted = true;
    let found = budget(&muted, &console).map_err(|e| e.to_string())?;
    assert_eq!((found.voices_peak, found.lost.len()), (0, 0));
    Ok(())
}

#[test]
fn a_transposed_note_keeps_its_wave() -> Result<(), String> {
    let (song, _) = song(&[50], u16::MAX)?;
    let mut editor = Editor::new(song);
    let track = editor.song.tracks[0].id;
    let up = editor.set(track, 0, Name::Transpose, Value::Fixed(12));
    up.map_err(|err| err.to_string())?;
    let mut names = VoiceNames::default();
    let sequence = prepare(&editor.song, 0, &wave_bank()?, &mut names);
    let sequence = sequence
        .map_err(|e| e.to_string())?
        .ok_or("a refused song")?;
    let patch = sequence.resolve(0, 62).ok_or("no instrument")?;
    assert_eq!(sequence.wave(patch.wave).map(|wave| wave.timer), Some(900));
    let name = VoiceName { track, key: 62 };
    assert_eq!(names.voice(patch.wave), Some(Voice::Named(name)));
    Ok(())
}

#[test]
fn a_bank_is_a_kit_when_each_key_has_its_own_sound() -> Result<(), String> {
    let kinds = |keys: [(u8, u8); 2]| {
        let regions = keys.map(|(low_key, high_key)| Region {
            low_key,
            high_key,
            patch: NotePatch {
                wave: low_key.into(),
                ..square()
            },
        });
        let parts = SequenceParts {
            programs: vec![regions.to_vec()],
            bytecode: &[0xFF],
            ..SequenceParts::default()
        };
        let bank = PreparedSequence::encode(&parts).ok_or("a refused bank")?;
        let list = Instruments::of(&bank, 1);
        let kinds = list.list().map(|its| (its.kind, its.low_key, its.high_key));
        Ok::<Vec<_>, String>(kinds.collect())
    };
    assert_eq!(kinds([(3, 3), (4, 4)])?, [(InstrumentKind::Drums, 3, 4)]);
    assert_eq!(kinds([(3, 3), (4, 9)])?, [(InstrumentKind::Split, 3, 9)]);
    Ok(())
}

#[test]
fn the_console_offers_its_generators() {
    let list: Vec<_> = Instruments::console().list().collect();
    let kinds: Vec<InstrumentKind> = list.iter().map(|instrument| instrument.kind).collect();
    assert_eq!(kinds[..8], [InstrumentKind::Square; 8]);
    assert_eq!(kinds[8..], [InstrumentKind::Noise]);
}

#[test]
fn a_message_crosses_as_bytes_and_a_bad_one_is_refused() -> Result<(), String> {
    let sequence = |player| {
        let summary = Summary {
            player,
            ..Summary::default()
        };
        let sequence = with(&Instruments::console(), summary, &[0xFF]);
        sequence.map(Arc::new).ok_or("a refused sequence")
    };
    let play = |sequence| Message::PlayAt {
        serial: 7,
        frame: 1 << 40,
        sequence,
    };
    for message in [
        play(sequence(0)?),
        Message::StopSong,
        Message::Audio(AudioCommand::StopAll),
    ] {
        let (tag, payload) = message.clone().into_parts();
        assert_eq!(Message::from_parts(tag, payload), Some(message));
    }
    let (tag, payload) = play(sequence(3)?).into_parts();
    assert_eq!(Message::from_parts(tag, payload), None);
    let (tag, payload) = play(sequence(0)?).into_parts();
    for len in 0..payload.len() {
        assert_eq!(Message::from_parts(tag, payload[..len].to_vec()), None);
    }
    assert_eq!(Message::from_parts(65, vec![0]), None);
    assert_eq!(Message::from_parts(200, Vec::new()), None);
    Ok(())
}

#[test]
fn a_short_loop_full_of_settings_is_checked_in_a_bounded_time() -> Result<(), String> {
    let mut song = opened(&[60, 127, 96, 0xFF]).map_err(|err| err.to_string())?;
    let mut short = song.tracks[0].clone();
    song.tracks[0].head.steps = 1 << 20;
    let event = |id, kind| Event { id, at: 0, kind };
    let pan = |id: u32| {
        let value = Value::Fixed((id % 128).cast_signed());
        let name = Name::Pan;
        event(id, Kind::Setting { name, value })
    };
    (short.id, short.head.steps) = (900, 1);
    short.events = vec![event(1_000, Kind::Loop)];
    short.events.extend((2_000..62_000).map(pan));
    song.tracks.push(short);
    let found = budget(&song, &Instruments::console()).map_err(|err| err.to_string())?;
    assert!(found.truncated);
    Ok(())
}

fn with_a_short_loop_of(settings: u32, name: Name, steps: u32) -> Result<Song, String> {
    let mut song = opened(&[60, 127, 96, 0xFF]).map_err(|err| err.to_string())?;
    let mut short = song.tracks[0].clone();
    song.tracks[0].head.steps = steps;
    (short.id, short.head.steps) = (900, 1);
    let event = |id, kind| Event { id, at: 0, kind };
    let value = Value::Fixed(120);
    let settings = (0..settings).map(|id| event(1_001 + id, Kind::Setting { name, value }));
    short.events = [event(1_000, Kind::Loop)]
        .into_iter()
        .chain(settings)
        .collect();
    song.tracks.push(short);
    Ok(song)
}

#[test]
fn a_loop_of_one_step_full_of_tempos_does_not_hold_the_budget() -> Result<(), String> {
    let console = Instruments::console();
    let found = |settings, steps| {
        let song = with_a_short_loop_of(settings, Name::Tempo, steps)?;
        budget(&song, &console).map_err(|err| err.to_string())
    };
    let hostile = found(60_000, MAX_STEPS)?;
    assert!(hostile.truncated && hostile.halted);
    let heavy = found(1_000, MAX_STEPS)?;
    assert!(heavy.truncated && !heavy.halted);
    let light = found(1, 960)?;
    assert!(!light.truncated && !light.halted);
    assert_eq!(light.voices_peak, 1);
    Ok(())
}

#[test]
fn a_step_that_the_console_cannot_read_is_told() -> Result<(), String> {
    let console = Instruments::console();
    for (settings, halted) in [(2_000, false), (6_000, true)] {
        let song = with_a_short_loop_of(settings, Name::Pan, 960)?;
        let found = budget(&song, &console).map_err(|err| err.to_string())?;
        assert_eq!(found.halted, halted, "{settings}");
    }
    Ok(())
}
