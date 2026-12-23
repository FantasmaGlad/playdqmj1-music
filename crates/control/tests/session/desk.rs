use playdqmj1_music_control::Session;
use serde_json::{Value, json};

pub struct Desk {
    pub session: Session,
}

impl Desk {
    pub fn new() -> Result<Self, String> {
        let mut desk = Self {
            session: Session::new(),
        };
        desk.call("song.get", &json!({}))?;
        Ok(desk)
    }

    pub fn ask(&mut self, method: &str, params: &Value) -> Value {
        let request = json!({"jsonrpc": "2.0", "id": 5, "method": method, "params": params});
        let answer = self.session.request(&request.to_string());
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

    pub fn events(&mut self) -> Vec<String> {
        core::iter::from_fn(|| self.session.take_event())
            .filter_map(|event| {
                let event: Value = serde_json::from_str(&event).ok()?;
                Some(event["method"].as_str()?.to_owned())
            })
            .collect()
    }
}
