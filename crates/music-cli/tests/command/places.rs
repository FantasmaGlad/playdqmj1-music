use std::fs;

use serde_json::{Value, json};

use crate::desk::{Desk, Fault, UNREADABLE};

#[test]
fn a_file_is_replaced_only_when_asked_and_only_a_file() -> Result<(), Fault> {
    let desk = Desk::with_a_song("replaced")?;
    desk.put("kept.wav", b"mine")?;
    fs::create_dir(desk.path("folder.wav"))?;
    let mut others = vec!["folder.wav"];
    for (target, link) in [("kept.wav", "link.wav"), ("nowhere", "lost.wav")] {
        if desk.link(target, link)? {
            others.push(link);
        }
    }
    let before = desk.names(".")?;
    let said = desk.refused("export notes.json kept.wav")?;
    assert!(said.contains("kept.wav is already there"), "{said}");
    for other in others {
        for force in ["", "--force"] {
            let said = desk.refused(&format!("export notes.json {other} {force}"))?;
            assert!(said.contains("is there and is not a file"), "{said}");
        }
    }
    desk.refused("export notes.json absent/a.wav")?;
    desk.refused("export --rom absent --all --format wav absent")?;
    assert_eq!(
        (desk.names(".")?, desk.read("kept.wav")?),
        (before.clone(), b"mine".to_vec())
    );
    assert!(
        desk.run("export notes.json kept.wav --force")?
            .status
            .success()
    );
    assert!(desk.read("kept.wav")?.starts_with(b"RIFF"));
    assert_eq!(desk.names(".")?, before);
    Ok(())
}

#[test]
fn every_song_is_written_beside_the_ones_that_are_already_there() -> Result<(), Fault> {
    let desk = Desk::new("every")?;
    desk.put_rom(&[UNREADABLE])?;
    fs::create_dir(desk.path("songs"))?;
    desk.put("songs/Sequence 0.aiff", b"mine")?;
    let line = "export --rom game.nds --all --format aiff songs --loops 1";
    let said = desk.refused(line)?;
    assert!(said.contains("Sequence 0.aiff is already there"), "{said}");
    assert!(said.contains("2 of 3 songs are not written"), "{said}");
    assert_eq!(desk.names("songs")?, ["Sequence 0.aiff", "Sequence 1.aiff"]);
    assert_eq!(desk.read("songs/Sequence 0.aiff")?, b"mine");
    let said = desk.refused(&format!("{line} --force"))?;
    for cause in [
        "songs of the game that cannot be read: 1",
        "songs of the game without a note, not written: 1",
        "1 of 3 songs are not written",
    ] {
        assert!(said.contains(cause), "{said}");
    }
    assert!(desk.read("songs/Sequence 0.aiff")?.starts_with(b"FORM"));
    let absent = desk.refused("export --rom game.nds --all --format aiff absent")?;
    assert!(absent.contains("absent is not a folder"), "{absent}");
    Ok(())
}

#[cfg(target_os = "linux")]
#[test]
fn a_name_that_is_no_text_is_written_as_it_is() -> Result<(), Fault> {
    use std::os::unix::ffi::OsStrExt;

    let desk = Desk::with_a_song("bytes")?;
    let name = std::ffi::OsStr::from_bytes(b"a\xFF.wav");
    let mut command = desk.command();
    let output = command.args(["export", "notes.json"]).arg(name).output();
    let output = output?;
    assert!(output.status.success(), "{output:?}");
    assert!(desk.folder.join(name).is_file());
    Ok(())
}

#[test]
fn a_part_that_is_held_or_is_no_file_is_refused() -> Result<(), Fault> {
    let desk = Desk::with_a_song("held")?;
    desk.put(".held.wav.playdqmj1-part", b"mine")?;
    fs::create_dir(desk.path(".folder.wav.playdqmj1-part"))?;
    let held = fs::File::open(desk.path(".held.wav.playdqmj1-part"))?;
    held.try_lock()?;
    let mut refused = vec![
        ("held.wav", ".held.wav.playdqmj1-part: another export"),
        (
            "folder.wav",
            ".folder.wav.playdqmj1-part is there and is not a file",
        ),
    ];
    if desk.link(".held.wav.playdqmj1-part", ".link.wav.playdqmj1-part")? {
        let cause = ".link.wav.playdqmj1-part is there and is not a file";
        refused.push(("link.wav", cause));
    }
    let before = desk.names(".")?;
    for (name, cause) in refused {
        let said = desk.refused(&format!("export notes.json {name} --force"))?;
        assert!(said.contains(cause), "{said}");
    }
    assert_eq!(desk.names(".")?, before);
    drop(held);
    assert_eq!(desk.read(".held.wav.playdqmj1-part")?, b"mine");
    assert!(desk.run("export notes.json held.wav")?.status.success());
    Ok(())
}

#[test]
fn a_file_of_another_program_is_never_taken_for_a_part() -> Result<(), Fault> {
    let desk = Desk::with_a_song("foreign")?;
    fs::rename(desk.path("notes.json"), desk.path("a.wav.part"))?;
    let song = desk.read("a.wav.part")?;
    desk.put("b.wav.part", b"mine")?;
    for name in ["a.wav", "b.wav"] {
        let output = desk.run(&format!("export a.wav.part {name}"))?;
        assert!(output.status.success(), "{output:?}");
        assert!(desk.read(name)?.starts_with(b"RIFF"));
    }
    let expected = ["a.wav", "a.wav.part", "b.wav", "b.wav.part"];
    assert_eq!(desk.names(".")?, expected);
    assert_eq!(desk.read("a.wav.part")?, song);
    assert_eq!(desk.read("b.wav.part")?, b"mine");
    Ok(())
}

#[test]
fn a_file_that_is_read_is_never_replaced() -> Result<(), Fault> {
    const PART: &str = ".c.wav.playdqmj1-part";
    let desk = Desk::with_a_song("inputs")?;
    desk.put_rom(&[])?;
    fs::rename(desk.path("game.nds"), desk.path("game.wav"))?;
    fs::rename(desk.path("notes.json"), desk.path("a.wav"))?;
    fs::copy(desk.path("a.wav"), desk.path(PART))?;
    let mut refused = vec![
        String::from("export a.wav a.wav"),
        String::from("export a.wav ./a.wav"),
        String::from("export --rom game.wav a.wav game.wav"),
        String::from("export --rom game.wav --song 0 game.wav"),
        format!("export {PART} c.wav"),
    ];
    if desk.link("a.wav", "soft.json")? {
        fs::hard_link(desk.path("a.wav"), desk.path("hard.wav"))?;
        refused.push(String::from("export a.wav hard.wav"));
        refused.push(String::from("export soft.json a.wav"));
    }
    let before = desk.names(".")?;
    let bytes = |name: &String| desk.read(name);
    let read = before.iter().map(bytes).collect::<Result<Vec<_>, _>>()?;
    for line in refused {
        let said = desk.refused(&format!("{line} --force"))?;
        assert!(said.contains("this file is read"), "{line}: {said}");
        assert_eq!(desk.names(".")?, before, "{line}");
        let now = before.iter().map(bytes).collect::<Result<Vec<_>, _>>()?;
        assert!(now == read, "{line}");
    }
    Ok(())
}

#[test]
fn a_session_never_replaces_the_rom_nor_the_song_by_a_sound() -> Result<(), Fault> {
    let desk = Desk::with_a_song("session")?;
    desk.put_rom(&[])?;
    let to = |path: &str| json!({"path": path, "force": true});
    let (rom, song) = (desk.read("game.nds")?, desk.read("notes.json")?);
    let answers = desk.call(&[
        ("rom.load", json!({"path": "game.nds"})),
        ("song.load", json!({"path": "notes.json"})),
        ("song.store", to("game.nds")),
        ("export.start", json!({"format": "wav"})),
        ("export.save", to("game.nds")),
        ("export.save", to("notes.json")),
        ("export.save", to("notes.wav")),
        ("song.store", to("notes.json")),
    ])?;
    let reasons = answers.iter().map(|a| &a["error"]["data"]["reason"]);
    let reasons: Vec<Option<&str>> = reasons.map(Value::as_str).collect();
    let used = Some("in_use");
    assert_eq!(reasons, [None, None, used, None, used, used, None, None]);
    assert!(desk.read("game.nds")? == rom && desk.read("notes.json")? == song);
    Ok(())
}

#[test]
fn a_session_never_replaces_the_song_that_it_stored_by_a_sound() -> Result<(), Fault> {
    let desk = Desk::with_a_song("stored-session")?;
    let to = |path: &str| json!({"path": path, "force": true});
    let answers = desk.call(&[
        ("song.load", json!({"path": "notes.json"})),
        ("song.store", to("copy.json")),
        ("export.start", json!({"format": "wav"})),
        ("export.save", to("copy.json")),
        ("export.save", to("notes.json")),
        ("song.store", to("copy.json")),
        ("export.save", to("notes.wav")),
    ])?;
    let reasons = answers.iter().map(|a| &a["error"]["data"]["reason"]);
    let reasons: Vec<Option<&str>> = reasons.map(Value::as_str).collect();
    let used = Some("in_use");
    assert_eq!(reasons, [None, None, None, used, used, None, None]);
    for song in ["copy.json", "notes.json"] {
        assert!(desk.read(song)?.starts_with(b"{"), "{song}");
    }
    assert!(desk.read("notes.wav")?.starts_with(b"RIFF"));
    Ok(())
}

#[test]
fn a_song_is_stored_over_a_file_only_when_asked() -> Result<(), Fault> {
    let desk = Desk::new("stored")?;
    desk.put("kept.json", b"mine")?;
    let mut params = json!({"path": "kept.json"});
    let refused = desk.call(&[("song.store", params.clone())])?;
    assert_eq!(refused[0]["error"]["data"]["reason"], "exists");
    assert_eq!(desk.read("kept.json")?, b"mine");
    params["force"] = json!(true);
    let stored = desk.call(&[("song.store", params)])?;
    let len = desk.read("kept.json")?.len();
    assert_eq!(stored[0]["result"]["bytes"], len);
    Ok(())
}

#[cfg(unix)]
#[test]
fn a_replaced_file_keeps_its_permissions() -> Result<(), Fault> {
    use std::os::unix::fs::PermissionsExt;

    let desk = Desk::with_a_song("permissions")?;
    desk.put("a.wav", b"mine")?;
    for mode in [0o600, 0o644, 0o440] {
        fs::set_permissions(desk.path("a.wav"), PermissionsExt::from_mode(mode))?;
        let output = desk.run("export notes.json a.wav --force")?;
        assert!(output.status.success(), "{output:?}");
        let now = fs::metadata(desk.path("a.wav"))?.permissions().mode();
        assert_eq!(now & 0o777, mode);
    }
    assert!(desk.read("a.wav")?.starts_with(b"RIFF"));
    Ok(())
}

#[cfg(unix)]
#[test]
fn a_name_too_long_for_its_part_is_refused_and_says_so() -> Result<(), Fault> {
    const LONGEST: usize = 255 - 16;
    let desk = Desk::with_a_song("long-name")?;
    let name = |len: usize| format!("{}.wav", "a".repeat(len - 4));
    let long = name(LONGEST + 1);
    let said = desk.refused(&format!("export notes.json {long}"))?;
    assert!(said.contains("the name is too long"), "{said}");
    assert!(said.contains("16 more bytes"), "{said}");
    assert_eq!(desk.names(".")?, ["notes.json"]);
    let output = desk.run(&format!("export notes.json {}", name(LONGEST)))?;
    assert!(output.status.success(), "{output:?}");
    Ok(())
}

#[cfg(target_os = "linux")]
#[test]
fn a_file_that_cannot_be_told_is_written_all_the_same() -> Result<(), Fault> {
    let desk = Desk::with_a_song("untold")?;
    desk.put_rom(&[])?;
    fs::create_dir(desk.path("songs"))?;
    for (line, first) in [
        ("export notes.json a.wav", "a.wav"),
        (
            "export --rom game.nds --all --format wav songs",
            "songs/Sequence 0.wav",
        ),
    ] {
        let full = fs::File::options().write(true).open("/dev/full")?;
        let mut command = desk.command();
        let output = command.args(line.split(' ')).stdout(full).output()?;
        assert_eq!(output.status.code(), Some(1), "{output:?}");
        let said = String::from_utf8_lossy(&output.stderr).into_owned();
        let expected = format!("{first} is written, but the standard output is refused");
        assert_eq!(said.matches("is written, but").count(), 1, "{said}");
        assert!(said.contains(&expected), "{said}");
        assert!(!said.contains("songs are not written"), "{said}");
        assert!(desk.read(first)?.starts_with(b"RIFF"));
    }
    assert_eq!(desk.names("songs")?, ["Sequence 0.wav", "Sequence 1.wav"]);
    Ok(())
}
