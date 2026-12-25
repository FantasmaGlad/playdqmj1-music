mod arguments;
mod encoder;
mod export;
mod help;
mod host;
mod output;
mod requests;

use std::io::{IsTerminal, Write};
use std::process::ExitCode;

use arguments::Command;
use host::Host;
use serde_json::json;

const USAGE: &str = include_str!("usage.txt");
const VERSION: &str = concat!("playdqmj1-music ", env!("CARGO_PKG_VERSION"), "\n");

fn show(text: &str) -> Result<(), String> {
    let written = std::io::stdout().write_all(text.as_bytes());
    written.map_err(|err| err.to_string())
}

fn run() -> Result<(), String> {
    let mut host = Host::default();
    let contract = host.session.call("contract", json!({}));
    let exports = contract.map_err(|fault| fault.message)?["exports"].take();
    match arguments::read(std::env::args_os().skip(1), &exports)? {
        Command::Requests if std::io::stdin().is_terminal() => show(USAGE),
        Command::Requests => requests::answer_all(&mut host).map_err(|err| err.to_string()),
        Command::Help => show(USAGE),
        Command::Version => show(VERSION),
        Command::ExportHelp => show(&help::of_exports(&exports)),
        Command::Export(order) => export::export(&mut host, &order),
    }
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
