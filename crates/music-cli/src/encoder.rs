use playdqmj1_music_control::{Block, Part, Session};
use playdqmj1_music_mp3::{self as mp3, Mp3, Refused};

#[derive(Debug, Default)]
pub struct Encoder(Option<Mp3>);

impl Encoder {
    fn encode(&mut self, block: &Block) -> Result<Part, Refused> {
        if block.is_first {
            let settings = block.settings;
            self.0 = Some(Mp3::new(mp3::Settings {
                sample_rate: settings.sample_rate,
                channels: settings.channels,
                bitrate: settings.bitrate.kilobits,
                is_variable: settings.bitrate.is_variable,
            })?);
        }
        let mp3 = self.0.as_mut().ok_or(Refused)?;
        let mp3::Part { head, sound } = mp3.encode(&block.samples, block.is_last)?;
        Ok(Part { head, sound })
    }

    pub fn answer(&mut self, session: &mut Session) {
        if let Some(block) = session.take_export_block() {
            session.give_export_part(self.encode(&block).ok());
        }
    }
}
