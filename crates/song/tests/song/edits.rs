use playdqmj1_song::song::{Bank, MAX_EVENTS, MAX_STEPS};
use playdqmj1_song::{
    EditError, Editor, Event, Kind, LoopStart, Name, Note, NoteUpdate, Placed, Player, Song, Track,
    TrackUpdate, Value,
};

const fn note(at: u32, key: u8, length: u32) -> Placed {
    Placed {
        at,
        note: Note {
            key,
            velocity: 100,
            length,
        },
    }
}

fn editor() -> Result<(Editor, u32), EditError> {
    let song = Song::new(String::new(), Bank::Console, Player::default());
    let mut editor = Editor::new(song);
    let track = editor.add_track(String::from("Lead"), 3)?;
    Ok((editor, track))
}

fn keys(editor: &Editor) -> Vec<(u32, u8)> {
    let notes = editor.song.tracks[0].notes();
    notes.map(|(event, note)| (event.at, note.key)).collect()
}

#[test]
fn every_change_is_undone_and_done_again() -> Result<(), EditError> {
    let (mut editor, track) = editor()?;
    let mut states = vec![(editor.song.title.clone(), editor.song.tracks.clone())];
    let mut keep = |editor: &Editor| {
        states.push((editor.song.title.clone(), editor.song.tracks.clone()));
    };
    let ids = editor.add_notes(
        track,
        &[note(96, 60, 24), note(0, 62, 24), note(96, 64, 900)],
    )?;
    keep(&editor);
    editor.set(track, 96, Name::Pan, Value::Fixed(20))?;
    keep(&editor);
    editor.set(track, 96, Name::Pan, Value::Drawn { min: 1, max: 90 })?;
    keep(&editor);
    let moved = NoteUpdate {
        id: ids[0],
        at: Some(10),
        ..NoteUpdate::default()
    };
    let raised = NoteUpdate {
        id: ids[1],
        key: Some(70),
        ..NoteUpdate::default()
    };
    editor.update_notes(track, &[moved, raised])?;
    keep(&editor);
    let update = TrackUpdate {
        name: Some(String::from("Bass")),
        program: Some(5),
        muted: Some(true),
        solo: Some(true),
        loop_start: Some(LoopStart::At(10)),
        steps: Some(2_000),
    };
    editor.update_track(track, update)?;
    keep(&editor);
    editor.remove_events(track, &ids[1..], |event| event.note().is_some())?;
    keep(&editor);
    editor.rename(String::from("Other"))?;
    keep(&editor);
    editor.add_track(String::from("Second"), 0)?;
    keep(&editor);
    editor.remove_track(track)?;
    keep(&editor);
    let now = |editor: &Editor| (editor.song.title.clone(), editor.song.tracks.clone());
    for state in states.iter().rev().skip(1) {
        assert!(editor.undo());
        assert_eq!(&now(&editor), state);
    }
    for state in states.iter().skip(1) {
        assert!(editor.redo());
        assert_eq!(&now(&editor), state);
    }
    assert!(!editor.redo());
    assert_eq!(editor.revision(), 2 + 9 * 3);
    Ok(())
}

#[test]
fn notes_asked_in_any_order_are_kept_in_the_order_of_the_song() -> Result<(), EditError> {
    let (mut editor, track) = editor()?;
    let asked = [
        note(96, 60, 9),
        note(0, 62, 9),
        note(96, 64, 9),
        note(48, 65, 9),
    ];
    let ids = editor.add_notes(track, &asked)?;
    assert_eq!(keys(&editor), [(0, 62), (48, 65), (96, 60), (96, 64)]);
    let to = |id, at, key| NoteUpdate {
        id,
        at,
        key,
        ..NoteUpdate::default()
    };
    let crossed = [to(ids[1], Some(96), None), to(ids[0], Some(0), None)];
    editor.update_notes(track, &crossed)?;
    assert_eq!(keys(&editor), [(0, 60), (48, 65), (96, 64), (96, 62)]);
    let raised = [to(ids[1], None, Some(72)), to(ids[2], None, Some(74))];
    editor.update_notes(track, &raised)?;
    assert_eq!(keys(&editor), [(0, 60), (48, 65), (96, 74), (96, 72)]);
    assert!(editor.undo() && editor.undo());
    assert_eq!(keys(&editor), [(0, 62), (48, 65), (96, 60), (96, 64)]);
    Ok(())
}

#[test]
fn what_is_done_again_can_be_undone() -> Result<(), EditError> {
    let (mut editor, track) = editor()?;
    editor.add_notes(track, &[note(0, 60, 10)])?;
    for _ in 0..3 {
        assert!(editor.undo() && editor.redo());
        assert!(editor.can_undo() && !editor.can_redo());
        assert_eq!(keys(&editor), [(0, 60)]);
    }
    Ok(())
}

#[test]
fn the_changes_that_can_be_undone_hold_a_million_events_at_most() -> Result<(), EditError> {
    let (mut editor, track) = editor()?;
    let notes = vec![note(0, 60, 1); 60_000];
    for _ in 0..15 {
        let ids = editor.add_notes(track, &notes)?;
        editor.remove_events(track, &ids, |_| true)?;
    }
    let undone = core::iter::from_fn(|| editor.undo().then_some(())).count();
    assert_eq!(undone, (1 << 20) / 60_001);
    Ok(())
}

#[test]
fn a_change_after_an_undo_drops_what_was_undone() -> Result<(), EditError> {
    let (mut editor, track) = editor()?;
    editor.add_notes(track, &[note(0, 60, 10)])?;
    editor.undo();
    assert!(editor.can_redo());
    editor.add_notes(track, &[note(0, 61, 10)])?;
    assert!(!editor.can_redo());
    assert_eq!(keys(&editor), [(0, 61)]);
    Ok(())
}

#[test]
fn a_thousand_changes_can_be_undone() -> Result<(), EditError> {
    let (mut editor, track) = editor()?;
    for step in 0..1_200 {
        editor.add_notes(track, &[note(step, 60, 1)])?;
    }
    let undone = core::iter::from_fn(|| editor.undo().then_some(())).count();
    assert_eq!(undone, 1_000);
    assert_eq!(keys(&editor).len(), 200);
    Ok(())
}

#[test]
fn a_setting_goes_before_the_notes_of_its_step_and_replaces_itself() -> Result<(), EditError> {
    let (mut editor, track) = editor()?;
    editor.add_notes(track, &[note(48, 60, 10)])?;
    let first = editor.set(track, 48, Name::Volume, Value::Fixed(90))?;
    editor.set(track, 48, Name::Pan, Value::Fixed(10))?;
    let again = editor.set(track, 48, Name::Volume, Value::Fixed(70))?;
    assert_eq!(first, again);
    let events: Vec<Option<(Name, Value)>> = editor.song.tracks[0]
        .events
        .iter()
        .map(Event::setting)
        .collect();
    let expected = [
        Some((Name::Program, Value::Fixed(3))),
        Some((Name::Volume, Value::Fixed(70))),
        Some((Name::Pan, Value::Fixed(10))),
        None,
    ];
    assert_eq!(events, expected);
    Ok(())
}

#[test]
fn a_track_grows_with_its_notes_unless_it_repeats() -> Result<(), EditError> {
    let (mut editor, track) = editor()?;
    assert_eq!(editor.song.steps(), 768);
    editor.add_notes(track, &[note(760, 60, 100)])?;
    assert_eq!(editor.song.steps(), 860);
    editor.undo();
    assert_eq!(editor.song.steps(), 768);
    let repeat = TrackUpdate {
        loop_start: Some(LoopStart::At(0)),
        ..TrackUpdate::default()
    };
    editor.update_track(track, repeat)?;
    editor.add_notes(track, &[note(760, 60, 100)])?;
    assert_eq!(editor.song.steps(), 768);
    let refused = editor.add_notes(track, &[note(768, 60, 1)]);
    assert!(matches!(refused, Err(EditError::OutOfRange(_))));
    let second = editor.add_track(String::new(), 0)?;
    let second = editor.song.track(second);
    assert_eq!(second.and_then(Track::loop_start), Some(0));
    Ok(())
}

#[test]
fn a_track_that_repeats_takes_nothing_after_its_end() -> Result<(), EditError> {
    let (mut editor, track) = editor()?;
    let ids = editor.add_notes(track, &[note(700, 60, 10)])?;
    let to = |at| {
        [NoteUpdate {
            id: ids[0],
            at: Some(at),
            ..NoteUpdate::default()
        }]
    };
    editor.update_notes(track, &to(800))?;
    assert_eq!(editor.song.steps(), 810);
    let shorter = |steps| TrackUpdate {
        steps: Some(steps),
        ..TrackUpdate::default()
    };
    assert!(editor.update_track(track, shorter(799)).is_err());
    editor.update_track(track, shorter(800))?;
    editor.update_notes(track, &to(700))?;
    editor.update_track(track, shorter(750))?;
    editor.repeat(LoopStart::At(0), None)?;
    for at in [750, 751] {
        assert!(editor.set(track, at, Name::Pan, Value::Fixed(1)).is_err());
        assert!(editor.add_notes(track, &[note(at, 60, 1)]).is_err());
        assert!(editor.update_notes(track, &to(at)).is_err());
    }
    editor.set(track, 749, Name::Pan, Value::Fixed(1))?;
    editor.update_notes(track, &to(749))?;
    assert_eq!(editor.song.steps(), 750);
    Ok(())
}

#[test]
fn a_change_out_of_bounds_is_refused_and_changes_nothing() -> Result<(), EditError> {
    let (mut editor, track) = editor()?;
    let ids = editor.add_notes(track, &[note(700, 60, 10)])?;
    let before = editor.clone();
    let out = |result: Result<(), EditError>| matches!(result, Err(EditError::OutOfRange(_)));
    let shorter = |steps, loop_start| TrackUpdate {
        steps,
        loop_start,
        ..TrackUpdate::default()
    };
    assert!(out(editor.update_track(track, shorter(Some(699), None))));
    assert!(out(
        editor.update_track(track, shorter(Some(MAX_STEPS + 1), None))
    ));
    assert!(out(
        editor.update_track(track, shorter(None, Some(LoopStart::At(768))))
    ));
    assert!(out(editor.rename("x".repeat(65))));
    assert!(out(editor.rename(String::from("a\nb"))));
    assert!(out(editor
        .set(track, 0, Name::Attack, Value::Fixed(200))
        .map(drop)));
    assert!(out(editor
        .set(track, 0, Name::Tempo, Value::Drawn { min: 1, max: 2 })
        .map(drop)));
    assert!(out(editor
        .set(track, MAX_STEPS, Name::Pan, Value::Fixed(2))
        .map(drop)));
    assert!(out(editor
        .add_notes(track, &[note(MAX_STEPS - 1, 1, 2)])
        .map(drop)));
    assert!(out(editor.add_notes(track, &[note(0, 128, 2)]).map(drop)));
    assert!(out(editor
        .add_notes(track, &vec![note(0, 1, 2); MAX_EVENTS])
        .map(drop)));
    assert_eq!(
        editor.add_notes(track + 90, &[]),
        Err(EditError::UnknownTrack(track + 90))
    );
    let twice = [ids[0], ids[0]];
    assert_eq!(
        editor.remove_events(track, &twice, |_| true),
        Err(EditError::UnknownEvent(ids[0]))
    );
    assert_eq!(
        editor.remove_events(track, &ids, |event| event.setting().is_some()),
        Err(EditError::UnknownEvent(ids[0]))
    );
    assert_eq!(editor.song.tracks, before.song.tracks);
    assert_eq!(editor.revision(), before.revision());
    Ok(())
}

fn kinds(editor: &Editor) -> Vec<(u32, Kind)> {
    let events = editor.song.tracks[0].events.iter();
    events.map(|event| (event.at, event.kind)).collect()
}

#[test]
fn one_change_or_two_leave_the_same_song() -> Result<(), EditError> {
    let (editor, track) = editor()?;
    let program = editor.song.tracks[0].events[0].id;
    let with = |program, loop_start| TrackUpdate {
        program,
        loop_start,
        ..TrackUpdate::default()
    };
    for start in [0, 10] {
        let start = Some(LoopStart::At(start));
        let mut without = editor.clone();
        without.remove_events(track, &[program], |_| true)?;
        for before in [&editor, &without] {
            let [mut once, mut twice, mut reversed] =
                [before.clone(), before.clone(), before.clone()];
            once.update_track(track, with(Some(5), start))?;
            twice.update_track(track, with(Some(5), None))?;
            twice.update_track(track, with(None, start))?;
            reversed.update_track(track, with(None, start))?;
            reversed.update_track(track, with(Some(5), None))?;
            assert_eq!(kinds(&once), kinds(&twice));
            assert_eq!(kinds(&once), kinds(&reversed));
            assert_eq!(once.song.tracks[0].program(), 5);
            let added = once.add_track(String::new(), 5)?;
            let added = once.song.track(added).map(|track| track.events.iter());
            let added = added
                .into_iter()
                .flatten()
                .map(|event| (event.at, event.kind));
            assert_eq!(added.collect::<Vec<_>>(), kinds(&once));
        }
    }
    Ok(())
}

#[test]
fn a_full_song_takes_every_change_that_adds_nothing() -> Result<(), EditError> {
    let (mut editor, track) = editor()?;
    editor.repeat(LoopStart::At(1), None)?;
    let notes: Vec<Placed> = (2..MAX_EVENTS as u32)
        .map(|at| note(at % 700, 60, 1))
        .collect();
    let ids = editor.add_notes(track, &notes)?;
    assert_eq!(editor.song.events(), MAX_EVENTS);
    let full = |result: Result<(), EditError>| {
        assert_eq!(
            result,
            Err(EditError::OutOfRange("a song has at most 65536 events"))
        );
    };
    full(editor.add_track(String::new(), 0).map(drop));
    full(editor.set(track, 3, Name::Pan, Value::Fixed(1)).map(drop));
    full(editor.add_notes(track, &[note(3, 1, 1)]).map(drop));
    editor.repeat(LoopStart::At(2), None)?;
    editor.update_track(
        track,
        TrackUpdate {
            loop_start: Some(LoopStart::At(3)),
            program: Some(9),
            ..TrackUpdate::default()
        },
    )?;
    editor.set(track, 0, Name::Program, Value::Fixed(8))?;
    let program = editor.song.tracks[0].program_event().map(|event| event.id);
    editor.remove_events(track, &[program.unwrap_or_default()], |_| true)?;
    editor.repeat(LoopStart::Never, None)?;
    editor.add_notes(track, &[note(1, 1, 1)])?;
    assert_eq!(editor.song.events(), MAX_EVENTS - 1);
    let both = TrackUpdate {
        program: Some(1),
        loop_start: Some(LoopStart::At(0)),
        ..TrackUpdate::default()
    };
    full(editor.update_track(track, both));
    editor.repeat(LoopStart::At(0), None)?;
    editor.repeat(LoopStart::Never, None)?;
    editor.remove_events(track, &ids[..1], |_| true)?;
    editor.repeat(LoopStart::At(0), None)?;
    full(editor.add_track(String::new(), 0).map(drop));
    editor.repeat(LoopStart::Never, None)?;
    editor.add_track(String::new(), 0)?;
    full(editor.repeat(LoopStart::At(0), None));
    assert_eq!(editor.song.events(), MAX_EVENTS - 1);
    Ok(())
}

#[test]
fn every_track_repeats_in_one_change() -> Result<(), EditError> {
    let (mut editor, first) = editor()?;
    let second = editor.add_track(String::new(), 1)?;
    editor.add_notes(second, &[note(900, 60, 100)])?;
    let before = editor.song.tracks.clone();
    let shape = |editor: &Editor| {
        let tracks = editor.song.tracks.iter();
        let shape = tracks.map(|track| (track.loop_start(), track.head.steps));
        shape.collect::<Vec<_>>()
    };
    editor.repeat(LoopStart::At(48), None)?;
    assert_eq!(shape(&editor), [(Some(48), 1_000); 2]);
    assert!(editor.undo());
    assert_eq!(editor.song.tracks, before);
    editor.repeat(LoopStart::At(48), Some(960))?;
    assert_eq!(shape(&editor), [(Some(48), 960); 2]);
    let refused = editor.repeat(LoopStart::At(0), Some(800));
    assert!(matches!(refused, Err(EditError::OutOfRange(_))));
    assert_eq!(shape(&editor), [(Some(48), 960); 2]);
    editor.repeat(LoopStart::Never, None)?;
    assert_eq!(shape(&editor), [(None, 960); 2]);
    assert!(editor.song.track(first).is_some());
    Ok(())
}
