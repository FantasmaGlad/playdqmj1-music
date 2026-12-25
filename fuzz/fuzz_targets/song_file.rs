#![no_main]

use libfuzzer_sys::fuzz_target;
use playdqmj1_song::file::{load, save};
use playdqmj1_song::live::{VoiceNames, prepare};
use playdqmj1_song::{Instruments, Pace, budget, open};

const START: &str = r#"{"format":"playdqmj1-song","version":2,"title":"","bank":{"source":"console"},"player":{"volume":127,"voice_priority":64,"voices":65535},"tracks":["#;

fn check(text: &str) {
    let Ok(song) = load(text) else {
        return;
    };
    let Ok(file) = save(&song) else {
        panic!("a song that was opened is not saved");
    };
    let again = load(&file).map(|song| save(&song));
    assert_eq!(again, Ok(Ok(file)));
    let instruments = Instruments::console();
    let mut pace = Pace::new(&song, 0);
    let end = pace.tick_of(song.steps().into());
    for step in [0, u64::from(song.steps() / 2), u64::from(song.steps()) * 3] {
        let prepared = prepare(&song, step, &instruments, &mut VoiceNames::default());
        assert!(prepared.is_ok_and(|sequence| sequence.is_some()));
        assert!(song.fold(step) <= song.steps());
    }
    if end < 4_000 {
        assert!(budget(&song, &instruments).is_ok());
    }
}

fuzz_target!(|data: &[u8]| {
    let Some((kind, body)) = data.split_first() else {
        return;
    };
    let text = String::from_utf8_lossy(body);
    match kind % 3 {
        0 => check(&text),
        1 => check(&format!("{START}{text}]}}")),
        _ => {
            let Ok(mut song) = load(&format!("{START}]}}")) else {
                panic!("an empty song is refused");
            };
            if open(&mut song, body).is_ok()
                && let Ok(file) = save(&song)
            {
                assert!(load(&file).is_ok());
                check(&file);
            }
        }
    }
});
