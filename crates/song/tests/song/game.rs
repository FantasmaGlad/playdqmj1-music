use std::borrow::Cow;
use std::collections::BTreeSet;

use playdqmj1_audio::{PreparedSequence, extract_sequence};
use playdqmj1_core::formats::audio::Sdat;
use playdqmj1_core::formats::audio::sbnk::Sbnk;
use playdqmj1_core::nds::Rom;
use playdqmj1_song::song::Bank;
use playdqmj1_song::{Instruments, OwnPrograms, Pace, Player, Song, Track, budget, compile, open};

use crate::bench::Bench;
use crate::losses::{TURN, unrolled};
use crate::random::edit_at_random;
use crate::with;

const EUR_TRACES: &str = include_str!("eur_traces.txt");
const EUR_TICKS: u32 = 11_518;
const FIVE_MINUTES: u32 = EUR_TICKS * 5;

fn read_eur() -> Result<Vec<u8>, String> {
    let path = std::env::var_os("PLAYDQMJ1_ROM_EUR").ok_or("PLAYDQMJ1_ROM_EUR is not set")?;
    std::fs::read(&path).map_err(|err| format!("{}: {err}", path.display()))
}

struct Game<'a> {
    archive: &'a [u8],
    sounds: Sdat<'a>,
}

impl<'a> Game<'a> {
    fn of(bytes: &'a [u8]) -> Result<Self, String> {
        let rom = Rom::parse(bytes).map_err(|err| err.to_string())?;
        let archive = rom
            .nitrofs()
            .file_by_path(rom.profile().sdat_path)
            .ok_or("the ROM has no sound archive")?
            .map_err(|err| err.to_string())?;
        let sounds = Sdat::parse(archive).map_err(|err| err.to_string())?;
        Ok(Self { archive, sounds })
    }

    fn sequence(&self, index: usize) -> Result<PreparedSequence, String> {
        extract_sequence(self.sounds.index(), index, |range| {
            self.archive.get(range).map(Cow::Borrowed)
        })
        .map_err(|err| format!("sequence {index}: {err}"))
    }

    fn programs(&self, bank: u16) -> Result<usize, String> {
        let info = self.sounds.banks().get(usize::from(bank)).copied();
        let info = info.flatten().ok_or("no bank")?;
        let file = self
            .sounds
            .file_data(info.file_id)
            .map_err(|err| err.to_string())?;
        let bank = Sbnk::parse(file).map_err(|err| err.to_string())?;
        Ok(bank.instruments().len())
    }

    fn opened(&self, original: &PreparedSequence) -> Result<PreparedSequence, String> {
        let summary = original.summary();
        let mut song = Song::new(String::new(), Bank::Console, Player::of(&summary));
        open(&mut song, original.bytecode()).map_err(|err| err.to_string())?;
        let bytecode = compile(&song, 0, &mut OwnPrograms).map_err(|err| err.to_string())?;
        let instruments = Instruments::of(original, self.programs(summary.bank_id)?);
        let compiled = with(&instruments, summary, &bytecode);
        compiled.ok_or_else(|| String::from("the song is refused"))
    }
}

#[test]
#[ignore = "requires a EUR ROM in PLAYDQMJ1_ROM_EUR"]
fn every_opened_song_writes_the_registers_of_its_sequence() -> Result<(), String> {
    let bytes = read_eur()?;
    let game = Game::of(&bytes)?;
    let lines: Vec<&str> = EUR_TRACES.lines().collect();
    assert_eq!(lines.len(), 180);
    let threads = std::thread::available_parallelism().map_or(4, usize::from);
    let share = lines.len().div_ceil(threads);
    std::thread::scope(|scope| {
        let parts = lines.chunks(share);
        let running: Vec<_> = parts
            .map(|part| scope.spawn(|| check(&game, part)))
            .collect();
        running
            .into_iter()
            .try_for_each(|part| part.join().map_err(|_| "a comparison stopped")?)
    })
}

fn silent_in(
    song: &Song,
    instruments: &Instruments,
    original: PreparedSequence,
) -> Result<(BTreeSet<u32>, usize), String> {
    let found = budget(song, instruments).map_err(|err| err.to_string())?;
    assert!(!found.truncated);
    let end = Pace::new(song, 0).tick_of(song.steps().into());
    let mut bench = Bench::playing(original)?;
    bench.advance(u32::try_from(end).map_err(|err| err.to_string())? + 1);
    let starts = bench.writes.iter();
    let starts = starts.filter(|w| w.offset % 16 == 3 && w.value & 0x80 != 0);
    let without_instrument = bench.missed_notes() as usize;
    let notes: usize = song.tracks.iter().map(|track| track.notes().count()).sum();
    let silent = notes - starts.count() - without_instrument;
    let lost: BTreeSet<u32> = found.lost.iter().map(|lost| lost.note).collect();
    assert_eq!(lost.len(), found.lost.len());
    Ok((lost, silent))
}

#[test]
#[ignore = "requires a EUR ROM in PLAYDQMJ1_ROM_EUR"]
fn the_notes_the_budget_loses_are_those_the_game_never_starts() -> Result<(), String> {
    let bytes = read_eur()?;
    let game = Game::of(&bytes)?;
    let (mut compared, mut found) = (0, Vec::new());
    for index in 0..game.sounds.sequences().len() {
        if game.sounds.sequences()[index].is_none() {
            continue;
        }
        let summary = game.sequence(index)?.summary();
        let mut song = Song::new(String::new(), Bank::Console, Player::of(&summary));
        open(&mut song, game.sequence(index)?.bytecode()).map_err(|err| err.to_string())?;
        let notes: usize = song.tracks.iter().map(|track| track.notes().count()).sum();
        let repeats_early =
            |track: &Track| track.loop_start().is_some() && track.head.steps < song.steps();
        if notes == 0 || song.tracks.iter().any(repeats_early) {
            continue;
        }
        let programs = game.programs(summary.bank_id)?;
        let instruments = Instruments::of(&game.sequence(index)?, programs);
        let in_turns = |turns| {
            let played = unrolled(&song, turns);
            silent_in(&played, &instruments, game.sequence(index)?)
        };
        let ((once, silent), (twice, silent_twice)) = (in_turns(1)?, in_turns(2)?);
        assert_eq!(once.len(), silent, "sequence {index}");
        assert_eq!(twice.len(), silent_twice, "sequence {index}");
        let twice: BTreeSet<u32> = twice.iter().map(|id| id % TURN).collect();
        let whole = budget(&song, &instruments).map_err(|err| err.to_string())?;
        assert!(!whole.truncated, "sequence {index}");
        let whole: BTreeSet<u32> = whole.lost.iter().map(|lost| lost.note).collect();
        assert_eq!(whole, twice, "sequence {index}");
        compared += 1;
        if !whole.is_empty() {
            found.push((index, once.len(), silent_twice, whole.len()));
        }
    }
    assert!(compared > 100, "{compared}");
    println!("{compared} sequences, lost in one turn, in two, and named: {found:?}");
    Ok(())
}

#[test]
#[ignore = "requires a EUR ROM in PLAYDQMJ1_ROM_EUR"]
fn every_song_of_the_game_survives_any_accepted_change() -> Result<(), String> {
    let bytes = read_eur()?;
    let game = Game::of(&bytes)?;
    let mut accepted = 0;
    for index in 0..game.sounds.sequences().len() {
        if game.sounds.sequences()[index].is_none() {
            continue;
        }
        let original = game.sequence(index)?;
        let mut song = Song::new(
            String::new(),
            Bank::Console,
            Player::of(&original.summary()),
        );
        open(&mut song, original.bytecode()).map_err(|err| err.to_string())?;
        let changed = edit_at_random(song, index as u64 + 1, 60);
        accepted += changed.map_err(|err| format!("sequence {index}: {err}"))?;
    }
    assert!(accepted > 3_000, "{accepted}");
    Ok(())
}

fn check(game: &Game<'_>, lines: &[&str]) -> Result<(), String> {
    for line in lines {
        let fields: Vec<&str> = line.split_whitespace().collect();
        let [index, writes, expected] = fields[..] else {
            return Err(format!("unreadable reference: {line}"));
        };
        let index = index.parse().map_err(|_| (*line).to_owned())?;
        let original = game.sequence(index)?;
        let opened = game
            .opened(&original)
            .map_err(|err| format!("sequence {index}: {err}"))?;
        let mut opened = Bench::playing(opened)?;
        opened.advance(EUR_TICKS);
        let found = (opened.writes.len().to_string(), opened.digest());
        let mut original = Bench::playing(original)?;
        original.advance(EUR_TICKS);
        if found != (writes.to_owned(), expected.to_owned()) {
            let differ = original
                .writes
                .iter()
                .zip(&opened.writes)
                .position(|(a, b)| a != b);
            return Err(format!(
                "sequence {index}: {found:?} instead of {expected}, first difference {differ:?}"
            ));
        }
        original.advance(FIVE_MINUTES - EUR_TICKS);
        opened.advance(FIVE_MINUTES - EUR_TICKS);
        if original.writes != opened.writes {
            return Err(format!("sequence {index} differs after a minute"));
        }
    }
    Ok(())
}
