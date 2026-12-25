use playdqmj1_song::pace::DEFAULT_TEMPO;
use playdqmj1_song::setting::Value;
use playdqmj1_song::{Bank, Editor, Event, Kind, Name, Song, Track};
use serde::Serialize;

use crate::game::{GameSong, GameSounds};

#[derive(Debug, Serialize)]
pub struct RomStatus<'a> {
    loaded: bool,
    region: Option<&'a str>,
    game_code: Option<&'a str>,
    songs: usize,
    unreadable_songs: usize,
}

impl<'a> RomStatus<'a> {
    pub fn of(rom: Option<&'a GameSounds>) -> Self {
        Self {
            loaded: rom.is_some(),
            region: rom.map(|rom| rom.region.code()),
            game_code: rom.map(|rom| rom.game_code.as_str()),
            songs: rom.map_or(0, |rom| rom.songs.len()),
            unreadable_songs: rom.map_or(0, GameSounds::unreadable_songs),
        }
    }
}

#[derive(Debug, Serialize)]
pub struct GameSongView<'a> {
    id: u16,
    name: &'a str,
    bank: u16,
    kind: &'static str,
    tracks: usize,
    notes: usize,
    steps: u32,
    loops: bool,
}

impl<'a> GameSongView<'a> {
    pub fn of(song: &'a GameSong) -> Self {
        Self {
            id: song.id,
            name: &song.name,
            bank: song.bank,
            kind: if song.is_music { "music" } else { "effect" },
            tracks: song.tracks,
            notes: song.notes,
            steps: song.steps,
            loops: song.loops,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct InstrumentView {
    pub program: u16,
    pub kind: &'static str,
    pub low_key: u8,
    pub high_key: u8,
}

#[derive(Debug, Serialize)]
#[serde(tag = "source", rename_all = "snake_case")]
pub enum BankView {
    Console,
    Rom { id: u16 },
}

#[derive(Debug, Serialize)]
pub struct TempoView {
    at: u32,
    bpm: i32,
    written: bool,
}

#[derive(Debug, Serialize)]
pub struct SongView<'a> {
    title: &'a str,
    bank: BankView,
    revision: u32,
    can_undo: bool,
    can_redo: bool,
    steps: u32,
    tempos: Vec<TempoView>,
    tracks: Vec<TrackView<'a>>,
}

fn tempos(song: &Song) -> Vec<TempoView> {
    let settings = song.tracks.iter().flat_map(Track::settings);
    let tempos = settings.filter_map(|(event, name, value)| match value {
        Value::Fixed(bpm) if name == Name::Tempo => Some(TempoView {
            at: event.at,
            bpm,
            written: true,
        }),
        _ => None,
    });
    let mut tempos: Vec<_> = tempos.collect();
    tempos.sort_by_key(|tempo| tempo.at);
    if tempos.first().is_none_or(|first| first.at > 0) {
        tempos.insert(
            0,
            TempoView {
                at: 0,
                bpm: DEFAULT_TEMPO,
                written: false,
            },
        );
    }
    tempos
}

impl<'a> SongView<'a> {
    pub fn of(editor: &'a Editor) -> Self {
        let song = &editor.song;
        Self {
            title: &song.title,
            bank: match song.bank {
                Bank::Console => BankView::Console,
                Bank::Rom { id, .. } => BankView::Rom { id },
            },
            revision: editor.revision(),
            can_undo: editor.can_undo(),
            can_redo: editor.can_redo(),
            steps: song.steps(),
            tempos: tempos(song),
            tracks: song.tracks.iter().map(TrackView::of).collect(),
        }
    }
}

#[derive(Debug, Serialize)]
pub struct TrackView<'a> {
    id: u32,
    name: &'a str,
    program: u16,
    muted: bool,
    solo: bool,
    steps: u32,
    loop_start: Option<u32>,
    notes: usize,
    settings: Vec<SettingView>,
}

impl<'a> TrackView<'a> {
    pub fn of(track: &'a Track) -> Self {
        Self {
            id: track.id,
            name: &track.head.name,
            program: track.program(),
            muted: track.head.muted,
            solo: track.head.solo,
            steps: track.head.steps,
            loop_start: track.loop_start(),
            notes: track.notes().count(),
            settings: track.events.iter().filter_map(SettingView::of).collect(),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum ValueView {
    Fixed { value: i32 },
    Drawn { min: i16, max: i16 },
}

#[derive(Debug, Serialize)]
pub struct SettingView {
    id: u32,
    at: u32,
    name: &'static str,
    #[serde(flatten)]
    value: ValueView,
}

impl SettingView {
    pub fn of(event: &Event) -> Option<Self> {
        let (name, value) = event.setting()?;
        Some(Self {
            id: event.id,
            at: event.at,
            name: name.id(),
            value: match value {
                Value::Fixed(value) => ValueView::Fixed { value },
                Value::Drawn { min, max } => ValueView::Drawn { min, max },
            },
        })
    }
}

#[derive(Debug, Serialize)]
pub struct NoteView {
    id: u32,
    at: u32,
    key: u8,
    velocity: u8,
    length: u32,
}

impl NoteView {
    pub const fn of(event: &Event) -> Option<Self> {
        match event.kind {
            Kind::Note(note) => Some(Self {
                id: event.id,
                at: event.at,
                key: note.key,
                velocity: note.velocity,
                length: note.length,
            }),
            _ => None,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct RevisionView {
    pub revision: u32,
}

#[derive(Debug, Serialize)]
pub struct HistoryView {
    pub revision: u32,
    pub can_undo: bool,
    pub can_redo: bool,
}

#[derive(Debug, Serialize)]
pub struct VoiceView {
    pub channel: usize,
    pub track: Option<u32>,
    pub key: Option<u8>,
    pub level: f32,
}

#[derive(Debug, Serialize)]
pub struct TransportView {
    pub state: &'static str,
    pub at: u32,
    pub seconds: f64,
    pub volume: u8,
    pub quality: &'static str,
    pub voices: Vec<VoiceView>,
    pub lost_notes: u32,
    pub stolen_voices: u32,
    pub malformed_reports: u32,
    pub refused_orders: u32,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct ExportView {
    pub state: &'static str,
    pub progress: f64,
    pub bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub format: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mime: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub options: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<&'static str>,
}

#[derive(Debug, Serialize)]
pub struct LossView {
    pub cause: &'static str,
    pub count: usize,
}

#[derive(Debug, Serialize)]
pub struct EstimateView {
    pub seconds: f64,
    pub bytes: u64,
    pub exact: bool,
    pub approximate: bool,
    pub losses: Vec<LossView>,
    pub truncated: bool,
}

#[derive(Debug, Serialize)]
pub struct LostView {
    pub track: u32,
    pub id: u32,
}

#[derive(Debug, Serialize)]
pub struct BudgetView {
    pub voices_peak: usize,
    pub voices_limit: u32,
    pub lost: Vec<LostView>,
    pub bytecode_bytes: usize,
    pub truncated: bool,
    pub halted: bool,
}
