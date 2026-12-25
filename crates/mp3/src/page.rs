use wasm_bindgen::prelude::*;

use crate::{Mp3, Part, Settings};

#[wasm_bindgen]
#[derive(Debug)]
pub struct Mp3Part(Part);

#[wasm_bindgen]
impl Mp3Part {
    pub fn take_head(&mut self) -> Vec<u8> {
        core::mem::take(&mut self.0.head)
    }

    pub fn take_sound(&mut self) -> Vec<u8> {
        core::mem::take(&mut self.0.sound)
    }
}

#[wasm_bindgen]
#[derive(Debug)]
pub struct Mp3Encoder(Mp3);

#[wasm_bindgen]
impl Mp3Encoder {
    pub fn open(
        sample_rate: u32,
        channels: u8,
        bitrate: u16,
        is_variable: bool,
    ) -> Result<Self, JsError> {
        let settings = Settings {
            sample_rate,
            channels,
            bitrate,
            is_variable,
        };
        Ok(Self(Mp3::new(settings)?))
    }

    pub fn encode(&mut self, samples: &[f32], is_last: bool) -> Result<Mp3Part, JsError> {
        Ok(Mp3Part(self.0.encode(samples, is_last)?))
    }
}
