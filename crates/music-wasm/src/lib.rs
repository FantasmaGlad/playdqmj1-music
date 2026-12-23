use std::ops::Range;

use playdqmj1_music_control::{RomSource, Session};
use playdqmj1_song::wire::Message;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(typescript_type = "Uint8Array")]
    pub type RomBytes;

    #[wasm_bindgen(method, getter)]
    fn length(this: &RomBytes) -> u32;

    #[wasm_bindgen(method)]
    fn slice(this: &RomBytes, start: u32, end: u32) -> Vec<u8>;
}

struct HeldRom<'a>(&'a RomBytes);

impl RomSource for HeldRom<'_> {
    fn len(&self) -> usize {
        self.0.length() as usize
    }

    fn read(&self, range: Range<usize>) -> Option<Vec<u8>> {
        if range.start > range.end || range.end > self.len() {
            return None;
        }
        Some(self.0.slice(range.start as u32, range.end as u32))
    }
}

#[wasm_bindgen]
#[derive(Debug)]
pub struct AudioMessage {
    tag: u8,
    payload: Vec<u8>,
}

#[wasm_bindgen]
impl AudioMessage {
    pub fn tag(&self) -> u8 {
        self.tag
    }

    pub fn take_payload(&mut self) -> Vec<u8> {
        core::mem::take(&mut self.payload)
    }
}

impl From<Message> for AudioMessage {
    fn from(message: Message) -> Self {
        let (tag, payload) = message.into_parts();
        Self { tag, payload }
    }
}

#[wasm_bindgen]
#[derive(Debug, Default)]
pub struct Studio {
    session: Session,
}

#[wasm_bindgen]
impl Studio {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn request(&mut self, json: &str) -> String {
        self.session.request(json)
    }

    pub fn attach_rom(&mut self, bytes: &RomBytes) -> String {
        self.session.attach_rom(&HeldRom(bytes))
    }

    pub fn take_audio(&mut self) -> Option<AudioMessage> {
        self.session.take_audio().map(AudioMessage::from)
    }

    pub fn report_audio(&mut self, words: &[u32]) {
        self.session.report_audio(words);
    }

    pub fn take_export(&mut self) -> Option<Vec<u8>> {
        self.session.take_export()
    }

    pub fn take_event(&mut self) -> Option<String> {
        self.session.take_event()
    }
}
