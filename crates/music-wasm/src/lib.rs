use std::ops::Range;

use playdqmj1_music_control::{Block, Part, Piece, RomSource, Session, file_name};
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

    fn bytes(&self, range: Range<usize>) -> Vec<u8> {
        self.0.slice(range.start as u32, range.end as u32)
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
#[derive(Debug)]
pub struct ExportPiece {
    at: Option<f64>,
    bytes: Vec<u8>,
}

#[wasm_bindgen]
impl ExportPiece {
    pub fn at(&self) -> Option<f64> {
        self.at
    }

    pub fn take_bytes(&mut self) -> Vec<u8> {
        core::mem::take(&mut self.bytes)
    }
}

impl From<Piece> for ExportPiece {
    fn from(piece: Piece) -> Self {
        match piece {
            Piece::Append(bytes) => Self { at: None, bytes },
            Piece::Rewrite { at, bytes } => Self {
                at: Some(at as f64),
                bytes,
            },
        }
    }
}

#[wasm_bindgen]
#[derive(Debug)]
pub struct ExportBlock(Block);

#[wasm_bindgen]
impl ExportBlock {
    pub fn sample_rate(&self) -> u32 {
        self.0.settings.sample_rate
    }

    pub fn channels(&self) -> u8 {
        self.0.settings.channels
    }

    pub fn bitrate(&self) -> u16 {
        self.0.settings.bitrate.kilobits
    }

    pub fn is_variable(&self) -> bool {
        self.0.settings.bitrate.is_variable
    }

    pub fn is_first(&self) -> bool {
        self.0.is_first
    }

    pub fn is_last(&self) -> bool {
        self.0.is_last
    }

    pub fn take_samples(&mut self) -> Vec<f32> {
        core::mem::take(&mut self.0.samples)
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

    pub fn step_export(&mut self) -> bool {
        self.session.step_export()
    }

    pub fn take_export_piece(&mut self) -> Option<ExportPiece> {
        self.session.take_export_piece().map(ExportPiece::from)
    }

    pub fn take_export_block(&mut self) -> Option<ExportBlock> {
        self.session.take_export_block().map(ExportBlock)
    }

    pub fn give_export_part(&mut self, head: Vec<u8>, sound: Vec<u8>) {
        self.session.give_export_part(Some(Part { head, sound }));
    }

    pub fn refuse_export_block(&mut self) {
        self.session.give_export_part(None);
    }

    pub fn file_name(&self, title: &str) -> String {
        file_name(title)
    }

    pub fn take_event(&mut self) -> Option<String> {
        self.session.take_event()
    }
}
