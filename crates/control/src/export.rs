use playdqmj1_music_export::WavExport;

use crate::fault::{Fault, Reason};
use crate::view::ExportView;

const FRAMES_PER_TURN: usize = 4_096;

#[derive(Debug, Default)]
enum State {
    #[default]
    Idle,
    Running(Box<WavExport>),
    Done {
        bytes: usize,
    },
    Failed(&'static str),
}

#[derive(Debug, Default)]
pub struct Export {
    state: State,
    file: Option<Vec<u8>>,
    refusal: Option<String>,
}

impl Export {
    pub fn check_free(&self) -> Result<(), Fault> {
        if matches!(self.state, State::Running(_)) {
            return Err(Fault::new(Reason::Busy, "an export is already running"));
        }
        Ok(())
    }

    pub const fn is_idle(&self) -> bool {
        matches!(self.state, State::Idle)
    }

    pub fn start_wav(&mut self, export: WavExport) {
        self.state = State::Running(Box::new(export));
        self.file = None;
    }

    pub fn keep_refusal(&mut self, started: Result<(), Fault>) -> Result<(), Fault> {
        let refused = started.as_ref().err();
        self.refusal = refused.map(|fault| fault.message.clone());
        started
    }

    pub fn refusal(&self) -> Option<&str> {
        self.refusal.as_deref()
    }

    pub fn advance(&mut self) -> bool {
        let State::Running(export) = &mut self.state else {
            return false;
        };
        export.advance(FRAMES_PER_TURN);
        if !export.is_done() {
            return false;
        }
        if let State::Running(export) = core::mem::take(&mut self.state) {
            self.file = export.into_bytes();
        }
        self.state = match &self.file {
            Some(bytes) => State::Done { bytes: bytes.len() },
            None => State::Failed(Reason::Unsupported.id()),
        };
        true
    }

    pub const fn take(&mut self) -> Option<Vec<u8>> {
        self.file.take()
    }

    pub fn view(&self) -> ExportView {
        let (state, progress, bytes, reason) = match &self.state {
            State::Idle => ("idle", 0.0, 0, None),
            State::Running(export) => ("running", export.progress(), export.byte_len(), None),
            State::Done { bytes } => ("done", 1.0, *bytes, None),
            State::Failed(reason) => ("failed", 0.0, 0, Some(*reason)),
        };
        ExportView {
            state,
            progress,
            bytes,
            reason,
        }
    }
}
