//! Claude Code's Program Status Protocol (OSC 7501). Claude Code asks `ESC ] 7501 ; ?` at start
//! and then reports its state (`state=working:app=claude-code`, ...), but only to a terminal that
//! answers.

const PREFIX: &[u8] = b"\x1b]7501;";
const MAX_DATA: usize = 4096;

/// The answer to the query.
pub(crate) const REPLY: &[u8] = b"\x1b]7501;?\x07";

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Found {
    Query,
    Report(String),
}

/// Finds the protocol's sequences in a byte stream that comes in chunks. A sequence ends with BEL
/// or `ESC \`; one that is cut off or longer than 4,096 bytes is dropped.
#[derive(Default)]
pub(crate) struct Scan {
    matched: usize,
    data: Option<Vec<u8>>,
    escape: bool,
}

impl Scan {
    pub(crate) fn feed(&mut self, bytes: &[u8], found: &mut Vec<Found>) {
        for &byte in bytes {
            if self.data.is_some() {
                if !self.escape {
                    match byte {
                        0x07 => self.finish(found),
                        0x1b => self.escape = true,
                        0x18 | 0x1a => self.data = None,
                        _ => match self.data.as_mut() {
                            Some(data) if data.len() < MAX_DATA => data.push(byte),
                            _ => self.data = None,
                        },
                    }
                    continue;
                }
                self.escape = false;
                if byte == b'\\' {
                    self.finish(found);
                    continue;
                }
                // The ESC started something else, which may be the next sequence.
                self.data = None;
                self.matched = 1;
            }
            self.matched = if byte == PREFIX[self.matched] {
                self.matched + 1
            } else {
                usize::from(byte == PREFIX[0])
            };
            if self.matched == PREFIX.len() {
                self.matched = 0;
                self.data = Some(Vec::new());
            }
        }
    }

    fn finish(&mut self, found: &mut Vec<Found>) {
        let data = self.data.take().unwrap_or_default();
        found.push(if data == b"?" {
            Found::Query
        } else {
            Found::Report(String::from_utf8_lossy(&data).into_owned())
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scan(parts: &[&[u8]]) -> Vec<Found> {
        let mut scan = Scan::default();
        let mut found = Vec::new();
        for part in parts {
            scan.feed(part, &mut found);
        }
        found
    }

    fn report(text: &str) -> Found {
        Found::Report(text.to_string())
    }

    #[test]
    fn finds_the_query_with_either_ending() {
        assert_eq!(scan(&[b"x\x1b]7501;?\x07y"]), [Found::Query]);
        assert_eq!(scan(&[b"\x1b]7501;?\x1b\\"]), [Found::Query]);
    }

    #[test]
    fn finds_reports_split_at_every_point() {
        let stream = b"ab\x1b]7501;state=idle:app=claude-code\x07cd\x1b]7501;?\x1b\\";
        for at in 0..=stream.len() {
            assert_eq!(
                scan(&[&stream[..at], &stream[at..]]),
                [report("state=idle:app=claude-code"), Found::Query],
                "split at {at}"
            );
        }
    }

    #[test]
    fn ignores_near_misses_and_drops_broken_sequences() {
        assert_eq!(scan(&[b"\x1b]7502;?\x07\x1b]750;?\x07"]), []);
        assert_eq!(scan(&[b"\x1b\x1b]7501;?\x07"]), [Found::Query]);
        assert_eq!(
            scan(&[b"\x1b]7501;cut\x1b]7501;state=done\x07"]),
            [report("state=done")]
        );
        assert_eq!(
            scan(&[b"\x1b]7501;cancelled\x18\x1b]7501;?\x07"]),
            [Found::Query]
        );
        let long = [b"\x1b]7501;".as_slice(), &[b'a'; 5000], b"\x07"].concat();
        assert_eq!(scan(&[&long]), []);
    }
}
