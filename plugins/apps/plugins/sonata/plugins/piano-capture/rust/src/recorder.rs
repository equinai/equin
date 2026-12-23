//! When a session starts, what it holds and when it ends.
//!
//! Clocks are passed in, never read: `ns` is the host clock CoreMIDI stamps
//! events with (it stops while the Mac sleeps), `wall_ms` the wall clock.
//! Silence is the longer of the two, so a session never spans a sleep.

use std::collections::{BTreeMap, HashMap};
use std::io;
use std::path::{Path, PathBuf};

use crate::midi::Message;
use crate::store::{self, EndReason, Journal, SessionHeader};

#[derive(Clone, Copy)]
pub struct Now {
    pub ns: u64,
    pub wall_ms: u64,
}

pub struct Settings {
    pub silence_ms: u64,
    pub min_notes: u32,
}

struct Open {
    journal: Journal,
    started_ns: u64,
    /// The last event's time in the session: times never go backwards.
    last_t: u64,
    last_note: Now,
}

struct Source {
    name: String,
    /// The last value of each controller, by (status, number): the pedals and
    /// settings a session starts under.
    controls: BTreeMap<(u8, u8), u8>,
    open: Option<Open>,
}

pub struct Recorder {
    root: PathBuf,
    settings: Settings,
    sources: HashMap<u32, Source>,
}

impl Recorder {
    pub fn new(root: &Path, settings: Settings) -> Self {
        Self { root: root.to_path_buf(), settings, sources: HashMap::new() }
    }

    pub fn connected(&mut self, id: u32, name: String) {
        self.sources
            .insert(id, Source { name, controls: BTreeMap::new(), open: None });
    }

    pub fn disconnected(&mut self, id: u32) -> io::Result<Option<PathBuf>> {
        match self.sources.remove(&id).and_then(|s| s.open) {
            Some(open) => self.close(open, EndReason::Disconnect),
            None => Ok(None),
        }
    }

    /// One message, stamped `at`. Answers the session its arrival closed (the
    /// silence before it was long enough, and no tick had run yet).
    pub fn message(&mut self, id: u32, at: Now, m: Message) -> io::Result<Option<PathBuf>> {
        let closed = self.close_if_silent(id, at)?;
        let Some(source) = self.sources.get_mut(&id) else { return Ok(closed) };
        if source.open.is_none() && m.is_note_on() {
            let header = SessionHeader {
                id: mint_id(at.wall_ms),
                started_at_ms: at.wall_ms,
                source: source.name.clone(),
            };
            let mut journal = Journal::create(&self.root, &header)?;
            for (&(status, d1), &d2) in &source.controls {
                journal.append(0, Message { status, d1, d2 })?;
            }
            source.open = Some(Open { journal, started_ns: at.ns, last_t: 0, last_note: at });
        }
        if m.is_control() {
            source.controls.insert((m.status, m.d1), m.d2);
        }
        if let Some(open) = &mut source.open {
            open.last_t = open.last_t.max(at.ns.saturating_sub(open.started_ns));
            open.journal.append(open.last_t, m)?;
            if m.is_note_on() {
                open.last_note = at;
            }
        }
        Ok(closed)
    }

    /// Syncs the open journals and closes the sessions gone silent.
    pub fn tick(&mut self, now: Now) -> io::Result<Vec<PathBuf>> {
        let ids: Vec<u32> = self.sources.keys().copied().collect();
        let mut closed = Vec::new();
        for id in ids {
            closed.extend(self.close_if_silent(id, now)?);
            if let Some(open) = self.sources.get_mut(&id).and_then(|s| s.open.as_mut()) {
                open.journal.sync()?;
            }
        }
        Ok(closed)
    }

    /// Whether a session is open — the only time `tick` has anything to do.
    pub fn recording(&self) -> bool {
        self.sources.values().any(|s| s.open.is_some())
    }

    fn close_if_silent(&mut self, id: u32, now: Now) -> io::Result<Option<PathBuf>> {
        let limit = self.settings.silence_ms;
        let Some(source) = self.sources.get_mut(&id) else { return Ok(None) };
        let silent = source.open.as_ref().is_some_and(|o| {
            let host = now.ns.saturating_sub(o.last_note.ns) / 1_000_000;
            host.max(now.wall_ms.saturating_sub(o.last_note.wall_ms)) >= limit
        });
        match if silent { source.open.take() } else { None } {
            Some(open) => self.close(open, EndReason::Silence),
            None => Ok(None),
        }
    }

    fn close(&self, open: Open, reason: EndReason) -> io::Result<Option<PathBuf>> {
        store::finalize(&self.root, open.journal.path(), reason, self.settings.min_notes)
    }
}

/// `piano-<epoch seconds>-<6 base36>`: `pianoSessionIdKind`'s stamped shape.
fn mint_id(wall_ms: u64) -> String {
    let mut seed = [0u8; 6];
    // SAFETY: fills exactly the buffer it is given.
    let status = unsafe { libc::getentropy(seed.as_mut_ptr().cast(), seed.len()) };
    assert_eq!(status, 0, "getentropy: {}", io::Error::last_os_error());
    let suffix: String = seed
        .iter()
        .map(|b| char::from(b"0123456789abcdefghijklmnopqrstuvwxyz"[usize::from(*b) % 36]))
        .collect();
    format!("piano-{}-{suffix}", wall_ms / 1000)
}

#[cfg(test)]
mod tests {
    use super::*;
    use midly::{MidiMessage, Smf, TrackEventKind};
    use std::fs;

    const START: u64 = 1_800_000_000_000;

    struct Rig {
        dir: PathBuf,
        rec: Recorder,
    }

    fn settings() -> Settings {
        Settings { silence_ms: 180_000, min_notes: 3 }
    }

    impl Rig {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir()
                .join(format!("equin-piano-{}-{name}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            let mut rec = Recorder::new(&dir, settings());
            rec.connected(1, "Piano".into());
            Self { dir, rec }
        }

        fn send(&mut self, ms: u64, bytes: [u8; 3]) -> Option<PathBuf> {
            let [status, d1, d2] = bytes;
            self.rec.message(1, at(ms), Message { status, d1, d2 }).unwrap()
        }

        fn play(&mut self, from_ms: u64, notes: u8) {
            for i in 0..notes {
                let t = from_ms + u64::from(i) * 100;
                self.send(t, [0x90, 60 + i, 80]);
                self.send(t + 50, [0x80, 60 + i, 0]);
            }
        }

        fn journals(&self) -> usize {
            fs::read_dir(&self.dir)
                .unwrap()
                .filter(|e| e.as_ref().unwrap().path().extension().is_some_and(|x| x == "journal"))
                .count()
        }
    }

    impl Drop for Rig {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.dir);
        }
    }

    fn at(ms: u64) -> Now {
        Now { ns: ms * 1_000_000, wall_ms: START + ms }
    }

    fn sidecar(mid: &Path) -> serde_json::Value {
        serde_json::from_slice(&fs::read(mid.with_extension("json")).unwrap()).unwrap()
    }

    #[test]
    fn a_session_runs_from_the_first_note_to_the_silence() {
        let mut rig = Rig::new("silence");
        // A pedal before any note starts nothing, but is the session's state.
        rig.send(0, [0xB0, 64, 90]);
        assert!(!rig.rec.recording());
        rig.play(5_000, 5);
        assert!(rig.rec.tick(at(180_000)).unwrap().is_empty());
        let closed = rig.rec.tick(at(185_400)).unwrap();
        assert_eq!(closed.len(), 1);
        assert!(!rig.rec.recording());
        assert_eq!(rig.journals(), 0);

        let json = sidecar(&closed[0]);
        assert_eq!(json["noteCount"], 5);
        assert_eq!(json["pitchLow"], 60);
        assert_eq!(json["pitchHigh"], 64);
        assert_eq!(json["pedalChanges"], 1);
        assert_eq!(json["durationMs"], 450);
        assert_eq!(json["endReason"], "silence");
        assert_eq!(json["startedAt"], "2027-01-15T08:00:05.000Z");

        let bytes = fs::read(&closed[0]).unwrap();
        let smf = Smf::parse(&bytes).unwrap();
        let first = smf.tracks[0]
            .iter()
            .find_map(|e| match e.kind {
                TrackEventKind::Midi { message, .. } => Some(message),
                _ => None,
            })
            .unwrap();
        assert!(matches!(first, MidiMessage::Controller { controller, value }
            if controller.as_int() == 64 && value.as_int() == 90));
    }

    #[test]
    fn a_note_after_the_silence_opens_the_next_session() {
        let mut rig = Rig::new("next");
        rig.play(0, 4);
        assert!(rig.send(200_000, [0x90, 72, 80]).is_some());
        assert!(rig.rec.recording());
    }

    #[test]
    fn a_sleep_ends_the_session_though_the_host_clock_stood_still() {
        let mut rig = Rig::new("sleep");
        rig.play(0, 4);
        let woke = Now { ns: 1_000_000_000, wall_ms: START + 3_600_000 };
        assert_eq!(rig.rec.tick(woke).unwrap().len(), 1);
    }

    #[test]
    fn a_disconnect_closes_it_and_releases_held_notes() {
        let mut rig = Rig::new("disconnect");
        rig.play(0, 3);
        rig.send(400, [0x90, 80, 70]);
        let mid = rig.rec.disconnected(1).unwrap().unwrap();
        assert_eq!(sidecar(&mid)["endReason"], "disconnect");
        let bytes = fs::read(&mid).unwrap();
        let smf = Smf::parse(&bytes).unwrap();
        let count = |on: bool| {
            smf.tracks[0]
                .iter()
                .filter(|e| match e.kind {
                    TrackEventKind::Midi { message: MidiMessage::NoteOn { .. }, .. } => on,
                    TrackEventKind::Midi { message: MidiMessage::NoteOff { .. }, .. } => !on,
                    _ => false,
                })
                .count()
        };
        assert_eq!((count(true), count(false)), (4, 4));
    }

    #[test]
    fn a_few_stray_notes_leave_nothing() {
        let mut rig = Rig::new("short");
        rig.play(0, 2);
        assert!(rig.rec.tick(at(300_000)).unwrap().is_empty());
        assert!(!rig.rec.recording());
        assert_eq!(fs::read_dir(&rig.dir).unwrap().count(), 0);
    }

    #[test]
    fn a_journal_left_by_a_crash_is_finalised() {
        let mut rig = Rig::new("crash");
        rig.play(0, 4);
        // The process died in the middle of a write.
        let journal = fs::read_dir(&rig.dir).unwrap().next().unwrap().unwrap().path();
        let mut text = fs::read_to_string(&journal).unwrap();
        text.push_str("999000000 144 6\0\0");
        fs::write(&journal, text).unwrap();
        let done = store::recover(&rig.dir, 3).unwrap();
        assert_eq!(done.len(), 1);
        assert_eq!(rig.journals(), 0);
        let json = sidecar(&done[0]);
        assert_eq!(json["endReason"], "recovered");
        assert_eq!(json["noteCount"], 4);
        assert_eq!(json["durationMs"], 350);
    }
}
