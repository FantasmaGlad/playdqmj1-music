use std::io::Write;
use std::path::Path;
use std::process::{Command, Output, Stdio};

fn run(arguments: &[&Path], input: impl AsRef<[u8]>) -> Result<Output, String> {
    let mut command = Command::new(env!("CARGO_BIN_EXE_playdqmj1-music"));
    answered(command.args(arguments), input)
}

fn answered(command: &mut Command, input: impl AsRef<[u8]>) -> Result<Output, String> {
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|err| err.to_string())?;
    let mut requests = child.stdin.take().ok_or("no input")?;
    let written = requests.write_all(input.as_ref());
    drop(requests);
    let output = child.wait_with_output().map_err(|err| err.to_string())?;
    if output.status.success() {
        written.map_err(|err| err.to_string())?;
    }
    Ok(output)
}

#[test]
fn each_request_has_its_answer_on_a_line() -> Result<(), String> {
    let requests = "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"rom.status\"}\n\nnonsense\n";
    let output = run(&[], requests)?;
    assert!(output.status.success());
    let answers = String::from_utf8_lossy(&output.stdout).into_owned();
    let answers: Vec<&str> = answers.lines().collect();
    assert_eq!(answers.len(), 2);
    assert!(answers[0].contains("\"loaded\":false") && answers[0].contains("\"id\":1"));
    assert!(answers[1].contains("-32700"));
    Ok(())
}

#[test]
fn a_line_too_long_has_one_answer_and_the_next_one_its_own() -> Result<(), String> {
    const LONGEST: usize = playdqmj1_music_control::MAX_REQUEST;
    let status = "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"rom.status\"}";
    let of_length = |length: usize| [status, &" ".repeat(length - status.len()), "\n"].concat();
    let (whole, long) = (of_length(LONGEST), of_length(LONGEST + 90));
    let output = run(&[], [&whole, &long, status].concat())?;
    assert!(output.status.success());
    let answers = String::from_utf8_lossy(&output.stdout).into_owned();
    let answers: Vec<&str> = answers.lines().collect();
    assert_eq!(answers.len(), 3);
    assert!(answers[0].contains("\"result\""));
    assert!(answers[1].contains("too large"));
    assert!(answers[2].contains("\"result\""));
    Ok(())
}

#[test]
fn a_line_that_is_no_text_is_answered_and_the_next_ones_too() -> Result<(), String> {
    const LONGEST: usize = playdqmj1_music_control::MAX_REQUEST;
    let status = b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"rom.status\"}\n";
    let cut = [&b"\""[..], "é".repeat(LONGEST / 2 + 50).as_bytes(), b"\"\n"].concat();
    let blank = [&vec![b' '; LONGEST + 1][..], b"\n"].concat();
    let input = [&status[..], b"\xFF\n", &cut, b" \r\n", &blank, status].concat();
    let output = run(&[], input)?;
    assert!(output.status.success(), "{output:?}");
    let answers = String::from_utf8_lossy(&output.stdout).into_owned();
    let answers: Vec<&str> = answers.lines().collect();
    let expected = [
        "\"result\"",
        "-32700",
        "too large",
        "too large",
        "\"result\"",
    ];
    assert_eq!(answers.len(), expected.len(), "{answers:?}");
    for (answer, expected) in answers.iter().zip(expected) {
        assert!(answer.contains(expected), "{answer}");
    }
    Ok(())
}

#[test]
fn a_notification_is_run_without_an_answer() -> Result<(), String> {
    let requests = concat!(
        r#"{"jsonrpc":"2.0","method":"song.rename","params":{"title":"Quiet"}}"#,
        "\n",
        r#"{"jsonrpc":"2.0","method":"song.renames"}"#,
        "\n",
        r#"{"jsonrpc":"2.0","method":"song.rename","params":{"titles":1}}"#,
        "\n",
        r#"{"jsonrpc":"2.0","id":null,"method":"song.get"}"#,
    );
    let output = run(&[], requests)?;
    let answers = String::from_utf8_lossy(&output.stdout).into_owned();
    assert_eq!(answers.lines().count(), 1, "{answers}");
    assert!(answers.contains("\"title\":\"Quiet\"") && answers.contains("\"id\":null"));
    Ok(())
}

#[test]
fn a_file_that_is_no_rom_and_a_refused_export_say_why() -> Result<(), String> {
    let folder = std::env::temp_dir();
    let rom = folder.join(format!("playdqmj1-music-{}.nds", std::process::id()));
    std::fs::write(&rom, b"zz").map_err(|err| err.to_string())?;
    let refused = run(&[Path::new("--rom"), &rom], "")?;
    std::fs::remove_file(&rom).map_err(|err| err.to_string())?;
    assert!(!refused.status.success());
    let cause = String::from_utf8_lossy(&refused.stderr).into_owned();
    assert!(cause.contains("the ROM cannot be read"), "{cause}");
    let start = r#"{"jsonrpc":"2.0","id":3,"method":"export.start","params":{"format":"wav","sample_rate":32768,"loops":1,"fade_seconds":0}}"#;
    let file = folder.join(format!("playdqmj1-music-{}-none.wav", std::process::id()));
    let empty = run(&[Path::new("--export"), &file], start)?;
    assert!(!empty.status.success() && !file.exists());
    let answer = String::from_utf8_lossy(&empty.stdout).into_owned();
    assert!(answer.contains("the song has no step to play"), "{answer}");
    let cause = String::from_utf8_lossy(&empty.stderr).into_owned();
    assert!(cause.contains("no export is under way"), "{cause}");
    Ok(())
}

#[test]
fn a_file_larger_than_any_rom_is_refused() -> Result<(), String> {
    const LARGEST: u64 = 512 << 20;
    let rom =
        std::env::temp_dir().join(format!("playdqmj1-music-{}-large.nds", std::process::id()));
    let file = std::fs::File::create(&rom).map_err(|err| err.to_string())?;
    let mut causes = Vec::new();
    for size in [LARGEST, LARGEST + 1] {
        file.set_len(size).map_err(|err| err.to_string())?;
        let refused = run(&[Path::new("--rom"), &rom], "")?;
        assert_eq!(refused.status.code(), Some(1));
        causes.push(String::from_utf8_lossy(&refused.stderr).into_owned());
    }
    std::fs::remove_file(&rom).map_err(|err| err.to_string())?;
    assert!(causes[0].contains("the ROM cannot be read"), "{causes:?}");
    let expected = "is larger than 512 MiB, the size of the largest Nintendo DS ROM";
    assert!(causes[1].contains(expected), "{causes:?}");
    Ok(())
}

#[cfg(target_os = "linux")]
#[test]
fn half_an_hour_of_sound_is_written_within_64_mib() -> Result<(), String> {
    const LIMITED: &str = "ulimit -v 65536 && exec \"$0\" --export \"$1\"";
    let file =
        std::env::temp_dir().join(format!("playdqmj1-music-{}-long.wav", std::process::id()));
    let mut limited = Command::new("sh");
    limited.args(["-c", LIMITED, env!("CARGO_BIN_EXE_playdqmj1-music")]);
    let requests = concat!(
        r#"{"jsonrpc":"2.0","method":"track.add","params":{"name":"","program":0}}"#,
        "\n",
        r#"{"jsonrpc":"2.0","method":"track.update","params":{"track":1,"steps":163200}}"#,
        "\n",
        r#"{"jsonrpc":"2.0","method":"export.start","params":{"format":"wav","sample_rate":48000,"loops":1,"fade_seconds":0}}"#,
    );
    let output = answered(limited.arg(&file), requests)?;
    assert!(output.status.success(), "{output:?}");
    let len = std::fs::metadata(&file)
        .map_err(|err| err.to_string())?
        .len();
    std::fs::remove_file(&file).map_err(|err| err.to_string())?;
    assert!(len > 1_700 * 48_000 * 4, "{len}");
    Ok(())
}

#[test]
fn an_export_is_written_to_its_file() -> Result<(), String> {
    let file = std::env::temp_dir().join(format!("playdqmj1-music-{}.wav", std::process::id()));
    let requests = concat!(
        r#"{"jsonrpc":"2.0","id":1,"method":"track.add","params":{"name":"","program":0}}"#,
        "\n",
        r#"{"jsonrpc":"2.0","id":2,"method":"track.update","params":{"track":1,"steps":48}}"#,
        "\n",
        r#"{"jsonrpc":"2.0","id":3,"method":"export.start","params":{"format":"wav","sample_rate":32768,"loops":1,"fade_seconds":0}}"#,
    );
    let output = run(&[Path::new("--export"), &file], requests)?;
    assert!(output.status.success(), "{output:?}");
    let written = std::fs::read(&file).map_err(|err| err.to_string())?;
    std::fs::remove_file(&file).map_err(|err| err.to_string())?;
    assert!(written.starts_with(b"RIFF") && written.len() > 44);
    let without = run(&[Path::new("--export"), &file], "")?;
    assert!(!without.status.success() && !file.exists());
    Ok(())
}

#[test]
fn the_documented_export_answers_and_sounds_as_it_says() -> Result<(), String> {
    const SECONDS_BEFORE_THE_END: usize = 2;
    let name = format!("playdqmj1-music-{}-example.wav", std::process::id());
    let file = std::env::temp_dir().join(name);
    let output = run(
        &[Path::new("--export"), &file],
        include_str!("../example/requests.jsonl"),
    )?;
    assert!(output.status.success(), "{output:?}");
    let answers = String::from_utf8_lossy(&output.stdout).into_owned();
    assert_eq!(answers, include_str!("../example/answers.jsonl"));
    let sound = std::fs::read(&file).map_err(|err| err.to_string())?;
    std::fs::remove_file(&file).map_err(|err| err.to_string())?;
    assert!(sound.starts_with(b"RIFF") && sound.len() > 48_000 * 4 * SECONDS_BEFORE_THE_END);
    assert!(sound[44..].iter().any(|byte| *byte != 0));
    Ok(())
}

#[test]
fn the_help_is_the_documented_one() -> Result<(), String> {
    for arguments in [&["--help"][..], &["--rom", "/absent", "--help"]] {
        let arguments: Vec<&Path> = arguments.iter().map(Path::new).collect();
        let output = run(&arguments, "")?;
        assert!(output.status.success() && output.stderr.is_empty());
        assert_eq!(output.stdout, include_bytes!("../src/usage.txt"));
    }
    Ok(())
}

fn says(claim: &str) {
    let words = |text: &str| text.split_whitespace().collect::<Vec<_>>().join(" ");
    let usage = words(include_str!("../src/usage.txt"));
    assert!(usage.contains(claim), "the usage does not say: {claim}");
}

const RENAME: &str = r#"{"jsonrpc":"2.0","id":1,"method":"song.rename","params":{"title":"a"}}"#;
const START: &str = r#"{"jsonrpc":"2.0","id":3,"method":"export.start","params":{"format":"wav","sample_rate":32768,"loops":1,"fade_seconds":0}}"#;

#[test]
fn the_exit_status_is_the_one_that_the_usage_tells() -> Result<(), String> {
    says(
        "Exit status: 0 on success, 1 when the arguments, the ROM, a file or the export is refused.",
    );
    says(
        "A request that is refused has its error in its response and does not change the exit status.",
    );
    let folder = std::env::temp_dir();
    let rom = folder.join(format!("playdqmj1-music-{}-status.nds", std::process::id()));
    std::fs::write(&rom, b"zz").map_err(|err| err.to_string())?;
    let sound = folder.join(format!("playdqmj1-music-{}-status.wav", std::process::id()));
    let unwritable = folder.join("absent").join("sound.wav");
    let example = include_str!("../example/requests.jsonl");
    let refused = RENAME.replace("title", "titles");
    let (from_rom, to_file) = (Path::new("--rom"), Path::new("--export"));
    for (arguments, input, status) in [
        (&[][..], RENAME, 0),
        (&[], &refused, 0),
        (&[Path::new("--help")], "", 0),
        (&[to_file, &sound], example, 0),
        (&[Path::new("--other")], "", 1),
        (&[from_rom, &rom], "", 1),
        (&[from_rom, Path::new("/absent")], "", 1),
        (&[to_file, &unwritable], example, 1),
        (&[to_file, &sound], START, 1),
    ] {
        let output = run(arguments, input)?;
        assert_eq!(output.status.code(), Some(status), "{arguments:?} {input}");
        if input == refused {
            assert!(String::from_utf8_lossy(&output.stdout).contains("\"error\""));
        }
    }
    for file in [&rom, &sound] {
        std::fs::remove_file(file).map_err(|err| err.to_string())?;
    }
    Ok(())
}

#[test]
fn the_requests_are_answered_as_the_usage_tells() -> Result<(), String> {
    says(
        "Reads one JSON-RPC 2.0 request per line on the standard input, and writes the response to each request that has an id, one per line, on the standard output.",
    );
    says(
        "A request without an id runs and has no response, even when it is refused. An empty line is skipped. No event is written.",
    );
    says("--rom <file> Open a ROM before the first request.");
    says(
        "--export <file.wav> After the last request, finish the export that export.start began and write its sound to this file.",
    );
    let silent = RENAME.replace("\"id\":1,", "");
    let get = r#"{"jsonrpc":"2.0","id":2,"method":"song.get"}"#;
    let refused = silent.replace("title", "titles");
    let output = run(&[], [&silent, "", &refused, get].join("\n"))?;
    let answers = String::from_utf8_lossy(&output.stdout).into_owned();
    assert_eq!(answers.lines().count(), 1, "{answers}");
    assert!(answers.contains("\"title\":\"a\"") && answers.contains("\"id\":2"));
    let before = run(&[Path::new("--rom"), Path::new("/absent")], get)?;
    assert!(before.stdout.is_empty(), "{before:?}");
    Ok(())
}

#[test]
fn a_wrong_use_is_refused_with_its_cause() -> Result<(), String> {
    for (arguments, cause) in [
        (&["--other"][..], "usage:"),
        (&["--rom"], "usage:"),
        (&["--rom", "/absent"], "/absent"),
    ] {
        let arguments: Vec<&Path> = arguments.iter().map(Path::new).collect();
        let output = run(&arguments, "")?;
        assert!(!output.status.success());
        assert!(String::from_utf8_lossy(&output.stderr).contains(cause));
    }
    Ok(())
}
