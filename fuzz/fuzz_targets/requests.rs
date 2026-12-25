#![no_main]

use libfuzzer_sys::fuzz_target;
use playdqmj1_music_control::{METHODS, Piece, Session, file_name};

fn check_saved(session: &mut Session) {
    const SAVE: &str = r#"{"jsonrpc":"2.0","id":1,"method":"song.save"}"#;
    let saved = session.request(SAVE);
    let file = saved.split_once(r#""result":"#).map(|(_, file)| file);
    let Some(file) = file.and_then(|file| file.strip_suffix('}')) else {
        panic!("a song is not saved");
    };
    let mut other = Session::new();
    let open = format!(r#"{{"jsonrpc":"2.0","id":1,"method":"song.open","params":{file}}}"#);
    let opened = other.request(&open);
    assert!(opened.contains(r#""result""#), "{opened}");
    assert_eq!(other.request(SAVE), saved);
    let play = other.request(r#"{"jsonrpc":"2.0","id":1,"method":"transport.play"}"#);
    assert!(play.contains(r#""result""#), "{play}");
}

fn check_export(session: &mut Session, written: &mut u64) {
    const STATUS: &str = r#"{"jsonrpc":"2.0","id":1,"method":"export.status"}"#;
    for _ in 0..3 {
        session.step_export();
        match session.take_export_piece() {
            Some(Piece::Append(bytes)) => *written += bytes.len() as u64,
            Some(Piece::Rewrite { at, bytes }) => assert!(at + bytes.len() as u64 <= *written),
            None => {}
        }
    }
    let status = session.request(STATUS);
    if status.contains(r#""state":"idle""#) {
        *written = 0;
    }
    assert!(
        status.contains(&format!(r#""bytes":{written}"#)),
        "{status}"
    );
}

fn check_name(title: &str) {
    let name = file_name(title);
    let is_refused = |sign: char| sign.is_control() || r#"<>:"/\|?*"#.contains(sign);
    assert!(!name.is_empty() && name.len() <= 200 && !name.contains(is_refused));
    assert!(!name.ends_with(['.', ' ']) && !name.starts_with(' '));
    assert_eq!(file_name(&name), name);
}

fuzz_target!(|data: &[u8]| {
    let mut session = Session::new();
    let track = r#"{"jsonrpc":"2.0","id":1,"method":"track.add","params":{"name":"","program":0}}"#;
    session.request(track);
    check_name(&String::from_utf8_lossy(data));
    let mut written = 0;
    for line in data.split(|&byte| byte == b'\n').take(32) {
        let answer = match line.split_first() {
            Some((&method, params)) if usize::from(method) < METHODS.len() => {
                let name = METHODS[usize::from(method)].name;
                let params = String::from_utf8_lossy(params);
                session.request(&format!(
                    r#"{{"jsonrpc":"2.0","id":1,"method":"{name}","params":{{{params}}}}}"#
                ))
            }
            _ => session.request(&String::from_utf8_lossy(line)),
        };
        let is_answer = answer.starts_with('{') && answer.ends_with('}');
        assert!(is_answer || answer.is_empty());
        if answer.contains(r#""bytes":0,"format""#) {
            written = 0;
        }
        check_export(&mut session, &mut written);
        while session.take_audio().is_some() {}
        while session.take_event().is_some() {}
    }
    check_saved(&mut session);
});
