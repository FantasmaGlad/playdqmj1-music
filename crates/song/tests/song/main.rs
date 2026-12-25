mod bench;
mod edits;
mod files;
mod game;
mod losses;
mod opening;
mod places;
mod random;
mod resuming;
mod rules;
mod voices;

use playdqmj1_audio::PreparedSequence;
use playdqmj1_audio::prepared::{LEAD, NO_WAVE, Region, SequenceParts, Summary, Wave};
use playdqmj1_song::song::{Bank, HIGHEST_KEY};
use playdqmj1_song::{Instruments, OpenError, OwnPrograms, Player, Song, compile, open};

const SUMMARY: Summary = Summary {
    sequence_id: 0,
    bank_id: 0,
    rejected_waves: 0,
    rejected_instruments: 0,
    volume: 100,
    voice_priority: 64,
    player_priority: 0,
    player: 0,
    voices: u16::MAX,
};

fn opened(bytecode: &[u8]) -> Result<Song, OpenError> {
    let mut song = Song::new(String::from("Test"), Bank::Console, Player::of(&SUMMARY));
    open(&mut song, bytecode).map(|()| song)
}

fn regions(instruments: &Instruments, program: u16) -> Vec<Region> {
    let mut regions: Vec<Region> = Vec::new();
    for key in 0..=HIGHEST_KEY {
        let Some(patch) = instruments.resolve(program, key) else {
            continue;
        };
        match regions.last_mut() {
            Some(last) if last.high_key + 1 == key && last.patch == patch => last.high_key = key,
            _ => regions.push(Region {
                low_key: key,
                high_key: key,
                patch,
            }),
        }
    }
    regions
}

fn with(instruments: &Instruments, summary: Summary, bytecode: &[u8]) -> Option<PreparedSequence> {
    let last = instruments.list().map(|its| its.program).max()?;
    let mut parts = SequenceParts {
        summary,
        programs: (0..=last)
            .map(|program| regions(instruments, program))
            .collect(),
        bytecode,
        ..SequenceParts::default()
    };
    for wave in (0..NO_WAVE).map_while(|index| instruments.wave(index)) {
        let start = (parts.samples.len() + LEAD) as u32;
        parts.samples.extend(instruments.guarded(wave)?);
        parts.waves.push(Wave { start, ..*wave });
    }
    PreparedSequence::encode(&parts)
}

fn on_the_console(bytecode: &[u8]) -> Result<PreparedSequence, String> {
    let sequence = with(&Instruments::console(), SUMMARY, bytecode);
    sequence.ok_or_else(|| String::from("the sequence is refused"))
}

fn from_step(song: &Song, step: u64) -> Result<PreparedSequence, String> {
    let bytecode = compile(song, step, &mut OwnPrograms).map_err(|err| err.to_string())?;
    on_the_console(&bytecode)
}
