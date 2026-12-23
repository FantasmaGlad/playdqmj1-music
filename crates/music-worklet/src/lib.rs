mod song;

use playdqmj1_song::wire::Message;
use wasm_bindgen::prelude::*;

use song::SongPlayer;

pub const MAX_FRAMES: usize = 1_024;

#[wasm_bindgen]
#[derive(Debug)]
pub struct WorkletPlayer {
    player: SongPlayer,
    buffer: Vec<f32>,
}

#[wasm_bindgen]
impl WorkletPlayer {
    #[wasm_bindgen(constructor)]
    pub fn new(sample_rate: u32) -> Result<Self, String> {
        Ok(Self {
            player: SongPlayer::new(sample_rate)?,
            buffer: vec![0.0; MAX_FRAMES * 2],
        })
    }

    pub fn apply(&mut self, tag: u8, payload: Vec<u8>) -> bool {
        let message = Message::from_parts(tag, payload);
        let is_read = message.is_some();
        match message {
            Some(message) => self.player.apply(message),
            None => self.player.refuse(),
        }
        is_read
    }

    pub fn render(&mut self, frames: usize) -> usize {
        let frames = frames.min(MAX_FRAMES);
        self.player.render(&mut self.buffer[..frames * 2]);
        frames
    }

    pub fn output_ptr(&self) -> *const f32 {
        self.buffer.as_ptr()
    }

    pub fn report(&mut self) -> Vec<u32> {
        self.player.report().to_words()
    }
}
