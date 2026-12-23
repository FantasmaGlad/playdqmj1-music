use playdqmj1_song::file::{load, save};
use playdqmj1_song::song::{Bank, Kind, MAX_STEPS};
use playdqmj1_song::{
    EditError, Editor, Event, LoopStart, Name, Note, NoteUpdate, OwnPrograms, Placed, Player, Song,
    TrackUpdate, Value, compile,
};

use crate::opened;
use crate::opening::PIECES;

#[derive(Debug)]
pub struct Dice(u64);

impl Dice {
    pub const fn new(seed: u64) -> Self {
        Self(seed)
    }

    fn below(&mut self, most: u32) -> u32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        ((self.0 >> 32) as u32) % most
    }

    fn some<T>(&mut self, value: T) -> Option<T> {
        (self.below(2) == 0).then_some(value)
    }

    fn step(&mut self) -> u32 {
        match self.below(12) {
            0 => MAX_STEPS - self.below(3),
            1 => self.below(2_000),
            _ => self.below(12) * 8,
        }
    }

    fn note(&mut self) -> Note {
        Note {
            key: self.below(128) as u8,
            velocity: 1 + self.below(127) as u8,
            length: 1 + self.step(),
        }
    }
}

fn some_ids(dice: &mut Dice, song: &Song, track: u32, is_its: fn(&Event) -> bool) -> Vec<u32> {
    let events = song.track(track).map_or(&[][..], |track| &track.events);
    let mut ids: Vec<u32> = events
        .iter()
        .filter(|event| is_its(event))
        .map(|event| event.id)
        .collect();
    for index in (1..ids.len()).rev() {
        ids.swap(index, dice.below(index as u32 + 1) as usize);
    }
    ids.truncate(1 + dice.below(5) as usize);
    ids
}

fn setting(dice: &mut Dice) -> (Name, Value) {
    let name = Name::ALL[dice.below(Name::ALL.len() as u32) as usize];
    let traits = name.traits();
    let value = |dice: &mut Dice| dice.below(130).cast_signed().clamp(traits.low, traits.high);
    let (first, second) = (value(dice), value(dice));
    if traits.drawn && dice.below(3) == 0 {
        let (min, max) = (first.min(second) as i16, first.max(second) as i16);
        return (name, Value::Drawn { min, max });
    }
    (name, Value::Fixed(first))
}

fn change(editor: &mut Editor, dice: &mut Dice) -> Result<(), EditError> {
    let tracks = &editor.song.tracks;
    let track = tracks.get(dice.below(tracks.len().max(1) as u32) as usize);
    let track = track.map_or(0, |track| track.id);
    let start = |dice: &mut Dice| match dice.below(4) {
        0 => LoopStart::Never,
        _ => LoopStart::At(dice.step()),
    };
    match dice.below(24) {
        0 => drop(editor.add_track(String::from("a"), 3)?),
        1 if tracks.len() > 1 => editor.remove_track(track)?,
        2 => {
            let (start, steps) = (start(dice), dice.step());
            editor.repeat(start, dice.some(steps))?;
        }
        3 | 4 => {
            let (program, start, steps) = (dice.below(9) as u16, start(dice), dice.step());
            let update = TrackUpdate {
                program: dice.some(program),
                loop_start: dice.some(start),
                steps: dice.some(steps),
                ..TrackUpdate::default()
            };
            editor.update_track(track, update)?;
        }
        5..=7 => drop(editor.undo()),
        8 => drop(editor.redo()),
        9..=12 => {
            let (name, value) = setting(dice);
            editor.set(track, dice.step(), name, value)?;
        }
        13 => {
            let ids = some_ids(dice, &editor.song, track, |event| event.setting().is_some());
            editor.remove_events(track, &ids, |event| event.setting().is_some())?;
        }
        14 => {
            let ids = some_ids(dice, &editor.song, track, |event| event.note().is_some());
            editor.remove_events(track, &ids, |event| event.note().is_some())?;
        }
        15..=18 => {
            let ids = some_ids(dice, &editor.song, track, |event| event.note().is_some());
            let updates = ids.iter().map(|&id| {
                let (at, note) = (dice.step(), dice.note());
                NoteUpdate {
                    id,
                    at: dice.some(at),
                    key: dice.some(note.key),
                    velocity: dice.some(note.velocity),
                    length: dice.some(note.length),
                }
            });
            let updates: Vec<_> = updates.collect();
            editor.update_notes(track, &updates)?;
        }
        _ => {
            let notes = (0..=dice.below(5)).map(|_| Placed {
                at: dice.step(),
                note: dice.note(),
            });
            let notes: Vec<_> = notes.collect();
            editor.add_notes(track, &notes)?;
        }
    }
    Ok(())
}

fn kinds(song: &Song) -> Vec<Vec<(u32, Kind)>> {
    let tracks = song.tracks.iter();
    let kinds = tracks.map(|track| track.events.iter().map(|e| (e.at, e.kind)).collect());
    kinds.collect()
}

fn check(song: &Song) -> Result<(), String> {
    for track in &song.tracks {
        assert!(track.events.is_sorted_by_key(|event| event.at));
        assert!(
            track
                .events
                .iter()
                .all(|event| event.at <= track.head.steps)
        );
    }
    for step in [0, u64::from(song.steps() / 2), u64::from(song.steps()) + 7] {
        compile(song, step, &mut OwnPrograms).map_err(|err| err.to_string())?;
    }
    let file = save(song).map_err(|err| err.to_string())?;
    let again = load(&file).map_err(|err| format!("{err}: {file}"))?;
    assert_eq!(kinds(&again), kinds(song));
    assert_eq!(save(&again).map_err(|err| err.to_string())?, file);
    Ok(())
}

pub fn edit_at_random(song: Song, seed: u64, changes: u32) -> Result<u32, String> {
    let (mut editor, mut dice) = (Editor::new(song), Dice::new(seed));
    let mut accepted = 0;
    for _ in 0..changes {
        let before = (editor.revision(), editor.song.clone());
        if change(&mut editor, &mut dice).is_err() {
            assert_eq!(editor.revision(), before.0);
            assert_eq!(editor.song.tracks, before.1.tracks);
            continue;
        }
        accepted += u32::from(editor.revision() != before.0);
        check(&editor.song)?;
    }
    Ok(accepted)
}

#[test]
fn any_accepted_change_leaves_a_song_that_plays_and_opens_again() -> Result<(), String> {
    let empty = Song::new(String::new(), Bank::Console, Player::default());
    let opened = PIECES.iter().map(|(_, bytecode)| opened(bytecode));
    let opened = opened.collect::<Result<Vec<_>, _>>();
    let songs = opened.map_err(|err| err.to_string())?;
    let mut accepted = 0;
    for (song, seed) in songs.into_iter().chain([empty]).zip(1..) {
        for round in 0..20 {
            accepted += edit_at_random(song.clone(), seed * 1_000 + round, 100)?;
        }
    }
    assert!(accepted > 4_000, "{accepted}");
    Ok(())
}
