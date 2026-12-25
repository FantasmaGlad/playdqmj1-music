use std::sync::LazyLock;

use playdqmj1_music_control::{Block, Part, Piece, Session};
use playdqmj1_music_worklet::WorkletPlayer;
use playdqmj1_song::wire::StudioReport;
use serde_json::{Value, json};

use crate::manual::{fits, list};

pub const RATE: u32 = 48_000;
pub const BLOCK: usize = 128;
const BLOCKS_PER_REPORT: usize = 6;

static CONTRACT: LazyLock<Value> = LazyLock::new(|| result_of("contract"));
static METHODS: LazyLock<Value> = LazyLock::new(|| result_of("describe"));

fn result_of(method: &str) -> Value {
    let request = json!({"jsonrpc": "2.0", "id": 1, "method": method});
    let answer = Session::new().request(&request.to_string());
    let mut answer: Value = serde_json::from_str(&answer).unwrap_or_default();
    answer["result"].take()
}

fn entry<'a>(part: &'a Value, field: &str, wanted: &Value) -> Option<&'a Value> {
    list(part).iter().find(|entry| entry[field] == *wanted)
}

fn check_answer(method: &str, answer: &Value) {
    if let Some(error) = answer.get("error") {
        let code = entry(&CONTRACT["errors"], "code", &error["code"]);
        assert!(code.is_some(), "{method}: {error}");
        if let Some(data) = error.get("data") {
            let reason = entry(&CONTRACT["reasons"], "reason", &data["reason"]);
            assert!(reason.is_some(), "{method}: {error}");
            let known = entry(&METHODS, "name", &json!(method));
            let told = known.is_some_and(|known| list(&known["reasons"]).contains(&data["reason"]));
            assert!(told, "{method} does not tell {error}");
        }
        return;
    }
    let known = entry(&METHODS, "name", &json!(method));
    let result = &answer["result"];
    assert!(
        known.is_some_and(|known| fits(&known["result"], result)),
        "{method}: {result}"
    );
}

pub fn check_event(event: &Value) {
    let known = entry(&CONTRACT["events"], "name", &event["method"]);
    let params = known.map(|known| &known["params"]);
    assert!(
        params.is_some_and(|params| fits(params, &event["params"])),
        "{event}"
    );
}

pub fn put(file: &mut Vec<u8>, piece: Piece) {
    match piece {
        Piece::Append(bytes) => file.extend(bytes),
        Piece::Rewrite { at, bytes } => {
            let at = at as usize;
            file[at..at + bytes.len()].copy_from_slice(&bytes);
        }
    }
}

pub fn false_part(block: &Block) -> Part {
    let head = match (block.is_first, block.is_last) {
        (_, true) => b"LAST".to_vec(),
        (true, false) => vec![0; 4],
        _ => Vec::new(),
    };
    let levels = block
        .samples
        .iter()
        .map(|sample| (sample * 32_768.0).round());
    let sound = levels.flat_map(|level| (level as i16).to_le_bytes());
    Part {
        head,
        sound: sound.collect(),
    }
}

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
        let answer = serde_json::from_str(&answer).unwrap_or_default();
        check_answer(method, &answer);
        answer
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
                check_event(&event);
                Some(event["method"].as_str()?.to_owned())
            })
            .collect()
    }

    pub fn finish_export(&mut self) -> Vec<u8> {
        let mut file = Vec::new();
        loop {
            self.session.step_export();
            if let Some(block) = self.session.take_export_block() {
                self.session.give_export_part(Some(false_part(&block)));
            }
            let is_running = self.session.is_exporting();
            while let Some(piece) = self.session.take_export_piece() {
                put(&mut file, piece);
            }
            if !is_running {
                return file;
            }
        }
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

pub fn attached(desk: &mut Desk, rom: &Vec<u8>) -> Value {
    serde_json::from_str(&desk.session.attach_rom(rom)).unwrap_or_default()
}

pub fn status(desk: &mut Desk) -> Result<Value, String> {
    desk.call("transport.status", &json!({}))
}

pub fn voices(desk: &mut Desk) -> Result<Vec<Value>, String> {
    Ok(list(&status(desk)?["voices"]).to_vec())
}
