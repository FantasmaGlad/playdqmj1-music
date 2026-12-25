use std::borrow::Cow;
use std::collections::BTreeMap;
use std::ops::Range;

use playdqmj1_audio::extract_sequence;
use playdqmj1_core::formats::FormatError;
use playdqmj1_core::formats::audio::sbnk::Sbnk;
use playdqmj1_core::formats::audio::sseq::Sseq;
use playdqmj1_core::formats::audio::{
    BankInfo, SDAT_HEADER_LEN, SdatIndex, SeqInfo, WAVE_ARCHIVES,
};
use playdqmj1_core::nds::{
    HEADER_READ_LEN, Header, NdsError, Region, RomIndex, RomLayout, RomTables, TableRange,
};
use playdqmj1_music_export::ConsoleSounds;
use playdqmj1_song::{Bank, Instruments, Player, Song, open};

use crate::fault::{Fault, Reason};

const MUSIC_PLAYERS: u8 = 2;
const NO_ARCHIVE: u16 = u16::MAX;

pub trait RomSource {
    fn len(&self) -> usize;
    fn bytes(&self, range: Range<usize>) -> Vec<u8>;

    fn read(&self, range: Range<usize>) -> Option<Vec<u8>> {
        let is_inside = range.start <= range.end && range.end <= self.len();
        is_inside.then(|| self.bytes(range))
    }

    fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

impl RomSource for Vec<u8> {
    fn len(&self) -> usize {
        self.as_slice().len()
    }

    fn bytes(&self, range: Range<usize>) -> Vec<u8> {
        self[range].to_vec()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GameSong {
    pub id: u16,
    pub name: String,
    pub bank: u16,
    pub is_music: bool,
    pub tracks: usize,
    pub notes: usize,
    pub steps: u32,
    pub loops: bool,
}

#[derive(Debug, Clone)]
pub struct GameSounds {
    pub region: Region,
    pub game_code: String,
    pub songs: Vec<GameSong>,
    index: SdatIndex,
    head: Vec<u8>,
    files: BTreeMap<usize, Vec<u8>>,
}

fn unreadable(cause: impl std::fmt::Display) -> Fault {
    Fault::new(
        Reason::InvalidFile,
        format!("the ROM cannot be read: {cause}"),
    )
}

fn rom_index(source: &impl RomSource) -> Result<RomIndex, Fault> {
    let read = |range: Range<usize>| {
        let read = source.read(range);
        read.ok_or_else(|| unreadable("it ends too early"))
    };
    let header = read(0..HEADER_READ_LEN.min(source.len()))?;
    let header = Header::parse(&header).map_err(unreadable)?;
    let layout = RomLayout::of(&header);
    let table = |range: TableRange| {
        let start = range.offset as usize;
        match range.size {
            0 => Ok(Vec::new()),
            size => read(start..start.saturating_add(size as usize)),
        }
    };
    let [fnt, fat, arm9, arm7] = [
        table(layout.fnt)?,
        table(layout.fat)?,
        table(layout.arm9_overlay)?,
        table(layout.arm7_overlay)?,
    ];
    let tables = RomTables {
        fnt: &fnt,
        fat: &fat,
        arm9_overlay: &arm9,
        arm7_overlay: &arm7,
    };
    let index = RomIndex::from_tables(header, &tables, source.len());
    index.map_err(|err: NdsError| unreadable(err))
}

impl GameSounds {
    pub fn read(source: &impl RomSource) -> Result<Self, Fault> {
        let rom = rom_index(source)?;
        let entry = rom.entry_by_path(rom.profile().sdat_path);
        let place = entry
            .ok_or_else(|| unreadable("it has no sound archive"))?
            .fat;
        let (base, len) = (place.start as usize, place.len());
        let read = |range: Range<usize>| {
            let inside = range.end <= len && range.start <= range.end;
            let range = base + range.start..base + range.end;
            let read = inside.then(|| source.read(range)).flatten();
            read.ok_or_else(|| unreadable("its sound archive ends too early"))
        };
        let format = |err: FormatError| unreadable(err);
        let header = read(0..SDAT_HEADER_LEN.min(len))?;
        let head = read(0..SdatIndex::head_len(&header).map_err(format)?)?;
        let index = SdatIndex::parse(&head, len).map_err(format)?;
        let mut sounds = Self {
            region: rom.profile().region,
            game_code: rom.header().game_code_str().to_owned(),
            songs: Vec::new(),
            files: BTreeMap::new(),
            index,
            head,
        };
        sounds.read_files(len, read)?;
        sounds.songs = sounds.list();
        Ok(sounds)
    }

    fn read_files(
        &mut self,
        len: usize,
        read: impl Fn(Range<usize>) -> Result<Vec<u8>, Fault>,
    ) -> Result<(), Fault> {
        let sequences = self.index.sequences().iter().flatten().map(|s| s.file_id);
        let banks = self.index.banks().iter().flatten().map(|b| b.file_id);
        let archives = self.index.wave_archives().iter().flatten();
        let ids = sequences.chain(banks).chain(archives.map(|a| a.file_id));
        let mut total = 0;
        for id in ids {
            let range = self.index.file_range(id).map_err(unreadable)?;
            if self.files.contains_key(&range.start) {
                continue;
            }
            total += range.len();
            if total > len {
                return Err(unreadable("its sound files overlap"));
            }
            self.files.insert(range.start, read(range)?);
        }
        Ok(())
    }

    fn slice(&self, range: Range<usize>) -> Option<Cow<'_, [u8]>> {
        if let Some(bytes) = self.head.get(range.clone()) {
            return Some(Cow::Borrowed(bytes));
        }
        let (start, file) = self.files.range(..=range.start).next_back()?;
        file.get(range.start - start..range.end.checked_sub(*start)?)
            .map(Cow::Borrowed)
    }

    fn info(&self, id: u16) -> Option<SeqInfo> {
        self.index.sequences().get(usize::from(id)).copied()?
    }

    pub fn open(&self, id: u16) -> Result<Song, Fault> {
        let info = self
            .info(id)
            .ok_or_else(|| Fault::new(Reason::UnknownSong, format!("the game has no song {id}")))?;
        let sequence = extract_sequence(&self.index, id.into(), |range| self.slice(range))?;
        let bank = Bank::Rom {
            region: self.region,
            id: info.bank_id,
            sequence: Some(id),
        };
        let name = self.name(id);
        let mut song = Song::new(name, bank, Player::of(&sequence.summary()));
        open(&mut song, sequence.bytecode())?;
        Ok(song)
    }

    fn name(&self, id: u16) -> String {
        let symbols = self.index.sequence_symbols();
        let symbol = symbols.get(usize::from(id)).and_then(Option::as_ref);
        symbol.map_or_else(|| format!("Sequence {id}"), |name| short(name))
    }

    pub fn unreadable_songs(&self) -> usize {
        self.index.sequences().iter().flatten().count() - self.songs.len()
    }

    fn list(&self) -> Vec<GameSong> {
        let ids = self.index.sequences().iter().zip(0u16..);
        ids.filter_map(|(info, id)| {
            let info = (*info)?;
            let raw = self.index.file_range(info.file_id).ok();
            let raw = raw.and_then(|range| self.slice(range))?;
            let sequence = Sseq::parse(&raw).ok()?;
            let mut song = Song::new(String::new(), Bank::Console, Player::default());
            open(&mut song, sequence.bytecode()).ok()?;
            let notes = song.tracks.iter().map(|track| track.notes().count()).sum();
            Some(GameSong {
                id,
                name: self.name(id),
                bank: info.bank_id,
                is_music: info.player_id < MUSIC_PLAYERS && notes > 0,
                tracks: song.tracks.len(),
                notes,
                steps: song.steps(),
                loops: song.repeated().is_some(),
            })
        })
        .collect()
    }

    fn file(&self, id: u16) -> Result<Cow<'_, [u8]>, Fault> {
        let range = self.index.file_range(id).map_err(unreadable)?;
        let file = self.slice(range);
        file.ok_or_else(|| unreadable("it lacks a sound file"))
    }

    fn user_of(&self, bank: u16, sequence: Option<u16>) -> Result<(usize, SeqInfo), Fault> {
        let users = self.index.sequences().iter().enumerate();
        let mut users = users
            .filter_map(|(id, info)| Some((id, (*info)?)))
            .filter(|(_, info)| info.bank_id == bank);
        let user = users.find(|(id, _)| sequence.is_none_or(|wanted| usize::from(wanted) == *id));
        user.ok_or_else(|| {
            let message = match sequence {
                Some(id) => format!("the game has no song {id} on the bank {bank}"),
                None => format!("the game has no bank {bank}"),
            };
            Fault::new(Reason::OutOfRange, message)
        })
    }

    pub fn instruments(&self, bank: u16, sequence: Option<u16>) -> Result<Instruments, Fault> {
        let (sequence, _) = self.user_of(bank, sequence)?;
        let sequence = extract_sequence(&self.index, sequence, |range| self.slice(range))?;
        let raw = self.file(self.bank(bank)?.file_id)?;
        let programs = Sbnk::parse(&raw).map_err(unreadable)?.instruments().len();
        Ok(Instruments::of(&sequence, programs))
    }

    fn bank(&self, id: u16) -> Result<BankInfo, Fault> {
        let bank = self.index.banks().get(usize::from(id)).copied().flatten();
        bank.ok_or_else(|| Fault::new(Reason::OutOfRange, format!("the game has no bank {id}")))
    }

    pub fn console_sounds(
        &self,
        bank: u16,
        sequence: Option<u16>,
    ) -> Result<ConsoleSounds<'_>, Fault> {
        let (sequence, info) = self.user_of(bank, sequence)?;
        let bank = self.bank(bank)?;
        let archives = self.index.wave_archives();
        let mut wave_archives = [const { None }; WAVE_ARCHIVES];
        for (place, id) in wave_archives.iter_mut().zip(bank.wave_archives) {
            if id != NO_ARCHIVE {
                let archive = archives.get(usize::from(id)).copied().flatten();
                let archive = archive.ok_or_else(|| unreadable("it lacks a wave archive"))?;
                *place = Some(self.file(archive.file_id)?);
            }
        }
        let players = self.index.players().map_err(unreadable)?;
        let player = players.get(usize::from(info.player_id)).copied().flatten();
        let names = self.index.sequence_symbols();
        Ok(ConsoleSounds {
            name: names.get(sequence).and_then(Option::as_deref),
            info,
            player: player.ok_or_else(|| unreadable("it lacks a player"))?,
            bank: self.file(bank.file_id)?,
            wave_archives,
        })
    }
}

fn short(name: &str) -> String {
    let name = name.chars().filter(|c| !c.is_control());
    name.take(playdqmj1_song::song::MAX_NAME).collect()
}
