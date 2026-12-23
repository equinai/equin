//! CoreMIDI: which sources are recorded, and their messages into the recorder.

use std::collections::HashMap;
use std::error::Error;
use std::path::Path;
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use core_foundation::runloop::CFRunLoop;
use coremidi::{Client, InputPort, Notification, PacketList, Properties, Source, Sources};

use crate::midi::{parse_packet, Message};
use crate::recorder::{Now, Recorder, Settings};

const IAC_DRIVER: &str = "com.apple.AppleMIDIIACDriver";
/// While a session is open: how often its journal is synced and its silence checked.
const TICK: Duration = Duration::from_secs(1);

enum Event {
    Connected(u32, String),
    Disconnected(u32),
    Message(u32, Now, Message),
}

/// The host clock in ns, and its conversion from CoreMIDI's timestamps.
#[derive(Clone, Copy)]
struct HostClock {
    numer: u64,
    denom: u64,
}

impl HostClock {
    fn new() -> Self {
        let mut info = MachTimebaseInfo { numer: 0, denom: 0 };
        // SAFETY: writes the struct it is given; it cannot fail on macOS.
        unsafe { mach_timebase_info(&mut info) };
        Self { numer: info.numer.into(), denom: info.denom.into() }
    }

    fn ns(&self, host: u64) -> u64 {
        (u128::from(host) * u128::from(self.numer) / u128::from(self.denom)) as u64
    }

    fn now(&self) -> Now {
        let wall = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("the clock is past 1970");
        // SAFETY: reads a clock.
        Now { ns: self.ns(unsafe { mach_absolute_time() }), wall_ms: wall.as_millis() as u64 }
    }

    /// When a packet was played: its own timestamp (which the Bluetooth driver
    /// corrects for the radio's jitter), or now for one that has none.
    fn stamped(&self, timestamp: u64) -> Now {
        let now = self.now();
        if timestamp == 0 {
            return now;
        }
        let ns = self.ns(timestamp);
        let late_ms = now.ns.saturating_sub(ns) / 1_000_000;
        Now { ns, wall_ms: now.wall_ms.saturating_sub(late_ms) }
    }
}

#[repr(C)]
struct MachTimebaseInfo {
    numer: u32,
    denom: u32,
}

extern "C" {
    fn mach_absolute_time() -> u64;
    fn mach_timebase_info(info: *mut MachTimebaseInfo) -> i32;
}

/// An instrument that is there: not offline (an unplugged or out-of-reach
/// device stays listed), not another program's virtual port (no driver), and
/// not the IAC bus programs talk to each other over.
fn is_instrument(source: &Source, include_virtual: bool) -> bool {
    if source.get_property(&Properties::offline()).unwrap_or(false) {
        return false;
    }
    match source.get_property::<String>(&Properties::driver_owner()) {
        Ok(driver) => driver != IAC_DRIVER,
        Err(_) => include_virtual,
    }
}

/// Opens a port on each instrument that appeared and drops the port of each
/// that went. One port per source, so a message knows where it came from.
fn follow_sources(
    client: &Client,
    ports: &mut HashMap<u32, InputPort>,
    events: &Sender<Event>,
    include_virtual: bool,
) -> Result<(), Box<dyn Error>> {
    let mut present: HashMap<u32, Source> = Sources
        .into_iter()
        .filter(|s| is_instrument(s, include_virtual))
        .filter_map(|s| Some((s.unique_id()?, s)))
        .collect();
    let gone: Vec<u32> = ports.keys().filter(|id| !present.contains_key(id)).copied().collect();
    for id in gone {
        ports.remove(&id);
        events.send(Event::Disconnected(id))?;
    }
    present.retain(|id, _| !ports.contains_key(id));
    let clock = HostClock::new();
    for (id, source) in present {
        let name = source.display_name().unwrap_or_else(|| "MIDI device".into());
        // Before the port exists, so it precedes the first message.
        events.send(Event::Connected(id, name))?;
        let out = events.clone();
        let port = client
            .input_port("in", move |packets: &PacketList| {
                for packet in packets.iter() {
                    let at = clock.stamped(packet.timestamp());
                    for m in parse_packet(packet.data()) {
                        // Fails only once the recorder thread has ended, which
                        // ends the process.
                        let _ = out.send(Event::Message(id, at, m));
                    }
                }
            })
            .map_err(|e| format!("CoreMIDI input port: error {e}"))?;
        port.connect_source(&source)
            .map_err(|e| format!("CoreMIDI connect: error {e}"))?;
        ports.insert(id, port);
    }
    Ok(())
}

/// Blocks on the next event; wakes by itself only while a session is open.
fn record(events: &Receiver<Event>, mut recorder: Recorder) -> Result<(), Box<dyn Error>> {
    let clock = HostClock::new();
    let saved = |path: &Path| eprintln!("saved {}", path.display());
    let mut next_tick = std::time::Instant::now() + TICK;
    loop {
        let event = if recorder.recording() {
            match events.recv_timeout(next_tick.saturating_duration_since(std::time::Instant::now())) {
                Ok(event) => Some(event),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => return Ok(()),
            }
        } else {
            match events.recv() {
                Ok(event) => Some(event),
                Err(_) => return Ok(()),
            }
        };
        match event {
            Some(Event::Connected(id, name)) => {
                eprintln!("listening to {name}");
                recorder.connected(id, name);
            }
            Some(Event::Disconnected(id)) => {
                eprintln!("source {id} is gone");
                if let Some(path) = recorder.disconnected(id)? {
                    saved(&path);
                }
            }
            Some(Event::Message(id, at, m)) => {
                if let Some(path) = recorder.message(id, at, m)? {
                    saved(&path);
                }
            }
            None => {}
        }
        // By the clock, not by a quiet second: playing without a pause syncs too.
        if std::time::Instant::now() >= next_tick {
            for path in recorder.tick(clock.now())? {
                saved(&path);
            }
            next_tick = std::time::Instant::now() + TICK;
        }
    }
}

pub fn run(root: &Path, settings: Settings, include_virtual: bool) -> Result<(), Box<dyn Error>> {
    let (events, inbox) = channel();
    let recorder = Recorder::new(root, settings);
    std::thread::spawn(move || {
        // A recorder that cannot write must not look alive: exit, and launchd
        // starts it again (which recovers the journal).
        if let Err(err) = record(&inbox, recorder) {
            eprintln!("recording failed: {err}");
        }
        std::process::exit(1);
    });
    // CoreMIDI calls this on the run loop below, whenever a device comes,
    // goes, or changes: leave the loop, look at the sources again.
    let client = Client::new_with_notifications("equin piano recorder", |_: &Notification| {
        CFRunLoop::get_current().stop();
    })
    .map_err(|e| format!("CoreMIDI client: error {e}"))?;
    let mut ports = HashMap::new();
    loop {
        follow_sources(&client, &mut ports, &events, include_virtual)?;
        CFRunLoop::run_current();
    }
}
