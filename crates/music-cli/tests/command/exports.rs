use std::fs;

use playdqmj1_music_control::Session;
use serde_json::{Map, Value, json};

use crate::desk::{Desk, Fault};

const COMMANDS: &str = include_str!("../../example/commands.txt");

fn exports() -> Result<Vec<Value>, Fault> {
    let contract = Session::new().call("contract", json!({}));
    let exports = contract?["exports"].take();
    let exports = exports.as_array().ok_or("no format")?.clone();
    assert!(exports.len() > 1);
    Ok(exports)
}

#[test]
fn each_documented_command_writes_its_file() -> Result<(), Fault> {
    let desk = Desk::with_a_song("documented")?;
    desk.put_rom(&[])?;
    fs::create_dir(desk.path("songs"))?;
    let mut lines = COMMANDS
        .lines()
        .map(|line| line.trim_start_matches("playdqmj1-music "));
    let every = lines.next_back().ok_or("no command")?;
    for line in lines {
        let output = desk.run(line)?;
        assert!(output.status.success(), "{line}: {output:?}");
        let path = String::from_utf8_lossy(&output.stdout)
            .trim_end()
            .to_owned();
        assert!(
            line.contains(&path) && desk.read(&path)?.len() > 10_000,
            "{line}"
        );
    }
    let output = desk.run(every)?;
    assert!(output.status.success(), "{output:?}");
    let said = String::from_utf8_lossy(&output.stderr).into_owned();
    assert!(said.contains("without a note, not written: 1"), "{said}");
    assert_eq!(desk.names("songs")?, ["Sequence 0.wav", "Sequence 1.wav"]);
    let named = desk.run("export --rom game.nds --song 0 again.wav")?;
    assert!(named.status.success());
    assert_eq!(desk.read("again.wav")?, desk.read("songs/Sequence 0.wav")?);
    Ok(())
}

fn another(rule: &Value) -> Value {
    let values = rule["enum"].as_array().into_iter().flatten();
    let mut others = values.filter(|value| **value != rule["default"]);
    match (others.next(), &rule["default"]) {
        (Some(other), _) => other.clone(),
        _ if rule["maxLength"].is_u64() => json!("1"),
        (None, Value::Bool(value)) => json!(!value),
        _ => rule["minimum"].clone(),
    }
}

#[test]
fn each_option_of_the_manual_has_its_own_and_is_followed() -> Result<(), Fault> {
    let desk = Desk::with_a_song("options")?;
    desk.call(&[
        ("song.load", json!({"path": "notes.json"})),
        ("song.loop", json!({"start": 0, "steps": 48})),
        ("song.store", json!({"path": "looped.json"})),
    ])?;
    let mut tried = 0;
    for entry in exports()? {
        let format = entry["format"].as_str().unwrap_or_default();
        let extension = entry["extension"].as_str().unwrap_or_default();
        let plain = format!("plain.{extension}");
        let run = desk.run(&format!("export looped.json {plain}"))?;
        assert!(run.status.success(), "{run:?}");
        let rules = entry["options"]["properties"].as_object();
        let rules: Map<String, Value> = rules.ok_or("no options")?.clone();
        for (name, rule) in rules.iter().filter(|(name, _)| *name != "format") {
            let value = another(rule);
            let options = json!({"format": format, name: value});
            let answers = desk.call(&[
                ("song.load", json!({"path": "looped.json"})),
                ("export.start", options),
                ("export.save", json!({"path": "asked", "force": true})),
            ])?;
            assert_eq!(answers[1]["result"]["options"][name], value, "{name}");
            let made = answers[1]["result"]["name"].as_str().unwrap_or_default();
            let made = made.rsplit('.').next().unwrap_or_default();
            let flag = format!("--{}", name.replace('_', "-"));
            let text = value.as_str().map_or(value.to_string(), str::to_owned);
            let given = if value.is_boolean() {
                flag
            } else {
                format!("{flag} {text}")
            };
            let line = format!("export looped.json run.{made} --format {format} {given} --force");
            let run = desk.run(&line)?;
            assert!(run.status.success(), "{line}: {run:?}");
            let written = desk.read(&format!("run.{made}"))?;
            assert!(written == desk.read("asked")?, "{line}");
            assert!(written != desk.read(&plain)?, "{line}");
            tried += 1;
        }
    }
    assert!(tried >= 12, "{tried}");
    Ok(())
}

#[test]
fn a_wrong_option_is_refused_before_a_file_is_read() -> Result<(), Fault> {
    let desk = Desk::new("refused")?;
    let known = "--all, --artist, --bitrate, --bitrate-mode, --channels, --fade-seconds, --force, --format, --help, --loops, --package, --per-track, --quality, --rom, --sample-rate, --song";
    for (line, cause) in [
        (
            "export absent.json a.wav --loops 0",
            "--loops is 0, not between 1 and 100",
        ),
        (
            "export absent.json a.wav --loops two",
            "--loops is \"two\", not between 1 and 100",
        ),
        (
            "export absent.json a.wav --sample-rate 22050",
            "--sample-rate is 22050, not one of 32768, 44100, 48000",
        ),
        ("export absent.json a.wav --gain 320", known),
        ("export absent.json a.wav --loops", "--loops needs a value"),
        (
            "export absent.json a.ogg",
            "--format names the format: wav, aiff, flac, mp3, nds",
        ),
        (
            "export absent.json a",
            "--format names the format: wav, aiff, flac, mp3, nds",
        ),
        (
            "export absent.json a.wav --format ogg",
            "there is no export to ogg",
        ),
        (
            "export --rom absent.nds --all songs",
            "--format names the format",
        ),
        (
            "export --rom absent.nds --all songs.wav",
            "--format names the format",
        ),
        (
            "export --rom absent.nds --song x a.wav",
            "--song is x, not a number",
        ),
        (
            "export --rom absent.nds a.wav",
            "see playdqmj1-music --help",
        ),
        (
            "export --rom absent.nds --song 1 --all a.wav",
            "see playdqmj1-music --help",
        ),
        ("export --song 1 a.wav", "see playdqmj1-music --help"),
        ("export a b c.wav", "see playdqmj1-music --help"),
        ("export", "see playdqmj1-music --help"),
        ("exports", "see playdqmj1-music --help"),
        ("--rom absent.nds", "see playdqmj1-music --help"),
        ("--help more", "see playdqmj1-music --help"),
        ("export absent.json a.wav", "absent.json: "),
        ("export --rom absent.nds --song 1 a.wav", "absent.nds: "),
    ] {
        let said = desk.refused(line)?;
        assert!(said.contains(cause), "{line}: {said}");
        assert!(!said.contains("usage:"));
    }
    assert_eq!(desk.names(".")?, [""; 0]);
    Ok(())
}

#[test]
fn a_refusal_names_what_is_wrong_and_what_is_near() -> Result<(), Fault> {
    let desk = Desk::new("near")?;
    for (line, cause) in [
        ("export", "the song is missing"),
        ("export a.json", "the file to write is missing"),
        ("export --rom a --song 1", "the file to write is missing"),
        ("export --rom a --all", "the folder is missing"),
        (
            "export --rom a b.wav",
            "--rom needs --song, --all or a song",
        ),
        ("export --song 1 a.wav", "--song needs --rom"),
        ("export --all a", "--all needs --rom"),
        (
            "export --rom a --song 1 --all b",
            "--song and --all are not given together",
        ),
        ("export a b.wav c.wav", "c.wav is one argument too many"),
        (
            "export --rom a --song 1 b.wav c",
            "c is one argument too many",
        ),
        ("--help more", "more is one argument too many"),
        (
            "exprot a.json a.wav",
            "no command exprot, only export, help, --help, --version, did you mean export?",
        ),
        (
            "export a.json a.wav --sogn 3",
            "there is no option --sogn, only",
        ),
        ("export a.json a.wav --sogn 3", "did you mean --song?"),
        (
            "export a.json a.wav --sample_rate 3",
            "did you mean --sample-rate?",
        ),
        ("export a.json a.wav -x", "there is no option -x"),
        (
            "export a.json a.wav --fade-seconds 90",
            "--fade-seconds is 90, not between 0 and 60",
        ),
        (
            "export a.json a.wav --format WAV",
            "there is no export to WAV, only wav, aiff, flac, mp3, nds, did you mean wav?",
        ),
        (
            "export a.json a.aif",
            "wav, aiff, flac, mp3, nds, did you mean aiff?",
        ),
        (
            "export a.json a.wav --loops 2 --loops=3",
            "--loops is given twice",
        ),
        (
            "export a.json a.wav --force --force",
            "--force is given twice",
        ),
        ("export --rom a --rom b --all c", "--rom is given twice"),
        ("export --rom --song 1 a.wav", "--rom needs a value"),
        (
            "export a.json a.wav --per-track=true",
            "--per-track takes no value",
        ),
        ("export a.json a.wav --force=no", "--force takes no value"),
    ] {
        let said = desk.refused(line)?;
        assert!(said.contains(cause), "{line}: {said}");
    }
    let said = desk.refused("export a.json a.ogg")?;
    assert!(!said.contains("did you mean"), "{said}");
    Ok(())
}

#[test]
fn a_value_follows_its_option_after_a_space_or_an_equals_sign() -> Result<(), Fault> {
    let desk = Desk::with_a_song("equals")?;
    desk.put_rom(&[])?;
    for (spaced, joined) in [
        (
            "export notes.json a.wav --sample-rate 44100",
            "export notes.json b.wav --sample-rate=44100",
        ),
        (
            "export --rom game.nds --song 1 c.wav",
            "export --rom=game.nds --song=1 d.wav",
        ),
    ] {
        let mut written = Vec::new();
        for line in [spaced, joined] {
            let output = desk.run(line)?;
            assert!(output.status.success(), "{line}: {output:?}");
            let path = String::from_utf8(output.stdout)?;
            written.push(desk.read(path.trim_end())?);
        }
        assert!(written[0] == written[1], "{joined}");
    }
    Ok(())
}

#[test]
fn a_song_of_the_game_that_was_saved_needs_its_rom() -> Result<(), Fault> {
    let desk = Desk::new("saved")?;
    desk.put_rom(&[])?;
    desk.call(&[
        ("rom.load", json!({"path": "game.nds"})),
        ("song.open_game", json!({"id": 0})),
        ("song.store", json!({"path": "game.json"})),
    ])?;
    let said = desk.refused("export game.json a.wav")?;
    assert!(said.contains("game.json: "), "{said}");
    for line in [
        "export game.json a.wav --rom game.nds",
        "export --rom game.nds --song 0 b.wav",
    ] {
        let output = desk.run(line)?;
        assert!(output.status.success(), "{line}: {output:?}");
    }
    assert!(desk.read("a.wav")? == desk.read("b.wav")?);
    let said = desk.refused("export game.nds c.wav")?;
    let advice = "this is a ROM, given with --rom before --song or --all";
    assert!(said.contains(advice), "{said}");
    assert!(!desk.refused("export a.wav c.wav")?.contains("--rom"));
    Ok(())
}

#[test]
fn the_notes_that_the_console_would_not_play_are_told() -> Result<(), Fault> {
    let desk = Desk::new("losses")?;
    let bank = json!({"source": "console"});
    let note = json!({"at": 0, "key": 60, "velocity": 90, "length": 9});
    desk.call(&[
        ("song.new", json!({"title": "Hits", "bank": bank})),
        ("track.add", json!({"name": "", "program": 8})),
        ("note.add", json!({"track": 1, "notes": [note, note]})),
        ("song.store", json!({"path": "hits.json"})),
        ("song.new", json!({"title": "Long", "bank": bank})),
        ("track.add", json!({"name": "", "program": 1})),
        ("track.update", json!({"track": 1, "steps": 60_000})),
        ("song.store", json!({"path": "long.json"})),
    ])?;
    for (file, told) in [
        (
            "hits.sdat",
            "playdqmj1-music: Hits.sdat: notes that find no voice, noise: 2\n",
        ),
        ("hits.wav", ""),
        (
            "long.sdat",
            "playdqmj1-music: Long.sdat: only the start of the song was checked\n",
        ),
    ] {
        let song = file.split_once('.').map_or(file, |(song, _)| song);
        let output = desk.run(&format!("export {song}.json {file}"))?;
        assert!(output.status.success(), "{output:?}");
        assert_eq!(String::from_utf8_lossy(&output.stderr), told);
    }
    assert!(desk.read("hits.sdat")?.starts_with(b"SDAT"));
    Ok(())
}

#[test]
fn a_file_has_the_extension_of_what_it_holds() -> Result<(), Fault> {
    let desk = Desk::with_a_song("extensions")?;
    for (line, cause) in [
        (
            "export notes.json a.wav --per-track",
            "a.wav: this export is a .zip file",
        ),
        (
            "export notes.json a.wav --format aiff",
            "a.wav: this export is a .aiff file",
        ),
        (
            "export notes.json a --format aiff",
            "a: this export is a .aiff file",
        ),
        (
            "export notes.json a.sdat --package zip",
            "a.sdat: this export is a .zip file",
        ),
    ] {
        let said = desk.refused(line)?;
        assert!(said.contains(cause), "{line}: {said}");
    }
    assert_eq!(desk.names(".")?, ["notes.json"]);
    assert!(desk.run("export notes.json A.WAV")?.status.success());
    Ok(())
}

#[test]
fn the_help_is_the_documented_one() -> Result<(), Fault> {
    let desk = Desk::new("help")?;
    for (line, expected) in [
        ("--help", include_str!("../../src/usage.txt")),
        ("-h", include_str!("../../src/usage.txt")),
        ("help", include_str!("../../src/usage.txt")),
        (
            "--version",
            concat!("playdqmj1-music ", env!("CARGO_PKG_VERSION"), "\n"),
        ),
        ("export --help", include_str!("../../example/options.txt")),
        ("export -h", include_str!("../../example/options.txt")),
        (
            "export a --rom b --help",
            include_str!("../../example/options.txt"),
        ),
    ] {
        let output = desk.run(line)?;
        assert!(output.status.success() && output.stderr.is_empty());
        assert_eq!(String::from_utf8_lossy(&output.stdout), expected, "{line}");
    }
    Ok(())
}

#[cfg(target_os = "linux")]
#[test]
fn a_terminal_without_an_argument_shows_the_help() -> Result<(), Fault> {
    let desk = Desk::new("terminal")?;
    let mut terminal = std::process::Command::new("script");
    let program = env!("CARGO_BIN_EXE_playdqmj1-music");
    terminal.args(["-qec", program, "/dev/null"]);
    let output = crate::desk::answered(terminal.current_dir(&desk.folder), "")?;
    assert!(output.status.success(), "{output:?}");
    let said = String::from_utf8_lossy(&output.stdout).replace('\r', "");
    assert!(
        said.contains(include_str!("../../src/usage.txt")),
        "{output:?}"
    );
    Ok(())
}
