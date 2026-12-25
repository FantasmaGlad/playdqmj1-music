#![no_main]

#[path = "../../crates/control/tests/session/cartridge.rs"]
mod cartridge;

use cartridge::{Sequence, archive, cartridge, sign};
use libfuzzer_sys::fuzz_target;
use playdqmj1_music_control::{Piece, Session};

const PIECE: &[u8] = &[0xC7, 0, 0x81, 1, 60, 100, 48, 0x80, 48, 0x94, 4, 0, 0];

fn sounds(bytecode: &[u8]) -> Vec<u8> {
    let sequence = |player, bytecode| Sequence { player, bytecode };
    archive(&[sequence(0, bytecode), sequence(3, PIECE)])
}

fn damaged(changes: &[u8]) -> Vec<u8> {
    let mut rom = cartridge(b'P', &sounds(PIECE));
    for &[low, high, value] in changes.as_chunks().0 {
        let at = usize::from(u16::from_le_bytes([low, high])) % rom.len();
        rom[at] = value;
    }
    sign(&mut rom);
    rom
}

fn ask(session: &mut Session, method: &str, params: &str) -> String {
    let request = format!(r#"{{"jsonrpc":"2.0","id":1,"method":"{method}","params":{params}}}"#);
    let answer = session.request(&request);
    assert!(answer.starts_with('{') && answer.ends_with('}'));
    while session.take_audio().is_some() {}
    while session.take_event().is_some() {}
    answer
}

fn check_console_file(session: &mut Session, package: &str) {
    let options = format!(r#"{{"format":"nds","package":"{package}"}}"#);
    let estimate = ask(session, "export.estimate", &options);
    let started = ask(session, "export.start", &options);
    let is_refused = |answer: &str| answer.contains(r#""error""#);
    assert_eq!(is_refused(&estimate), is_refused(&started), "{estimate}");
    if is_refused(&started) {
        return;
    }
    assert!(!session.step_export());
    let Some(Piece::Append(file)) = session.take_export_piece() else {
        panic!("a file is not whole");
    };
    let magic = if package == "zip" {
        &b"PK"[..]
    } else {
        b"SDAT"
    };
    assert!(file.starts_with(magic));
    let told = format!(r#""bytes":{},"#, file.len());
    assert!(estimate.contains(&told), "{estimate}");
}

fuzz_target!(|data: &[u8]| {
    let Some((kind, body)) = data.split_first() else {
        return;
    };
    let rom = match kind % 3 {
        0 => damaged(body),
        1 => cartridge(b'P', body),
        _ => cartridge(b'E', &sounds(body)),
    };
    let mut session = Session::new();
    if session.attach_rom(&rom).contains(r#""error""#) {
        return;
    }
    ask(&mut session, "rom.songs", r#"{"kind":"all"}"#);
    for id in 0..3 {
        ask(
            &mut session,
            "rom.instruments",
            &format!(r#"{{"bank":{{"source":"rom","id":{id}}}}}"#),
        );
        let opened = ask(&mut session, "song.open_game", &format!(r#"{{"id":{id}}}"#));
        if opened.contains(r#""result""#) {
            ask(&mut session, "transport.play", r#"{"from":7}"#);
            check_console_file(&mut session, "sdat");
            check_console_file(&mut session, "zip");
        }
    }
});
