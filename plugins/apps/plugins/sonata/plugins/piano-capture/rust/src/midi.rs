//! MIDI 1.0 bytes → the channel messages a performance is made of.

/// One channel message, as it is journalled and written: `d2` is 0 for the
/// two-byte messages (program change, channel pressure).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Message {
    pub status: u8,
    pub d1: u8,
    pub d2: u8,
}

impl Message {
    pub fn is_note_on(&self) -> bool {
        self.status & 0xF0 == 0x90 && self.d2 > 0
    }

    /// Note off, in either spelling (`0x80`, or `0x90` at velocity 0).
    pub fn is_note_off(&self) -> bool {
        self.status & 0xF0 == 0x80 || (self.status & 0xF0 == 0x90 && self.d2 == 0)
    }

    pub fn is_control(&self) -> bool {
        self.status & 0xF0 == 0xB0
    }

    pub fn channel(&self) -> u8 {
        self.status & 0x0F
    }
}

/// Splits one CoreMIDI packet into its channel messages. CoreMIDI never uses
/// running status and never splits a channel message over two packets; system
/// messages (sysex, clock, active sensing) are dropped.
pub fn parse_packet(data: &[u8]) -> Vec<Message> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < data.len() {
        let status = data[i];
        i += 1;
        let len = match status {
            0x80..=0xBF | 0xE0..=0xEF => 2,
            0xC0..=0xDF => 1,
            // A system message, or the tail of a sysex: its data bytes (< 0x80)
            // are skipped one by one here.
            _ => continue,
        };
        // A real-time byte may sit between a message's own bytes.
        let mut bytes = [0u8; 2];
        let mut got = 0;
        while got < len && i < data.len() {
            if data[i] >= 0xF8 {
                i += 1;
            } else if data[i] < 0x80 {
                bytes[got] = data[i];
                got += 1;
                i += 1;
            } else {
                break;
            }
        }
        if got == len {
            out.push(Message { status, d1: bytes[0], d2: bytes[1] });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_a_packet_and_drops_system_messages() {
        let data = [
            0xFE, 0x90, 60, 0xF8, 100, 0xF0, 1, 2, 3, 0xF7, 0xB0, 64, 127, 0xC0, 5, 0x80, 60, 64,
        ];
        assert_eq!(
            parse_packet(&data),
            vec![
                Message { status: 0x90, d1: 60, d2: 100 },
                Message { status: 0xB0, d1: 64, d2: 127 },
                Message { status: 0xC0, d1: 5, d2: 0 },
                Message { status: 0x80, d1: 60, d2: 64 },
            ]
        );
    }

    #[test]
    fn a_truncated_message_is_no_message() {
        assert_eq!(parse_packet(&[0x90, 60]), vec![]);
    }
}
