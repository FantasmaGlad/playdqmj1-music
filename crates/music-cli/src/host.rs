use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};

use playdqmj1_music_control::{Fault, MAX_SONG_FILE, Piece, Reason, Session, expanded};
use serde_json::{Value, json};

use crate::encoder::Encoder;
use crate::output::{Output, is_one_file, no_file};

const MANUAL: &str = include_str!("methods.json");
const LARGEST_ROM_MIB: u64 = 512;
const LARGEST_ROM: u64 = LARGEST_ROM_MIB << 20;

type Run = fn(&mut Host, &Path, bool) -> Result<Value, Fault>;

#[derive(Debug, Default)]
pub struct Host {
    pub session: Session,
    rom: Option<PathBuf>,
    song: Option<PathBuf>,
    stored: Option<PathBuf>,
}

const METHODS: [(&str, Run); 4] = [
    ("rom.load", |host, path, _| load_rom(host, path)),
    ("song.load", |host, path, _| load_song(host, path)),
    ("song.store", store_song),
    ("export.save", save_export),
];

fn bytes_of(path: &Path, most: u64) -> Result<Vec<u8>, Fault> {
    let mut bytes = Vec::new();
    let read = File::open(path).and_then(|file| file.take(most + 1).read_to_end(&mut bytes));
    read.map_err(|err| no_file(path, &err))?;
    Ok(bytes)
}

fn told(path: &Path, mut fault: Fault) -> Fault {
    fault.message = format!("{}: {}", path.display(), fault.message);
    fault
}

pub fn load_rom(host: &mut Host, path: &Path) -> Result<Value, Fault> {
    let bytes = bytes_of(path, LARGEST_ROM)?;
    if bytes.len() as u64 > LARGEST_ROM {
        let message = format!(
            "{} is larger than {LARGEST_ROM_MIB} MiB, the size of the largest Nintendo DS ROM",
            path.display()
        );
        return Err(Fault::new(Reason::InvalidFile, message));
    }
    let loaded = host.session.load_rom(&bytes);
    let status = loaded.map_err(|fault| told(path, fault))?;
    host.rom = Some(path.to_owned());
    Ok(status)
}

pub fn load_song(host: &mut Host, path: &Path) -> Result<Value, Fault> {
    let bytes = bytes_of(path, MAX_SONG_FILE as u64)?;
    let text = String::from_utf8(bytes);
    let text = text.map_err(|err| told(path, Fault::new(Reason::InvalidFile, err.to_string())))?;
    let opened = host.session.call("song.open", json!({"file": text}));
    let song = opened.map_err(|fault| told(path, fault))?;
    host.song = Some(path.to_owned());
    host.stored = None;
    Ok(song)
}

fn store_song(host: &mut Host, path: &Path, force: bool) -> Result<Value, Fault> {
    let mut saved = host.session.call("song.save", json!({}))?;
    let Value::String(text) = saved["file"].take() else {
        return Err(Fault::new(Reason::Unsupported, "the song has no text"));
    };
    let bytes = text.len();
    let song = host.song.as_deref();
    let song = song.filter(|song| !is_one_file(song, path));
    let inputs: Vec<&Path> = host.rom.as_deref().into_iter().chain(song).collect();
    let mut output = Output::create(path, force, &inputs)?;
    output.put(Piece::Append(text.into_bytes()))?;
    output.keep()?;
    host.stored = Some(path.to_owned());
    Ok(json!({"path": path.to_string_lossy(), "bytes": bytes}))
}

fn check_done(status: &Value) -> Result<(), Fault> {
    if status["state"] != "done" {
        let mut reasons = Reason::ALL.into_iter();
        let reason = reasons.find(|reason| status["reason"] == reason.id());
        let reason = reason.unwrap_or(Reason::Unsupported);
        return Err(Fault::new(reason, "the export failed"));
    }
    Ok(())
}

fn finish(session: &mut Session, mut output: Output) -> Result<(), Fault> {
    let mut encoder = Encoder::default();
    loop {
        session.step_export();
        encoder.answer(session);
        while let Some(piece) = session.take_export_piece() {
            output.put(piece)?;
        }
        if !session.is_exporting() {
            break;
        }
    }
    check_done(&session.call("export.status", json!({}))?)?;
    output.keep()
}

pub fn save_export(host: &mut Host, path: &Path, force: bool) -> Result<Value, Fault> {
    let session = &mut host.session;
    let status = session.call("export.status", json!({}))?;
    if status["state"] != "running" {
        return Err(Fault::of_the_host("no_export", "no export is under way"));
    }
    let inputs = [&host.rom, &host.song, &host.stored];
    let inputs: Vec<&Path> = inputs.into_iter().flatten().map(PathBuf::as_path).collect();
    let output = Output::create(path, force, &inputs)?;
    if let Err(fault) = finish(session, output) {
        session.call("export.cancel", json!({}))?;
        return Err(fault);
    }
    let status = session.call("export.status", json!({}))?;
    Ok(json!({"path": path.to_string_lossy(), "bytes": status["bytes"]}))
}

fn manual(part: &str) -> Result<Vec<Value>, Fault> {
    let manual: Result<Value, _> = serde_json::from_str(MANUAL);
    let mut manual = manual.map_err(|err| Fault::new(Reason::Unsupported, err.to_string()))?;
    let Value::Array(entries) = expanded(manual[part].take())? else {
        return Ok(Vec::new());
    };
    Ok(entries)
}

fn read_place(name: &str, params: &Value) -> Result<(PathBuf, bool), Fault> {
    let entries = manual("methods")?;
    let entry = entries.iter().find(|entry| entry["name"] == name);
    let known = entry.and_then(|entry| entry["params"]["properties"].as_object());
    let given = params.as_object();
    let given = given.ok_or_else(|| Fault::parameters("params is not an object"))?;
    let is_known = |field: &String| known.is_some_and(|known| known.contains_key(field));
    if let Some(field) = given.keys().find(|field| !is_known(field)) {
        return Err(Fault::parameters(format!("{name} takes no {field}")));
    }
    let path = params["path"].as_str();
    let path = path.ok_or_else(|| Fault::parameters("path is not given as text"))?;
    let force = match given.get("force") {
        None => Some(false),
        Some(force) => force.as_bool(),
    };
    let force = force.ok_or_else(|| Fault::parameters("force is not true or false"))?;
    Ok((path.into(), force))
}

pub fn call(host: &mut Host, name: &str, params: Value) -> Result<Value, Fault> {
    if let Some((_, run)) = METHODS.iter().find(|(known, _)| *known == name) {
        let (path, force) = read_place(name, &params)?;
        return run(host, &path, force);
    }
    let mut result = host.session.call(name, params)?;
    let (list, part) = match name {
        "describe" => (Some(&mut result), "methods"),
        "contract" => (result.get_mut("reasons"), "reasons"),
        _ => return Ok(result),
    };
    if let Some(list) = list.and_then(Value::as_array_mut) {
        list.extend(manual(part)?);
    }
    Ok(result)
}

pub fn forget_events(session: &mut Session) {
    while session.take_audio().is_some() {}
    while session.take_event().is_some() {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_export_that_failed_is_refused_for_its_own_reason() -> Result<(), Fault> {
        assert_eq!(check_done(&json!({"state": "done"})), Ok(()));
        for reason in Reason::ALL.map(Reason::id) {
            let refused = check_done(&json!({"state": "failed", "reason": reason}));
            assert_eq!(refused.err().and_then(|fault| fault.reason), Some(reason));
        }
        let methods = manual("methods")?;
        let save = methods
            .iter()
            .find(|method| method["name"] == "export.save");
        let told = save.and_then(|save| save["reasons"].as_array());
        let unsupported = json!(Reason::Unsupported.id());
        assert!(told.is_some_and(|told| told.contains(&unsupported)));
        Ok(())
    }
}
