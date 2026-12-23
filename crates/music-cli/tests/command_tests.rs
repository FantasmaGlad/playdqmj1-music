use std::io::Write;
use std::path::Path;
use std::process::{Command, Output, Stdio};

fn run(arguments: &[&Path], input: &str) -> Result<Output, String> {
    let mut child = Command::new(env!("CARGO_BIN_EXE_playdqmj1-music"))
        .args(arguments)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|err| err.to_string())?;
    let mut requests = child.stdin.take().ok_or("no input")?;
    let written = requests.write_all(input.as_bytes());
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
    let output = run(&[], &[&whole, &long, status].concat())?;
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
