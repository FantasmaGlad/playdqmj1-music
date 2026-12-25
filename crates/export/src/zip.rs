use crate::file::Piece;

const VERSION: u16 = 20;
const UTF_8: u16 = 1 << 11;
const STORED: u16 = 0;
const MIDNIGHT: u16 = 0;
const FIRST_OF_JANUARY_1980: u16 = 1 << 5 | 1;
const LOCAL_LEN: usize = 30;
const CENTRAL_LEN: usize = 46;
const END_LEN: usize = 22;
const POLYNOMIAL: u32 = 0xEDB8_8320;
const ONE_BYTE: u32 = 1 << (31 - 8);

const CRC_TABLE: [u32; 256] = {
    let mut table = [0; 256];
    let mut at = 0;
    while at < table.len() {
        let mut crc = at as u32;
        let mut bit = 0;
        while bit < 8 {
            crc = (crc >> 1) ^ (POLYNOMIAL * (crc & 1));
            bit += 1;
        }
        table[at] = crc;
        at += 1;
    }
    table
};

fn crc_after(crc: u32, bytes: &[u8]) -> u32 {
    let next = |crc: u32, byte: &u8| (crc >> 8) ^ CRC_TABLE[usize::from(crc as u8 ^ byte)];
    !bytes.iter().fold(!crc, next)
}

fn product(mut factor: u32, mut other: u32) -> u32 {
    let mut sum = 0;
    while factor != 0 {
        sum ^= other * (factor >> 31);
        factor <<= 1;
        other = (other >> 1) ^ (POLYNOMIAL * (other & 1));
    }
    sum
}

fn crc_before(crc: u32, mut len: u32, crc_of_the_rest: u32) -> u32 {
    let (mut moved, mut step) = (crc, ONE_BYTE);
    while len != 0 {
        if len & 1 != 0 {
            moved = product(step, moved);
        }
        step = product(step, step);
        len >>= 1;
    }
    moved ^ crc_of_the_rest
}

#[derive(Debug)]
struct Entry {
    name: String,
    crc: u32,
    len: u32,
    at: u32,
}

impl Entry {
    fn common(&self) -> Vec<u8> {
        let words = [VERSION, UTF_8, STORED, MIDNIGHT, FIRST_OF_JANUARY_1980];
        let mut bytes: Vec<u8> = words.into_iter().flat_map(u16::to_le_bytes).collect();
        let lens = [self.crc, self.len, self.len];
        bytes.extend(lens.into_iter().flat_map(u32::to_le_bytes));
        bytes.extend((self.name.len() as u16).to_le_bytes());
        bytes.extend([0, 0]);
        bytes
    }

    fn local(&self) -> Vec<u8> {
        [b"PK\x03\x04", &self.common()[..], self.name.as_bytes()].concat()
    }

    fn central(&self) -> Vec<u8> {
        let place = [&[0; 10][..], &self.at.to_le_bytes()].concat();
        let made_by = VERSION.to_le_bytes();
        let parts: [&[u8]; 5] = [
            b"PK\x01\x02",
            &made_by,
            &self.common(),
            &place,
            self.name.as_bytes(),
        ];
        parts.concat()
    }
}

#[derive(Debug, Default)]
pub struct Zip {
    entries: Vec<Entry>,
}

impl Zip {
    pub fn open(&mut self, name: &str, at: u64) -> Vec<u8> {
        let entry = Entry {
            name: name.to_owned(),
            crc: 0,
            len: 0,
            at: at as u32,
        };
        let header = entry.local();
        self.entries.push(entry);
        header
    }

    pub fn add(&mut self, bytes: &[u8]) {
        if let Some(entry) = self.entries.last_mut() {
            entry.crc = crc_after(entry.crc, bytes);
            entry.len += bytes.len() as u32;
        }
    }

    pub fn close(&mut self, head: &[u8]) -> Option<Piece> {
        let entry = self.entries.last_mut()?;
        entry.crc = crc_before(crc_after(0, head), entry.len, entry.crc);
        entry.len += head.len() as u32;
        Some(Piece::Rewrite {
            at: entry.at.into(),
            bytes: [&entry.local(), head].concat(),
        })
    }

    pub fn directory(&self, at: u64) -> Vec<u8> {
        let mut bytes: Vec<u8> = self.entries.iter().flat_map(Entry::central).collect();
        let len = bytes.len() as u32;
        let count = (self.entries.len() as u16).to_le_bytes();
        let end: [&[u8]; 7] = [
            b"PK\x05\x06",
            &[0; 4],
            &count,
            &count,
            &len.to_le_bytes(),
            &(at as u32).to_le_bytes(),
            &[0; 2],
        ];
        bytes.extend(end.concat());
        bytes
    }

    pub fn of(files: &[(String, &[u8])]) -> Vec<u8> {
        let (mut zip, mut out) = (Self::default(), Vec::new());
        for (name, bytes) in files {
            zip.entries.push(Entry {
                name: name.clone(),
                crc: crc_after(0, bytes),
                len: bytes.len() as u32,
                at: out.len() as u32,
            });
            out.extend(zip.entries.last().map_or_default(Entry::local));
            out.extend(*bytes);
        }
        let directory = zip.directory(out.len() as u64);
        out.extend(directory);
        out
    }

    pub fn len_of<'a>(names: impl Iterator<Item = &'a str>, len: u64) -> u64 {
        let entries = names.map(|name| (LOCAL_LEN + CENTRAL_LEN + 2 * name.len()) as u64 + len);
        entries.sum::<u64>() + END_LEN as u64
    }
}
