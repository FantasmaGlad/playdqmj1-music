use std::io::{BufRead, Read, Write};

use playdqmj1_music_control::{MAX_REQUEST, answer, read};

use crate::host::{Host, call, forget_events};

const LONGEST_LINE: u64 = MAX_REQUEST as u64 + 1;

fn next_line(input: &mut impl BufRead) -> std::io::Result<Option<Vec<u8>>> {
    let mut line = Vec::new();
    if input
        .by_ref()
        .take(LONGEST_LINE)
        .read_until(b'\n', &mut line)?
        == 0
    {
        return Ok(None);
    }
    if line.last() == Some(&b'\n') {
        line.pop();
    } else if line.len() > MAX_REQUEST {
        input.skip_until(b'\n')?;
    }
    Ok(Some(line))
}

fn respond(host: &mut Host, line: &[u8]) -> Option<String> {
    let request = match read(line) {
        Ok(request) => request,
        Err(refusal) => return Some(refusal),
    };
    let result = call(host, &request.method, request.params);
    forget_events(&mut host.session);
    Some(answer(&request.id?, result))
}

pub fn answer_all(host: &mut Host) -> std::io::Result<()> {
    let mut input = std::io::stdin().lock();
    let mut output = std::io::stdout().lock();
    while let Some(line) = next_line(&mut input)? {
        if line.trim_ascii().is_empty() && line.len() <= MAX_REQUEST {
            continue;
        }
        if let Some(answer) = respond(host, &line) {
            writeln!(output, "{answer}")?;
        }
    }
    Ok(())
}
