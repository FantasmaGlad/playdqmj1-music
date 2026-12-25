use playdqmj1_music_export::{Block, ExportError, FileExport, Package, Part, Piece, file_name};
use serde_json::{Value, json};

use crate::fault::{Fault, Reason};
use crate::methods::export::{Content, Order};
use crate::session::Session;
use crate::view::ExportView;

const ZIP: (&str, &str) = ("zip", "application/zip");

#[derive(Debug, Default)]
enum State {
    #[default]
    Idle,
    Running(Box<FileExport>),
    Done,
    Failed(&'static str),
}

#[derive(Debug, Default)]
pub struct Export {
    state: State,
    file: ExportView,
    piece: Option<Piece>,
}

impl Export {
    const fn is_idle(&self) -> bool {
        matches!(self.state, State::Idle)
    }

    const fn is_running(&self) -> bool {
        matches!(self.state, State::Running(_))
    }

    fn step(&mut self) {
        let State::Running(export) = &mut self.state else {
            return;
        };
        if self.piece.is_some() {
            return;
        }
        let stepped = export.step();
        self.file.bytes = export.bytes();
        self.file.progress = export.progress();
        let is_done = export.is_done();
        match stepped {
            Ok(piece) => {
                self.piece = piece;
                if is_done {
                    self.state = State::Done;
                }
            }
            Err(err) => self.fail(err),
        }
    }

    fn receive(&mut self, part: Part) {
        if let State::Running(export) = &mut self.state
            && let Some(piece) = export.receive(part)
        {
            self.file.bytes = export.bytes();
            self.piece = Some(piece);
        }
    }

    fn fail(&mut self, err: ExportError) {
        let reason = Fault::from(err).reason.unwrap_or(Reason::Unsupported.id());
        self.state = State::Failed(reason);
    }

    pub fn view(&self) -> ExportView {
        let (state, reason) = match &self.state {
            State::Idle => ("idle", None),
            State::Running(_) => ("running", None),
            State::Done => ("done", None),
            State::Failed(reason) => ("failed", Some(*reason)),
        };
        ExportView {
            state,
            reason,
            ..self.file.clone()
        }
    }
}

impl Session {
    pub(crate) fn start_export(&mut self, order: Order) -> Result<(), Fault> {
        if self.export.is_running() {
            return Err(Fault::new(Reason::Busy, "an export is already running"));
        }
        let (export, is_zip) = match &order.content {
            Content::Sound(sound) => {
                let (song, instruments) = self.song_and_instruments()?;
                let export = FileExport::new(song, instruments, sound, &order.extension)?;
                (export, sound.per_track)
            }
            Content::Console(package) => {
                let file = self.console_file(*package)?;
                (FileExport::whole(file.bytes), *package == Package::Zip)
            }
        };
        let (extension, mime) = if is_zip {
            ZIP
        } else {
            (order.extension.as_str(), order.mime.as_str())
        };
        let file = ExportView {
            name: Some(format!(
                "{}.{extension}",
                file_name(&self.editor.song.title)
            )),
            mime: Some(mime.to_owned()),
            format: Some(order.format),
            options: Some(Value::Object(order.options)),
            ..ExportView::default()
        };
        self.export = Export {
            state: State::Running(Box::new(export)),
            file,
            piece: None,
        };
        self.export_changed();
        Ok(())
    }

    pub fn step_export(&mut self) -> bool {
        if !self.export.is_running() {
            return false;
        }
        self.export.step();
        let is_running = self.export.is_running();
        if !is_running {
            self.export_changed();
        }
        is_running
    }

    pub const fn is_exporting(&self) -> bool {
        self.export.is_running()
    }

    pub const fn take_export_piece(&mut self) -> Option<Piece> {
        self.export.piece.take()
    }

    pub fn take_export_block(&mut self) -> Option<Block> {
        match &mut self.export.state {
            State::Running(export) => export.take_block(),
            _ => None,
        }
    }

    pub fn give_export_part(&mut self, part: Option<Part>) {
        match part {
            Some(part) => self.export.receive(part),
            None if self.export.is_running() => {
                self.export.state = State::Failed(Reason::NoEncoder.id());
                self.export_changed();
            }
            None => {}
        }
    }

    pub(crate) fn cancel_export(&mut self) {
        self.export = Export::default();
        self.export_changed();
    }

    pub(crate) fn drop_export(&mut self) {
        if !self.export.is_idle() {
            self.cancel_export();
        }
    }

    fn export_changed(&mut self) {
        let state = self.export.view().state;
        self.notify("export.changed", &json!({"state": state}));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_export_that_fails_says_why_and_goes_no_further() {
        let mut export = Export::default();
        export.fail(ExportError::Unplayable);
        export.step();
        let view = export.view();
        assert_eq!((view.state, view.reason), ("failed", Some("unsupported")));
        assert!(!export.is_running() && !export.is_idle());
    }
}
