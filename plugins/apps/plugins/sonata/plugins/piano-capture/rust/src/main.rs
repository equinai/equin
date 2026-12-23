//! equin-piano-recorder: records what is played on a connected MIDI piano.
//!
//! `equin-piano-recorder --out <dir> [--silence-s 180] [--min-notes 10]`
//!
//! Runs for ever (a login service). Every session ends up as
//! `<dir>/YYYY/MM/<start>-<id>.mid` and a `.json` beside it.
//! `--include-virtual` also records other programs' virtual ports (tests).

mod midi;
mod recorder;
mod store;

#[cfg(target_os = "macos")]
mod capture;

use std::error::Error;
use std::fs::File;
use std::os::fd::AsRawFd;
use std::path::PathBuf;
use std::process::ExitCode;

struct Args {
    out: PathBuf,
    settings: recorder::Settings,
    include_virtual: bool,
}

fn parse_args() -> Result<Args, Box<dyn Error>> {
    let mut out = None;
    let mut settings = recorder::Settings { silence_ms: 180_000, min_notes: 10 };
    let mut include_virtual = false;
    let mut args = std::env::args().skip(1);
    while let Some(flag) = args.next() {
        let mut value = || args.next().ok_or(format!("{flag} needs a value"));
        match flag.as_str() {
            "--out" => out = Some(PathBuf::from(value()?)),
            "--silence-s" => settings.silence_ms = value()?.parse::<u64>()? * 1000,
            "--min-notes" => settings.min_notes = value()?.parse()?,
            "--include-virtual" => include_virtual = true,
            _ => return Err(format!("unknown argument {flag}").into()),
        }
    }
    Ok(Args { out: out.ok_or("--out <dir> is required")?, settings, include_virtual })
}

/// One recorder per directory: a second one would finalise the first one's
/// open journal as a crash's. Held until the process ends.
fn lock(out: &std::path::Path) -> Result<File, Box<dyn Error>> {
    let file = File::create(out.join(".lock"))?;
    // SAFETY: a valid descriptor for the call.
    if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
        return Err(format!("another recorder is writing to {}", out.display()).into());
    }
    Ok(file)
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("{err}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<(), Box<dyn Error>> {
    let args = parse_args()?;
    std::fs::create_dir_all(&args.out)?;
    let _lock = lock(&args.out)?;
    for path in store::recover(&args.out, args.settings.min_notes)? {
        eprintln!("recovered {}", path.display());
    }
    #[cfg(target_os = "macos")]
    return capture::run(&args.out, args.settings, args.include_virtual);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = args.include_virtual;
        Err("recording a piano needs macOS (CoreMIDI)".into())
    }
}
