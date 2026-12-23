use std::collections::BTreeMap;

use playdqmj1_audio::driver::CHANNELS;
use playdqmj1_audio::driver::pitch::period;
use playdqmj1_audio::prepared::{NOISE_KIND, PSG_KIND};
use playdqmj1_song::chase::Chase;
use playdqmj1_song::live::{Voice, VoiceName, VoiceNames};
use playdqmj1_song::resume::Listener;
use playdqmj1_song::wire::VoiceReport;
use playdqmj1_song::{Instruments, Name, Song, Track, Value};

use crate::transport::Held;
use crate::view::VoiceView;

const GENERATOR_CLOCK: u16 = 8_006;
const SQUARE_PERIOD_MASK: u16 = 0xFFFC;
const PITCH_PER_KEY: i32 = 64;
const DEFAULT_BEND_RANGE: i32 = 2;
const LOUDEST: f32 = 2_032.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Tone {
    duty: Option<u8>,
    period: u16,
}

type Known = Option<(u32, VoiceName)>;
pub type Memory = [Known; CHANNELS];

#[derive(Debug, Default)]
pub struct Listeners(BTreeMap<u32, Listener>);

impl Listeners {
    pub fn forget(&mut self) {
        self.0.clear();
    }

    fn get(&self, track: u32) -> Option<&Listener> {
        self.0.get(&track)
    }

    pub fn listen(&mut self, song: &Song, step: u64) {
        for track in &song.tracks {
            self.0.entry(track.id).or_default().listen(track, step + 1);
        }
    }
}

pub struct Naming<'a> {
    pub song: &'a Song,
    pub instruments: &'a Instruments,
    pub names: &'a VoiceNames,
    pub listeners: &'a Listeners,
    pub held: &'a [Option<Held>],
    pub step: u64,
    pub is_playing: bool,
}

fn fixed(chase: &Chase, name: Name, missing: i32) -> i32 {
    match chase.get(name) {
        Some(Value::Fixed(value)) => value,
        _ => missing,
    }
}

fn tone(instruments: &Instruments, chase: &Chase, program: u16, key: u8) -> Option<Tone> {
    let patch = instruments.resolve(program, key)?;
    let bend = fixed(chase, Name::Bend, 0) * fixed(chase, Name::BendRange, DEFAULT_BEND_RANGE);
    let bend = i32::from(((bend * PITCH_PER_KEY) >> 7) as i16);
    let keys = i32::from(key) - i32::from(patch.base_key);
    let period = period(GENERATOR_CLOCK, keys * PITCH_PER_KEY + bend);
    match patch.kind {
        PSG_KIND => Some(Tone {
            duty: Some((patch.wave & 7) as u8),
            period: period & SQUARE_PERIOD_MASK,
        }),
        NOISE_KIND => Some(Tone { duty: None, period }),
        _ => None,
    }
}

impl Naming<'_> {
    fn sounding(&self, track: &Track, found: &mut Vec<(VoiceName, Tone)>) {
        let Some(listener) = self.listeners.get(track.id) else {
            return;
        };
        let (chase, keys) = (listener.chase(), listener.keys(track, self.step));
        let name = |key| VoiceName {
            track: track.id,
            key,
        };
        found.extend(keys.into_iter().filter_map(|(program, key)| {
            Some((name(key), tone(self.instruments, chase, program, key)?))
        }));
    }

    fn held_name(&self, held: Held) -> Option<(VoiceName, &Chase, u16)> {
        let track = self.song.track(held.track)?;
        let chase = self.listeners.get(track.id)?.chase();
        let program = fixed(chase, Name::Program, track.program().into()) as u16;
        let name = VoiceName {
            track: held.track,
            key: chase.sounding_key(held.key),
        };
        Some((name, chase, program))
    }

    fn generators(&self) -> Vec<(VoiceName, Tone)> {
        let mut found = Vec::new();
        let tracks = self.song.tracks.iter().filter(|_| self.is_playing);
        for track in tracks.filter(|track| self.song.is_heard(track)) {
            self.sounding(track, &mut found);
        }
        for held in self.held.iter().flatten().filter(|held| held.sounds) {
            let Some((name, chase, program)) = self.held_name(*held) else {
                continue;
            };
            let tone = tone(self.instruments, chase, program, name.key);
            found.extend(tone.map(|tone| (name, tone)));
        }
        found
    }

    fn name(&self, voice: &VoiceReport, generators: &[(VoiceName, Tone)]) -> Option<VoiceName> {
        if let Some(wave) = voice.wave {
            return match self.names.voice(wave)? {
                Voice::Named(name) => self.song.track(name.track).map(|_| name),
                Voice::Preview(slot) => {
                    let held = (*self.held.get(usize::from(slot))?).filter(|held| held.sounds)?;
                    self.held_name(held).map(|(name, _, _)| name)
                }
            };
        }
        let is_its = |tone: &Tone| {
            let duty = tone.duty.is_none_or(|duty| duty == voice.duty);
            duty && u32::from(tone.period) == voice.period
        };
        let mut found = generators.iter().filter(|(_, tone)| is_its(tone));
        let (name, _) = found.next()?;
        found.all(|(other, _)| other == name).then_some(*name)
    }

    fn known(&self, voice: &VoiceReport, known: Known) -> Option<VoiceName> {
        let (_, name) = known.filter(|(starts, _)| *starts == voice.starts)?;
        self.song.track(name.track).map(|_| name)
    }

    pub fn views(&self, voices: &[VoiceReport], memory: &mut Memory) -> Vec<VoiceView> {
        let busy = voices.iter().enumerate().filter(|(_, voice)| voice.is_busy);
        let generators = if voices.iter().any(|v| v.is_busy && v.is_generator) {
            self.generators()
        } else {
            Vec::new()
        };
        busy.map(|(channel, voice)| {
            let name = self.name(voice, &generators);
            let name = name.or_else(|| self.known(voice, memory[channel]));
            memory[channel] = name.map(|name| (voice.starts, name));
            VoiceView {
                channel,
                track: name.map(|name| name.track),
                key: name.map(|name| name.key),
                level: f32::from(voice.level) / LOUDEST,
            }
        })
        .collect()
    }
}
