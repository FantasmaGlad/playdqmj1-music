#![no_main]

#[path = "../../crates/music-cli/src/arguments.rs"]
mod arguments;

use std::ffi::OsString;
use std::os::unix::ffi::OsStringExt;
use std::sync::LazyLock;

use arguments::{Command, Source, option_name, read};
use libfuzzer_sys::fuzz_target;
use playdqmj1_music_control::{Session, check_export};
use serde_json::{Value, json};

const WORDS: [&str; 25] = [
    "export",
    "--rom",
    "--song",
    "--all",
    "--force",
    "--help",
    "--format",
    "wav",
    "--loops",
    "3",
    "a.wav",
    "b.aiff",
    "--per-track",
    "--sample-rate",
    "44100",
    "c",
    "--loops=2",
    "--version",
    "nds",
    "--package",
    "zip",
    "d.sdat",
    "e.flac",
    "--artist",
    "é",
];

static EXPORTS: LazyLock<Value> = LazyLock::new(|| {
    let contract = Session::new().call("contract", json!({}));
    contract.map_or(Value::Null, |mut contract| contract["exports"].take())
});

fuzz_target!(|data: &[u8]| {
    let words = data.split(|&byte| byte == 0).map(|word| match word {
        [index] => OsString::from(WORDS[usize::from(*index) % WORDS.len()]),
        _ => OsString::from_vec(word.to_vec()),
    });
    let Ok(Command::Export(order)) = read(words, &EXPORTS) else {
        return;
    };
    assert!(check_export(Value::Object(order.options.clone()), option_name).is_ok());
    assert!(
        order
            .options
            .keys()
            .all(|name| option_name(name).starts_with("--"))
    );
    assert!(order.options.contains_key("format"));
    let sources = [order.output.as_os_str().is_empty(), order.force];
    let rom = match order.source {
        Source::Song { path, rom } => rom.unwrap_or(path),
        Source::Game { rom, id } => rom.join(id.to_string()),
        Source::Every { rom } => rom,
    };
    std::hint::black_box((sources, rom));
});
