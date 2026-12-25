use std::collections::VecDeque;

use playdqmj1_audio::{AudioCommand, AudioQuality};
use playdqmj1_music_export::WavExport;
use playdqmj1_song::budget::{Budget, budget};
use playdqmj1_song::live::{VoiceNames, prepare, preview};
use playdqmj1_song::pace::seconds_of;
use playdqmj1_song::wire::{Message, StudioReport};
use playdqmj1_song::{Bank, Editor, Instruments, Pace, Player, Song};
use serde_json::{Value, json};

use crate::export::Export;
use crate::fault::{Fault, Reason};
use crate::game::{GameSounds, RomSource};
use crate::methods;
use crate::rpc;
use crate::transport::{Held, Start, State, Transport};
use crate::view::{RomStatus, TransportView};
use crate::voices::{Listeners, Memory, Naming};

#[derive(Debug)]
struct Loaded {
    bank: Bank,
    instruments: Instruments,
    is_current: bool,
}

#[derive(Debug)]
pub struct Session {
    pub(crate) rom: Option<GameSounds>,
    pub(crate) editor: Editor,
    pub(crate) transport: Transport,
    loaded: Option<Loaded>,
    names: VoiceNames,
    heard: Memory,
    listeners: Listeners,
    pace: Pace,
    budget: Option<(u32, Budget)>,
    pub(crate) export: Export,
    outbox: VecDeque<Message>,
    events: VecDeque<String>,
    is_awake: bool,
    malformed_reports: u32,
}

impl Default for Session {
    fn default() -> Self {
        Self::new()
    }
}

impl Session {
    pub fn new() -> Self {
        let song = Song::new(String::new(), Bank::Console, Player::default());
        Self {
            rom: None,
            pace: Pace::new(&song, 0),
            editor: Editor::new(song),
            transport: Transport::new(),
            loaded: None,
            names: VoiceNames::default(),
            heard: Memory::default(),
            listeners: Listeners::default(),
            budget: None,
            export: Export::default(),
            outbox: VecDeque::new(),
            events: VecDeque::new(),
            is_awake: false,
            malformed_reports: 0,
        }
    }

    pub fn request(&mut self, text: &str) -> String {
        self.answer(text.as_bytes()).unwrap_or_default()
    }

    pub fn answer(&mut self, request: &[u8]) -> Option<String> {
        let call = match rpc::read(request) {
            Ok(call) => call,
            Err(refusal) => return Some(refusal),
        };
        let Some(method) = methods::find(&call.method) else {
            return Some(rpc::unknown_method(&call.id?, &call.method));
        };
        let revision = self.editor.revision();
        let result = (method.run)(self, call.params);
        if self.editor.revision() != revision {
            self.edited();
        }
        Some(rpc::answer(&call.id?, result))
    }

    pub fn attach_rom(&mut self, source: &impl RomSource) -> String {
        let read = GameSounds::read(source);
        let status = read.and_then(|rom| {
            self.rom = Some(rom);
            self.budget = None;
            if let Some(loaded) = &mut self.loaded {
                loaded.is_current = false;
            }
            methods::to_value(&RomStatus::of(self.rom.as_ref()))
        });
        rpc::answer(&Value::Null, status)
    }

    pub fn take_audio(&mut self) -> Option<Message> {
        if self.outbox.is_empty()
            && let Some(start) = self.transport.swap()
            && let Err(fault) = self.play_from(start)
        {
            self.stop_song();
            let state = self.transport.state.id();
            let mut stopped = json!({"state": state, "message": fault.message});
            if let Some(reason) = fault.reason {
                stopped["reason"] = reason.id().into();
            }
            self.notify("transport.changed", &stopped);
        }
        self.outbox.pop_front()
    }

    pub fn report_audio(&mut self, words: &[u32]) {
        if let Some(report) = StudioReport::from_words(words) {
            if self.transport.hear(&report) {
                self.transport_changed();
            }
        } else {
            self.malformed_reports = self.malformed_reports.saturating_add(1);
        }
    }

    pub fn refused_export(&self) -> Option<&str> {
        self.export.refusal()
    }

    pub fn take_export(&mut self) -> Option<Vec<u8>> {
        self.export.take()
    }

    pub fn take_event(&mut self) -> Option<String> {
        self.events.pop_front()
    }

    fn notify(&mut self, method: &str, params: &Value) {
        let event = rpc::notification(method, params);
        if self.events.back() != Some(&event) {
            self.events.push_back(event);
        }
    }

    fn edited(&mut self) {
        self.pace = Pace::new(&self.editor.song, 0);
        self.listeners.forget();
        self.transport.edited(&self.editor.song);
        let song = &self.editor.song;
        let is_gone = |held: &Held| song.track(held.track).is_none();
        self.outbox.extend(self.transport.silence(is_gone));
        self.song_changed();
    }

    fn song_changed(&mut self) {
        let revision = self.editor.revision();
        self.notify("song.changed", &json!({"revision": revision}));
    }

    pub(crate) fn transport_changed(&mut self) {
        let state = self.transport.state.id();
        self.notify("transport.changed", &json!({"state": state}));
    }

    fn export_changed(&mut self) {
        let state = self.export.view().state;
        self.notify("export.changed", &json!({"state": state}));
    }

    pub(crate) fn replace(&mut self, song: Song) -> Result<(), Fault> {
        self.load(song.bank)?;
        self.stop_all();
        let revision = self.editor.revision() + 1;
        self.editor = Editor::at(song, revision);
        self.names.retire();
        self.budget = None;
        if !self.export.is_idle() {
            self.cancel_export();
        }
        self.transport_changed();
        Ok(())
    }

    pub(crate) fn instruments_of(&self, bank: Bank) -> Result<Instruments, Fault> {
        match bank {
            Bank::Console => Ok(Instruments::console()),
            Bank::Rom { region, id } => {
                let rom = self.rom.as_ref().ok_or_else(Fault::no_rom)?;
                if rom.region != region {
                    let message = format!("the song needs the {} ROM", region.code());
                    return Err(Fault::new(Reason::NoRom, message));
                }
                rom.instruments(id)
            }
        }
    }

    fn load(&mut self, bank: Bank) -> Result<(), Fault> {
        let is_known = |loaded: &Loaded| loaded.is_current && loaded.bank == bank;
        if !self.loaded.as_ref().is_some_and(is_known) {
            self.loaded = Some(Loaded {
                bank,
                instruments: self.instruments_of(bank)?,
                is_current: true,
            });
        }
        Ok(())
    }

    pub(crate) fn play_from(&mut self, start: Start) -> Result<(), Fault> {
        self.load(self.editor.song.bank)?;
        let Some(loaded) = &self.loaded else {
            return Err(Fault::no_rom());
        };
        let song = &self.editor.song;
        let sequence = prepare(song, start.step, &loaded.instruments, &mut self.names)?;
        let sequence = sequence
            .ok_or_else(|| Fault::new(Reason::Unsupported, "the song is too large to play"))?;
        if !core::mem::replace(&mut self.is_awake, true) {
            self.outbox.extend(self.transport.settings());
        }
        if start.is_now() {
            self.silence();
        }
        let is_play = |message: &Message| matches!(message, Message::PlayAt { .. });
        self.outbox.retain(|message| !is_play(message));
        let message = self.transport.play(&self.editor.song, start, sequence);
        self.outbox.push_back(message);
        Ok(())
    }

    pub(crate) fn send_settings(&mut self) {
        if self.is_awake {
            self.outbox.extend(self.transport.settings());
        }
    }

    pub(crate) fn send(&mut self, messages: impl IntoIterator<Item = Message>) {
        self.outbox.extend(messages);
    }

    pub(crate) fn stop_song(&mut self) {
        if self.transport.stop() {
            self.send([Message::StopSong]);
        }
    }

    pub(crate) fn stop_all(&mut self) {
        self.transport.stop();
        self.silence();
    }

    pub(crate) fn silence(&mut self) {
        self.heard = Memory::default();
        drop(self.transport.silence(|_| true));
        if self.is_awake {
            self.send([Message::Audio(AudioCommand::StopAll)]);
        }
    }

    pub(crate) fn preview(&mut self, track: u32, key: u8, velocity: u8) -> Result<(), Fault> {
        self.load(self.editor.song.bank)?;
        let step = self.transport.step();
        let song = &self.editor.song;
        let Some(place) = song.track(track) else {
            return Err(Fault::unknown_track(track));
        };
        let Some(loaded) = &self.loaded else {
            return Err(Fault::no_rom());
        };
        let slot = self.transport.hold(track, key);
        let sequence = preview(
            song,
            place,
            step,
            (slot, key, velocity),
            &loaded.instruments,
        )?;
        let sequence = sequence
            .ok_or_else(|| Fault::new(Reason::Unsupported, "the synthesizer refuses the key"))?;
        if !core::mem::replace(&mut self.is_awake, true) {
            self.outbox.extend(self.transport.settings());
        }
        let play = AudioCommand::Play(std::sync::Arc::new(sequence));
        self.send([Message::Audio(play)]);
        Ok(())
    }

    pub(crate) fn transport_view(&mut self) -> TransportView {
        let step = self.transport.step();
        let song = &self.editor.song;
        let at = song.fold(step);
        let seconds = seconds_of(self.pace.tick_of(at.into()));
        let report = self.transport.report();
        let metrics = report.and_then(|report| report.player.metrics);
        let voices = match (report, &self.loaded) {
            (Some(report), Some(loaded)) => {
                if report.voices.iter().any(|voice| voice.is_busy) {
                    self.listeners.listen(song, step);
                }
                Naming {
                    song,
                    instruments: &loaded.instruments,
                    names: &self.names,
                    listeners: &self.listeners,
                    held: &self.transport.held,
                    step,
                    is_playing: self.transport.state == State::Playing,
                }
                .views(&report.voices, &mut self.heard)
            }
            _ => Vec::new(),
        };
        TransportView {
            state: self.transport.state.id(),
            at,
            seconds,
            volume: self.transport.volume.percent(),
            quality: quality_id(self.transport.quality),
            voices,
            lost_notes: metrics.map_or(0, |metrics| metrics.lost_notes),
            stolen_voices: metrics.map_or(0, |metrics| metrics.stolen_voices),
            malformed_reports: self.malformed_reports,
            refused_orders: report.map_or(0, |report| report.player.rejected_commands),
        }
    }

    pub(crate) fn budget(&mut self) -> Result<&Budget, Fault> {
        let revision = self.editor.revision();
        let known = self.budget.take().filter(|(known, _)| *known == revision);
        let found = if let Some((_, known)) = known {
            known
        } else {
            self.load(self.editor.song.bank)?;
            let Some(loaded) = &self.loaded else {
                return Err(Fault::no_rom());
            };
            budget(&self.editor.song, &loaded.instruments)?
        };
        Ok(&self.budget.insert((revision, found)).1)
    }

    pub(crate) fn start_export(
        &mut self,
        options: &playdqmj1_music_export::WavOptions,
    ) -> Result<(), Fault> {
        self.export.check_free()?;
        self.load(self.editor.song.bank)?;
        let Some(loaded) = &self.loaded else {
            return Err(Fault::no_rom());
        };
        let song = &self.editor.song;
        let mut names = VoiceNames::default();
        let sequence = prepare(song, 0, &loaded.instruments, &mut names)?;
        let sequence = sequence
            .ok_or_else(|| Fault::new(Reason::Unsupported, "the song is too large to play"))?;
        let export = WavExport::new(song, sequence, options)?;
        self.export.start_wav(export);
        self.export_changed();
        Ok(())
    }

    pub(crate) fn advance_export(&mut self) {
        if self.export.advance() {
            self.export_changed();
        }
    }

    pub(crate) fn cancel_export(&mut self) {
        self.export = Export::default();
        self.export_changed();
    }
}

pub const fn quality_id(quality: AudioQuality) -> &'static str {
    match quality {
        AudioQuality::Classic => "classic",
        AudioQuality::High => "high",
        AudioQuality::Ultra => "ultra",
    }
}
