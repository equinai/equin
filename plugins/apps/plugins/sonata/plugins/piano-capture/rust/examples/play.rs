//! Plays notes through a virtual CoreMIDI source: the recorder's end-to-end
//! check without a piano (`--include-virtual`). `play <notes>`.

#[cfg(target_os = "macos")]
fn main() {
    use coremidi::{Client, PacketBuffer};
    use std::{thread::sleep, time::Duration};

    let notes: u8 = std::env::args().nth(1).map_or(20, |n| n.parse().expect("a count"));
    let client = Client::new("equin play").unwrap();
    let source = client.virtual_source("equin test piano").unwrap();
    // The recorder hears of the source, then connects.
    sleep(Duration::from_secs(1));
    for i in 0..notes {
        let pitch = 48 + i % 36;
        source.received(&PacketBuffer::new(0, &[0x90, pitch, 80])).unwrap();
        sleep(Duration::from_millis(80));
        source.received(&PacketBuffer::new(0, &[0x80, pitch, 64])).unwrap();
        sleep(Duration::from_millis(20));
    }
    sleep(Duration::from_millis(500));
}

#[cfg(not(target_os = "macos"))]
fn main() {}
