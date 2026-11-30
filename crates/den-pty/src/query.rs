//! Finds the primary device attributes query (`ESC [ c` and `ESC [ 0 c`) in the program's output.

const ESC: u8 = 0x1b;

/// The terminal's answer to the query.
pub(crate) const REPLY: &[u8] = b"\x1b[?61;6;7;21;22;23;24;28;32;42c";

/// Removes the queries from a byte stream. Always holds back a trailing prefix of a query (`ESC`,
/// `ESC [`, `ESC [ 0`), which is the only state between two calls.
#[derive(Default)]
pub(crate) struct Filter {
    held: [u8; 3],
    len: usize,
}

impl Filter {
    /// Appends `input` without the queries to `out` and returns how many queries it removed.
    pub(crate) fn feed(&mut self, input: &[u8], out: &mut Vec<u8>) -> usize {
        let mut queries = 0;
        let mut rest = input;
        while let Some((&byte, tail)) = rest.split_first() {
            if self.len == 0 {
                let plain = rest.iter().position(|&b| b == ESC).unwrap_or(rest.len());
                if plain > 0 {
                    out.extend_from_slice(&rest[..plain]);
                    rest = &rest[plain..];
                    continue;
                }
                self.held[0] = ESC;
                self.len = 1;
            } else if self.accepts(byte) {
                if byte == b'c' {
                    self.len = 0;
                    queries += 1;
                } else {
                    self.held[self.len] = byte;
                    self.len += 1;
                }
            } else {
                self.finish(out);
                continue;
            }
            rest = tail;
        }
        queries
    }

    /// Appends the held bytes to `out`: they were not a query.
    pub(crate) fn finish(&mut self, out: &mut Vec<u8>) {
        out.extend_from_slice(&self.held[..self.len]);
        self.len = 0;
    }

    fn accepts(&self, byte: u8) -> bool {
        match self.len {
            1 => byte == b'[',
            2 => byte == b'0' || byte == b'c',
            _ => byte == b'c',
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DA: &[u8] = b"\x1b[c";
    const DA0: &[u8] = b"\x1b[0c";

    fn run(parts: &[&[u8]]) -> (Vec<u8>, usize) {
        let mut filter = Filter::default();
        let mut out = Vec::new();
        let mut queries = 0;
        for part in parts {
            queries += filter.feed(part, &mut out);
        }
        filter.finish(&mut out);
        (out, queries)
    }

    #[test]
    fn plain_bytes_pass() {
        assert_eq!(
            run(&[b"hello \x1b[1mworld\x1b[0m"]),
            (b"hello \x1b[1mworld\x1b[0m".to_vec(), 0)
        );
    }

    #[test]
    fn both_forms_are_removed() {
        assert_eq!(run(&[b"a\x1b[cb"]), (b"ab".to_vec(), 1));
        assert_eq!(run(&[b"a\x1b[0cb"]), (b"ab".to_vec(), 1));
    }

    #[test]
    fn back_to_back() {
        assert_eq!(run(&[b"\x1b[c\x1b[0c\x1b[c"]), (Vec::new(), 3));
        assert_eq!(run(&[b"x\x1b[c\x1b[0cy"]), (b"xy".to_vec(), 2));
    }

    #[test]
    fn every_split_point() {
        for query in [DA, DA0] {
            let mut input = b"ab".to_vec();
            input.extend_from_slice(query);
            input.extend_from_slice(b"cd");
            for at in 0..=input.len() {
                let (head, tail) = input.split_at(at);
                assert_eq!(run(&[head, tail]), (b"abcd".to_vec(), 1), "split {at}");
            }
        }
    }

    #[test]
    fn split_into_single_bytes() {
        let input = b"1\x1b[c2\x1b[0c3";
        let parts: Vec<&[u8]> = input.chunks(1).collect();
        assert_eq!(run(&parts), (b"123".to_vec(), 2));
    }

    #[test]
    fn no_false_positives() {
        for input in [
            &b"\x1b[1c"[..],
            b"\x1b[10c",
            b"\x1b[00c",
            b"\x1b[?c",
            b"\x1b[>c",
            b"\x1b[0;1c",
            b"\x1b[0",
            b"\x1b[",
            b"\x1bc",
            b"\x1b]0c",
            b"\x1b[ c",
            b"[c",
            b"0c",
            b"c",
        ] {
            assert_eq!(run(&[input]), (input.to_vec(), 0), "{input:?}");
        }
    }

    #[test]
    fn escape_inside_a_prefix_starts_over() {
        assert_eq!(run(&[b"\x1b\x1b[c"]), (b"\x1b".to_vec(), 1));
        assert_eq!(run(&[b"\x1b[\x1b[c"]), (b"\x1b[".to_vec(), 1));
        assert_eq!(run(&[b"\x1b[0\x1b[0c"]), (b"\x1b[0".to_vec(), 1));
        assert_eq!(run(&[b"\x1b[1c\x1b[c"]), (b"\x1b[1c".to_vec(), 1));
    }

    #[test]
    fn a_held_prefix_is_given_back_at_the_end() {
        for tail in [&b"\x1b"[..], b"\x1b[", b"\x1b[0"] {
            let mut input = b"ab".to_vec();
            input.extend_from_slice(tail);
            let mut filter = Filter::default();
            let mut out = Vec::new();
            assert_eq!(filter.feed(&input, &mut out), 0);
            assert_eq!(out, b"ab", "the prefix is held back");
            filter.finish(&mut out);
            assert_eq!(out, input);
        }
    }

    #[test]
    fn only_the_two_sequences_are_removed() {
        for byte in 0..=u8::MAX {
            for prefix in [&[ESC, b'['][..], &[ESC, b'[', b'0']] {
                let mut input = prefix.to_vec();
                input.push(byte);
                let removed = byte == b'c';
                let expected = if removed { Vec::new() } else { input.clone() };
                assert_eq!(
                    run(&[&input]),
                    (expected, usize::from(removed)),
                    "{input:?}"
                );
            }
        }
    }

    #[test]
    fn the_reply_is_not_a_query() {
        assert_eq!(run(&[REPLY]), (REPLY.to_vec(), 0));
    }
}
