//! What a session is on disk: a journal while it is played, then one `.mid`
//! and one `.json`.
//!
//! The journal is the only path to the finished files — a session closed by
//! silence and one found after a crash are finalised by the same code from the
//! same bytes.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use midly::num::{u15, u24, u28};
use midly::{Format, Header, MetaMessage, Smf, Timing, TrackEvent, TrackEventKind};
use serde::{Deserialize, Serialize};

use crate::midi::Message;

const TICKS_PER_QUARTER: u16 = 480;
/// 120 bpm: with 480 ticks a quarter, a tick is 1/960 s.
const MICROS_PER_QUARTER: u32 = 500_000;
const TICKS_PER_SECOND: u128 = 960;
const JOURNAL_EXT: &str = "journal";

/// Why a session ended.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum EndReason {
    Silence,
    Disconnect,
    /// The recorder died while it was open; finalised at the next start.
    Recovered,
}

/// The journal's first line.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionHeader {
    pub id: String,
    pub started_at_ms: u64,
    pub source: String,
}

/// The `.json` beside each `.mid` (`core/internal/sidecar.ts` parses it).
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sidecar {
    pub id: String,
    pub started_at: String,
    pub ended_at: String,
    pub duration_ms: u64,
    pub source: String,
    pub note_count: u32,
    pub pitch_low: u8,
    pub pitch_high: u8,
    pub pedal_changes: u32,
    pub end_reason: EndReason,
    pub recorder_version: &'static str,
}

/// An open session's journal: every message is written as it arrives (a dead
/// process loses nothing), and `sync` makes it survive a power cut.
pub struct Journal {
    path: PathBuf,
    file: File,
    dirty: bool,
}

impl Journal {
    pub fn create(root: &Path, header: &SessionHeader) -> io::Result<Self> {
        let path = root.join(format!("{}.{JOURNAL_EXT}", header.id));
        let mut file = OpenOptions::new().write(true).create_new(true).open(&path)?;
        file.write_all(format!("{}\n", serde_json::to_string(header)?).as_bytes())?;
        Ok(Self { path, file, dirty: true })
    }

    pub fn append(&mut self, t_ns: u64, m: Message) -> io::Result<()> {
        self.dirty = true;
        self.file
            .write_all(format!("{t_ns} {} {} {}\n", m.status, m.d1, m.d2).as_bytes())
    }

    pub fn sync(&mut self) -> io::Result<()> {
        if self.dirty {
            self.file.sync_data()?;
            self.dirty = false;
        }
        Ok(())
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

fn invalid(what: String) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, what)
}

type Events = Vec<(u64, Message)>;

/// A journal's header and events. Reading stops at the first line that is not
/// whole: what a crash or a power cut left of the last writes. `None`: not even
/// the header is there.
fn read_journal(path: &Path) -> io::Result<Option<(SessionHeader, Events)>> {
    let bytes = fs::read(path)?;
    let text = String::from_utf8_lossy(&bytes);
    let mut lines = text.split_inclusive('\n').map_while(|l| l.strip_suffix('\n'));
    let Some(header) = lines.next().and_then(|l| serde_json::from_str(l).ok()) else {
        return Ok(None);
    };
    Ok(Some((header, lines.map_while(parse_line).collect())))
}

fn parse_line(line: &str) -> Option<(u64, Message)> {
    let mut parts = line.split(' ');
    let t = parts.next()?.parse().ok()?;
    let mut byte = || parts.next()?.parse::<u8>().ok();
    Some((t, Message { status: byte()?, d1: byte()?, d2: byte()? }))
}

/// Turns a journal into its `.mid` + `.json` under `<root>/YYYY/MM/`, then
/// deletes it. A session of fewer than `min_notes` notes leaves nothing
/// (`None`). Safe to repeat: a crash half-way rewrites the same names.
pub fn finalize(
    root: &Path,
    journal: &Path,
    reason: EndReason,
    min_notes: u32,
) -> io::Result<Option<PathBuf>> {
    let Some((header, mut events)) = read_journal(journal)? else {
        fs::remove_file(journal)?;
        return Ok(None);
    };
    let note_ons = || events.iter().filter(|(_, m)| m.is_note_on());
    let note_count = note_ons().count() as u32;
    if note_count < min_notes.max(1) {
        fs::remove_file(journal)?;
        return Ok(None);
    }
    let pitch_low = note_ons().map(|(_, m)| m.d1).min().unwrap_or(0);
    let pitch_high = note_ons().map(|(_, m)| m.d1).max().unwrap_or(0);
    let duration_ms = events.last().map_or(0, |(t, _)| t / 1_000_000);
    let sidecar = Sidecar {
        id: header.id.clone(),
        started_at: iso(header.started_at_ms),
        ended_at: iso(header.started_at_ms + duration_ms),
        duration_ms,
        source: header.source.clone(),
        note_count,
        pitch_low,
        pitch_high,
        pedal_changes: events.iter().filter(|(_, m)| m.is_control() && m.d1 == 64).count() as u32,
        end_reason: reason,
        recorder_version: env!("CARGO_PKG_VERSION"),
    };
    release_held_notes(&mut events);

    let (y, mo, d, h, mi, s, _) = civil(header.started_at_ms);
    let dir = root.join(format!("{y:04}")).join(format!("{mo:02}"));
    fs::create_dir_all(&dir)?;
    let stem = format!("{y:04}{mo:02}{d:02}T{h:02}{mi:02}{s:02}Z-{}", header.id);
    let mid = dir.join(format!("{stem}.mid"));
    write_whole(&mid, &smf_bytes(&header.source, &events)?)?;
    // Last: the index reads a session when its .json lands.
    write_whole(&dir.join(format!("{stem}.json")), &serde_json::to_vec_pretty(&sidecar)?)?;
    fs::remove_file(journal)?;
    Ok(Some(mid))
}

/// Finalises every journal a dead recorder left behind.
pub fn recover(root: &Path, min_notes: u32) -> io::Result<Vec<PathBuf>> {
    let mut done = Vec::new();
    for entry in fs::read_dir(root)? {
        let path = entry?.path();
        if path.extension().is_some_and(|e| e == JOURNAL_EXT) {
            done.extend(finalize(root, &path, EndReason::Recovered, min_notes)?);
        }
    }
    Ok(done)
}

/// Written beside its name and renamed over it, so no reader sees half a file.
fn write_whole(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let tmp = path.with_extension("tmp");
    let mut file = File::create(&tmp)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    fs::rename(&tmp, path)
}

/// Ends, at the last event, every note a disconnect or a crash left sounding.
fn release_held_notes(events: &mut Events) {
    let mut held: Vec<(u8, u8)> = Vec::new();
    for (_, m) in events.iter() {
        let key = (m.channel(), m.d1);
        if m.is_note_on() && !held.contains(&key) {
            held.push(key);
        } else if m.is_note_off() {
            held.retain(|k| *k != key);
        }
    }
    let end = events.last().map_or(0, |(t, _)| *t);
    events.extend(
        held.into_iter()
            .map(|(ch, pitch)| (end, Message { status: 0x80 | ch, d1: pitch, d2: 0 })),
    );
}

fn tick(t_ns: u64) -> u64 {
    ((u128::from(t_ns) * TICKS_PER_SECOND + 500_000_000) / 1_000_000_000) as u64
}

/// A type 0 file at a fixed 120 bpm: exact in seconds, no musical tempo claimed.
fn smf_bytes(source: &str, events: &Events) -> io::Result<Vec<u8>> {
    let meta = |m| TrackEvent { delta: u28::new(0), kind: TrackEventKind::Meta(m) };
    let mut track = vec![
        meta(MetaMessage::TrackName(source.as_bytes())),
        meta(MetaMessage::Tempo(u24::new(MICROS_PER_QUARTER))),
    ];
    let mut last = 0;
    for (t, m) in events {
        let at = tick(*t);
        let raw = [m.status, m.d1, m.d2];
        let len = if (0xC0..=0xDF).contains(&m.status) { 2 } else { 3 };
        let event = midly::live::LiveEvent::parse(&raw[..len])
            .map_err(|e| invalid(format!("message {raw:?}: {e}")))?;
        let midly::live::LiveEvent::Midi { channel, message } = event else {
            return Err(invalid(format!("not a channel message: {raw:?}")));
        };
        track.push(TrackEvent {
            delta: u28::new((at - last) as u32),
            kind: TrackEventKind::Midi { channel, message },
        });
        last = at;
    }
    track.push(meta(MetaMessage::EndOfTrack));
    let mut smf = Smf::new(Header::new(
        Format::SingleTrack,
        Timing::Metrical(u15::new(TICKS_PER_QUARTER)),
    ));
    smf.tracks.push(track);
    let mut bytes = Vec::new();
    smf.write_std(&mut bytes)?;
    Ok(bytes)
}

/// UTC civil time of a unix time in ms (Howard Hinnant's `civil_from_days`).
fn civil(ms: u64) -> (i64, u32, u32, u32, u32, u32, u32) {
    let secs = (ms / 1000) as i64;
    let (days, rem) = (secs / 86_400, (secs % 86_400) as u32);
    let z = days + 719_468;
    let era = z / 146_097;
    let doe = z % 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let year = yoe + era * 400 + i64::from(month <= 2);
    (year, month, day, rem / 3600, rem / 60 % 60, rem % 60, (ms % 1000) as u32)
}

fn iso(ms: u64) -> String {
    let (y, mo, d, h, mi, s, milli) = civil(ms);
    format!("{y:04}-{mo:02}-{d:02}T{h:02}:{mi:02}:{s:02}.{milli:03}Z")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utc_dates() {
        assert_eq!(iso(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso(1_709_210_096_789), "2024-02-29T12:34:56.789Z");
        assert_eq!(iso(1_798_761_599_000), "2026-12-31T23:59:59.000Z");
    }

    #[test]
    fn times_survive_the_file_within_a_millisecond() {
        // An hour of events 7.3 ms apart: rounding must not accumulate.
        let on = Message { status: 0x90, d1: 60, d2: 90 };
        let events: Events = (0..493_000u64).map(|i| (i * 7_300_123, on)).collect();
        let bytes = smf_bytes("Piano", &events).unwrap();
        let smf = Smf::parse(&bytes).unwrap();
        let mut at = 0u64;
        let mut read = smf.tracks[0].iter().filter_map(|e| {
            at += u64::from(e.delta.as_int());
            matches!(e.kind, TrackEventKind::Midi { .. }).then_some(at)
        });
        for (t, _) in &events {
            let back = read.next().unwrap() as f64 / 960.0;
            assert!((back - *t as f64 / 1e9).abs() < 0.001);
        }
        assert!(read.next().is_none());
    }
}
