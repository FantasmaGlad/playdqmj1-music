use std::sync::Arc;

use playdqmj1_audio::PreparedSequence;
use playdqmj1_audio::driver::tables::LINEAR_DB;
use playdqmj1_audio::driver::{Driver, RegisterWrite, Setup};
use playdqmj1_audio::sounds::Sounds;
use playdqmj1_core::nds::digest::sha256;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Write {
    pub tick: u32,
    pub offset: u16,
    pub size: u16,
    pub value: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Heard {
    pub duty: u8,
    pub period: u32,
    pub level: u8,
}

#[derive(Debug, Default)]
pub struct Bench {
    driver: Driver,
    sounds: Sounds,
    ticks: u32,
    pub writes: Vec<Write>,
}

impl Bench {
    pub fn playing(sequence: PreparedSequence) -> Result<Self, String> {
        let summary = sequence.summary();
        let sequence = Arc::new(sequence);
        let mut bench = Self::default();
        let slot = bench.sounds.insert(Arc::clone(&sequence));
        let setup = Setup {
            slot: slot.ok_or("every sound slot is taken")?,
            voices: summary.voices,
            priority: summary.voice_priority,
        };
        bench.driver.prepare(0, setup, &sequence);
        let attenuation = LINEAR_DB[usize::from(summary.volume)];
        bench.driver.attenuate(0, attenuation);
        bench.driver.start(0);
        Ok(bench)
    }

    pub fn advance(&mut self, ticks: u32) -> &mut Self {
        for _ in 0..ticks {
            self.ticks += 1;
            let tick = self.ticks;
            self.driver.tick(&self.sounds, &mut |write: RegisterWrite| {
                self.writes.push(Write {
                    tick,
                    offset: write.offset,
                    size: write.size.into(),
                    value: write.value,
                });
            });
        }
        self
    }

    pub const fn lost_notes(&self) -> u32 {
        self.driver.tally().lost_notes
    }

    pub fn voices(&self) -> Vec<Heard> {
        let channels = self.driver.registers().channels().iter();
        let busy = channels.filter(|channel| channel.is_busy());
        let mut voices: Vec<Heard> = busy
            .map(|channel| Heard {
                duty: channel.duty(),
                period: channel.period(),
                level: channel.volume() >> channel.divider_shift(),
            })
            .filter(|voice| voice.level > 0)
            .collect();
        voices.sort_unstable();
        voices
    }

    pub const fn missed_notes(&self) -> u32 {
        self.driver.tally().missed_notes
    }

    pub fn digest(&self) -> String {
        let mut bytes = Vec::with_capacity(self.writes.len() * 12);
        for write in &self.writes {
            bytes.extend(write.tick.to_le_bytes());
            bytes.extend(write.offset.to_le_bytes());
            bytes.extend(write.size.to_le_bytes());
            bytes.extend(write.value.to_le_bytes());
        }
        let start = sha256(&bytes).first_chunk().copied().unwrap_or_default();
        format!("{:016x}", u64::from_be_bytes(start))
    }
}
