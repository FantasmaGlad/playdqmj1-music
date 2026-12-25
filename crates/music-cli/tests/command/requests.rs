use playdqmj1_music_control::MAX_REQUEST;
use serde_json::{Value, json};

use crate::desk::{Desk, Fault, answered};

const LONGEST: usize = MAX_REQUEST;

fn run(input: impl AsRef<[u8]>) -> Result<Vec<String>, Fault> {
    let desk = Desk::new(&format!("lines-{:?}", std::thread::current().id()))?;
    let output = answered(&mut desk.command(), input)?;
    assert!(output.status.success(), "{output:?}");
    let answers = String::from_utf8_lossy(&output.stdout).into_owned();
    Ok(answers.lines().map(str::to_owned).collect())
}

#[test]
fn each_request_has_its_answer_on_a_line() -> Result<(), Fault> {
    let requests = "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"rom.status\"}\n\nnonsense\n";
    let answers = run(requests)?;
    assert_eq!(answers.len(), 2);
    assert!(answers[0].contains("\"loaded\":false") && answers[0].contains("\"id\":1"));
    assert!(answers[1].contains("-32700"));
    Ok(())
}

#[test]
fn a_line_too_long_has_one_answer_and_the_next_one_its_own() -> Result<(), Fault> {
    let status = "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"rom.status\"}";
    let of_length = |length: usize| [status, &" ".repeat(length - status.len()), "\n"].concat();
    let (whole, long) = (of_length(LONGEST), of_length(LONGEST + 90));
    let answers = run([&whole, &long, status].concat())?;
    assert_eq!(answers.len(), 3);
    assert!(answers[0].contains("\"result\""));
    assert!(answers[1].contains("too large"));
    assert!(answers[2].contains("\"result\""));
    Ok(())
}

#[test]
fn a_line_that_is_no_text_is_answered_and_the_next_ones_too() -> Result<(), Fault> {
    let status = b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"rom.status\"}\n";
    let cut = [&b"\""[..], "é".repeat(LONGEST / 2 + 50).as_bytes(), b"\"\n"].concat();
    let blank = [&vec![b' '; LONGEST + 1][..], b"\n"].concat();
    let input = [&status[..], b"\xFF\n", &cut, b" \r\n", &blank, status].concat();
    let answers = run(input)?;
    let expected = [
        "\"result\"",
        "-32700",
        "too large",
        "too large",
        "\"result\"",
    ];
    assert_eq!(answers.len(), expected.len(), "{answers:?}");
    for (answer, expected) in answers.iter().zip(expected) {
        assert!(answer.contains(expected), "{answer}");
    }
    Ok(())
}

#[test]
fn a_notification_is_run_without_an_answer() -> Result<(), Fault> {
    let requests = concat!(
        r#"{"jsonrpc":"2.0","method":"song.rename","params":{"title":"Quiet"}}"#,
        "\n",
        r#"{"jsonrpc":"2.0","method":"song.renames"}"#,
        "\n",
        r#"{"jsonrpc":"2.0","method":"song.rename","params":{"titles":1}}"#,
        "\n",
        r#"{"jsonrpc":"2.0","id":null,"method":"song.get"}"#,
    );
    let answers = run(requests)?;
    assert_eq!(answers.len(), 1, "{answers:?}");
    assert!(answers[0].contains("\"title\":\"Quiet\"") && answers[0].contains("\"id\":null"));
    Ok(())
}

#[test]
fn the_documented_requests_answer_and_write_what_they_say() -> Result<(), Fault> {
    let desk = Desk::new("example")?;
    for _ in 0..2 {
        let example = include_str!("../../example/requests.jsonl");
        let output = answered(&mut desk.command(), example)?;
        assert!(output.status.success(), "{output:?}");
        let answers = String::from_utf8_lossy(&output.stdout).into_owned();
        assert_eq!(answers, include_str!("../../example/answers.jsonl"));
        let sound = desk.read("notes.wav")?;
        assert!(sound.starts_with(b"RIFF") && sound.len() > 48_000 * 4 * 2);
        assert!(sound[44..].iter().any(|byte| *byte != 0));
        for (at, after) in [(4, 8), (40, 44)] {
            let told = sound[at..].first_chunk().copied();
            let told = told.map(u32::from_le_bytes);
            assert_eq!(told, u32::try_from(sound.len() - after).ok(), "{at}");
        }
        assert_eq!(desk.names(".")?, ["notes.json", "notes.wav"]);
    }
    Ok(())
}

fn list(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}

#[test]
fn the_methods_of_the_command_are_described_beside_those_of_the_engine() -> Result<(), Fault> {
    let desk = Desk::with_a_song("describe")?;
    desk.put_rom(&[])?;
    let answers = desk.call(&[("describe", json!({})), ("contract", json!({}))])?;
    let [methods, contract] = [&answers[0]["result"], &answers[1]["result"]];
    let engine = playdqmj1_music_control::METHODS.len();
    let own = &list(methods)[engine..];
    let names: Vec<&str> = own.iter().filter_map(|m| m["name"].as_str()).collect();
    assert_eq!(
        names,
        ["rom.load", "song.load", "song.store", "export.save"]
    );
    let known: Vec<&Value> = list(&contract["reasons"])
        .iter()
        .map(|r| &r["reason"])
        .collect();
    for method in own {
        let name = method["name"].as_str().unwrap_or_default();
        for reason in list(&method["reasons"]) {
            assert!(known.contains(&reason), "{name} {reason}");
        }
        let call = |params: Value| {
            let start = ("export.start", json!({"format": "wav"}));
            let notes = ("song.load", json!({"path": "notes.json"}));
            Ok::<_, Fault>(desk.call(&[notes, start, (name, params)])?[2].take())
        };
        let mut params = method["example"].clone();
        if name == "song.load" {
            params["path"] = json!("notes.json");
        }
        let answer = call(params.clone())?;
        let fields = answer["result"].as_object().ok_or(format!("{answer}"))?;
        let told = list(&method["result"]["required"]);
        assert_eq!(fields.len(), told.len(), "{name}");
        assert!(
            told.iter()
                .filter_map(Value::as_str)
                .all(|f| fields.contains_key(f))
        );
        for (field, value) in [("path", json!(1)), ("force", json!(1)), ("other", json!(1))] {
            let mut wrong = params.clone();
            wrong[field] = value;
            assert_eq!(call(wrong)?["error"]["code"], -32_602, "{name} {field}");
        }
        assert_eq!(call(json!({}))?["error"]["code"], -32_602, "{name}");
    }
    Ok(())
}

#[test]
fn several_exports_are_written_in_one_session() -> Result<(), Fault> {
    let desk = Desk::with_a_song("several")?;
    let save = |path: &str| ("export.save", json!({"path": path}));
    let load = ("song.load", json!({"path": "notes.json"}));
    let start = |format: &str| ("export.start", json!({"format": format}));
    let answers = desk.call(&[
        save("none.wav"),
        load,
        start("wav"),
        save("absent/a.wav"),
        save("a.wav"),
        save("again.wav"),
        start("aiff"),
        save("a.wav"),
        save("a.aiff"),
        ("export.status", json!({})),
    ])?;
    let reasons: Vec<Value> = answers
        .iter()
        .map(|a| a["error"]["data"]["reason"].clone())
        .collect();
    let expected = json!([
        "no_export",
        null,
        null,
        "no_file",
        null,
        "no_export",
        null,
        "exists",
        null,
        null
    ]);
    assert_eq!(json!(reasons), expected, "{answers:?}");
    assert_eq!(answers[9]["result"]["name"], "Two notes.aiff");
    assert_eq!(desk.names(".")?, ["a.aiff", "a.wav", "notes.json"]);
    assert_eq!(answers[4]["result"]["bytes"], desk.read("a.wav")?.len());
    let tracks = desk.call(&[
        ("song.load", json!({"path": "notes.json"})),
        ("track.add", json!({"name": "", "program": 0})),
        ("export.start", json!({"format": "wav", "per_track": true})),
        save("a.zip"),
    ])?;
    assert_eq!(tracks[3]["result"]["bytes"], desk.read("a.zip")?.len());
    Ok(())
}

#[test]
fn a_file_that_is_no_rom_or_no_song_says_why() -> Result<(), Fault> {
    const LARGEST_ROM: u64 = 512 << 20;
    const LARGEST_SONG: u64 = 16 << 20;
    let desk = Desk::new("wrong")?;
    desk.put("zz", b"zz")?;
    desk.put("bytes", b"\xFF")?;
    for (name, len) in [
        ("rom", LARGEST_ROM),
        ("large-rom", LARGEST_ROM + 1),
        ("large-song", LARGEST_SONG + 1),
    ] {
        let file = std::fs::File::create(desk.path(name))?;
        file.set_len(len)?;
    }
    for (method, path, reason, message) in [
        (
            "rom.load",
            "zz",
            "invalid_file",
            "zz: the ROM cannot be read",
        ),
        (
            "rom.load",
            "rom",
            "invalid_file",
            "rom: the ROM cannot be read",
        ),
        (
            "rom.load",
            "large-rom",
            "invalid_file",
            "large-rom is larger than 512 MiB, the size of the largest Nintendo DS ROM",
        ),
        ("rom.load", "absent", "no_file", "absent: "),
        (
            "song.load",
            "zz",
            "invalid_file",
            "zz: the file is not a song",
        ),
        ("song.load", "bytes", "invalid_file", "bytes: invalid utf-8"),
        ("song.load", ".", "no_file", ".: "),
        (
            "song.load",
            "large-song",
            "invalid_file",
            "large-song: the file is larger than 16 MiB",
        ),
    ] {
        let answer = desk.call(&[(method, json!({"path": path}))])?[0].take();
        let error = &answer["error"];
        assert_eq!(error["data"]["reason"], reason, "{path}: {error}");
        let said = error["message"].as_str().unwrap_or_default();
        assert!(said.starts_with(message), "{said}");
    }
    Ok(())
}
