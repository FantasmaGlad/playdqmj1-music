mod bench;
mod edits;
mod files;
mod game;
mod opening;
mod places;
mod random;
mod resuming;
mod voices;

use playdqmj1_audio::PreparedSequence;
use playdqmj1_audio::prepared::Summary;
use playdqmj1_song::song::Bank;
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

fn on_the_console(bytecode: &[u8]) -> Result<PreparedSequence, String> {
    let sequence = Instruments::console().whole(SUMMARY, bytecode);
    sequence.ok_or_else(|| String::from("the sequence is refused"))
}

fn from_step(song: &Song, step: u64) -> Result<PreparedSequence, String> {
    let bytecode = compile(song, step, &mut OwnPrograms).map_err(|err| err.to_string())?;
    on_the_console(&bytecode)
}
