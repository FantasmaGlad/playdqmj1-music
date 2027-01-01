use std::ffi::OsString;
use std::fs::{self, File, Metadata, OpenOptions, TryLockError};
use std::io::{ErrorKind, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use playdqmj1_music_control::{Fault, Piece};

const PART: &str = ".playdqmj1-part";

pub fn no_file(path: &Path, err: &std::io::Error) -> Fault {
    Fault::of_the_host("no_file", format!("{}: {err}", path.display()))
}

fn exists(path: &Path, what: &str) -> Fault {
    Fault::of_the_host("exists", format!("{} {what}", path.display()))
}

fn in_use(path: &Path, what: &str) -> Fault {
    Fault::of_the_host("in_use", format!("{}: {what}", path.display()))
}

fn held(part: &Path) -> Fault {
    in_use(part, "another export is writing this file")
}

fn check_place(path: &Path, force: bool) -> Result<Option<Metadata>, Fault> {
    match fs::symlink_metadata(path) {
        Err(err) if err.kind() == ErrorKind::NotFound => Ok(None),
        Err(err) => Err(no_file(path, &err)),
        Ok(found) if !found.is_file() => Err(exists(path, "is there and is not a file")),
        Ok(_) if !force => Err(exists(path, "is already there")),
        Ok(found) => Ok(Some(found)),
    }
}

fn part_of(path: &Path) -> Result<PathBuf, Fault> {
    let refused = |cause: &str| {
        let message = format!("{}: {cause}", path.display());
        Fault::of_the_host("no_file", message)
    };
    let name = path
        .file_name()
        .ok_or_else(|| refused("this names no file"))?;
    let mut part = OsString::from(".");
    part.push(name);
    part.push(PART);
    let part = path.with_file_name(part);
    match fs::symlink_metadata(&part) {
        Err(err) if err.kind() == ErrorKind::InvalidFilename => Err(refused(&format!(
            "the name is too long, the file is first written under {} more bytes: {err}",
            PART.len() + 1
        ))),
        _ => Ok(part),
    }
}

#[cfg(unix)]
fn is_same(opened: &Metadata, found: &Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    (opened.dev(), opened.ino()) == (found.dev(), found.ino())
}

#[cfg(not(unix))]
fn is_same(_: &Metadata, found: &Metadata) -> bool {
    found.is_file()
}

#[cfg(unix)]
pub fn is_one_file(one: &Path, other: &Path) -> bool {
    let found = fs::metadata(one).ok().zip(fs::metadata(other).ok());
    found.is_some_and(|(one, other)| is_same(&one, &other))
}

#[cfg(not(unix))]
pub fn is_one_file(one: &Path, other: &Path) -> bool {
    let found = fs::canonicalize(one).ok().zip(fs::canonicalize(other).ok());
    found.is_some_and(|(one, other)| one == other)
}

fn open_part(part: &Path, is_new: bool) -> std::io::Result<File> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(is_new);
    #[cfg(windows)]
    {
        const READ_AND_DELETE: u32 = 1 | 4;
        std::os::windows::fs::OpenOptionsExt::share_mode(&mut options, READ_AND_DELETE);
    }
    options.open(part)
}

fn remove(part: &Path) {
    if let Err(err) = fs::remove_file(part) {
        eprintln!("playdqmj1-music: {}: {err}", part.display());
    }
}

fn not_locked(part: &Path, is_new: bool, err: TryLockError) -> Fault {
    match err {
        TryLockError::WouldBlock => held(part),
        TryLockError::Error(err) => {
            if is_new {
                remove(part);
            }
            no_file(part, &err)
        }
    }
}

fn lock(file: &File, part: &Path, is_new: bool) -> Result<(), Fault> {
    let locked = file.try_lock();
    locked.map_err(|err| not_locked(part, is_new, err))?;
    let opened = file.metadata().map_err(|err| no_file(part, &err))?;
    match fs::symlink_metadata(part) {
        Ok(found) if is_same(&opened, &found) => Ok(()),
        Err(err) if err.kind() != ErrorKind::NotFound => Err(no_file(part, &err)),
        _ => Err(held(part)),
    }
}

fn remove_interrupted(part: &Path) -> Result<(), Fault> {
    let interrupted = match open_part(part, false) {
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(()),
        opened => opened.map_err(|err| no_file(part, &err))?,
    };
    lock(&interrupted, part, false)?;
    fs::remove_file(part).map_err(|err| no_file(part, &err))
}

#[derive(Debug)]
pub struct Output {
    path: PathBuf,
    force: bool,
    part: PathBuf,
    file: File,
    is_renamed: bool,
}

impl Output {
    pub fn create(path: &Path, force: bool, inputs: &[&Path]) -> Result<Self, Fault> {
        check_place(path, force)?;
        let part = part_of(path)?;
        check_place(&part, true)?;
        let is_written = |input: &&&Path| is_one_file(input, path) || is_one_file(input, &part);
        if let Some(input) = inputs.iter().find(is_written) {
            return Err(in_use(input, "this file is read, it is never replaced"));
        }
        remove_interrupted(&part)?;
        let file = open_part(&part, true).map_err(|err| match err.kind() {
            ErrorKind::AlreadyExists => held(&part),
            _ => no_file(path, &err),
        })?;
        lock(&file, &part, true)?;
        Ok(Self {
            path: path.to_owned(),
            force,
            part,
            file,
            is_renamed: false,
        })
    }

    pub fn put(&mut self, piece: Piece) -> Result<(), Fault> {
        let file = &mut self.file;
        let written = match piece {
            Piece::Append(bytes) => file.write_all(&bytes),
            Piece::Rewrite { at, bytes } => file
                .seek(SeekFrom::Start(at))
                .and_then(|_| file.write_all(&bytes))
                .and_then(|()| file.seek(SeekFrom::End(0)).map(drop)),
        };
        written.map_err(|err| no_file(&self.path, &err))
    }

    pub fn keep(mut self) -> Result<(), Fault> {
        let refused = |err| no_file(&self.path, &err);
        self.file.sync_all().map_err(refused)?;
        if !self.force {
            match fs::hard_link(&self.part, &self.path) {
                Ok(()) => return Ok(()),
                Err(err) if err.kind() == ErrorKind::AlreadyExists => {
                    return Err(exists(&self.path, "is already there"));
                }
                Err(_) => {}
            }
        }
        if let Some(replaced) = check_place(&self.path, self.force)? {
            let same = self.file.set_permissions(replaced.permissions());
            same.map_err(refused)?;
        }
        fs::rename(&self.part, &self.path).map_err(refused)?;
        self.is_renamed = true;
        Ok(())
    }
}

impl Drop for Output {
    fn drop(&mut self) {
        if !self.is_renamed {
            remove(&self.part);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    type Tested = Result<(), Box<dyn std::error::Error>>;

    fn folder(name: &str) -> std::io::Result<PathBuf> {
        let name = format!("playdqmj1-music-{}-{name}", std::process::id());
        let folder = std::env::temp_dir().join(name);
        fs::create_dir(&folder)?;
        Ok(folder)
    }

    fn reason<T>(result: Result<T, Fault>) -> Option<&'static str> {
        result.err().and_then(|fault| fault.reason)
    }

    #[cfg(unix)]
    #[test]
    fn a_file_that_was_finished_while_it_was_opened_is_not_taken() -> Tested {
        let folder = folder("lock")?;
        let (done, part) = (folder.join("done"), folder.join("part"));
        fs::write(&part, b"whole")?;
        let late = open_part(&part, false)?;
        fs::rename(&part, &done)?;
        let absent = reason(lock(&late, &part, false));
        late.unlock()?;
        std::os::unix::fs::symlink(&done, &part)?;
        let link = reason(lock(&late, &part, false));
        assert_eq!((absent, link), (Some("in_use"), Some("in_use")));
        assert_eq!(fs::read(&done)?, b"whole");
        Ok(fs::remove_dir_all(folder)?)
    }

    #[test]
    fn a_new_file_that_cannot_be_locked_is_removed_and_no_other() -> Tested {
        let folder = folder("no-lock")?;
        let part = folder.join("part");
        fs::write(&part, b"")?;
        let unsupported = || TryLockError::Error(ErrorKind::Unsupported.into());
        for (is_new, err, expected, is_left) in [
            (true, TryLockError::WouldBlock, "in_use", true),
            (false, unsupported(), "no_file", true),
            (true, unsupported(), "no_file", false),
        ] {
            let fault = not_locked(&part, is_new, err);
            assert_eq!(fault.reason, Some(expected));
            assert_eq!(part.exists(), is_left, "{expected}");
        }
        Ok(fs::remove_dir_all(folder)?)
    }

    #[test]
    fn a_part_left_linked_to_the_finished_file_is_removed_and_never_emptied() -> Tested {
        let folder = folder("linked")?;
        let done = folder.join("a.wav");
        fs::write(&done, b"whole")?;
        fs::hard_link(&done, part_of(&done)?)?;
        let mut output = Output::create(&done, true, &[])?;
        output.put(Piece::Append(b"half".to_vec()))?;
        assert_eq!(fs::read(&done)?, b"whole");
        drop(output);
        assert_eq!(fs::read(&done)?, b"whole");
        assert_eq!(fs::read_dir(&folder)?.count(), 1);
        Ok(fs::remove_dir_all(folder)?)
    }

    #[test]
    fn a_file_that_cannot_take_its_name_is_told() -> Tested {
        let folder = folder("lost")?;
        for force in [false, true] {
            let output = Output::create(&folder.join("a.wav"), force, &[])?;
            fs::rename(&output.part, folder.join("moved"))?;
            assert_eq!(reason(output.keep()), Some("no_file"), "{force}");
            assert!(!folder.join("a.wav").exists());
        }
        Ok(fs::remove_dir_all(folder)?)
    }
}
