package main

import (
	"errors"
	"fmt"
	"log/slog"
	"os"
	"strings"
	"time"
)

// A supervised service's log sink, kept read (logrelay.go explains the sink).
//
// The relay that reads a service's sink outlives every gateway, and so can die
// while none watches it — a kill by hand, a crash. Before the sink, its
// daemon's output was an anonymous pipe and that loss was permanent and
// silent: Postgres's log stopped on 2026-11-17 22:04 when its relay was killed,
// and nobody noticed for 13 days. Now:
//
//   - The watchdog checks the sink on every tick while the service answers
//     (checkLogSink): a sink with no reader gets a new relay at once, which
//     the daemon's next line reaches. The lines lost are those written in
//     between — at most one watchdog interval while a gateway runs.
//   - A daemon that does not write into its sink at all cannot be re-attached
//     by any relay: it was started by a gateway from before the sink (its
//     output is an anonymous pipe whose reader may already be dead), or its
//     output was redirected elsewhere. A relay finds that out — it reads EOF
//     with nothing written once its starter let go — and the service is filed
//     as a `service-log-detached` report: only restarting the service moves
//     it onto the sink, which is the user's call for a database.
//   - A relay that fails by itself (its log file cannot be written) is filed
//     the same way, rather than restarted every tick into the same failure.
//
// Either report is filed once per service until its next start command runs
// (Service.logDetached).

// serviceLogDetachedKind is the report kind. Declared by
// plugins/debug/plugins/service-log-detached (core/kind.ts), which owns the
// payload's schema; testdata/service-log-detached-entry.json pins this writer
// to it (both sides' tests read that one file).
const serviceLogDetachedKind = "service-log-detached"

// Why a service's log is detached.
const (
	// The daemon does not write into its sink: no relay can read its output.
	detachedNoWriter = "no-writer"
	// The relay reading it failed by itself.
	detachedRelayFailed = "relay-failed"
)

// serviceLogDetached is the `service-log-detached` payload.
type serviceLogDetached struct {
	Service string `json:"service"`
	// Reason is detachedNoWriter or detachedRelayFailed.
	Reason string `json:"reason"`
	// RelayExit is how the relay that found it ended ("exit status 3").
	RelayExit string `json:"relayExit"`
	// RelayError is what that relay said on stderr; null when nothing.
	RelayError *string `json:"relayError"`
	// Sink is the named pipe the daemon should write into.
	Sink string `json:"sink"`
	// LogPath is the service's log channel; LogLastWrittenAt is its file's
	// modification time (epoch ms), null when there is no file — how long its
	// lines have been lost.
	LogPath          string `json:"logPath"`
	LogLastWrittenAt *int64 `json:"logLastWrittenAt"`
	DetectedAt       int64  `json:"detectedAt"`
	// LogTail is the log's last lines, oldest first; LogTailError why it
	// could not be read (LogTail is then empty), null when read.
	LogTail      []string `json:"logTail"`
	LogTailError *string  `json:"logTailError"`
}

// attachSinkAttempts bounds attachSink's retries: a relay that answered busy
// can exit (its daemon gone) before this start opens the sink.
const attachSinkAttempts = 3

// attachSink makes sure the service's sink has a reader and opens its write
// end for a start command. The relay answered is the one this call started
// (nil when another relay already reads the sink); the caller releases it
// once the start command has run. A relay this call started is followed
// (followRelay).
func (sup *Supervisor) attachSink(service string) (*relayStart, *os.File, error) {
	sink := serviceLogSink(sup.logDir, service)
	for attempt := 0; attempt < attachSinkAttempts; attempt++ {
		relay, err := startLogRelay(sup.env, sink)
		if err != nil {
			return nil, nil, err
		}
		w, err := openSinkWriter(sink.Fifo)
		if errors.Is(err, errSinkUnread) {
			relay.release()
			continue
		}
		if err != nil {
			relay.release()
			return nil, nil, fmt.Errorf("open the log sink %s: %w", sink.Fifo, err)
		}
		// This start may hand the sink to a new daemon: whether it is
		// detached is for this relay (or the watchdog's) to find again, and
		// an older relay's finding is stale.
		var start uint64
		if svc := sup.find(service); svc != nil {
			start = svc.newStart()
		}
		if relay != nil {
			sup.goFollowRelay(service, relay, start)
		}
		return relay, w, nil
	}
	return nil, nil, fmt.Errorf("the log sink %s lost its reader %d times while opening it", sink.Fifo, attachSinkAttempts)
}

// checkLogSink is the watchdog's per-tick look at a running service's sink: a
// reader is there, or a new relay is started to read it. Called under the
// service's opMu, after its probe answered.
func (sup *Supervisor) checkLogSink(svc *Service) {
	if svc.isLogDetached() {
		return
	}
	name := svc.config.Name
	sink := serviceLogSink(sup.logDir, name)
	reader, err := probeSinkReader(sink.Fifo)
	if err != nil {
		slog.Error("supervisor: cannot check the service's log sink", "name", name, "sink", sink.Fifo, "err", err)
		return
	}
	if reader == sinkRead {
		return
	}
	start := svc.currentStart()
	relay, err := startLogRelay(sup.env, sink)
	if err != nil {
		// Not detached: a relay that could not start (an exec slow under
		// load, a transient EMFILE) is tried again on the next tick. Only a
		// relay that ran and failed by itself stops the retries.
		slog.Error("supervisor: could not start a log relay; trying again next tick", "name", name, "err", err)
		return
	}
	if relay == nil {
		return // another generation's relay got there first
	}
	if reader == sinkUnread {
		// The relay died; whatever the daemon wrote since went nowhere.
		slog.Warn("supervisor: the service's log relay was gone; a new one reads its sink", "name", name, "sink", sink.Fifo)
	}
	relay.release()
	sup.goFollowRelay(name, relay, start)
}

func (sup *Supervisor) goFollowRelay(service string, relay *relayStart, start uint64) {
	sup.relays.Add(1)
	go func() {
		defer sup.relays.Done()
		sup.followRelay(service, relay, start)
	}()
}

// followRelay waits for a relay this gateway started to end and acts on how:
// its daemon closed the sink (nothing to do), nothing ever wrote into it
// while the service answers (detached), or it failed by itself (detached). A
// relay killed from outside is left to the next watchdog tick, which starts
// another. start is the service's start the relay was started under: a
// finding made stale by a later start is dropped (detachLog).
func (sup *Supervisor) followRelay(service string, relay *relayStart, start uint64) {
	end := <-relay.ended
	code := relayExitCode(end.err)
	svc := sup.find(service)
	switch {
	case code == 0:
		slog.Info("supervisor: log relay ended: no process writes into the sink any more", "name", service)
	case code == relayExitNoWriter:
		// Meaningful only while the service answers: then a daemon runs
		// whose output does not reach the sink. (Right after a start, before
		// its daemon is ready, the watchdog's next relay will find out.)
		if svc == nil || svc.getState() != ServiceRunning || svc.probe.Check() != nil {
			slog.Info("supervisor: log relay found no writer", "name", service)
			return
		}
		sup.detachLog(svc, start, detachedNoWriter, end)
	case code < 0:
		slog.Warn("supervisor: log relay was killed", "name", service, "end", end.err)
	default:
		slog.Error("supervisor: log relay failed", "name", service, "end", end.err, "stderr", strings.TrimSpace(end.stderr))
		if svc != nil {
			sup.detachLog(svc, start, detachedRelayFailed, end)
		}
	}
}

func (s *Service) isLogDetached() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.logDetached
}

// newStart records a start command about to run: the log is no longer known
// detached, and findings of relays from before it are stale.
func (s *Service) newStart() uint64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.starts++
	s.logDetached = false
	return s.starts
}

func (s *Service) currentStart() uint64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.starts
}

// detachLog marks the service's log detached and files it, once until its
// next start — unless a start ran since the relay that found it was started
// (start), which makes the finding about a daemon that may be gone.
func (sup *Supervisor) detachLog(svc *Service, start uint64, reason string, end relayEnd) {
	svc.mu.Lock()
	stale := svc.starts != start
	already := svc.logDetached
	if !stale {
		svc.logDetached = true
	}
	svc.mu.Unlock()
	if stale {
		slog.Info("supervisor: dropped a log relay's finding: the service was started again since", "name", svc.config.Name, "reason", reason)
		return
	}
	if already {
		return
	}
	d := newServiceLogDetached(sup.logDir, svc.config.Name, reason, end, time.Now())
	slog.Error("supervisor: the service's log cannot be relayed", "name", d.Service, "reason", reason,
		"relayExit", d.RelayExit, "logPath", d.LogPath)
	sup.fileOutboxEntry(newServiceLogDetachedEntry(d, os.Getpid(), gatewayCheckout()), d.Service, "log detached")
}

func newServiceLogDetached(logDir, service, reason string, end relayEnd, now time.Time) serviceLogDetached {
	sink := serviceLogSink(logDir, service)
	d := serviceLogDetached{
		Service:    service,
		Reason:     reason,
		RelayExit:  fmt.Sprint(end.err),
		Sink:       sink.Fifo,
		LogPath:    sink.Log,
		DetectedAt: now.UnixMilli(),
	}
	if e := strings.TrimSpace(end.stderr); e != "" {
		e = cutLine(e)
		d.RelayError = &e
	}
	if info, err := os.Stat(sink.Log); err == nil {
		ms := info.ModTime().UnixMilli()
		d.LogLastWrittenAt = &ms
	}
	tail, err := readLogTail(sink.Log)
	if err != nil {
		msg := err.Error()
		d.LogTailError = &msg
		tail = []string{}
	}
	d.LogTail = tail
	return d
}

// serviceLogDetachedMessage is the report's one-line message.
func serviceLogDetachedMessage(d serviceLogDetached) string {
	since := "it has no log file"
	if d.LogLastWrittenAt != nil {
		since = "its log was last written " + time.UnixMilli(*d.LogLastWrittenAt).UTC().Format(time.RFC3339)
	}
	if d.Reason == detachedRelayFailed {
		return fmt.Sprintf("service %s's log relay failed (%s); %s", d.Service, d.RelayExit, since)
	}
	return fmt.Sprintf("service %s does not write into its log sink: its output cannot be relayed, so its lines may be lost until it is restarted; %s", d.Service, since)
}

func newServiceLogDetachedEntry(d serviceLogDetached, gatewayPid int, checkout string) outboxEntry {
	return outboxEntry{
		Version:    1,
		Kind:       serviceLogDetachedKind,
		Message:    serviceLogDetachedMessage(d),
		Data:       d,
		OccurredAt: d.DetectedAt,
		Writer:     outboxWriter{Pid: gatewayPid, Checkout: checkout},
	}
}
