#![no_main]

use libfuzzer_sys::fuzz_target;
use playdqmj1_music_control::{METHODS, Session};

fuzz_target!(|data: &[u8]| {
    let mut session = Session::new();
    let track = r#"{"jsonrpc":"2.0","id":1,"method":"track.add","params":{"name":"","program":0}}"#;
    session.request(track);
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
        assert!(answer.starts_with('{') && answer.ends_with('}'));
        while session.take_audio().is_some() {}
        while session.take_event().is_some() {}
    }
});
