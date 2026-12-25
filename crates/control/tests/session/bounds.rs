use std::collections::{BTreeMap, BTreeSet};

use playdqmj1_music_control::{METHODS, Session};
use serde_json::{Map, Value, json};

use crate::manual::{fits, list};

const LONGEST: u32 = 1 << 20;

struct Workshop {
    session: Session,
    track: Value,
    note: Value,
    setting: Value,
}

fn ask(session: &mut Session, method: &str, params: &Value) -> Value {
    let request = json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params});
    serde_json::from_str(&session.request(&request.to_string())).unwrap_or_default()
}

impl Workshop {
    fn open() -> Self {
        let mut session = Session::new();
        let track = json!({"name": "Lead", "program": 2});
        let track = ask(&mut session, "track.add", &track)["result"]["id"].take();
        let note = json!([{"at": 0, "key": 60, "velocity": 100, "length": 1}]);
        let notes = json!({"track": track, "notes": note});
        let note = ask(&mut session, "note.add", &notes)["result"][0]["id"].take();
        let pan = json!({"track": track, "at": 0, "name": "pan", "value": 3});
        let setting = ask(&mut session, "setting.set", &pan)["result"]["id"].take();
        Self {
            session,
            track,
            note,
            setting,
        }
    }

    fn uses(&self) -> Vec<(&'static str, Value)> {
        let (track, note) = (&self.track, &self.note);
        let rom = json!({"source": "rom", "id": 3});
        let console = json!({"source": "console"});
        let file = r#"{"format":"playdqmj1-song","version":2,"title":"","bank":{"source":"console"},
            "player":{"volume":127,"voice_priority":64,"voices":65535},"tracks":[]}"#;
        let added = json!({"at": 0, "key": 60, "velocity": 1, "length": 1});
        let changed = json!({"id": note, "at": 0, "key": 60, "velocity": 1, "length": 1});
        let mut uses = vec![
            ("rom.songs", json!({"kind": "all"})),
            ("rom.instruments", json!({"bank": rom})),
            ("rom.instruments", json!({"bank": console})),
            ("song.new", json!({"title": "a", "bank": rom})),
            ("song.new", json!({"title": "a", "bank": console})),
            ("song.open_game", json!({"id": 1})),
            ("song.open", json!({"file": file})),
            ("song.rename", json!({"title": "a"})),
            ("song.loop", json!({"start": 0, "steps": LONGEST})),
            ("song.loop", json!({"start": null, "steps": 1})),
            ("track.add", json!({"name": "a", "program": 1})),
            (
                "track.update",
                json!({"track": track, "name": "a", "program": 1, "muted": false, "solo": true,
                    "loop_start": 0, "steps": LONGEST}),
            ),
            ("track.update", json!({"track": track, "steps": 1})),
            ("track.remove", json!({"track": track})),
            ("note.list", json!({"track": track, "from": 0, "to": 9})),
            ("note.add", json!({"track": track, "notes": [added]})),
            ("note.update", json!({"track": track, "notes": [changed]})),
            ("note.remove", json!({"track": track, "ids": [note]})),
            (
                "setting.remove",
                json!({"track": track, "ids": [self.setting]}),
            ),
            ("transport.play", json!({"from": 1})),
            ("transport.seek", json!({"at": 1})),
            (
                "transport.preview",
                json!({"track": track, "key": 60, "velocity": 1}),
            ),
            ("transport.set", json!({"volume": 50, "quality": "classic"})),
            (
                "export.start",
                json!({"format": "wav", "sample_rate": 32_768, "channels": 1, "quality": "high",
                    "loops": 1, "fade_seconds": 1, "per_track": true}),
            ),
            ("export.start", json!({"format": "aiff"})),
            ("export.start", json!({"format": "flac", "artist": "a"})),
            (
                "export.start",
                json!({"format": "mp3", "bitrate": 128, "bitrate_mode": "variable"}),
            ),
            ("export.estimate", json!({"format": "wav", "loops": 3})),
            (
                "export.estimate",
                json!({"format": "aiff", "fade_seconds": 2.5}),
            ),
        ];
        let named: BTreeSet<&str> = uses.iter().map(|(name, _)| *name).collect();
        let others = METHODS.iter().map(|method| method.name);
        uses.extend(
            others
                .filter(|name| !named.contains(name))
                .map(|name| (name, json!({}))),
        );
        uses
    }
}

fn of_a_kind(schema: &Value, kind: &str) -> Vec<Value> {
    let bounds = |low: &str, high: &str| {
        let around = |name: &str, by: i64| {
            let bound = schema[name].as_i64();
            bound.into_iter().flat_map(move |bound| [bound, bound + by])
        };
        around(low, -1).chain(around(high, 1)).map(Value::from)
    };
    match kind {
        "integer" => bounds("minimum", "maximum")
            .chain([json!(1.5), json!(2.0), json!(-0.5)])
            .collect(),
        "number" => bounds("minimum", "maximum").chain([json!(0.5)]).collect(),
        "string" => {
            let longest = schema["maxLength"].as_u64().unwrap_or(0) as usize;
            [
                "é".repeat(longest),
                "é".repeat(longest + 1),
                "a\u{85}".into(),
            ]
            .into_iter()
            .map(Value::from)
            .collect()
        }
        "boolean" => vec![json!(true), json!(false)],
        _ => Vec::new(),
    }
}

fn replacements(schema: &Value) -> Vec<Value> {
    let mut found = vec![
        json!(null),
        json!("other"),
        json!(1),
        json!([]),
        json!({}),
        json!(true),
    ];
    found.extend(list(&schema["enum"]).iter().cloned());
    found.extend(schema.get("const").cloned());
    for option in list(&schema["oneOf"]) {
        found.extend(replacements(option));
    }
    let kinds = schema["type"].as_str().into_iter();
    let several = list(&schema["type"]).iter().filter_map(Value::as_str);
    for kind in kinds.chain(several) {
        found.extend(of_a_kind(schema, kind));
    }
    found
}

fn form<'a>(schema: &'a Value, value: &Value) -> &'a Value {
    let options = list(&schema["oneOf"]).iter();
    let mut fitting = options.filter(|option| fits(option, value));
    fitting.next().unwrap_or(schema)
}

fn changes(schema: &Value, value: &Value, path: &str) -> Vec<(String, Value)> {
    let whole = replacements(schema).into_iter();
    let mut found: Vec<_> = whole.map(|new| (format!("{path} {new}"), new)).collect();
    let schema = form(schema, value);
    if let Some(items) = value.as_array() {
        for (inner, new) in changes(&schema["items"], &items[0], &format!("{path}[]")) {
            found.push((inner, json!([new])));
        }
    }
    let Some(fields) = value.as_object() else {
        return found;
    };
    let mut change = |what: String, edit: &dyn Fn(&mut Map<String, Value>)| {
        let mut fields = fields.clone();
        edit(&mut fields);
        found.push((what, Value::Object(fields)));
    };
    change(format!("{path}.unknown"), &|fields| {
        fields.insert(String::from("unknown"), json!(1));
    });
    for (name, value) in fields {
        let path = format!("{path}.{name}");
        change(format!("{path} missing"), &|fields| {
            fields.remove(name);
        });
        for (what, new) in changes(&schema["properties"][name], value, &path) {
            change(what, &|fields| {
                fields.insert(name.clone(), new.clone());
            });
        }
    }
    let in_order = fields.values().cloned().collect();
    found.push((format!("{path} in order"), Value::Array(in_order)));
    found
}

fn agree(method: &str, schema: &Value, uses: &[&Value]) -> usize {
    let mut accepted: BTreeMap<String, bool> = BTreeMap::new();
    let mut tried = 0;
    for params in uses {
        assert!(fits(schema, params), "{method} {params}");
        let unchanged = (String::new(), (*params).clone());
        for (what, params) in changes(schema, params, method)
            .into_iter()
            .chain([unchanged])
        {
            let answer = ask(&mut Workshop::open().session, method, &params);
            let reason = answer["error"]["data"]["reason"].as_str();
            let is_unknown = matches!(reason, Some("unknown_track" | "unknown_event"));
            let is_read = is_unknown || matches!(reason, Some("no_rom" | "invalid_file"));
            let runs = answer.get("error").is_none() || is_read;
            tried += 1;
            if fits(schema, &params) {
                *accepted.entry(what).or_default() |= runs;
            } else {
                assert!(!runs || is_unknown, "{method} accepts {params}: {answer}");
            }
        }
    }
    let refused: Vec<_> = accepted.iter().filter(|(_, runs)| !**runs).collect();
    assert!(refused.is_empty(), "{method} refuses {refused:?}");
    tried
}

fn settings(track: &Value, forms: &[Value]) -> Vec<Value> {
    let use_of = |form: &Value| {
        let fields = form["properties"].as_object()?;
        let field = |(name, schema): (&String, &Value)| {
            let value = match name.as_str() {
                "track" => track.clone(),
                "at" => json!(0),
                "name" => schema["const"].clone(),
                "min" => schema["minimum"].clone(),
                "max" => schema["maximum"].clone(),
                _ => json!(1),
            };
            (name.clone(), value)
        };
        Some(Value::Object(fields.iter().map(field).collect()))
    };
    forms.iter().filter_map(use_of).collect()
}

#[test]
fn the_manual_and_the_methods_accept_the_same_parameters() {
    let mut workshop = Workshop::open();
    let manual = ask(&mut workshop.session, "describe", &json!({}))["result"].take();
    let mut uses = workshop.uses();
    let mut tried = 0;
    for method in list(&manual) {
        let name = method["name"].as_str().unwrap_or_default();
        let schema = &method["params"];
        if name == "setting.set" {
            uses.retain(|(method, _)| *method != name);
            let forms = settings(&workshop.track, list(&schema["oneOf"]));
            for params in &forms {
                tried += agree(name, schema, &[params]);
            }
            continue;
        }
        let its: Vec<&Value> = uses
            .iter()
            .filter(|(method, _)| *method == name)
            .map(|(_, params)| params)
            .collect();
        assert!(!its.is_empty(), "{name} is not tried");
        let known = schema["properties"].as_object().into_iter().flatten();
        for (field, _) in known {
            assert!(its.iter().any(|p| p.get(field).is_some()), "{name} {field}");
        }
        tried += agree(name, schema, &its);
    }
    println!("{tried} requests");
    assert!(tried > 1_500, "{tried}");
}

#[test]
fn a_refusal_says_what_it_received_and_what_it_accepts() {
    let track = Workshop::open().track;
    let set = |fields: Value| {
        let mut params = json!({"track": track, "at": 0});
        if let (Some(params), Value::Object(fields)) = (params.as_object_mut(), fields) {
            params.extend(fields);
        }
        params
    };
    let note = |at: u32| json!([{"at": at, "key": 60, "velocity": 1, "length": 1}]);
    for (method, params, expected) in [
        (
            "setting.set",
            set(json!({"name": "modulation_delay", "min": 0, "max": 40_000})),
            "max is 40000, not between 0 and 32767",
        ),
        (
            "setting.set",
            set(json!({"name": "modulation_delay", "min": 5, "max": 4})),
            "min is 5, above max, which is 4",
        ),
        (
            "setting.set",
            set(json!({"name": "attack", "value": 200})),
            "attack is 200, not between 0 and 127, nor 255",
        ),
        (
            "setting.set",
            set(json!({"name": "transpose", "min": 0, "max": 4})),
            "transpose takes a value, not a min and a max",
        ),
        (
            "setting.set",
            set(json!({"name": "pan", "value": 4, "at": LONGEST})),
            "at is 1048576, not between 0 and 1048575",
        ),
        (
            "note.add",
            json!({"track": track, "notes": note(LONGEST)}),
            "at is 1048576, not between 0 and 1048575",
        ),
        (
            "track.remove",
            json!({"track": -7}),
            "the song has no track -7",
        ),
        (
            "note.remove",
            json!({"track": track, "ids": [4_294_967_299i64]}),
            "the track has no such event 4294967299",
        ),
        (
            "song.rename",
            json!({"title": "a\u{7}"}),
            "a name has at most 64 characters, and no control character",
        ),
    ] {
        let answer = ask(&mut Workshop::open().session, method, &params);
        assert_eq!(answer["error"]["message"], expected, "{method} {params}");
    }
}

#[test]
fn a_refusal_is_short_whatever_the_request() {
    let long = "é".repeat(1 << 20);
    let track = Workshop::open().track;
    let file = format!(r#"{{"format":"playdqmj1-song","version":2,"{long}":1}}"#);
    for (method, params) in [
        ("song.get", json!({long.as_str(): 1})),
        ("rom.songs", json!({"kind": long})),
        (
            "export.start",
            json!({"format": long, "sample_rate": 48_000, "loops": 1, "fade_seconds": 1}),
        ),
        (
            "setting.set",
            json!({"track": track, "at": 0, "name": long, "value": 1}),
        ),
        ("song.open", json!({"file": file})),
        (long.as_str(), json!({})),
    ] {
        let answer = ask(&mut Workshop::open().session, method, &params);
        let message = answer["error"]["message"].as_str().map_or(0, str::len);
        assert!((10..600).contains(&message), "{message}");
    }
    let mistyped = format!(r#"{{"jsonrpc":"2.0","id":1,"method":{{"{long}":1}}}}"#);
    assert!(Workshop::open().session.request(&mistyped).len() < 700);
}

#[test]
fn a_request_is_bounded_in_bytes_and_in_values() {
    const BYTES: usize = playdqmj1_music_control::MAX_REQUEST;
    let mut session = Session::new();
    let mut code = |text: &str| {
        let answer: Value = serde_json::from_str(&session.request(text)).unwrap_or_default();
        answer["error"]["code"].as_i64()
    };
    assert_eq!(code(&" ".repeat(BYTES)), Some(-32_700));
    assert_eq!(code(&" ".repeat(BYTES + 1)), Some(-32_600));
    let asked = |numbers: usize| {
        let numbers = "0,".repeat(numbers);
        format!(r#"{{"jsonrpc":"2.0","id":1,"method":"song.get","params":{{"a":[{numbers}0]}}}}"#)
    };
    assert_eq!(code(&asked(1_000)), Some(-32_602));
    assert_eq!(code(&asked(8 << 16)), Some(-32_600));
    let text = format!(r#"{{"jsonrpc":"2.0","id":"\",{}"}}"#, ",".repeat(9 << 16));
    let missing = session.request(&text);
    assert!(missing.contains("missing field"), "{}", missing.len());
}

#[test]
fn every_note_of_the_largest_song_is_added_and_changed_at_once() {
    let mut workshop = Workshop::open();
    let notes: Vec<Value> = (0..65_533u32)
        .map(|at| json!({"at": at, "key": 60, "velocity": 100, "length": 1}))
        .collect();
    let track = &workshop.track;
    let added = json!({"track": track, "notes": notes});
    let mut added = ask(&mut workshop.session, "note.add", &added);
    assert_eq!(list(&added["result"]).len(), 65_533);
    let more = json!({"track": track, "notes": [notes[0]]});
    let more = ask(&mut workshop.session, "note.add", &more);
    assert_eq!(more["error"]["data"]["reason"], "out_of_range");
    let changed = json!({"track": track, "notes": added["result"].take()});
    let changed = ask(&mut workshop.session, "note.update", &changed);
    assert_eq!(list(&changed["result"]).len(), 65_533);
}
