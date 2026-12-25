use std::io::Write;
use std::path::{Path, PathBuf};

use playdqmj1_music_control::Session;
use serde_json::{Value, json};

use crate::arguments::{Order, Source};
use crate::host::{Host, forget_events, load_rom, load_song, save_export};

fn started(session: &mut Session, order: &Order) -> Result<String, String> {
    let mut call = |method| {
        let options = Value::Object(order.options.clone());
        session.call(method, options).map_err(|fault| fault.message)
    };
    let estimate = call("export.estimate")?;
    let status = call("export.start")?;
    let name = status["name"].as_str().unwrap_or_default().to_owned();
    warn(&name, &estimate);
    Ok(name)
}

fn warn(name: &str, estimate: &Value) {
    let losses = estimate["losses"].as_array().into_iter().flatten();
    for loss in losses {
        let (count, cause) = (&loss["count"], loss["cause"].as_str().unwrap_or_default());
        eprintln!("playdqmj1-music: {name}: notes that find no voice, {cause}: {count}");
    }
    if estimate["truncated"] == true {
        eprintln!("playdqmj1-music: {name}: only the start of the song was checked");
    }
}

fn write(host: &mut Host, path: &Path, force: bool) -> Result<(), String> {
    let saved = save_export(host, path, force);
    forget_events(&mut host.session);
    saved.map(drop).map_err(|fault| fault.message)
}

fn tell(path: &Path) -> Result<(), String> {
    let path = path.display();
    let told = writeln!(std::io::stdout(), "{path}");
    told.map_err(|err| format!("{path} is written, but the standard output is refused: {err}"))
}

fn write_one(host: &mut Host, order: &Order) -> Result<(), String> {
    let name = started(&mut host.session, order)?;
    let (made, given) = (Path::new(&name).extension(), order.output.extension());
    let is_same = |(made, given): (&std::ffi::OsStr, _)| made.eq_ignore_ascii_case(given);
    if !made.zip(given).is_some_and(is_same) {
        let made = made.unwrap_or_default().display();
        let path = order.output.display();
        return Err(format!("{path}: this export is a .{made} file"));
    }
    write(host, &order.output, order.force)?;
    tell(&order.output)
}

fn write_song(host: &mut Host, id: &Value, order: &Order) -> Result<PathBuf, String> {
    let opened = host.session.call("song.open_game", json!({"id": id}));
    opened.map_err(|fault| fault.message)?;
    let path = order.output.join(started(&mut host.session, order)?);
    write(host, &path, order.force)?;
    Ok(path)
}

fn write_every(host: &mut Host, order: &Order) -> Result<(), String> {
    if !order.output.is_dir() {
        return Err(format!("{} is not a folder", order.output.display()));
    }
    let songs = host.session.call("rom.songs", json!({"kind": "all"}));
    let songs = songs.map_err(|fault| fault.message)?;
    let status = host.session.call("rom.status", json!({}));
    let status = status.map_err(|fault| fault.message)?;
    let unreadable = status["unreadable_songs"].as_u64().unwrap_or_default();
    let songs = songs.as_array().map_or(&[][..], Vec::as_slice);
    let (songs, empty): (Vec<_>, Vec<_>) = songs.iter().partition(|song| song["notes"] != 0);
    let mut refused = unreadable;
    let mut told = Ok(());
    if unreadable > 0 {
        eprintln!("playdqmj1-music: songs of the game that cannot be read: {unreadable}");
    }
    for song in &songs {
        match write_song(host, &song["id"], order) {
            Ok(path) => told = told.and_then(|()| tell(&path)),
            Err(cause) => {
                let name = song["name"].as_str().unwrap_or_default();
                eprintln!("playdqmj1-music: {name}: {cause}");
                refused += 1;
            }
        }
    }
    if !empty.is_empty() {
        let count = empty.len();
        eprintln!("playdqmj1-music: songs of the game without a note, not written: {count}");
    }
    if refused == 0 {
        return told;
    }
    if let Err(cause) = told {
        eprintln!("playdqmj1-music: {cause}");
    }
    let count = songs.len() as u64 + unreadable;
    Err(format!("{refused} of {count} songs are not written"))
}

fn open_file(host: &mut Host, path: &Path) -> Result<(), String> {
    let Err(fault) = load_song(host, path) else {
        return Ok(());
    };
    let is_rom = load_rom(host, path).is_ok();
    let advice = if is_rom {
        ": this is a ROM, given with --rom before --song or --all"
    } else {
        ""
    };
    Err(format!("{}{advice}", fault.message))
}

pub fn export(host: &mut Host, order: &Order) -> Result<(), String> {
    let rom = match &order.source {
        Source::Song { rom, .. } => rom.as_ref(),
        Source::Game { rom, .. } | Source::Every { rom } => Some(rom),
    };
    if let Some(rom) = rom {
        load_rom(host, rom).map_err(|fault| fault.message)?;
    }
    match &order.source {
        Source::Song { path, .. } => open_file(host, path)?,
        Source::Game { id, .. } => {
            let opened = host.session.call("song.open_game", json!({"id": id}));
            opened.map_err(|fault| fault.message)?;
        }
        Source::Every { .. } => return write_every(host, order),
    }
    write_one(host, order)
}
