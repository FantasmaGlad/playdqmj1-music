use std::fs::File;
use std::io::{BufRead, Read, Seek, SeekFrom, Write};
use std::path::PathBuf;
use std::process::ExitCode;

use playdqmj1_music_control::{MAX_REQUEST, Piece, Session};
use serde_json::Value;

const USAGE: &str = include_str!("usage.txt");
const LONGEST_LINE: u64 = MAX_REQUEST as u64 + 1;
const LARGEST_ROM_MIB: u64 = 512;
const LARGEST_ROM: u64 = LARGEST_ROM_MIB << 20;

#[derive(Debug, Default)]
struct Options {
    rom: Option<PathBuf>,
    export: Option<PathBuf>,
    helps: bool,
}

fn options(arguments: impl Iterator<Item = std::ffi::OsString>) -> Result<Options, String> {
    let mut options = Options::default();
    let mut arguments = arguments;
    while let Some(argument) = arguments.next() {
        let place = match argument.to_str() {
            Some("--rom") => &mut options.rom,
            Some("--export") => &mut options.export,
            Some("--help") => {
                options.helps = true;
                return Ok(options);
            }
            _ => return Err(USAGE.trim_end().to_owned()),
        };
        let path = arguments.next().ok_or(USAGE.trim_end())?;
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
    let mut bytes = Vec::new();
    File::open(path)
        .and_then(|file| file.take(LARGEST_ROM + 1).read_to_end(&mut bytes))
        .map_err(|err| format!("{}: {err}", path.display()))?;
    if bytes.len() as u64 > LARGEST_ROM {
        return Err(format!(
            "{} is larger than {LARGEST_ROM_MIB} MiB, the size of the largest Nintendo DS ROM",
            path.display()
        ));
    }
    refusal(&session.attach_rom(&bytes)).map_or(Ok(()), Err)
}

fn next_line(input: &mut impl BufRead) -> std::io::Result<Option<Vec<u8>>> {
    let mut line = Vec::new();
    if input
        .by_ref()
        .take(LONGEST_LINE)
        .read_until(b'\n', &mut line)?
        == 0
    {
        return Ok(None);
    }
    if line.last() == Some(&b'\n') {
        line.pop();
    } else if line.len() > MAX_REQUEST {
        input.skip_until(b'\n')?;
    }
    Ok(Some(line))
}

fn answer_all(session: &mut Session) -> Result<(), String> {
    let mut input = std::io::stdin().lock();
    let mut output = std::io::stdout().lock();
    while let Some(line) = next_line(&mut input).map_err(|err| err.to_string())? {
        if line.trim_ascii().is_empty() && line.len() <= MAX_REQUEST {
            continue;
        }
        if let Some(answer) = session.answer(&line) {
            writeln!(output, "{answer}").map_err(|err| err.to_string())?;
        }
        while session.take_audio().is_some() {}
        while session.take_event().is_some() {}
    }
    Ok(())
}

fn put(file: &mut File, piece: Piece) -> std::io::Result<()> {
    match piece {
        Piece::Append(bytes) => file.write_all(&bytes),
        Piece::Rewrite { at, bytes } => {
            file.seek(SeekFrom::Start(at))?;
            file.write_all(&bytes)?;
            file.seek(SeekFrom::End(0)).map(drop)
        }
    }
}

fn export(session: &mut Session, path: &PathBuf) -> Result<(), String> {
    const STATUS: &str = r#"{"jsonrpc":"2.0","id":0,"method":"export.status"}"#;
    if !session.request(STATUS).contains(r#""state":"running""#) {
        return Err(String::from("no export is under way"));
    }
    let refused = |err| format!("{}: {err}", path.display());
    let mut file = File::create(path).map_err(refused)?;
    loop {
        let is_running = session.step_export();
        while let Some(piece) = session.take_export_piece() {
            put(&mut file, piece).map_err(refused)?;
        }
        if !is_running {
            return Ok(());
        }
    }
}

fn run() -> Result<(), String> {
    let options = options(std::env::args_os().skip(1))?;
    if options.helps {
        let written = std::io::stdout().write_all(USAGE.as_bytes());
        return written.map_err(|err| err.to_string());
    }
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
