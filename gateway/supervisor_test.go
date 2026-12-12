package main

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

// newTestService builds a Service in-process, bypassing NewSupervisor so a test
// never needs a database.json on disk.
func newTestService(name string, start []string, probe ReadyProbe) *Service {
	return &Service{
		config: ServiceConfig{Name: name, Start: start},
		probe:  probe,
		state:  ServiceStopped,
	}
}

// TestStartFailureRecordsReason is the incident regression: a start command that
// fails used to leave the service `crashed` with nothing attached, so
// /gateway/services could report the fact of the failure but never its cause
// (`initdb: error: cannot be run as root`). The stderr text must survive into
// the snapshot.
//
// The probe points at a socket path nothing ever binds, but readiness is never
// reached — execStartCommand fails first — so this test does not wait out
// startReadyTimeout.
func TestStartFailureRecordsReason(t *testing.T) {
	svc := newTestService("boom",
		[]string{"/bin/sh", "-c", "echo initdb-refused-to-run >&2; exit 1"},
		UnixProbe{Path: filepath.Join(t.TempDir(), "never.sock")},
	)
	sup := &Supervisor{services: []*Service{svc}, env: testChildEnv(t), logDir: t.TempDir()}
	t.Cleanup(sup.relays.Wait)

	start := time.Now()
	err := sup.StartAll(context.Background())
	if err == nil {
		t.Fatal("StartAll should fail when the start command exits non-zero")
	}
	if elapsed := time.Since(start); elapsed > 5*time.Second {
		t.Fatalf("start failure should not wait on the readiness probe; took %s", elapsed)
	}

	snap := sup.Get("boom")
	if snap == nil {
		t.Fatal("Get(\"boom\") returned nil")
	}
	if snap.State != "crashed" {
		t.Fatalf("state = %q, want crashed", snap.State)
	}
	if !strings.Contains(snap.Error, "initdb-refused-to-run") {
		t.Fatalf("snapshot error should carry the command's stderr, got %q", snap.Error)
	}

	// List() must carry the same reason — it is the endpoint an operator hits
	// first, and a reason visible only via the per-service route is half a fix.
	list := sup.List()
	if len(list) != 1 || !strings.Contains(list[0].Error, "initdb-refused-to-run") {
		t.Fatalf("List() should carry the reason too, got %+v", list)
	}
}

// TestReadyTimeoutRecordsReason: the start command succeeding but the daemon
// never becoming reachable is the other crash path out of startService, and it
// must also name itself. startReadyTimeout is a package const, so the deadline
// is shortened by cancelling the context instead.
func TestReadyTimeoutRecordsReason(t *testing.T) {
	svc := newTestService("silent",
		[]string{"/bin/sh", "-c", "exit 0"},
		UnixProbe{Path: filepath.Join(t.TempDir(), "never.sock")},
	)
	sup := &Supervisor{services: []*Service{svc}, env: testChildEnv(t), logDir: t.TempDir()}
	t.Cleanup(sup.relays.Wait)

	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	if err := sup.StartAll(ctx); err == nil {
		t.Fatal("StartAll should fail when the service never becomes ready")
	}

	snap := sup.Get("silent")
	if snap.State != "crashed" {
		t.Fatalf("state = %q, want crashed", snap.State)
	}
	if !strings.Contains(snap.Error, "did not become ready") {
		t.Fatalf("snapshot error should name the readiness timeout, got %q", snap.Error)
	}
}

// TestHealthyServiceSnapshotHasNoErrorKey pins the `omitempty` contract: a
// running service's JSON must stay byte-identical to what it was before the
// field existed, so no consumer can start keying off a present-but-empty
// `error`.
func TestHealthyServiceSnapshotHasNoErrorKey(t *testing.T) {
	socketPath := filepath.Join(shortTempDir(t), "up.sock")
	l, err := net.Listen("unix", socketPath)
	if err != nil {
		t.Fatalf("listen unix: %v", err)
	}
	t.Cleanup(func() { _ = l.Close() })

	svc := newTestService("healthy", []string{"/bin/sh", "-c", "exit 0"}, UnixProbe{Path: socketPath})
	sup := &Supervisor{services: []*Service{svc}, env: testChildEnv(t), logDir: t.TempDir()}
	t.Cleanup(sup.relays.Wait)

	ctx, cancel := context.WithCancel(context.Background())
	// Stop the watchdog goroutine StartAll arms before the test's listener dies.
	defer func() { cancel(); sup.StopAll() }()

	if err := sup.StartAll(ctx); err != nil {
		t.Fatalf("StartAll: %v", err)
	}

	snap := sup.Get("healthy")
	if snap.State != "running" {
		t.Fatalf("state = %q, want running", snap.State)
	}
	if snap.Error != "" {
		t.Fatalf("healthy service should carry no error, got %q", snap.Error)
	}

	encoded, err := json.Marshal(snap)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	if got, want := string(encoded), `{"name":"healthy","state":"running"}`; got != want {
		t.Fatalf("healthy JSON = %s, want %s", got, want)
	}
}

// TestRecoveryClearsReason: reaching ServiceRunning drops a stale reason, so a
// service the watchdog brought back never keeps advertising the crash it
// already recovered from.
func TestRecoveryClearsReason(t *testing.T) {
	svc := newTestService("flappy", nil, UnixProbe{Path: "/nonexistent"})
	svc.setCrashed(context.DeadlineExceeded)
	if svc.snapshot().Error == "" {
		t.Fatal("setCrashed should record a reason")
	}
	svc.setState(ServiceRunning)
	if got := svc.snapshot().Error; got != "" {
		t.Fatalf("running service should have no reason, got %q", got)
	}
}

// TestUnixProbeAnswersWithoutWaitingOnTheService pins why ReadyProbe takes no
// timeout: against a listener that never accepts (a frozen or thawing daemon),
// a Unix-socket dial is the kernel's answer at once — connected while the
// backlog has room, then refused — never a wait the probe would need a
// deadline for. (2026-12-12: a 1.5 s deadline around this dial "timed out" for
// all four database services at once after a wake from hibernation, while the
// daemons ran, because the gateway itself was not scheduled.)
func TestUnixProbeAnswersWithoutWaitingOnTheService(t *testing.T) {
	dir, err := os.MkdirTemp("", "probe") // short: sun_path caps a socket path at 104 bytes
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	path := filepath.Join(dir, "s.sock")
	l, err := net.Listen("unix", path)
	if err != nil {
		t.Fatal(err)
	}
	probe := UnixProbe{Path: path}
	var conns []net.Conn
	t.Cleanup(func() {
		for _, c := range conns {
			_ = c.Close()
		}
	})
	// check runs one probe and fails the test, rather than hang it, if the
	// probe ever waits.
	check := func(i int) error {
		done := make(chan error, 1)
		go func() { done <- probe.Check() }()
		select {
		case err := <-done:
			return err
		case <-time.After(5 * time.Second):
			t.Fatalf("probe %d waited 5 s on a listener that never accepts", i)
			return nil
		}
	}
	refused := false
	for i := 0; i < 4096 && !refused; i++ {
		err := check(i)
		if err != nil {
			// The backlog is full: ECONNREFUSED on darwin, EAGAIN on Linux.
			// Anything else (EMFILE) would pass this test for the wrong reason.
			if !errors.Is(err, syscall.ECONNREFUSED) && !errors.Is(err, syscall.EAGAIN) {
				t.Fatalf("probe %d: %v, want refused", i, err)
			}
			refused = true
			continue
		}
		// Hold a connection in the backlog, as a probe's closed one may not be.
		c, err := net.Dial("unix", path)
		if err != nil {
			if !errors.Is(err, syscall.ECONNREFUSED) && !errors.Is(err, syscall.EAGAIN) {
				t.Fatalf("holding connection %d: %v", i, err)
			}
			continue
		}
		conns = append(conns, c)
	}
	if !refused {
		t.Fatalf("a listener that never accepts was never refused")
	}
	_ = l.Close()
	if err := probe.Check(); err == nil {
		t.Fatalf("probe of a closed listener answered")
	}
}

func TestParseReadyProbeRefusesTCP(t *testing.T) {
	if _, err := parseReadyProbe(json.RawMessage(`{"tcp":"127.0.0.1:5432"}`)); err == nil {
		t.Fatalf("a tcp probe parsed: it would need a deadline, which judges the prober")
	}
	p, err := parseReadyProbe(json.RawMessage(`{"unix":"/x/.s.PGSQL.5433"}`))
	if err != nil || p.String() != "unix /x/.s.PGSQL.5433" {
		t.Fatalf("unix probe: %v %v", p, err)
	}
}
