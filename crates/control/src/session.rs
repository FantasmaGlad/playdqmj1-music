use std::collections::VecDeque;

use playdqmj1_song::{Bank, Editor, Instruments, Player, Song};
use serde_json::{Value, json};

use crate::fault::{Fault, Reason};
use crate::game::{GameSounds, RomSource};
use crate::methods;
use crate::rpc;
use crate::view::RomStatus;

#[derive(Debug)]
pub struct Session {
    pub(crate) rom: Option<GameSounds>,
    pub(crate) editor: Editor,
    events: VecDeque<String>,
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
            editor: Editor::new(song),
            events: VecDeque::new(),
        }
    }

    pub fn request(&mut self, text: &str) -> String {
        let call = match rpc::read(text) {
            Ok(call) => call,
            Err(refusal) => return refusal,
        };
        let Some(method) = methods::find(&call.method) else {
            return rpc::unknown_method(&call.id, &call.method);
        };
        let revision = self.editor.revision();
        let result = (method.run)(self, call.params);
        if self.editor.revision() != revision {
            self.song_changed();
        }
        rpc::answer(&call.id, result)
    }

    pub fn attach_rom(&mut self, source: &impl RomSource) -> String {
        let read = GameSounds::read(source);
        let status = read.and_then(|rom| {
            self.rom = Some(rom);
            methods::to_value(&RomStatus::of(self.rom.as_ref()))
        });
        rpc::answer(&Value::Null, status)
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

    fn song_changed(&mut self) {
        let revision = self.editor.revision();
        self.notify("song.changed", &json!({"revision": revision}));
    }

    pub(crate) fn replace(&mut self, song: Song) -> Result<(), Fault> {
        self.instruments_of(song.bank)?;
        let revision = self.editor.revision() + 1;
        self.editor = Editor::at(song, revision);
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
}
