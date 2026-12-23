use playdqmj1_music_control::Session;
use playdqmj1_music_worklet::WorkletPlayer;
use playdqmj1_song::wire::StudioReport;
use serde_json::{Value, json};

pub const RATE: u32 = 48_000;
pub const BLOCK: usize = 128;
const BLOCKS_PER_REPORT: usize = 6;

pub struct Desk {
    pub session: Session,
    pub worklet: WorkletPlayer,
}

impl Desk {
    pub fn new() -> Result<Self, String> {
        Ok(Self {
            session: Session::new(),
            worklet: WorkletPlayer::new(RATE)?,
        })
    }

    pub fn ask(&mut self, method: &str, params: &Value) -> Value {
        let request = json!({"jsonrpc": "2.0", "id": 5, "method": method, "params": params});
        let answer = self.session.request(&request.to_string());
        self.send();
        serde_json::from_str(&answer).unwrap_or_default()
    }

    pub fn call(&mut self, method: &str, params: &Value) -> Result<Value, String> {
        let mut answer = self.ask(method, params);
        match answer.get("error") {
            Some(error) => Err(format!("{method}: {error}")),
            None => Ok(answer["result"].take()),
        }
    }

    pub fn reason(&mut self, method: &str, params: &Value) -> Value {
        self.ask(method, params)["error"]["data"]["reason"].take()
    }

    pub fn song_with(&mut self, notes: &Value) -> Result<i64, String> {
        let bank = json!({"title": "Test", "bank": {"source": "console"}});
        self.call("song.new", &bank)?;
        let track = json!({"name": "Lead", "program": 2});
        let track = self.call("track.add", &track)?["id"].as_i64();
        let track = track.ok_or("a track has no id")?;
        self.call("note.add", &json!({"track": track, "notes": notes}))?;
        Ok(track)
    }

    fn send(&mut self) {
        while let Some(message) = self.session.take_audio() {
            let (tag, payload) = message.into_parts();
            assert!(self.worklet.apply(tag, payload));
        }
    }

    pub fn events(&mut self) -> Vec<String> {
        core::iter::from_fn(|| self.session.take_event())
            .filter_map(|event| {
                let event: Value = serde_json::from_str(&event).ok()?;
                Some(event["method"].as_str()?.to_owned())
            })
            .collect()
    }

    pub fn report(&mut self) -> Option<StudioReport> {
        StudioReport::from_words(&self.worklet.report())
    }

    pub fn hear(&mut self, seconds: f64) {
        let blocks = (seconds * f64::from(RATE)) as usize / BLOCK;
        for block in 0..blocks {
            assert_eq!(self.worklet.render(BLOCK), BLOCK);
            if block % BLOCKS_PER_REPORT == 0 {
                self.session.report_audio(&self.worklet.report());
                self.send();
            }
        }
        self.session.report_audio(&self.worklet.report());
        self.send();
    }
}

pub fn with_the_rom() -> Result<(Desk, Vec<u8>), String> {
    let path = std::env::var_os("PLAYDQMJ1_ROM_EUR").ok_or("PLAYDQMJ1_ROM_EUR is not set")?;
    let bytes = std::fs::read(&path).map_err(|err| format!("{}: {err}", path.display()))?;
    let mut desk = Desk::new()?;
    let answer: Value =
        serde_json::from_str(&desk.session.attach_rom(&bytes)).map_err(|err| err.to_string())?;
    let expected = json!({"loaded": true, "region": "EUR", "game_code": "AJRP", "songs": 180,
        "unreadable_songs": 0});
    assert_eq!(answer["result"], expected);
    Ok((desk, bytes))
}
