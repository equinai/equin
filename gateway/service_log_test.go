package main

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type answeringProbe struct{}

func (answeringProbe) Check() error   { return nil }
func (answeringProbe) String() string { return "answering" }

// ownLogService is a running service whose start command records its argv
// (one line per run) and, asked to reopen its log, opens a fresh one — as
// Postgres's start script does through pg_rotate_logfile().
func ownLogService(t *testing.T) (*Supervisor, *Service, string, string) {
	t.Helper()
	logDir := t.TempDir()
	record := filepath.Join(t.TempDir(), "argv")
	path := serviceLogPath(logDir, "db")
	script := `printf '%s\n' "$*" >> "$REC"; case "$*" in *--reopen-log*) : > "$LOG";; esac`
	svc := newTestService("db",
		[]string{"/bin/sh", "-c", "REC=" + record + " LOG=" + path + "; " + script, "sh"},
		answeringProbe{},
	)
	svc.state = ServiceRunning
	sup := &Supervisor{services: []*Service{svc}, env: testChildEnv(t), logDir: logDir}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	return sup, svc, path, record
}

func writeSized(t *testing.T, path string, size int64) {
	t.Helper()
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.Truncate(size); err != nil {
		t.Fatal(err)
	}
	_ = f.Close()
}

// A service's own log past the channel bound is shifted into the backups the
// rotating writer keeps, and the service is asked to reopen it.
func TestWatchdogRotatesAServicesOwnLogPastTheBound(t *testing.T) {
	sup, svc, path, record := ownLogService(t)
	writeSized(t, path+".1", 10)
	writeSized(t, path, maxLogBytes+1)

	if !sup.watchOnce(context.Background(), svc, nil) {
		t.Fatal("watchOnce ended the watchdog of a healthy service")
	}

	if info, err := os.Stat(path + ".1"); err != nil || info.Size() != maxLogBytes+1 {
		t.Fatalf("the full log should be %s.1, got %v %v", path, info, err)
	}
	if info, err := os.Stat(path + ".2"); err != nil || info.Size() != 10 {
		t.Fatalf("the previous backup should be %s.2, got %v %v", path, info, err)
	}
	if info, err := os.Stat(path); err != nil || info.Size() != 0 {
		t.Fatalf("the service should have reopened a fresh %s, got %v %v", path, info, err)
	}
	argv, err := os.ReadFile(record)
	if err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(string(argv)) != serviceReopenLogFlag {
		t.Fatalf("the start command should run once, with only %s, got %q", serviceReopenLogFlag, argv)
	}
}

// A log within the bound — every channel the relay writes, whose writer
// rotates before crossing it — is left alone, and no command runs.
func TestWatchdogLeavesALogWithinTheBound(t *testing.T) {
	sup, svc, path, record := ownLogService(t)
	writeSized(t, path, maxLogBytes)

	sup.watchOnce(context.Background(), svc, nil)

	if info, err := os.Stat(path); err != nil || info.Size() != maxLogBytes {
		t.Fatalf("the log should be untouched, got %v %v", info, err)
	}
	if _, err := os.Stat(path + ".1"); !os.IsNotExist(err) {
		t.Fatalf("nothing should be rotated, got %v", err)
	}
	if _, err := os.Stat(record); !os.IsNotExist(err) {
		t.Fatalf("no command should run, got %v", err)
	}
}

// A service that writes its own log is started with no sink: no --log-fd, no
// inherited fd 3, no relay — so no relay can find "no writer" and report it
// detached.
func TestAServiceWritingItsOwnLogGetsNoSink(t *testing.T) {
	logDir := t.TempDir()
	record := filepath.Join(t.TempDir(), "argv")
	sup := &Supervisor{env: testChildEnv(t), logDir: logDir}
	cfg := ServiceConfig{Name: "db", Log: serviceLogOwn, Start: []string{"/bin/sh", "-c",
		`printf '%s|' "$*" > "$0"; if [ -e /dev/fd/3 ]; then echo fd3 >> "$0"; fi`, record}}
	if _, err := sup.execStartCommand(context.Background(), cfg); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(record)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "|" {
		t.Fatalf("the start command should get no log flag and no fd 3, got %q", got)
	}
	if entries, _ := os.ReadDir(filepath.Join(logDir, serviceLogsSubdir)); len(entries) != 0 {
		t.Fatalf("no sink or relay file should be made, found %v", entries)
	}
}

// A service config with no log field writes its own log; an unknown value is
// refused at load.
func TestServiceLogModeDefaultsToOwn(t *testing.T) {
	dir := t.TempDir()
	write := func(log string) string {
		p := filepath.Join(dir, "database.json")
		field := ""
		if log != "" {
			field = `,"log":"` + log + `"`
		}
		body := `{"services":[{"name":"db","start":["/usr/bin/true"],"ready":{"unix":"/x"}` + field + `}]}`
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	sup, err := NewSupervisor(write(""), testChildEnv(t), dir, dir)
	if err != nil {
		t.Fatal(err)
	}
	if got := sup.services[0].config.Log; got != serviceLogOwn {
		t.Fatalf("log = %q, want %q", got, serviceLogOwn)
	}
	if _, err := NewSupervisor(write("file"), testChildEnv(t), dir, dir); err == nil {
		t.Fatal("an unknown log mode should be refused")
	}
}
