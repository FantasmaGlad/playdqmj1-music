use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Output, Stdio};

use serde_json::{Value, json};

use crate::cartridge::{Sequence, archive, cartridge};

const LOOPED: &[u8] = &[
    0xFE, 3, 0, 0x93, 1, 21, 0, 0, 0xC7, 0, 0x81, 0, 60, 100, 40, 0x80, 96, 0x94, 12, 0, 0, 0xC7,
    0, 0x81, 1, 72, 90, 30, 0x80, 96, 0xFF,
];
const EFFECT: &[u8] = &[0xC7, 0, 0x81, 1, 64, 100, 48, 0x80, 48, 0xFF];
const EMPTY: &[u8] = &[0xFF];
pub const UNREADABLE: &[u8] = &[0xB0, 0, 1, 0, 0xFF];

pub type Fault = Box<dyn std::error::Error>;

pub struct Desk {
    pub folder: PathBuf,
}

impl Drop for Desk {
    fn drop(&mut self) {
        drop(fs::remove_dir_all(&self.folder));
    }
}

impl Desk {
    pub fn new(name: &str) -> Result<Self, Fault> {
        let name = format!("playdqmj1-music-{}-{name}", std::process::id());
        let folder = std::env::temp_dir().join(name);
        fs::create_dir(&folder)?;
        Ok(Self { folder })
    }

    pub fn with_a_song(name: &str) -> Result<Self, Fault> {
        let desk = Self::new(name)?;
        let answers = desk.ask(include_str!("../../example/requests.jsonl"))?;
        assert_eq!(answers.len(), 5);
        desk.remove("notes.wav")?;
        Ok(desk)
    }

    pub fn path(&self, name: &str) -> PathBuf {
        self.folder.join(name)
    }

    pub fn put(&self, name: &str, bytes: &[u8]) -> Result<(), Fault> {
        Ok(fs::write(self.path(name), bytes)?)
    }

    pub fn read(&self, name: &str) -> Result<Vec<u8>, Fault> {
        Ok(fs::read(self.path(name)).map_err(|err| format!("{name}: {err}"))?)
    }

    pub fn remove(&self, name: &str) -> Result<(), Fault> {
        Ok(fs::remove_file(self.path(name))?)
    }

    pub fn link(&self, target: &str, name: &str) -> Result<bool, Fault> {
        let link = (target, self.path(name));
        #[cfg(unix)]
        std::os::unix::fs::symlink(link.0, &link.1)?;
        let is_there = |found: &String| link.1.ends_with(found);
        Ok(self.names(".")?.iter().any(is_there))
    }

    pub fn put_rom(&self, others: &[&[u8]]) -> Result<(), Fault> {
        let sequence = |player, bytecode| Sequence { player, bytecode };
        let mut sequences = vec![sequence(0, LOOPED), sequence(3, EFFECT), sequence(3, EMPTY)];
        sequences.extend(others.iter().map(|other| sequence(0, other)));
        self.put("game.nds", &cartridge(b'P', &archive(&sequences)))
    }

    pub fn names(&self, folder: &str) -> Result<Vec<String>, Fault> {
        let entries = fs::read_dir(self.path(folder))?;
        let names = entries.map(|entry| {
            let name = entry?.file_name();
            name.into_string().map_err(|_| Fault::from("a wrong name"))
        });
        let mut names: Vec<String> = names.collect::<Result<_, _>>()?;
        names.sort_unstable();
        Ok(names)
    }

    pub fn command(&self) -> Command {
        let mut command = Command::new(env!("CARGO_BIN_EXE_playdqmj1-music"));
        command.current_dir(&self.folder);
        command
    }

    pub fn run(&self, line: &str) -> Result<Output, Fault> {
        let arguments = line.split_whitespace();
        answered(self.command().args(arguments), "")
    }

    pub fn refused(&self, line: &str) -> Result<String, Fault> {
        let output = self.run(line)?;
        assert_eq!(output.status.code(), Some(1), "{line}: {output:?}");
        Ok(String::from_utf8_lossy(&output.stderr).into_owned())
    }

    pub fn ask(&self, input: impl AsRef<[u8]>) -> Result<Vec<Value>, Fault> {
        let output = answered(&mut self.command(), input)?;
        assert!(output.status.success(), "{output:?}");
        let answers = String::from_utf8_lossy(&output.stdout).into_owned();
        let answers = answers.lines().map(serde_json::from_str);
        Ok(answers.collect::<Result<_, _>>()?)
    }

    pub fn call(&self, calls: &[(&str, Value)]) -> Result<Vec<Value>, Fault> {
        let lines = calls.iter().map(|(method, params)| {
            let id = 1;
            json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}).to_string()
        });
        self.ask(lines.collect::<Vec<_>>().join("\n"))
    }
}

pub fn answered(command: &mut Command, input: impl AsRef<[u8]>) -> Result<Output, Fault> {
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let mut requests = child.stdin.take().ok_or("no input")?;
    let written = requests.write_all(input.as_ref());
    drop(requests);
    let output = child.wait_with_output()?;
    if output.status.success() {
        written?;
    }
    Ok(output)
}
