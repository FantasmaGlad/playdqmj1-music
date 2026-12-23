use std::io::{BufRead, Read, Write};
use std::path::PathBuf;
use std::process::ExitCode;

use playdqmj1_music_control::{MAX_REQUEST, Session};
use serde_json::Value;

const USAGE: &str = "usage: playdqmj1-music [--rom <file>] [--export <file.wav>]

Reads one JSON-RPC 2.0 request per line on the standard input and writes one
response per line on the standard output. --export runs the export that the
requests started and writes the sound to a file.";
const LONGEST_LINE: u64 = MAX_REQUEST as u64 + 1;

#[derive(Debug, Default)]
struct Options {
    rom: Option<PathBuf>,
    export: Option<PathBuf>,
}

fn options(arguments: impl Iterator<Item = std::ffi::OsString>) -> Result<Options, String> {
    let mut options = Options::default();
    let mut arguments = arguments;
    while let Some(argument) = arguments.next() {
        let place = match argument.to_str() {
            Some("--rom") => &mut options.rom,
            Some("--export") => &mut options.export,
            _ => return Err(USAGE.to_owned()),
        };
        let path = arguments.next().ok_or(USAGE)?;
        *place = Some(PathBuf::from(path));
    }
    Ok(options)
}

fn refusal(answer: &str) -> Option<String> {
    let answer: Value = serde_json::from_str(answer).ok()?;
    let error = answer.get("error")?;
    Some(error.get("message")?.as_str()?.to_owned())
}

fn attach(session: &mut Session, path: &PathBuf) -> Result<(), String> {
    let bytes = std::fs::read(path).map_err(|err| format!("{}: {err}", path.display()))?;
    refusal(&session.attach_rom(&bytes)).map_or(Ok(()), Err)
}

fn answer_all(session: &mut Session) -> Result<(), String> {
    let mut input = std::io::stdin().lock();
    let mut output = std::io::stdout().lock();
    loop {
        let mut line = String::new();
        let read = input.by_ref().take(LONGEST_LINE).read_line(&mut line);
        if read.map_err(|err| err.to_string())? == 0 {
            return Ok(());
        }
        if line.len() > MAX_REQUEST && !line.ends_with('\n') {
            input.skip_until(b'\n').map_err(|err| err.to_string())?;
        }
        if line.trim().is_empty() && line.len() <= MAX_REQUEST {
            continue;
        }
        let answer = session.request(line.trim_end_matches('\n'));
        writeln!(output, "{answer}").map_err(|err| err.to_string())?;
        while session.take_audio().is_some() {}
        while session.take_event().is_some() {}
    }
}

fn export(session: &mut Session, path: &PathBuf) -> Result<(), String> {
    const STATUS: &str = r#"{"jsonrpc":"2.0","id":0,"method":"export.status"}"#;
    loop {
        let answer = session.request(STATUS);
        if let Some(message) = refusal(&answer) {
            return Err(message);
        }
        if let Some(bytes) = session.take_export() {
            return std::fs::write(path, bytes).map_err(|err| format!("{}: {err}", path.display()));
        }
        let state = serde_json::from_str::<Value>(&answer).ok();
        let state = state
            .as_ref()
            .and_then(|a| a.get("result")?.get("state")?.as_str());
        if state != Some("running") {
            return Err(String::from("no request started an export"));
        }
    }
}

fn run() -> Result<(), String> {
    let options = options(std::env::args_os().skip(1))?;
    let mut session = Session::new();
    if let Some(rom) = &options.rom {
        attach(&mut session, rom)?;
    }
    answer_all(&mut session)?;
    options
        .export
        .as_ref()
        .map_or(Ok(()), |path| export(&mut session, path))
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("playdqmj1-music: {message}");
            ExitCode::FAILURE
        }
    }
}
