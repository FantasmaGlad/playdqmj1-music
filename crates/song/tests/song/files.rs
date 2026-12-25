use playdqmj1_core::nds::Region;
use playdqmj1_song::file::{FileError, MAX_FILE, load, save};
use playdqmj1_song::song::Bank;
use playdqmj1_song::{Editor, Event, Song};

use crate::opened;

const PIECE: &[u8] = &[
    0xC7, 0, 0x81, 2, 0xE1, 150, 0, 60, 127, 30, 0xA0, 0xC4, 0xCE, 0xFF, 50, 0, 0x80, 48, 0xC4, 0,
    0x94, 7, 0, 0,
];

fn without_ids(song: &Song) -> Song {
    let mut song = song.clone();
    for track in &mut song.tracks {
        for event in &mut track.events {
            *event = Event { id: 0, ..*event };
        }
    }
    song
}

fn saved() -> Result<(Song, String), String> {
    let mut song = opened(PIECE).map_err(|err| err.to_string())?;
    song.bank = Bank::Rom {
        region: Region::Eur,
        id: 7,
        sequence: Some(52),
    };
    let file = save(&song).map_err(|err| err.to_string())?;
    Ok((song, file))
}

#[test]
fn a_saved_song_opens_as_it_was() -> Result<(), String> {
    let (song, file) = saved()?;
    let again = load(&file).map_err(|err| err.to_string())?;
    assert_eq!(without_ids(&again).tracks, without_ids(&song).tracks);
    assert_eq!((&again.title, again.bank), (&song.title, song.bank));
    assert_eq!(again.player, song.player);
    assert_eq!(save(&again).map_err(|err| err.to_string())?, file);
    let mut ids: Vec<u32> = again.tracks.iter().map(|track| track.id).collect();
    let events = again.tracks.iter().flat_map(|track| &track.events);
    ids.extend(events.map(|event| event.id));
    let count = ids.len();
    ids.sort_unstable();
    ids.dedup();
    assert_eq!(ids.len(), count);
    Ok(())
}

fn file_of(volume: u32, tracks: &[String]) -> String {
    let tracks = tracks.join(",");
    format!(
        r#"{{"format":"playdqmj1-song","version":2,"title":"","bank":{{"source":"console"}},
        "player":{{"volume":{volume},"voice_priority":64,"voices":1}},"tracks":[{tracks}]}}"#
    )
}

fn track_of(id: usize, events: &str) -> String {
    format!(r#"{{"id":{id},"name":"","muted":false,"solo":false,"steps":9,"events":[{events}]}}"#)
}

#[test]
fn a_file_is_bounded_as_a_song_is() {
    let refused = |volume, tracks: &[String]| load(&file_of(volume, tracks)).err();
    let invalid = |what| Some(FileError::Invalid(what));
    let tracks: Vec<String> = (1..=17).map(|id| track_of(id, "")).collect();
    assert_eq!(refused(127, &tracks[..16]), None);
    assert_eq!(refused(127, &tracks), invalid("more than 16 tracks"));
    assert_eq!(refused(128, &tracks[..1]), invalid("a player out of range"));
    let twin = [tracks[0].clone(), tracks[0].clone()];
    assert_eq!(
        refused(127, &twin),
        invalid("two tracks with the same identifier")
    );
    for (id, expected) in [
        (0, invalid("a track identifier out of range")),
        (1 << 31, invalid("a track identifier out of range")),
        (
            u32::MAX as usize,
            invalid("a track identifier out of range"),
        ),
        ((1 << 31) - 1, None),
    ] {
        assert_eq!(refused(127, &[track_of(id, "")]), expected, "{id}");
    }
    let repeat = r#"{"at":1,"repeats":true}"#;
    let once = [track_of(1, repeat)];
    assert_eq!(refused(127, &once), None);
    let twice = [track_of(1, &format!("{repeat},{repeat}"))];
    assert_eq!(refused(127, &twice), invalid("a track with two loops"));
    let full = vec![r#"{"at":1,"name":"pan","value":3}"#; 65_537];
    let most = [track_of(1, &full[1..].join(","))];
    assert_eq!(refused(127, &most), None);
    let more = [track_of(1, &full.join(","))];
    assert_eq!(refused(127, &more), invalid("more than 65536 events"));
}

#[test]
fn a_song_opened_with_the_largest_identifiers_can_grow_and_open_again() -> Result<(), String> {
    const LARGEST: usize = (1 << 31) - 1;
    for ids in [[LARGEST, 3], [2, LARGEST - 1], [5, 9]] {
        let file = file_of(
            127,
            &ids.map(|id| track_of(id, r#"{"at":1,"repeats":true}"#)),
        );
        let song = load(&file).map_err(|err| err.to_string())?;
        let opened: Vec<u32> = song.tracks.iter().map(|track| track.id).collect();
        let mut editor = Editor::new(song);
        let added = editor.add_track(String::new(), 0);
        let added = added.map_err(|err| err.to_string())?;
        let of_tracks = editor.song.tracks.iter().map(|track| track.id);
        let of_events = editor.song.tracks.iter().flat_map(|track| &track.events);
        let mut every: Vec<u32> = of_tracks.chain(of_events.map(|event| event.id)).collect();
        let count = every.len();
        every.sort_unstable();
        every.dedup();
        assert_eq!(every.len(), count);
        let saved = save(&editor.song).map_err(|err| err.to_string())?;
        let again = load(&saved).map_err(|err| format!("{ids:?}: {err}"))?;
        assert!(again.track(added).is_some());
        assert!(editor.undo() && editor.song.track(added).is_none());
        let expected = if ids == [5, 9] { [5, 9] } else { [1, 2] };
        assert_eq!(opened, expected);
    }
    Ok(())
}

#[test]
fn a_file_that_is_not_a_song_is_refused() -> Result<(), String> {
    let (_, file) = saved()?;
    let changed = |from: &str, to: &str| {
        assert!(file.contains(from), "{from}");
        load(&file.replacen(from, to, 1)).err()
    };
    let invalid = |what| Some(FileError::Invalid(what));
    assert_eq!(
        changed("playdqmj1-song", "other"),
        Some(FileError::OtherFormat)
    );
    for version in [1, 3] {
        let other = format!("\"version\":{version}");
        let refused = Some(FileError::OtherVersion(version));
        assert_eq!(changed("\"version\":2", &other), refused);
    }
    let without = changed(",\"sequence\":52", "").map(|err| err.to_string());
    let missing = |why: String| why.contains("missing field `sequence`");
    assert!(without.is_some_and(missing));
    for (sequence, refused) in [("null", false), ("65536", true), ("-1", true)] {
        let to = format!("\"sequence\":{sequence}");
        let found = changed("\"sequence\":52", &to);
        assert_eq!(found.is_some(), refused, "{found:?}");
    }
    assert_eq!(
        changed("EUR", "XYZ"),
        invalid("a region that does not exist")
    );
    assert_eq!(
        changed("\"key\":60", "\"key\":128"),
        invalid("a note out of range")
    );
    assert_eq!(
        changed("tempo", "tempi"),
        invalid("a setting that does not exist")
    );
    assert_eq!(
        changed("\"at\":48", "\"at\":49"),
        invalid("events out of order")
    );
    assert_eq!(
        changed("\"voices\":65535", "\"voices\":0"),
        invalid("no voice")
    );
    assert_eq!(
        changed("\"repeats\":true", "\"repeats\":false"),
        invalid("a loop that does not repeat")
    );
    assert_eq!(
        changed("\"steps\":48", "\"steps\":2000000"),
        invalid("a track that is too long or never moves")
    );
    assert!(matches!(
        changed("\"muted\"", "\"unknown\""),
        Some(FileError::Unreadable(_))
    ));
    assert_eq!(
        changed("\"value\":150", "\"value\":1000"),
        invalid("a setting out of its range")
    );
    let named = "or with a control character";
    for (from, what) in [
        ("\"title\":\"Test", "a title longer than 64 characters, "),
        ("Track 1", "a track name longer than 64 characters, "),
    ] {
        for wrong in ["a\\nb".to_owned(), "x".repeat(65)] {
            let to = from.replace("Test", &wrong).replace("Track 1", &wrong);
            let refused = changed(from, &to).map(|err| err.to_string());
            assert_eq!(refused, Some(format!("the song has {what}{named}")));
        }
    }
    for len in 0..file.len() {
        assert!(load(&file[..len]).is_err());
    }
    assert_eq!(load(&" ".repeat(MAX_FILE + 1)), Err(FileError::TooLarge));
    Ok(())
}
