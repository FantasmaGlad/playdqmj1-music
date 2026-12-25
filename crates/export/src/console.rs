use std::borrow::Cow;

use playdqmj1_core::formats::audio::sbnk::{Instrument, InstrumentBank, NotePatch};
use playdqmj1_core::formats::audio::sseq::Sseq;
use playdqmj1_core::formats::audio::swar::Swar;
use playdqmj1_core::formats::audio::{NamedFile, PlayerInfo, SeqInfo, SongArchive, WAVE_ARCHIVES};
use playdqmj1_song::pace::seconds_of;
use playdqmj1_song::{
    Budget, CompileError, InstrumentKind, Instruments, OwnPrograms, Pace, Player, Song, budget,
    compile,
};

use crate::error::ExportError;
use crate::estimate::{Cause, Estimate, Loss};
use crate::name::file_name;
use crate::zip::Zip;

const VERSION: u16 = 0x0100;
const WORD: usize = 4;
const MEMORY_BLOCK: usize = 32;
const MUSIC_PLAYER: u8 = 0;
const MUSIC_VOICES: u16 = 0x0FFF;
const LOWEST_PRIORITY: u8 = 0;
pub const LARGEST_MUSIC: usize = 759_296;
const NAMELESS: &str = "SONG";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Package {
    Sdat,
    Zip,
}

#[derive(Debug, Clone)]
pub struct ConsoleSounds<'a> {
    pub name: Option<&'a str>,
    pub info: SeqInfo,
    pub player: PlayerInfo,
    pub bank: Cow<'a, [u8]>,
    pub wave_archives: [Option<Cow<'a, [u8]>>; WAVE_ARCHIVES],
}

#[derive(Debug, Clone, PartialEq)]
pub struct ConsoleFile {
    pub bytes: Vec<u8>,
    pub estimate: Estimate,
}

fn printable(name: &str) -> String {
    let signs = name.chars().map(|sign| match sign {
        '!'..='~' => sign,
        _ => ' ',
    });
    let signs: String = signs.collect();
    signs.split_whitespace().collect::<Vec<_>>().join(" ")
}

impl ConsoleSounds<'_> {
    pub fn generators(player: Player) -> Result<Self, ExportError> {
        let generators = Instruments::console();
        let patches = (0..).map_while(|program| generators.resolve(program, 0));
        let instruments: Vec<_> = patches
            .map(|patch: NotePatch| Some(Instrument::Single(patch)))
            .collect();
        let bank = InstrumentBank {
            version: VERSION,
            instruments: &instruments,
        };
        let no_wave = Swar::new(VERSION, Vec::new());
        let no_wave = no_wave.to_bytes().map_err(CompileError::from)?;
        Ok(Self {
            name: None,
            info: SeqInfo {
                file_id: 0,
                bank_id: 0,
                volume: player.volume,
                channel_priority: player.voice_priority,
                player_priority: LOWEST_PRIORITY,
                player_id: MUSIC_PLAYER,
            },
            player: PlayerInfo {
                sequences: 1,
                voices: MUSIC_VOICES,
                heap: 0,
            },
            bank: bank.to_bytes().map_err(CompileError::from)?.into(),
            wave_archives: [Some(no_wave.into()), None, None, None],
        })
    }

    const fn player(&self) -> Player {
        Player {
            volume: self.info.volume,
            voice_priority: self.info.channel_priority,
            voices: self.player.voices,
        }
    }

    pub fn write(
        &self,
        song: &Song,
        instruments: &Instruments,
        package: Package,
    ) -> Result<ConsoleFile, ExportError> {
        if song.steps() == 0 {
            return Err(ExportError::Empty);
        }
        let mut played = song.clone();
        played.player = self.player();
        let budget = budget(&played, instruments)?;
        if budget.halted {
            return Err(ExportError::Halted);
        }
        let mut bytecode = compile(song, 0, &mut OwnPrograms)?;
        bytecode.resize(bytecode.len().next_multiple_of(WORD), 0);
        let sequence = Sseq::new(VERSION, &bytecode).to_bytes();
        let sequence = sequence.map_err(CompileError::from)?;
        let archives = self.wave_archives.iter().flatten();
        let sizes = archives.map(|archive| archive.len());
        let sizes = sizes.chain([sequence.len(), self.bank.len()]);
        let taken = sizes.map(|size| size.next_multiple_of(MEMORY_BLOCK)).sum();
        if taken > LARGEST_MUSIC {
            return Err(ExportError::NoRoom(taken));
        }
        let bytes = match package {
            Package::Sdat => self.archive(&song.title, &sequence)?,
            Package::Zip => self.files(&song.title, &sequence),
        };
        let once = Pace::new(song, 0).tick_of(song.steps().into());
        let estimate = Estimate {
            seconds: seconds_of(once),
            bytes: bytes.len() as u64,
            exact: true,
            approximate: false,
            losses: losses_of(&budget),
            truncated: budget.truncated,
        };
        Ok(ConsoleFile { bytes, estimate })
    }

    fn archive(&self, title: &str, sequence: &[u8]) -> Result<Vec<u8>, ExportError> {
        let names = [self.name.unwrap_or_default(), title, NAMELESS].map(printable);
        let name = names.iter().find(|name| !name.is_empty());
        let unnamed = |data| NamedFile { name: None, data };
        let archive = SongArchive {
            sequence: NamedFile {
                name: name.map(String::as_str),
                data: sequence,
            },
            info: self.info,
            bank: unnamed(&self.bank),
            wave_archives: self
                .wave_archives
                .each_ref()
                .map(|archive| archive.as_deref().map(unnamed)),
            player: self.player,
            player_name: None,
        };
        Ok(archive.to_bytes().map_err(CompileError::from)?)
    }

    fn files(&self, title: &str, sequence: &[u8]) -> Vec<u8> {
        let name = file_name(self.name.unwrap_or(title));
        let mut files = vec![
            (format!("{name}.sseq"), sequence),
            (format!("{name}.sbnk"), &self.bank),
        ];
        let archives = self.wave_archives.iter().zip(1..);
        files.extend(archives.filter_map(|(archive, slot)| {
            let place = if slot == 1 {
                String::new()
            } else {
                format!(" {slot}")
            };
            Some((format!("{name}{place}.swar"), archive.as_deref()?))
        }));
        Zip::of(&files)
    }
}

fn losses_of(budget: &Budget) -> Vec<Loss> {
    let causes = [Cause::Noise, Cause::Square, Cause::Voice];
    let losses = causes.map(|cause| Loss {
        cause,
        count: budget
            .lost
            .iter()
            .filter(|lost| cause_of(lost.sound) == cause)
            .count(),
    });
    losses.into_iter().filter(|loss| loss.count > 0).collect()
}

const fn cause_of(sound: InstrumentKind) -> Cause {
    match sound {
        InstrumentKind::Noise => Cause::Noise,
        InstrumentKind::Square => Cause::Square,
        _ => Cause::Voice,
    }
}
