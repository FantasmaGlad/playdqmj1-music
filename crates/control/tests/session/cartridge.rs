const HEADER_LEN: usize = 0x200;
const SDAT_HEADER_LEN: usize = 0x40;
const LISTS_LEN: usize = 40;
const PLAYERS: u8 = 6;
const NO_ARCHIVE: [u8; 2] = [0xFF; 2];
const SAMPLES: [i16; 8] = [0, 9_000, 0, -9_000, 0, 9_000, 0, -9_000];

pub struct Sequence<'a> {
    pub player: u8,
    pub bytecode: &'a [u8],
}

fn word(value: usize) -> [u8; 4] {
    (value as u32).to_le_bytes()
}

fn nitro(magic: [u8; 4], block: &[u8]) -> Vec<u8> {
    let mut file = magic.to_vec();
    file.extend([0xFF, 0xFE, 0, 1]);
    file.extend(word(24 + block.len()));
    file.extend([16, 0, 1, 0]);
    file.extend(b"DATA");
    file.extend(word(8 + block.len()));
    file.extend(block);
    file
}

fn sequence(bytecode: &[u8]) -> Vec<u8> {
    nitro(*b"SSEQ", &[&word(28), bytecode].concat())
}

fn table(records: &[Vec<u8>], entry: impl Fn(usize, usize) -> usize) -> Vec<u8> {
    let mut block = vec![0; 32];
    block.extend(word(records.len()));
    let mut at = 60 + records.len() * 4;
    for (index, record) in records.iter().enumerate() {
        block.extend(word(entry(index, at)));
        at += record.len();
    }
    block.extend(records.concat());
    block
}

fn bank() -> Vec<u8> {
    let square = vec![2, 0, 0, 0, 60, 127, 127, 127, 127, 64];
    let wave = vec![0, 0, 0, 0, 60, 127, 127, 127, 110, 64];
    let entry = |index, at| (2 - index) | at << 8;
    nitro(*b"SBNK", &table(&[square, wave], entry))
}

fn waves() -> Vec<u8> {
    let mut wave = vec![1, 1, 0, 0x7D, 0x0B, 2, 0, 0, 4, 0, 0, 0];
    wave.extend(SAMPLES.iter().flat_map(|sample| sample.to_le_bytes()));
    nitro(*b"SWAR", &table(&[wave], |_, at| at))
}

fn list(info: &mut Vec<u8>, pointer: usize, records: &[Vec<u8>]) {
    let start = info.len();
    info[pointer..pointer + 4].copy_from_slice(&word(start));
    info.extend(word(records.len()));
    let mut at = start + 4 + records.len() * 4;
    for record in records {
        info.extend(word(at));
        at += record.len();
    }
    info.extend(records.concat());
}

fn info(sequences: &[Sequence<'_>]) -> Vec<u8> {
    let mut info = vec![0; LISTS_LEN];
    info[..4].copy_from_slice(b"INFO");
    let of = |(file, sequence): (u8, &Sequence<'_>)| {
        vec![file, 0, 0, 0, 0, 0, 127, 64, 0, sequence.player, 0, 0]
    };
    let records: Vec<Vec<u8>> = (0..).zip(sequences).map(of).collect();
    list(&mut info, 8, &records);
    let (bank, archive) = (sequences.len() as u8, sequences.len() as u8 + 1);
    let mut record = vec![bank, 0, 0, 0, 0, 0];
    record.extend([NO_ARCHIVE; 3].concat());
    list(&mut info, 16, &[record]);
    list(&mut info, 20, &[vec![archive, 0, 0, 0]]);
    let voices = |player: u8| if player < 2 { [0xFF, 0x0F] } else { [0, 0xF0] };
    let player = |player| [&[1, 0][..], &voices(player), &[0; 4]].concat();
    let players: Vec<Vec<u8>> = (0..PLAYERS).map(player).collect();
    list(&mut info, 24, &players);
    let len = info.len();
    info[4..8].copy_from_slice(&word(len));
    info
}

pub fn archive(sequences: &[Sequence<'_>]) -> Vec<u8> {
    let mut files: Vec<Vec<u8>> = sequences.iter().map(|its| sequence(its.bytecode)).collect();
    files.extend([bank(), waves()]);
    let info = info(sequences);
    let mut fat = [
        &b"FAT "[..],
        &word(12 + files.len() * 16),
        &word(files.len()),
    ]
    .concat();
    let mut at = SDAT_HEADER_LEN + info.len() + 12 + files.len() * 16;
    for file in &files {
        fat.extend([word(at), word(file.len()), [0; 4], [0; 4]].concat());
        at += file.len();
    }
    let fat_at = SDAT_HEADER_LEN + info.len();
    let mut archive = b"SDAT\xFF\xFE\x00\x01".to_vec();
    archive.extend([word(at), [0x40, 0, 3, 0], [0; 4], [0; 4]].concat());
    archive.extend([word(SDAT_HEADER_LEN), word(info.len())].concat());
    archive.extend([word(fat_at), word(fat.len())].concat());
    archive.resize(SDAT_HEADER_LEN, 0);
    archive.extend([info, fat, files.concat()].concat());
    archive
}

fn crc_of(bytes: &[u8]) -> u16 {
    bytes.iter().fold(0xFFFF, |crc, &byte| {
        (0..8).fold(crc ^ u16::from(byte), |crc, _| {
            crc >> 1 ^ if crc & 1 == 1 { 0xA001 } else { 0 }
        })
    })
}

pub fn sign(rom: &mut [u8]) {
    if rom.len() >= HEADER_LEN {
        for (range, at) in [(0xC0..0x15C, 0x15C), (0..0x15E, 0x15E)] {
            let crc = crc_of(&rom[range]);
            rom[at..at + 2].copy_from_slice(&crc.to_le_bytes());
        }
    }
}

pub fn cartridge(region: u8, archive: &[u8]) -> Vec<u8> {
    let name = b"sound_data.sdat";
    let mut names = [&word(8)[..], &[0, 0, 1, 0, name.len() as u8], name].concat();
    names.resize(28, 0);
    let (names_at, files_at) = (HEADER_LEN, HEADER_LEN + names.len());
    let archive_at = files_at + 8;
    let mut rom = vec![0; HEADER_LEN];
    rom[0x0C..0x12].copy_from_slice(&[b'A', b'J', b'R', region, b'G', b'D']);
    for (at, value) in [
        (0x40, names_at),
        (0x44, names.len()),
        (0x48, files_at),
        (0x4C, 8),
    ] {
        rom[at..at + 4].copy_from_slice(&word(value));
    }
    rom.extend(names);
    rom.extend([word(archive_at), word(archive_at + archive.len())].concat());
    rom.extend(archive);
    sign(&mut rom);
    rom
}
