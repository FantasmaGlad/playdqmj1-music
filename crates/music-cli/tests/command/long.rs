use std::fs;

use crate::desk::{Desk, Fault};

const MANY_STEPS: &str =
    r#"{"jsonrpc":"2.0","method":"track.update","params":{"track":1,"steps":171000}}"#;

fn long_song(name: &str) -> Result<Desk, Fault> {
    let desk = Desk::new(name)?;
    let requests = [
        r#"{"jsonrpc":"2.0","method":"track.add","params":{"name":"","program":0}}"#,
        MANY_STEPS,
        r#"{"jsonrpc":"2.0","method":"song.store","params":{"path":"long.json"}}"#,
    ];
    assert_eq!(desk.ask(requests.join("\n"))?.len(), 0);
    Ok(desk)
}

#[cfg(target_os = "linux")]
#[test]
fn half_an_hour_of_sound_is_written_within_64_mib() -> Result<(), Fault> {
    const LIMITED: &str = "ulimit -v 65536 && exec \"$0\" export long.json $1";
    let desk = long_song("memory")?;
    for (file, least) in [
        ("long.wav", 1_780 * 48_000 * 4),
        ("long.flac", 1_780 * 48_000 / 4_096 * 10),
        ("long.mp3", 1_780 * 40_000),
    ] {
        let mut limited = std::process::Command::new("sh");
        limited.args(["-c", LIMITED, env!("CARGO_BIN_EXE_playdqmj1-music"), file]);
        let output = limited.current_dir(&desk.folder).output()?;
        assert!(output.status.success(), "{output:?}");
        let len = fs::metadata(desk.path(file))?.len();
        assert!(len > least, "{file} {len}");
    }
    Ok(())
}

#[cfg(target_os = "linux")]
#[test]
fn a_file_that_finds_no_room_leaves_nothing_and_says_why() -> Result<(), Fault> {
    const NO_ROOM: &str = "trap '' XFSZ; ulimit -f 64; exec \"$0\" export long.json long.wav";
    let desk = long_song("room")?;
    let mut limited = std::process::Command::new("sh");
    limited.args(["-c", NO_ROOM, env!("CARGO_BIN_EXE_playdqmj1-music")]);
    let output = limited
        .env("LC_ALL", "C")
        .current_dir(&desk.folder)
        .output();
    let output = output?;
    assert_eq!(output.status.code(), Some(1), "{output:?}");
    let said = String::from_utf8_lossy(&output.stderr).into_owned();
    assert!(said.contains("long.wav: File too large"), "{said}");
    assert_eq!(desk.names(".")?, ["long.json"]);
    Ok(())
}

#[cfg(target_os = "linux")]
#[test]
fn a_failed_file_drops_its_export_and_the_next_one_goes_on() -> Result<(), Fault> {
    const NO_ROOM: &str = "trap '' XFSZ; ulimit -f 64; exec \"$0\"";
    let desk = long_song("next")?;
    let requests = [
        r#"{"jsonrpc":"2.0","method":"song.load","params":{"path":"long.json"}}"#,
        r#"{"jsonrpc":"2.0","method":"export.start","params":{"format":"wav"}}"#,
        r#"{"jsonrpc":"2.0","id":1,"method":"export.save","params":{"path":"long.wav"}}"#,
        r#"{"jsonrpc":"2.0","id":2,"method":"export.status"}"#,
    ];
    let mut limited = std::process::Command::new("sh");
    limited.args(["-c", NO_ROOM, env!("CARGO_BIN_EXE_playdqmj1-music")]);
    let output = crate::desk::answered(limited.current_dir(&desk.folder), requests.join("\n"))?;
    let said = String::from_utf8_lossy(&output.stdout).into_owned();
    let answers: Vec<&str> = said.lines().collect();
    assert!(answers[0].contains(r#""reason":"no_file""#), "{said}");
    assert!(answers[1].contains(r#""state":"idle""#), "{said}");
    Ok(())
}

struct Running<'a> {
    desk: &'a Desk,
    child: std::process::Child,
}

impl<'a> Running<'a> {
    fn start(desk: &'a Desk) -> Result<Self, Fault> {
        use std::process::Stdio;

        let mut command = desk.command();
        let command = command.args(["export", "long.json", "long.wav"]);
        let command = command.stdout(Stdio::null()).stderr(Stdio::null());
        let running = Self {
            desk,
            child: command.spawn()?,
        };
        running.wait_for(2)?;
        Ok(running)
    }

    fn wait_for(&self, count: usize) -> Result<(), Fault> {
        use std::time::{Duration, Instant};

        const PATIENCE: Duration = Duration::from_secs(20);
        let since = Instant::now();
        while self.desk.names(".")?.len() != count {
            if since.elapsed() > PATIENCE {
                return Err(Fault::from(format!("{:?}", self.desk.names(".")?)));
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        Ok(())
    }
}

#[test]
fn an_interrupted_file_is_replaced_by_the_next_one() -> Result<(), Fault> {
    let desk = long_song("interrupted")?;
    let short = Desk::with_a_song("whole")?;
    fs::copy(short.path("notes.json"), desk.path("notes.json"))?;
    assert!(desk.run("export notes.json whole.wav")?.status.success());
    let whole = desk.read("whole.wav")?;
    desk.remove("whole.wav")?;
    desk.remove("notes.json")?;
    for signal in ["-TERM", "-KILL"] {
        let mut running = Running::start(&desk)?;
        while fs::metadata(desk.path(".long.wav.playdqmj1-part"))?.len() <= whole.len() as u64 {}
        let said = desk.refused("export long.json long.wav")?;
        let expected = ".long.wav.playdqmj1-part: another export is writing this file";
        assert!(said.contains(expected), "{said}");
        let killed = std::process::Command::new("kill")
            .args([signal, &running.child.id().to_string()])
            .status()?;
        assert!(killed.success());
        assert_eq!(running.child.wait()?.code(), None, "{signal}");
        assert_eq!(desk.names(".")?, [".long.wav.playdqmj1-part", "long.json"]);
        fs::copy(short.path("notes.json"), desk.path("notes.json"))?;
        assert!(desk.run("export notes.json long.wav")?.status.success());
        assert_eq!(desk.names(".")?, ["long.json", "long.wav", "notes.json"]);
        assert!(desk.read("long.wav")? == whole, "{signal}");
        desk.remove("long.wav")?;
        desk.remove("notes.json")?;
    }
    Ok(())
}

#[test]
fn a_file_that_comes_during_the_export_is_kept() -> Result<(), Fault> {
    let desk = long_song("raced")?;
    let mut running = Running::start(&desk)?;
    desk.put("long.wav", b"mine")?;
    assert_eq!(running.child.wait()?.code(), Some(1));
    assert_eq!(desk.names(".")?, ["long.json", "long.wav"]);
    assert_eq!(desk.read("long.wav")?, b"mine");
    Ok(())
}
