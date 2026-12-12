package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"os"
	"os/exec"
	"strconv"
	"sync"
	"syscall"
	"time"
)

// Generic service supervisor. Reads a list of services from the database
// config file, starts each one, probes readiness, and arms a watchdog.
// The supervisor knows nothing about what services are — it just executes
// start commands and dials sockets.

// ServiceState is the lifecycle state of a supervised service.
type ServiceState int

const (
	ServiceStopped ServiceState = iota
	ServiceStarting
	ServiceRunning
	ServiceCrashed
	// ServiceHeld: stood down on purpose (Supervisor.Hold) — the watchdog
	// leaves it alone, whatever its probe says, until Release.
	ServiceHeld
)

func (s ServiceState) String() string {
	switch s {
	case ServiceStopped:
		return "stopped"
	case ServiceStarting:
		return "starting"
	case ServiceRunning:
		return "running"
	case ServiceCrashed:
		return "crashed"
	case ServiceHeld:
		return "held"
	default:
		return "unknown"
	}
}

// ServiceConfig is one entry in the database.json "services" array.
type ServiceConfig struct {
	Name     string          `json:"name"`
	Start    []string        `json:"start"`
	Ready    json.RawMessage `json:"ready"`
	Watchdog *WatchdogConfig `json:"watchdog"`
	// Log is where the service's daemon writes its log: serviceLogOwn (the
	// default — its own file at serviceLogPath, rotated by the watchdog,
	// service_log.go) or serviceLogPipe (into its log sink, read by a relay,
	// log_sink.go).
	Log string `json:"log,omitempty"`
	// Optional: the gateway serves without this service — the scratch
	// Postgres cluster and its PgBouncer (worktree and test databases): main
	// and its own durable cluster must serve whether or not it comes up. Its
	// start at boot or adoption runs in the background once the required
	// services are up (a first start runs initdb, and must neither delay the
	// listeners nor outlast a handover's ready deadline), and one that fails is
	// left crashed and filed as a service-down report.
	Optional bool `json:"optional,omitempty"`
}

const (
	serviceLogOwn  = "own"
	serviceLogPipe = "pipe"
)

// WatchdogConfig controls the health-check ticker for a service.
type WatchdogConfig struct {
	IntervalSec int `json:"intervalSec"`
}

// databaseConfigFile is the on-disk shape of ~/.equin/state/db-config/database.json.
// Only the "services" field is read by the supervisor.
type databaseConfigFile struct {
	Services []ServiceConfig `json:"services"`
}

// ReadyProbe checks whether a service is reachable: nil when it answered, else
// why not (the kernel's own answer — refused, no such socket), which a
// service-down report carries as what the watchdog saw.
//
// A probe takes no timeout, so a failure is always the service's own answer
// and never the prober's. A connect to a Unix socket never waits on the
// process behind it: the kernel completes it on the listener's backlog without
// an accept (a listener that stopped accepting answers "connection refused"
// once its backlog is full, at once), and fails at once with no listener. A
// deadline around it measured only whether the gateway itself got scheduled:
// on 2026-12-12, in the first seconds after a wake from hibernation, all four
// database probes "timed out" at once (the gateway, too, crawled while memory
// paged back in) and the watchdog filed four outages of daemons that were
// running all along (its start commands reattached to each one).
type ReadyProbe interface {
	Check() error
	// String names what is probed, e.g. "unix /path/.s.PGSQL.5433".
	String() string
}

// UnixProbe dials a Unix domain socket.
type UnixProbe struct{ Path string }

// Check dials with no deadline: the dial cannot block on the service (see
// ReadyProbe). Go's socket is non-blocking, so even Linux's full-backlog case
// fails with EAGAIN rather than waiting.
func (p UnixProbe) Check() error {
	c, err := net.Dial("unix", p.Path)
	if err != nil {
		return err
	}
	_ = c.Close()
	return nil
}

func (p UnixProbe) String() string { return "unix " + p.Path }

// Service is one supervised process.
type Service struct {
	config  ServiceConfig
	probe   ReadyProbe
	mu      sync.Mutex
	state   ServiceState
	lastErr string // why the service last crashed; empty unless state is Crashed
	// runningSince is when the service last reached ServiceRunning: how long
	// it had been up when a watchdog found it down.
	runningSince time.Time
	watchStop    chan struct{}
	// hold is why and since when the service is held; nil unless state is
	// ServiceHeld.
	hold *ServiceHold
	// logDetached: the service's output cannot be re-attached by a relay
	// (log_sink.go) — reported once, and no more relays are started for it
	// until its next start command runs.
	logDetached bool
	// starts counts start commands run (attachSink): a relay's finding is
	// about the daemon of the start it was taken under, and a later start
	// makes it stale.
	starts uint64

	// opMu serializes what acts on the daemon itself: one watchdog check
	// (probe, then re-start), a hold, a release. So a hold that lands while
	// the watchdog is mid-recovery waits that recovery out instead of being
	// overwritten by it, and no watchdog re-start begins once a hold is set.
	opMu sync.Mutex
}

// ServiceHold is a held service's hold, as /gateway/services shows it.
type ServiceHold struct {
	Reason string    `json:"reason"`
	Since  time.Time `json:"since"`
}

// setState transitions the service. Reaching ServiceRunning clears lastErr here
// rather than at each call site: a running service by definition has no
// outstanding failure, and centralizing the clear means a future transition
// cannot forget it and leave a stale reason attached to a healthy service.
// Crash transitions go through setCrashed, which carries the reason.
func (s *Service) setState(st ServiceState) {
	s.mu.Lock()
	s.state = st
	if st == ServiceRunning {
		s.lastErr = ""
		s.runningSince = time.Now()
	}
	s.mu.Unlock()
}

// setCrashed marks the service crashed together with the error that caused it,
// atomically. A `crashed` state with no reason is a value no consumer can act
// on — the launcher and /gateway/services both need the text, not just the fact.
func (s *Service) setCrashed(err error) {
	s.mu.Lock()
	s.state = ServiceCrashed
	s.lastErr = err.Error()
	s.mu.Unlock()
}

func (s *Service) getState() ServiceState {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.state
}

// snapshot reads state and lastErr under one lock, so the reported reason
// always belongs to the reported state.
func (s *Service) snapshot() ServiceSnapshot {
	s.mu.Lock()
	defer s.mu.Unlock()
	snap := ServiceSnapshot{
		Name:  s.config.Name,
		State: s.state.String(),
		Error: s.lastErr,
	}
	if s.hold != nil {
		h := *s.hold
		snap.Held = &h
	}
	return snap
}

// ServiceSnapshot is the JSON shape returned by /gateway/services.
type ServiceSnapshot struct {
	Name  string `json:"name"`
	State string `json:"state"`
	// omitempty keeps a healthy service's JSON byte-identical to what it was
	// before the field existed — consumers only ever see `error` on a failure.
	Error string `json:"error,omitempty"`
	// Held: why and since when the service is held (state "held"); omitted
	// otherwise, so a healthy service's JSON stays as it was.
	Held *ServiceHold `json:"held,omitempty"`
}

// Supervisor manages a set of services read from database.json.
type Supervisor struct {
	services []*Service
	// env is the declared base environment every start command runs with (see
	// env.go). Postgres and PgBouncer are daemons that outlive the command, so
	// whatever they inherit they keep for the life of the cluster.
	env ChildEnv
	// logDir is the gateway's -log-dir: each service's log is
	// serviceLogPath(logDir, name), written through a detached relay
	// (logrelay.go) or by the daemon itself and rotated by the watchdog
	// (service_log.go).
	logDir string
	// outboxDir is the gateway's -report-outbox-dir: a service the watchdog
	// finds down mid-session is filed there (service_report.go).
	outboxDir string
	// startCommandTimeout bounds one run of a start command
	// (defaultStartCommandTimeout; tests shorten it).
	startCommandTimeout time.Duration

	// optionalDone is closed once the optional services StartAll / AdoptAll
	// left to the background have each started or been filed (nil before).
	optionalDone chan struct{}

	// runCtx is the context StartAll / AdoptAll ran under — the gateway's
	// life — which a Release's start and the watchdog it re-arms run under,
	// rather than the releasing request's.
	ctxMu  sync.Mutex
	runCtx context.Context

	// gate is the generation's lifecycle gate (nil: none): a hold or a release
	// is a lifecycle transition, so a handover's frozen state — which carries
	// the holds (HeldServices) — never races one.
	gate *lifecycleGate

	// relays counts the relays this gateway follows (followRelay): each ends
	// with its daemon, long after a start. Tests wait on it before deleting
	// a relay's directory; the gateway itself never waits for one.
	relays sync.WaitGroup
}

const (
	defaultWatchdogInterval = 2 * time.Second
	startReadyTimeout       = 30 * time.Second
	probeInterval           = 500 * time.Millisecond

	// defaultStartCommandTimeout bounds a start command we do not control
	// (bun, pg_ctl, initdb, whatever a future service runs). It is NOT what
	// keeps the known start scripts finite — each bounds its own waits (pg_ctl
	// -t 30, PgBouncer's 30 s readiness loop, the cluster session's 60 s
	// per-call deadline), and their worst case is well inside it. It catches
	// the next unbounded wait nobody has found yet, and says so: the error
	// names the bound and carries the output so far, so the outage is filed
	// with it (service-down) instead of the watchdog blocking forever.
	defaultStartCommandTimeout = 5 * time.Minute
	// startCommandWaitDelay is how long the command's output pipe may stay
	// open after the command itself exits: a process it started that kept
	// the pipe as its stdout/stderr (a daemon that never detached its stdio)
	// would otherwise hold CombinedOutput open for the daemon's whole life.
	startCommandWaitDelay = 5 * time.Second
)

// NewSupervisor reads the config file and builds the supervisor. If the file
// is missing or has no services, the supervisor is empty (nothing to manage).
// env is the environment every service start command runs with; logDir is
// where each service's output channel lives; outboxDir is the report outbox a
// mid-session outage is filed into.
func NewSupervisor(configPath string, env ChildEnv, logDir, outboxDir string) (*Supervisor, error) {
	data, err := os.ReadFile(configPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			slog.Info("supervisor: no database config file; no services to manage", "path", configPath)
			return &Supervisor{env: env, logDir: logDir, outboxDir: outboxDir}, nil
		}
		return nil, fmt.Errorf("supervisor: read config: %w", err)
	}

	var cfg databaseConfigFile
	if err := json.Unmarshal(data, &cfg); err != nil {
		return nil, fmt.Errorf("supervisor: parse config: %w", err)
	}

	sup := &Supervisor{env: env, logDir: logDir, outboxDir: outboxDir}
	for _, sc := range cfg.Services {
		probe, err := parseReadyProbe(sc.Ready)
		if err != nil {
			return nil, fmt.Errorf("supervisor: service %q: %w", sc.Name, err)
		}
		switch sc.Log {
		case "":
			sc.Log = serviceLogOwn
		case serviceLogOwn, serviceLogPipe:
		default:
			return nil, fmt.Errorf("supervisor: service %q: log must be %q or %q, got %q", sc.Name, serviceLogOwn, serviceLogPipe, sc.Log)
		}
		sup.services = append(sup.services, &Service{
			config: sc,
			probe:  probe,
			state:  ServiceStopped,
		})
	}
	return sup, nil
}

func parseReadyProbe(raw json.RawMessage) (ReadyProbe, error) {
	var shape map[string]string
	if err := json.Unmarshal(raw, &shape); err != nil {
		return nil, fmt.Errorf("parse ready probe: %w", err)
	}
	// Unix sockets only: a TCP connect can wait on its peer, so a TCP probe
	// would need a deadline, and a deadline judges the prober (ReadyProbe).
	if p, ok := shape["unix"]; ok {
		return UnixProbe{Path: p}, nil
	}
	return nil, fmt.Errorf("ready probe must have a \"unix\" key")
}

// StartAll starts every service sequentially: exec start command, wait for
// readiness, arm watchdog.
func (sup *Supervisor) StartAll(ctx context.Context) error {
	sup.setRunCtx(ctx)
	var optional []*Service
	for _, svc := range sup.services {
		if svc.config.Optional {
			optional = append(optional, svc)
			continue
		}
		if err := sup.startOrFile(ctx, svc); err != nil {
			return err
		}
	}
	sup.startInBackground(ctx, optional)
	return nil
}

// startInBackground starts the optional services, in their order, off the
// boot path: StartAll / AdoptAll return without waiting for them, so "the
// gateway is listening" still implies every REQUIRED service came up. Each
// failure is filed by startOrFile. Each start is a lifecycle transition, so a
// handover's freeze waits it out. Done is closed when all have settled (tests
// wait on it).
func (sup *Supervisor) startInBackground(ctx context.Context, svcs []*Service) {
	done := make(chan struct{})
	sup.optionalDone = done
	go func() {
		defer close(done)
		for _, svc := range svcs {
			// A lifecycle transition, like a hold or a release: a handover's
			// freeze waits for a start in flight, so a successor never adopts
			// a service its predecessor is still starting (it would find the
			// start script's lifecycle lock busy and file it crashed).
			release, err := sup.gate.enter(ctx)
			if err != nil {
				// Handed over (the successor adopts it) or shutting down.
				return
			}
			// Never an error: an optional service's failure is filed, not returned.
			_ = sup.startOrFile(ctx, svc)
			release()
		}
	}()
}

// startOrFile starts a service at boot or adoption: a required one's failure
// is the caller's (fatal); an optional one's is left crashed (startService
// recorded why) and filed as a service-down report, and nil is returned so
// the gateway goes on to serve.
func (sup *Supervisor) startOrFile(ctx context.Context, svc *Service) error {
	detectedAt := time.Now()
	out, err := sup.startServiceOutput(ctx, svc)
	if err == nil {
		return nil
	}
	if !svc.config.Optional || ctx.Err() != nil {
		return fmt.Errorf("service %q: %w", svc.config.Name, err)
	}
	slog.Error("supervisor: optional service failed to start; serving without it", "name", svc.config.Name, "err", err)
	outage := sup.newOutage(svc, err, detectedAt)
	sup.reportServiceDown(outage.settle(outcomeCrashed, time.Now(), out, err))
	return nil
}

// AdoptAll takes over services a predecessor generation supervised: one that
// answers its probe is running (its watchdog armed, no start command run);
// one that does not is started as at boot.
//
// A service the predecessor held (heldByName, from the handover's state) stays
// held: a handover is not a restart, and the holder is mid-way through what it
// held the service for (a Postgres upgrade with the cluster stopped). It is
// neither probed nor started; its watchdog is armed for after its release.
func (sup *Supervisor) AdoptAll(ctx context.Context, heldByName map[string]ServiceHold) error {
	sup.setRunCtx(ctx)
	var optional []*Service
	for _, svc := range sup.services {
		if h, ok := heldByName[svc.config.Name]; ok {
			svc.mu.Lock()
			svc.state = ServiceHeld
			svc.hold = &h
			svc.mu.Unlock()
			slog.Info("supervisor: service adopted held", "name", svc.config.Name, "reason", h.Reason)
			sup.startWatchdog(ctx, svc)
			continue
		}
		if err := svc.probe.Check(); err == nil {
			svc.setState(ServiceRunning)
			slog.Info("supervisor: service adopted", "name", svc.config.Name)
			sup.startWatchdog(ctx, svc)
			continue
		}
		if svc.config.Optional {
			optional = append(optional, svc)
			continue
		}
		if err := sup.startOrFile(ctx, svc); err != nil {
			return err
		}
	}
	sup.startInBackground(ctx, optional)
	return nil
}

func (sup *Supervisor) startService(ctx context.Context, svc *Service) error {
	_, err := sup.startServiceOutput(ctx, svc)
	return err
}

// startServiceOutput is startService, also returning the start command's
// output (what a service-down report carries).
func (sup *Supervisor) startServiceOutput(ctx context.Context, svc *Service) (string, error) {
	svc.setState(ServiceStarting)
	slog.Info("supervisor: starting service", "name", svc.config.Name)

	out, err := sup.execStartCommand(ctx, svc.config)
	if err != nil {
		svc.setCrashed(err)
		return out, err
	}

	// Verify readiness by polling the probe (the start command may return
	// before the daemon is fully reachable).
	if !waitForReady(ctx, svc.probe, startReadyTimeout) {
		err := fmt.Errorf("service did not become ready within %s", startReadyTimeout)
		svc.setCrashed(err)
		return out, err
	}

	svc.setState(ServiceRunning)
	slog.Info("supervisor: service ready", "name", svc.config.Name)
	sup.startWatchdog(ctx, svc)
	return out, nil
}

// execStartCommand runs a service's start command to completion with the
// declared base environment, set explicitly: a nil Env here used to mean the
// command — and the daemon it leaves running — inherited the gateway's whole
// environment, starter's shell and all.
//
// A service that writes its own log (the default, service_log.go) gets
// nothing more. For one whose daemon writes into a pipe (log: "pipe"), every
// start makes sure the service's log sink has a relay reading it
// (logrelay.go, attachSink): the command inherits the sink's write end as fd 3,
// named by `--log-fd 3` on its argv, and hands it to the daemon it starts as
// stdout/stderr — so the daemon never owns a log file. A start that only
// reattaches to a running daemon leaves the fd unused: the daemon already
// writes into the sink (and its relay keeps reading), or — started by an older
// gateway — writes elsewhere, which the relay's exit reports (log_sink.go).
//
// Returns the command's own output (what it did: started the daemon, or found
// it running and reattached); a failure's error carries it too.
//
// Bounded, because the watchdog and boot both wait on it: a start that never
// returns leaves its service down and unwatched with nothing filed. The
// command runs in its own process group, and at startCommandTimeout (or when
// ctx ends) the whole group is killed — its helpers (pg_ctl, initdb) with it,
// but never the daemon: a daemon detaches into its own session (pg_ctl and
// the PgBouncer script both setsid it), which is what makes it a daemon. A
// command that exits while something it started still holds its output pipe
// fails too (startCommandWaitDelay), naming that.
func (sup *Supervisor) execStartCommand(ctx context.Context, cfg ServiceConfig) (string, error) {
	if len(cfg.Start) == 0 {
		return "", fmt.Errorf("empty start command")
	}
	if cfg.Log != serviceLogPipe {
		// The daemon writes its own log file (service_log.go): no sink.
		return sup.runServiceCommand(ctx, cfg, nil, nil)
	}
	relay, logW, err := sup.attachSink(cfg.Name)
	if err != nil {
		return "", err
	}
	// Closed before the relay is released (defers run last-in first-out): it
	// then reads on through the daemon's own write end, or exits at EOF.
	defer relay.release()
	defer logW.Close()
	return sup.runServiceCommand(ctx, cfg, []string{serviceLogFdFlag, strconv.Itoa(serviceLogFd)}, []*os.File{logW})
}

// runServiceCommand runs a service's start command with extra arguments (and
// inherited files, from fd 3 on), bounded and in its own process group as
// execStartCommand describes. Also how a service is asked to reopen its own
// log file (service_log.go).
func (sup *Supervisor) runServiceCommand(ctx context.Context, cfg ServiceConfig, extraArgs []string, extraFiles []*os.File) (string, error) {
	if len(cfg.Start) == 0 {
		return "", fmt.Errorf("empty start command")
	}
	timeout := sup.startCommandTimeout
	if timeout <= 0 {
		timeout = defaultStartCommandTimeout
	}
	runCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	args := append(append([]string{}, cfg.Start[1:]...), extraArgs...)
	cmd := sup.env.CommandContext(runCtx, cfg.Start[0], args...)
	cmd.ExtraFiles = extraFiles
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error {
		// The group's id is the command's pid (Setpgid). ESRCH: it is gone.
		if err := syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL); err != nil && !errors.Is(err, syscall.ESRCH) {
			return err
		}
		return nil
	}
	cmd.WaitDelay = startCommandWaitDelay
	started := time.Now()
	out, err := cmd.CombinedOutput()
	switch {
	case errors.Is(runCtx.Err(), context.DeadlineExceeded) && ctx.Err() == nil:
		return string(out), fmt.Errorf("start command did not exit within %s (ran %s); killed it and every process in its group — a wait inside it has no bound of its own: %s",
			timeout, time.Since(started).Round(time.Millisecond), string(out))
	case errors.Is(err, exec.ErrWaitDelay):
		return string(out), fmt.Errorf("start command exited, but a process it started still held its output pipe %s later (a daemon that did not detach its stdout/stderr): %s",
			startCommandWaitDelay, string(out))
	case err != nil:
		return string(out), fmt.Errorf("start command failed: %w: %s", err, string(out))
	}
	return string(out), nil
}

func waitForReady(ctx context.Context, probe ReadyProbe, deadline time.Duration) bool {
	timer := time.NewTimer(deadline)
	defer timer.Stop()
	ticker := time.NewTicker(probeInterval)
	defer ticker.Stop()

	// Check immediately before first tick.
	if probe.Check() == nil {
		return true
	}
	for {
		select {
		case <-ctx.Done():
			return false
		case <-timer.C:
			return false
		case <-ticker.C:
			if probe.Check() == nil {
				return true
			}
		}
	}
}

// StopAll stops all watchdog goroutines. Services themselves are daemons
// and keep running — the supervisor doesn't own their process lifecycle.
func (sup *Supervisor) StopAll() {
	for _, svc := range sup.services {
		svc.mu.Lock()
		if svc.watchStop != nil {
			close(svc.watchStop)
			svc.watchStop = nil
		}
		svc.mu.Unlock()
	}
}

// List returns a snapshot of all services.
func (sup *Supervisor) List() []ServiceSnapshot {
	out := make([]ServiceSnapshot, 0, len(sup.services))
	for _, svc := range sup.services {
		out = append(out, svc.snapshot())
	}
	return out
}

// Get returns a snapshot of a single service, or nil if not found.
func (sup *Supervisor) Get(name string) *ServiceSnapshot {
	for _, svc := range sup.services {
		if svc.config.Name == name {
			snap := svc.snapshot()
			return &snap
		}
	}
	return nil
}

// ─── watchdog ────────────────────────────────────────────────

func (sup *Supervisor) startWatchdog(ctx context.Context, svc *Service) {
	svc.mu.Lock()
	if svc.watchStop != nil {
		svc.mu.Unlock()
		return
	}
	stop := make(chan struct{})
	svc.watchStop = stop
	svc.mu.Unlock()
	go sup.runWatchdog(ctx, svc, stop)
}

// runWatchdog dials the service's readiness probe on a ticker. On failure,
// attempts one re-exec of the start command; if that also fails, marks the
// service Crashed and stops watching.
//
// Either way the outage is filed as a service-down report once it settles
// (service_report.go): a service that died mid-session took every database
// connection with it, and the backends' downstream errors never name it.
func (sup *Supervisor) runWatchdog(ctx context.Context, svc *Service, stop <-chan struct{}) {
	interval := defaultWatchdogInterval
	if svc.config.Watchdog != nil && svc.config.Watchdog.IntervalSec > 0 {
		interval = time.Duration(svc.config.Watchdog.IntervalSec) * time.Second
	}

	t := time.NewTicker(interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-stop:
			return
		case <-t.C:
			if !sup.watchOnce(ctx, svc, stop) {
				return
			}
		}
	}
}

// watchOnce is one watchdog check under the service's opMu: nothing to do
// unless the service is running (a held one is left alone), else probe it and
// recover an outage. False when the service was left Crashed: the watchdog
// ends, and is cleared here — still under opMu, so a Release that follows
// arms a new one rather than finding this one's stop channel still set.
func (sup *Supervisor) watchOnce(ctx context.Context, svc *Service, stop <-chan struct{}) bool {
	svc.opMu.Lock()
	defer svc.opMu.Unlock()
	if svc.getState() != ServiceRunning {
		return true
	}
	probeErr := svc.probe.Check()
	if probeErr == nil {
		if svc.config.Log == serviceLogPipe {
			sup.checkLogSink(svc)
		} else {
			sup.rotateServiceLog(ctx, svc)
		}
		return true
	}
	if sup.recoverService(ctx, svc, probeErr) {
		return true
	}
	svc.mu.Lock()
	if svc.watchStop != nil && (<-chan struct{})(svc.watchStop) == stop {
		svc.watchStop = nil
	}
	svc.mu.Unlock()
	return false
}

// recoverService handles one outage the watchdog found: re-runs the start
// command, waits for readiness, and files the outage with how it ended.
// Returns false when the service is left Crashed (the watchdog stops).
func (sup *Supervisor) recoverService(ctx context.Context, svc *Service, probeErr error) bool {
	name := svc.config.Name
	outage := sup.newOutage(svc, probeErr, time.Now())
	slog.Error("supervisor: watchdog detected service down; attempting re-start", "name", name, "probe", svc.probe.String(), "err", probeErr)
	svc.setState(ServiceStarting)
	out, err := sup.execStartCommand(ctx, svc.config)
	if err != nil {
		if ctx.Err() != nil {
			// The gateway is shutting down and stopped the command: not the
			// service failing, so nothing settled and there is nothing to file.
			return false
		}
		slog.Error("supervisor: re-start failed; not retrying", "name", name, "err", err)
		svc.setCrashed(err)
		sup.reportServiceDown(outage.settle(outcomeCrashed, time.Now(), out, err))
		return false
	}
	if !waitForReady(ctx, svc.probe, startReadyTimeout) {
		if ctx.Err() != nil {
			// The gateway is shutting down, not the service failing: nothing
			// settled, so there is no outcome to file.
			return false
		}
		slog.Error("supervisor: re-started but service not ready; marking crashed", "name", name)
		err := fmt.Errorf("re-started but service did not become ready within %s", startReadyTimeout)
		svc.setCrashed(err)
		sup.reportServiceDown(outage.settle(outcomeCrashed, time.Now(), out, err))
		return false
	}
	svc.setState(ServiceRunning)
	slog.Info("supervisor: service re-started successfully", "name", name)
	sup.reportServiceDown(outage.settle(outcomeRecovered, time.Now(), out, nil))
	return true
}

// ─── hold / release ──────────────────────────────────────────

// ErrUnknownService: no supervised service has that name.
var ErrUnknownService = errors.New("unknown service")

// ErrServiceNotHeld: a release of a service that is not held.
var ErrServiceNotHeld = errors.New("service is not held")

// Hold stands the named service's watchdog down, so its daemon can be stopped
// on purpose (a Postgres major upgrade) without being re-started within one
// watchdog interval and filed as an outage. It does not stop the daemon: the
// holder does. Holding a held service keeps its hold and takes the new
// reason. In memory only: a gateway restart starts every service again (a
// handover carries the hold — AdoptAll).
func (sup *Supervisor) Hold(ctx context.Context, name, reason string) (ServiceSnapshot, error) {
	svc := sup.find(name)
	if svc == nil {
		return ServiceSnapshot{}, fmt.Errorf("%w: %s", ErrUnknownService, name)
	}
	release, err := sup.gate.enter(ctx)
	if err != nil {
		return ServiceSnapshot{}, err
	}
	defer release()
	// Waits out a watchdog check in flight: a recovery it already began ends
	// before the hold is set, and none begins after.
	svc.opMu.Lock()
	defer svc.opMu.Unlock()
	svc.mu.Lock()
	if svc.hold == nil {
		svc.hold = &ServiceHold{Since: time.Now()}
	}
	svc.hold.Reason = reason
	svc.state = ServiceHeld
	svc.mu.Unlock()
	slog.Info("supervisor: service held", "name", name, "reason", reason)
	return svc.snapshot(), nil
}

// Release ends a hold: runs the start command, waits for readiness and re-arms
// the watchdog — the watchdog's re-start without an outage to file, since the
// service was down on purpose. A start that fails leaves the service Crashed
// with its reason — no longer held, as it is not down on purpose any more —
// and returns the error. The start runs under the gateway's
// own context, not the caller's (ctx only bounds the wait on the lifecycle
// gate): a caller hanging up must not kill the start mid-way.
func (sup *Supervisor) Release(ctx context.Context, name string) (ServiceSnapshot, error) {
	svc := sup.find(name)
	if svc == nil {
		return ServiceSnapshot{}, fmt.Errorf("%w: %s", ErrUnknownService, name)
	}
	release, err := sup.gate.enter(ctx)
	if err != nil {
		return ServiceSnapshot{}, err
	}
	defer release()
	svc.opMu.Lock()
	defer svc.opMu.Unlock()
	svc.mu.Lock()
	if svc.state != ServiceHeld {
		svc.mu.Unlock()
		return svc.snapshot(), fmt.Errorf("%w: %s", ErrServiceNotHeld, name)
	}
	svc.hold = nil
	svc.state = ServiceStarting
	svc.mu.Unlock()
	slog.Info("supervisor: releasing held service", "name", name)
	if err := sup.startService(sup.ctx(), svc); err != nil {
		slog.Error("supervisor: held service did not come back", "name", name, "err", err)
		return svc.snapshot(), err
	}
	return svc.snapshot(), nil
}

func (sup *Supervisor) find(name string) *Service {
	for _, svc := range sup.services {
		if svc.config.Name == name {
			return svc
		}
	}
	return nil
}

func (sup *Supervisor) setRunCtx(ctx context.Context) {
	sup.ctxMu.Lock()
	sup.runCtx = ctx
	sup.ctxMu.Unlock()
}

func (sup *Supervisor) ctx() context.Context {
	sup.ctxMu.Lock()
	defer sup.ctxMu.Unlock()
	if sup.runCtx == nil {
		return context.Background()
	}
	return sup.runCtx
}

// HeldServices is every held service's hold by name, for a handover's state.
func (sup *Supervisor) HeldServices() map[string]ServiceHold {
	out := map[string]ServiceHold{}
	for _, svc := range sup.services {
		svc.mu.Lock()
		if svc.hold != nil {
			out[svc.config.Name] = *svc.hold
		}
		svc.mu.Unlock()
	}
	return out
}
