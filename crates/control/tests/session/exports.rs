use serde_json::{Map, Value, json};

use crate::desk::{Desk, false_part, put};
use crate::manual::list;

fn note(at: u32, key: u8) -> Value {
    json!({"at": at, "key": key, "velocity": 100, "length": 40})
}

fn wav(rate: u32) -> Value {
    json!({"format": "wav", "sample_rate": rate, "loops": 1, "fade_seconds": 0})
}

fn short_song(desk: &mut Desk) -> Result<i64, String> {
    let track = desk.song_with(&json!([note(0, 60)]))?;
    desk.call("track.update", &json!({"track": track, "steps": 48}))?;
    Ok(track)
}

fn status(desk: &mut Desk) -> Result<Value, String> {
    desk.call("export.status", &json!({}))
}

fn finished(desk: &mut Desk, params: &Value) -> Result<Vec<u8>, String> {
    desk.call("export.start", params)?;
    let file = desk.finish_export();
    let status = status(desk)?;
    assert_eq!(status["state"], "done", "{status}");
    assert_eq!(
        (&status["bytes"], &status["progress"]),
        (&json!(file.len()), &json!(1.0))
    );
    Ok(file)
}

fn idle() -> Value {
    json!({"state": "idle", "progress": 0.0, "bytes": 0})
}

fn formats(desk: &mut Desk) -> Result<Vec<Value>, String> {
    let exports = desk.call("contract", &json!({}))?["exports"].take();
    assert_ne!(list(&exports).len(), 0);
    Ok(list(&exports).to_vec())
}

fn another(rule: &Value, value: &Value) -> Value {
    if let Some(other) = list(&rule["enum"]).iter().find(|other| *other != value) {
        return other.clone();
    }
    match (value.as_bool(), rule["maxLength"].as_u64()) {
        (Some(value), _) => json!(!value),
        (None, Some(most)) => json!("é".repeat(most as usize)),
        (None, None) => rule["maximum"].clone(),
    }
}

#[test]
fn each_option_of_the_manual_has_its_default_and_is_followed() -> Result<(), String> {
    let mut desk = Desk::new()?;
    short_song(&mut desk)?;
    let describe = desk.call("describe", &json!({}))?;
    let mut tried = 0;
    let exports = formats(&mut desk)?;
    for heard in ["classic", "ultra"] {
        desk.call("transport.set", &json!({"quality": heard}))?;
        for entry in &exports {
            let format = &entry["format"];
            let rules = entry["options"]["properties"].as_object();
            let rules = rules.ok_or("a format without options")?;
            assert_eq!(entry["options"]["required"], json!(["format"]));
            let value = |(name, rule): (&String, &Value)| {
                let value = rule.get("default").or_else(|| rule.get("const"));
                let played = || (name == "quality").then(|| json!(heard));
                Some((name.clone(), value.cloned().or_else(played)?))
            };
            let defaults: Map<String, Value> = rules.iter().filter_map(value).collect();
            let start = desk.call("export.start", &json!({"format": format}))?;
            assert_eq!(start["options"], json!(defaults));
            desk.call("export.cancel", &json!({}))?;
            for (name, rule) in rules.iter().filter(|(name, _)| *name != "format") {
                let mut options = defaults.clone();
                options.insert(
                    name.clone(),
                    another(rule, defaults.get(name).unwrap_or(&Value::Null)),
                );
                let given = json!({"format": format, name: options[name]});
                let start = desk.call("export.start", &given)?;
                assert_eq!(start["options"], json!(options), "{given}");
                assert_eq!(&start["format"], format);
                desk.call("export.cancel", &json!({}))?;
                tried += 1;
            }
        }
    }
    assert!(tried >= 24, "{tried}");
    for name in ["export.start", "export.estimate"] {
        let method = list(&describe).iter().find(|method| method["name"] == name);
        let forms = method.ok_or("no method")?["params"]["oneOf"].clone();
        let options: Vec<Value> = exports.iter().map(|e| e["options"].clone()).collect();
        assert_eq!(forms, json!(options), "{name}");
    }
    Ok(())
}

#[test]
fn a_refused_option_says_what_is_admitted() -> Result<(), String> {
    for (options, code, message) in [
        (json!({}), -32_602, "format is not given as text"),
        (
            json!({"format": "wav", "loops": 0}),
            -32_000,
            "loops is 0, not between 1 and 100",
        ),
        (
            json!({"format": "aiff", "sample_rate": 22_050}),
            -32_000,
            "sample_rate is 22050, not one of 32768, 44100, 48000",
        ),
        (
            json!({"format": "wav", "quality": "loud"}),
            -32_000,
            r#"quality is "loud", not one of "classic", "high", "ultra""#,
        ),
        (
            json!({"format": "flac", "artist": "a".repeat(65)}),
            -32_000,
            "artist is \"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\", not a line of at most 64 characters",
        ),
        (
            json!({"format": "flac", "artist": "a\u{85}b"}),
            -32_000,
            "artist is \"a\u{85}b\", not a line of at most 64 characters",
        ),
        (
            json!({"format": "flac", "artist": 7}),
            -32_602,
            "artist is 7, not a line of at most 64 characters",
        ),
        (
            json!({"format": "wav", "artist": "a"}),
            -32_602,
            "wav takes no artist, only channels, fade_seconds, format, loops, per_track, quality, sample_rate",
        ),
        (
            json!({"format": "wav", "per_track": 1}),
            -32_602,
            "per_track is 1, not a boolean",
        ),
        (
            json!({"format": "wav", "loops": 1.5}),
            -32_602,
            "loops is 1.5, not between 1 and 100",
        ),
        (
            json!({"format": "wav", "speed": 1}),
            -32_602,
            "wav takes no speed, only channels, fade_seconds, format, loops, per_track, quality, sample_rate",
        ),
    ] {
        let error = Desk::new()?.ask("export.start", &options)["error"].take();
        assert_eq!(
            (&error["code"], &error["message"]),
            (&json!(code), &json!(message))
        );
    }
    Ok(())
}

#[test]
fn the_status_reads_and_the_steps_wait_for_each_piece() -> Result<(), String> {
    let mut desk = Desk::new()?;
    short_song(&mut desk)?;
    let started = desk.call("export.start", &wav(32_768))?;
    assert_eq!(
        (&started["state"], &started["bytes"]),
        (&json!("running"), &json!(0))
    );
    assert_eq!(
        desk.events().last().map(String::as_str),
        Some("export.changed")
    );
    for _ in 0..3 {
        assert_eq!(status(&mut desk)?, started);
    }
    assert!(desk.session.step_export());
    let waiting = status(&mut desk)?;
    assert_ne!(waiting, started);
    for _ in 0..100 {
        assert!(desk.session.step_export());
    }
    assert_eq!(status(&mut desk)?, waiting);
    let mut file = Vec::new();
    let (mut before, mut largest) = (0.0, 0);
    while desk.session.step_export() {
        while let Some(piece) = desk.session.take_export_piece() {
            let known = file.len();
            put(&mut file, piece);
            largest = largest.max(file.len() - known);
        }
        let progress = status(&mut desk)?["progress"].as_f64().unwrap_or_default();
        assert!(progress >= before && progress <= 1.0);
        before = progress;
    }
    assert!(before > 0.5 && largest <= 4_096 * 4, "{before} {largest}");
    assert_eq!(desk.events(), ["export.changed"]);
    assert!(!desk.session.step_export() && desk.events().is_empty());
    Ok(())
}

#[test]
fn each_state_of_an_export_follows_from_the_one_before() -> Result<(), String> {
    let mut desk = Desk::new()?;
    assert_eq!(status(&mut desk)?, idle());
    assert_eq!(desk.reason("export.start", &wav(48_000)), "empty_song");
    assert_eq!(status(&mut desk)?, idle());
    let track = short_song(&mut desk)?;
    let first = finished(&mut desk, &wav(48_000))?;
    assert_eq!(desk.reason("export.start", &wav(1)), "out_of_range");
    assert_eq!(status(&mut desk)?["state"], "done");
    assert_eq!(desk.call("export.start", &wav(48_000))?["state"], "running");
    assert_eq!(desk.reason("export.start", &wav(48_000)), "busy");
    assert!(desk.session.step_export());
    assert_eq!(desk.call("export.cancel", &json!({}))?, idle());
    assert_eq!(desk.session.take_export_piece(), None);
    assert_eq!(finished(&mut desk, &wav(48_000))?, first);
    assert_eq!(desk.call("export.cancel", &json!({}))?, idle());
    desk.call("track.update", &json!({"track": track, "muted": true}))?;
    let per_track = json!({"format": "wav", "per_track": true});
    assert_eq!(desk.reason("export.start", &per_track), "silent");
    Ok(())
}

#[test]
fn another_song_drops_the_export_of_the_one_before() -> Result<(), String> {
    let console = json!({"title": "", "bank": {"source": "console"}});
    for is_finished in [false, true] {
        for method in ["song.new", "song.open"] {
            let mut desk = Desk::new()?;
            short_song(&mut desk)?;
            let saved = desk.call("song.save", &json!({}))?;
            desk.call("export.start", &wav(32_768))?;
            if is_finished {
                desk.finish_export();
            } else {
                desk.session.step_export();
            }
            let before = status(&mut desk)?;
            assert_eq!(
                desk.reason("song.open", &json!({"file": ""})),
                "invalid_file"
            );
            assert_eq!(status(&mut desk)?, before);
            desk.events();
            let is_new = method == "song.new";
            desk.call(method, if is_new { &console } else { &saved })?;
            let events = desk.events();
            assert!(events.contains(&"export.changed".to_owned()), "{events:?}");
            assert_eq!(status(&mut desk)?, idle());
            assert_eq!(desk.session.take_export_piece(), None, "{method}");
        }
    }
    Ok(())
}

#[test]
fn a_change_leaves_the_export_that_is_under_way() -> Result<(), String> {
    for per_track in [false, true] {
        let mut desk = Desk::new()?;
        let track = short_song(&mut desk)?;
        desk.call("song.rename", &json!({"title": "First"}))?;
        let mut params = wav(32_768);
        params["per_track"] = json!(per_track);
        let before = finished(&mut desk, &params)?;
        desk.call("export.start", &params)?;
        desk.call("song.rename", &json!({"title": "Second"}))?;
        let added = json!({"track": track, "notes": [note(48, 72)]});
        desk.call("note.add", &added)?;
        desk.call("track.update", &json!({"track": track, "steps": 96}))?;
        assert_eq!(desk.finish_export(), before);
        let (name, mime) = if per_track {
            ("First.zip", "application/zip")
        } else {
            ("First.wav", "audio/wav")
        };
        let status = status(&mut desk)?;
        assert_eq!(
            (&status["name"], &status["mime"]),
            (&json!(name), &json!(mime))
        );
    }
    Ok(())
}

#[test]
fn the_quality_is_followed_at_every_rate() -> Result<(), String> {
    let mut desk = Desk::new()?;
    short_song(&mut desk)?;
    for rate in [32_768, 44_100, 48_000] {
        let mut files = Vec::new();
        for quality in ["classic", "high", "ultra"] {
            let mut given = wav(rate);
            given["quality"] = json!(quality);
            let file = finished(&mut desk, &given)?;
            desk.call("transport.set", &json!({"quality": quality}))?;
            assert_eq!(finished(&mut desk, &wav(rate))?, file, "{rate} {quality}");
            files.push(file);
        }
        assert_ne!(files[0], files[1], "{rate}");
        assert_ne!(files[1], files[2], "{rate}");
    }
    Ok(())
}

#[test]
fn an_estimate_is_the_size_of_the_file_or_the_most_that_it_takes() -> Result<(), String> {
    let mut desk = Desk::new()?;
    short_song(&mut desk)?;
    desk.call("track.add", &json!({"name": "音", "program": 1}))?;
    for is_looped in [false, true] {
        let start = is_looped.then_some(0);
        desk.call("song.loop", &json!({"start": start, "steps": 48}))?;
        for format in ["wav", "aiff", "flac"] {
            for per_track in [false, true] {
                let options = json!({"format": format, "channels": 1, "per_track": per_track});
                let told = desk.call("export.estimate", &options)?;
                let file = finished(&mut desk, &options)?.len();
                let most = told["bytes"].as_u64().unwrap_or_default() as usize;
                assert_eq!(told["exact"], is_looped);
                assert_eq!(told["approximate"], format == "flac");
                if format != "flac" {
                    assert_eq!(most == file, is_looped, "{options}: {most} {file}");
                    assert!(most >= file);
                }
                let seconds = told["seconds"].as_f64().unwrap_or_default();
                let expected = if is_looped { 6.0 } else { 10.5 };
                assert!((seconds - expected).abs() < 0.02, "{seconds}");
            }
        }
    }
    Ok(())
}

#[test]
fn a_file_per_track_stays_under_4_gib() -> Result<(), String> {
    let mut desk = Desk::new()?;
    desk.song_with(&json!([]))?;
    let per_track = json!({"format": "wav", "per_track": true});
    let long = json!({"start": null, "steps": 96 * 1_790});
    desk.call("song.loop", &long)?;
    for tracks in 1..=13 {
        if tracks > 1 {
            desk.call("track.add", &json!({"name": "", "program": 0}))?;
        }
        let answer = desk.ask("export.estimate", &per_track);
        if tracks < 13 {
            assert!(answer.get("error").is_none(), "{tracks}: {answer}");
            continue;
        }
        let error = &answer["error"];
        assert_eq!(error["data"]["reason"], "too_large");
        let message = "the file could hold 4492801748 bytes, not less than 4 GiB";
        assert_eq!(error["message"], message);
        assert_eq!(desk.reason("export.start", &per_track), "too_large");
        assert_eq!(status(&mut desk)?, idle());
    }
    Ok(())
}

fn mp3(per_track: bool) -> Value {
    json!({"format": "mp3", "loops": 1, "fade_seconds": 0, "per_track": per_track, "artist": "a"})
}

#[test]
fn the_sound_of_an_mp3_waits_for_its_encoder_one_block_at_a_time() -> Result<(), String> {
    let mut desk = Desk::new()?;
    short_song(&mut desk)?;
    let plain = finished(&mut desk, &wav(48_000))?;
    let expected = finished(&mut desk, &mp3(false))?;
    let (tag, sound) = expected.split_at(expected.len() + 44 - plain.len());
    assert!(tag.starts_with(b"ID3") && tag.ends_with(b"LAST"));
    assert!(sound == &plain[44..]);
    desk.call("export.start", &mp3(false))?;
    let (mut file, mut asked) = (Vec::new(), 0);
    while desk.session.is_exporting() {
        desk.session.step_export();
        while let Some(piece) = desk.session.take_export_piece() {
            put(&mut file, piece);
        }
        let Some(block) = desk.session.take_export_block() else {
            continue;
        };
        assert_eq!(block.is_first, asked == 0);
        let settings = (block.settings.sample_rate, block.settings.channels);
        assert_eq!(
            (settings, block.settings.bitrate.kilobits),
            ((48_000, 2), 320)
        );
        for _ in 0..3 {
            assert!(desk.session.step_export());
            assert_eq!(desk.session.take_export_piece(), None);
            assert_eq!(desk.session.take_export_block(), None);
        }
        desk.session.give_export_part(Some(false_part(&block)));
        let known = status(&mut desk)?;
        desk.session.give_export_part(Some(false_part(&block)));
        assert_eq!(status(&mut desk)?, known);
        asked += 1;
    }
    assert!(asked > 3 && file == expected, "{asked}");
    Ok(())
}

#[test]
fn an_mp3_per_track_is_a_zip_of_the_files_of_its_tracks() -> Result<(), String> {
    let mut desk = Desk::new()?;
    short_song(&mut desk)?;
    let one = finished(&mut desk, &mp3(false))?;
    let zip = finished(&mut desk, &mp3(true))?;
    let name = b"01 Lead.mp3";
    let frames = one.len() - 2 * "Test".len();
    let entry = &zip[30 + name.len()..][..frames + 2 * "Lead".len()];
    assert_eq!(&zip[30..30 + name.len()], name);
    assert_eq!(zip[22..26], (entry.len() as u32).to_le_bytes());
    let at = entry.windows(4).position(|each| each == b"LAST");
    let at = at.ok_or("no last head")?;
    assert!(one.ends_with(&entry[at..]));
    Ok(())
}

#[test]
fn an_encoder_that_fails_ends_its_export_and_no_other() -> Result<(), String> {
    let mut desk = Desk::new()?;
    short_song(&mut desk)?;
    let expected = finished(&mut desk, &mp3(false))?;
    desk.session.give_export_part(None);
    assert_eq!(status(&mut desk)?["state"], "done");
    desk.call("export.start", &mp3(false))?;
    let block = loop {
        assert!(desk.session.step_export());
        drop(desk.session.take_export_piece());
        if let Some(block) = desk.session.take_export_block() {
            break block;
        }
    };
    desk.events();
    desk.session.give_export_part(None);
    let failed = status(&mut desk)?;
    assert_eq!(
        (&failed["state"], &failed["reason"]),
        (&json!("failed"), &json!("no_encoder"))
    );
    assert_eq!(desk.events(), ["export.changed"]);
    desk.session.give_export_part(Some(false_part(&block)));
    assert_eq!(status(&mut desk)?, failed);
    assert_eq!(finished(&mut desk, &mp3(false))?, expected);
    Ok(())
}
