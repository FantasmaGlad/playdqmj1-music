use serde_json::json;

use crate::desk::{Desk, Fault};
use crate::frames::{Frames, read};

struct File {
    tag: Vec<u8>,
    frames: Frames,
}

fn mp3(bytes: &[u8]) -> Result<File, Fault> {
    assert_eq!(&bytes[..3], b"ID3");
    let len = bytes[6..10].iter();
    let len = len.fold(0, |len, byte| len << 7 | usize::from(*byte)) + 10;
    Ok(File {
        tag: bytes[10..len].to_vec(),
        frames: read(&bytes[len..])?,
    })
}

fn holds(tag: &[u8], text: &str) -> bool {
    let text: Vec<u8> = text.encode_utf16().flat_map(u16::to_le_bytes).collect();
    tag.windows(text.len()).any(|part| part == text)
}

fn estimated(desk: &Desk, options: &serde_json::Value) -> Result<usize, Fault> {
    let answers = desk.call(&[
        ("song.load", json!({"path": "looped.json"})),
        ("export.estimate", options.clone()),
    ])?;
    let bytes = answers[1]["result"]["bytes"].as_u64();
    Ok(bytes.ok_or("no estimate")? as usize)
}

#[test]
fn an_mp3_lasts_as_long_as_the_wav_and_tells_its_title_and_its_artist() -> Result<(), Fault> {
    let desk = Desk::with_a_song("mp3")?;
    desk.call(&[
        ("song.load", json!({"path": "notes.json"})),
        ("song.rename", json!({"title": "Été 音楽"})),
        ("song.loop", json!({"start": 0, "steps": 192})),
        ("song.store", json!({"path": "looped.json"})),
    ])?;
    for sample_rate in [44_100, 48_000] {
        for channels in [1, 2] {
            let same = format!("--sample-rate {sample_rate} --channels {channels} --force");
            let wav = desk.run(&format!("export looped.json a.wav {same}"))?;
            assert!(wav.status.success(), "{wav:?}");
            let samples = (desk.read("a.wav")?.len() - 44) / 2 / channels;
            for (bitrate, mode) in [(320, "constant"), (128, "constant"), (192, "variable")] {
                let line = format!(
                    "export looped.json a.mp3 {same} --artist Zoé --bitrate {bitrate} --bitrate-mode {mode}"
                );
                let run = desk.run(&line)?;
                assert!(run.status.success(), "{line}: {run:?}");
                let bytes = desk.read("a.mp3")?;
                let File { tag, frames } = mp3(&bytes)?;
                assert!(holds(&tag, "Été 音楽") && holds(&tag, "Zoé"), "{tag:x?}");
                let found = (frames.sample_rate, frames.channels, frames.samples);
                assert_eq!(found, (sample_rate, channels, samples), "{line}");
                let is_kept = frames.kilobits.iter().all(|each| *each == bitrate);
                assert_eq!(is_kept, mode == "constant", "{line}");
                let options = json!({"format": "mp3", "bitrate": bitrate, "bitrate_mode": mode,
                    "sample_rate": sample_rate, "channels": channels});
                let told = estimated(&desk, &options)?;
                let far = told.abs_diff(bytes.len()) * 100 / bytes.len();
                assert!(
                    mode == "variable" || far <= 2,
                    "{line}: {told} {}",
                    bytes.len()
                );
            }
        }
    }
    let refused = desk.refused("export looped.json b.mp3 --sample-rate 32768")?;
    assert!(
        refused.contains("--sample-rate is 32768, not one of 44100, 48000"),
        "{refused}"
    );
    Ok(())
}
