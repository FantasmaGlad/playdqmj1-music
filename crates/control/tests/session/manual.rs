use std::collections::BTreeSet;

use playdqmj1_music_control::{METHODS, Reason};
use playdqmj1_song::setting::Name;
use serde_json::{Value, json};

use crate::desk::{Desk, check_event};

pub fn list(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}

#[test]
fn the_manual_describes_every_method_in_order() -> Result<(), String> {
    let manual = Desk::new()?.call("describe", &json!({}))?;
    let described: Vec<&str> = list(&manual)
        .iter()
        .filter_map(|method| method["name"].as_str())
        .collect();
    let known: Vec<&str> = METHODS.iter().map(|method| method.name).collect();
    assert_eq!(described, known);
    assert!(!manual.to_string().contains("$ref"));
    Ok(())
}

const NO_CONTROL: &str = r"^[^\u0000-\u001f\u007f-\u009f]*$";

pub fn fits(schema: &Value, value: &Value) -> bool {
    if let Some(options) = schema["oneOf"].as_array() {
        return options.iter().filter(|option| fits(option, value)).count() == 1;
    }
    if let Some(expected) = schema.get("const") {
        return expected == value;
    }
    if let Some(options) = schema["enum"].as_array() {
        let number = value.as_f64();
        let is_equal = |known: &Value| known == value || number.is_some_and(|n| known == n);
        return options.iter().any(is_equal);
    }
    let is = |kind: &Value| match kind.as_str() {
        Some("null") => value.is_null(),
        Some("boolean") => value.is_boolean(),
        Some("string") => value.is_string(),
        Some("integer") => value.as_f64().is_some_and(|value| value.fract() == 0.0),
        Some("number") => value.is_number(),
        Some("array") => value.is_array(),
        Some("object") => value.is_object(),
        _ => false,
    };
    let kinds = schema["type"].as_array();
    let typed = kinds.map_or_else(|| is(&schema["type"]), |kinds| kinds.iter().any(is));
    let number = value.as_f64().unwrap_or_default();
    let bound = |name: &str| schema[name].as_f64();
    let at_most =
        |name: &str, len: usize| schema[name].as_u64().is_none_or(|most| len as u64 <= most);
    let text = value.as_str().unwrap_or_default();
    let refuses_controls = schema["pattern"]
        .as_str()
        .map(|pattern| pattern == NO_CONTROL);
    assert_ne!(
        refuses_controls,
        Some(false),
        "a pattern that is not checked"
    );
    let is_clean = refuses_controls.is_none() || !text.contains(char::is_control);
    typed
        && (value.is_null() || bound("minimum").is_none_or(|low| number >= low))
        && (value.is_null() || bound("maximum").is_none_or(|high| number <= high))
        && at_most("maxLength", text.chars().count())
        && at_most("maxItems", list(value).len())
        && is_clean
        && list(value).iter().all(|item| fits(&schema["items"], item))
        && object_fits(schema, value)
}

fn object_fits(schema: &Value, value: &Value) -> bool {
    let (Some(fields), Some(properties)) = (value.as_object(), schema["properties"].as_object())
    else {
        return true;
    };
    let required = list(&schema["required"]).iter().filter_map(Value::as_str);
    let known = |(name, value): (&String, &Value)| {
        properties
            .get(name)
            .is_some_and(|schema| fits(schema, value))
    };
    required.into_iter().all(|name| fields.contains_key(name)) && fields.iter().all(known)
}

#[test]
fn the_contract_names_every_reason_and_its_version() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let contract = desk.call("contract", &json!({}))?;
    assert_eq!(contract["version"], 2);
    let reasons = list(&contract["reasons"]).iter().map(|its| &its["reason"]);
    let known: Vec<Value> = Reason::ALL.iter().map(|its| json!(its.id())).collect();
    assert_eq!(reasons.cloned().collect::<Vec<_>>(), known);
    let stopped = json!({"method": "transport.changed", "params": {"state": "stopped"}});
    check_event(&stopped);
    let events = list(&contract["events"]).iter();
    let failed = &events.clone().nth(1).ok_or("no event")?["params"]["properties"];
    assert_eq!(failed["reason"]["enum"], json!(known));
    let refused = r#"{"jsonrpc":"2.0","id":1,"method":"nothing"}"#;
    for (request, code) in [("{", -32_700), ("{}", -32_600), (refused, -32_601)] {
        let answer: Value =
            serde_json::from_str(&desk.session.request(request)).unwrap_or_default();
        assert_eq!(answer["error"]["code"], code);
        let mut codes = list(&contract["errors"]).iter().map(|its| &its["code"]);
        assert!(codes.any(|known| *known == code));
    }
    Ok(())
}

#[test]
fn every_example_runs_and_answers_as_the_manual_says() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let manual = desk.call("describe", &json!({}))?;
    let needs_rom = ["rom.songs", "song.open_game"];
    for method in list(&manual) {
        let name = method["name"].as_str().unwrap_or_default();
        let example = &method["example"];
        assert!(fits(&method["params"], example), "{name}: {example}");
        if needs_rom.contains(&name) {
            assert_eq!(desk.reason(name, example), json!("no_rom"), "{name}");
            continue;
        }
        let track = list(&desk.call("song.get", &json!({}))?["tracks"])
            .first()
            .map(|track| track["id"].clone());
        let mut params = example.clone();
        if params.get("track").is_some() {
            let track = if let Some(track) = track {
                track
            } else {
                let track = json!({"name": "Again", "program": 0});
                desk.call("track.add", &track)?["id"].take()
            };
            params["track"] = track.clone();
            let ids = existing(&mut desk, name, &track)?;
            if params.get("ids").is_some() {
                params["ids"] = json!([ids]);
            } else if name == "note.update" {
                params["notes"][0]["id"] = ids;
            }
        }
        let result = desk.call(name, &params)?;
        assert!(fits(&method["result"], &result), "{name}: {result}");
    }
    Ok(())
}

fn existing(desk: &mut Desk, method: &str, track: &Value) -> Result<Value, String> {
    if method == "setting.remove" {
        let setting = json!({"track": track, "at": 0, "name": "pan", "value": 3});
        return Ok(desk.call("setting.set", &setting)?["id"].take());
    }
    if matches!(method, "note.update" | "note.remove") {
        let note = json!({"at": 0, "key": 60, "velocity": 90, "length": 9});
        let notes = json!({"track": track, "notes": [note]});
        return Ok(desk.call("note.add", &notes)?[0]["id"].take());
    }
    Ok(Value::Null)
}

#[test]
fn the_manual_gives_each_setting_the_range_that_is_accepted() -> Result<(), String> {
    let mut desk = Desk::new()?;
    let track = desk.song_with(&json!([]))?;
    let manual = desk.call("describe", &json!({}))?;
    let set = list(&manual).iter().find(|m| m["name"] == "setting.set");
    let forms = set.map(|method| list(&method["params"]["oneOf"]));
    let mut named = BTreeSet::new();
    for form in forms.unwrap_or_default() {
        let fields = &form["properties"];
        let name = &fields["name"]["const"];
        let known = Name::from_id(name.as_str().unwrap_or_default());
        let traits = known.ok_or_else(|| format!("no setting {name}"))?.traits();
        let drawn = fields.get("min").is_some();
        let range = if drawn {
            &fields["min"]
        } else {
            &fields["value"]
        };
        let lowest = range
            .pointer("/oneOf/0/minimum")
            .unwrap_or(&range["minimum"]);
        assert_eq!(lowest, &json!(traits.low), "{name}");
        let high = if drawn {
            traits.high.min(i16::MAX.into())
        } else {
            traits.high
        };
        let highest = range.pointer("/oneOf/1/const").unwrap_or(&range["maximum"]);
        assert_eq!(highest, &json!(high), "{name}");
        for (value, accepted) in [
            (traits.low, true),
            (high, true),
            (traits.low - 1, false),
            (high + 1, false),
        ] {
            let mut params = json!({"track": track, "at": 0, "name": name});
            if drawn {
                params["min"] = json!(value.min(high));
                params["max"] = json!(value.max(traits.low));
            } else {
                params["value"] = json!(value);
            }
            let refused = desk.ask("setting.set", &params).get("error").is_some();
            assert_eq!(!refused, accepted, "{params}");
        }
        named.insert((known, drawn));
    }
    let expected = Name::ALL.iter().flat_map(|name| {
        let drawn = name.traits().drawn;
        [
            Some((Some(*name), false)),
            drawn.then_some((Some(*name), true)),
        ]
    });
    assert_eq!(named, expected.flatten().collect());
    Ok(())
}
