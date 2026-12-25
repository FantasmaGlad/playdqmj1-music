use flac_codec::decode::{FlacSampleReader, Metadata, Verified, verify_reader};
use flac_codec::metadata::VorbisComment;
use playdqmj1_music_export::{
    Channels, Container, ExportError, FileExport, SoundFormat, SoundOptions, estimate,
};
use playdqmj1_song::{Instruments, Song};

use crate::files::{self, File, options, written};
use crate::tracks::{entries, song_with};

struct Read {
    file: File,
    tags: Vec<String>,
}

fn read(bytes: &[u8]) -> Result<Read, String> {
    let text = |err: flac_codec::Error| err.to_string();
    assert!(matches!(verify_reader(bytes), Ok(Verified::MD5Match)));
    let mut reader = FlacSampleReader::new(bytes).map_err(text)?;
    let mut sound = Vec::new();
    reader.read_to_end(&mut sound).map_err(text)?;
    let channels = usize::from(reader.channel_count());
    let tags = reader.metadata().get::<VorbisComment>();
    Ok(Read {
        tags: tags.map_or_default(|tags| tags.fields.clone()),
        file: File {
            rate: reader.sample_rate(),
            channels,
            frames: reader.total_samples().unwrap_or_default() as usize,
            sound,
        },
    })
}

fn finished(song: &Song, options: &SoundOptions) -> Result<Vec<u8>, String> {
    let export = FileExport::new(song, &Instruments::console(), options, "flac");
    written(export.map_err(|err| err.to_string())?)
}

fn flac(options: &SoundOptions) -> SoundOptions {
    SoundOptions {
        format: SoundFormat::Flac,
        artist: String::from("Zoé 作者"),
        ..options.clone()
    }
}

#[test]
fn a_flac_file_holds_each_sample_of_the_wav_file() -> Result<(), String> {
    for loops in [false, true] {
        let song = song_with(&["Low", "High"], loops);
        for rate in [32_768, 44_100, 48_000] {
            for channels in [Channels::Mono, Channels::Stereo] {
                let wav = SoundOptions {
                    channels,
                    ..options(rate, 1, 0.5)
                };
                let plain = files::read(&finished(&song, &wav)?)?;
                let read = read(&finished(&song, &flac(&wav))?)?;
                assert!(read.file == plain, "{rate} {channels:?} {loops}");
                assert_eq!(read.tags, ["TITLE=Tracks", "ARTIST=Zoé 作者"]);
                let told = estimate(&song, &flac(&wav), "flac");
                let told = told.map_err(|err| err.to_string())?;
                assert!(told.approximate && told.exact == loops);
            }
        }
    }
    Ok(())
}

#[test]
fn a_name_that_is_not_given_leaves_no_tag() -> Result<(), String> {
    let mut song = song_with(&["a"], true);
    song.title = String::new();
    let mut options = flac(&options(32_768, 1, 0.0));
    options.artist = String::new();
    assert_eq!(read(&finished(&song, &options)?)?.tags, [""; 0]);
    Ok(())
}

#[test]
fn a_flac_file_per_track_has_the_name_of_its_track() -> Result<(), String> {
    for loops in [false, true] {
        let song = song_with(&["Très grave", "高い音", ""], loops);
        let mut options = options(32_768, 1, 0.5);
        options.per_track = true;
        let plain = finished(&song, &options)?;
        let plain = entries(&plain)?;
        let stems = entries(&finished(&song, &flac(&options))?)?;
        assert_eq!((plain.len(), stems.len()), (3, 3));
        let titles = [Some("TITLE=Très grave"), Some("TITLE=高い音"), None];
        for (((name, bytes), (_, wav)), title) in stems.iter().zip(&plain).zip(titles) {
            let read = read(bytes)?;
            assert!(read.file == files::read(wav)?, "{name}");
            let expected = title.into_iter().chain(["ARTIST=Zoé 作者"]);
            assert!(read.tags.iter().eq(expected), "{name}: {:?}", read.tags);
        }
        assert_eq!(stems[2].0, "03.flac");
    }
    Ok(())
}

#[test]
fn a_file_that_could_reach_4_gib_is_refused_whatever_its_usual_size() {
    let song = song_with(&[""; 13], true);
    let told = |format, loops| {
        let options = SoundOptions {
            format,
            per_track: true,
            ..options(48_000, loops, 0.0)
        };
        estimate(&song, &options, "flac")
    };
    let bytes = |format| told(format, 1_700).map_or(0, |told| told.bytes);
    let (wav, flac) = (
        bytes(SoundFormat::Pcm(Container::Wav)),
        bytes(SoundFormat::Flac),
    );
    assert!(flac > 0 && flac * 3 < wav * 2, "{flac} {wav}");
    let refused = told(SoundFormat::Flac, 1_798);
    assert!(matches!(refused, Err(ExportError::TooLarge(bytes)) if bytes >= 4 << 30));
}
