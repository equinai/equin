// keeper — run a program, and end everything it started when it is over.
//
//   keeper <parent> <record> <program> [args…]
//
// <parent> is the caller's own pid: a keeper whose parent is already another
// process starts nothing. Runs <program> as the leader of a session of its own
// and waits. When the program exits, when the keeper's own parent dies (SIGKILL
// included) or when the keeper is sent SIGTERM / SIGINT / SIGHUP, it SIGKILLs
// every process the program started, at any depth, then exits as the program
// did (its code, or its signal).
//
// WHICH processes are the program's is the kernel's answer, never a name or a
// guess. The keeper first makes itself its own RESPONSIBLE process
// (`responsibility_spawnattrs_setdisclaim`, what packages/spawn-disclaim uses):
// from then on every descendant names it as responsible, inherited across
// fork, exec, setsid and being reparented to launchd (measured 2026-12-23).
// The answer holds only while the responsible process lives, which is why the
// keeper outlives the program instead of being replaced by it. A process is
// ended when
//   - the kernel says this keeper is responsible for it, or
//   - it is in the program's own process group (a descendant that disclaimed
//     itself but stayed there). The program is reaped only after the sweep, so
//     that group id cannot have been given to anyone else.
// Not reached: a descendant that both disclaimed itself and left the group; one
// that became another account's altogether, which could not be signalled (one
// that is only setuid still has this account as its real user, and is reached);
// and one that forks and exits without end, always between two listings.
//
// <record> is written for the caller, one line each:
//   program <pid> <start µs>   as soon as the program's process exists
//   left <pid> <command line>  a process that was still running, now killed
//   refused <pid> <command>    one the system would not let the keeper end
//   swept                      the sweep is over: the list is complete
//
// A keeper that cannot do its job says why on stderr and exits 127 before the
// program runs.

#include <errno.h>
#include <fcntl.h>
#include <libproc.h>
#include <mach-o/dyld.h>
#include <signal.h>
#include <spawn.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/event.h>
#include <sys/resource.h>
#include <sys/sysctl.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

extern char **environ;

extern int responsibility_spawnattrs_setdisclaim(posix_spawnattr_t *attrs,
                                                 int disclaim)
    __attribute__((weak_import));
extern pid_t responsibility_get_pid_responsible_for_pid(pid_t pid)
    __attribute__((weak_import));

// argv[1] of the second, disclaimed start; the rest is as given.
#define KEPT "--kept"
// A killed process is gone in milliseconds; one stuck in the kernel is named.
#define SWEEP_BOUND_NS (10ULL * 1000 * 1000 * 1000)
#define SWEEP_PAUSE_US 2000
// A process that forks and exits while the list is being read shows as dying,
// its child not at all: one empty pass proves nothing (34 to 86 of 100 such
// daemonizing programs escaped it, 2026-12-23; none escaped two).
#define EMPTY_PASSES 3
#define MAX_SEEN 4096

static const int ENDING[] = {SIGTERM, SIGINT, SIGHUP};
#define ENDING_COUNT (sizeof ENDING / sizeof *ENDING)

static void fail(const char *what, int err) {
  fprintf(stderr, "keeper: %s: %s\n", what, strerror(err));
  _exit(127);
}

// ---- the record -----------------------------------------------------------

static int record_fd = -1;

// Best effort once the program runs: a full disk must not stop the sweep.
static void record(const char *kind, pid_t pid, const char *text) {
  char line[1200];
  int n = pid > 0 ? snprintf(line, sizeof line, "%s %d%s%s\n", kind, (int)pid,
                             text ? " " : "", text ? text : "")
                  : snprintf(line, sizeof line, "%s\n", kind);
  if (n >= (int)sizeof line) {
    n = sizeof line - 1;
    line[n - 1] = '\n';
  }
  if (write(record_fd, line, (size_t)n) != n)
    fprintf(stderr, "keeper: the record could not be written: %s\n",
            strerror(errno));
}

// The command line, one space between arguments; the short name when the
// kernel will not tell it.
static void command_of(const struct kinfo_proc *p, char *out, size_t size) {
  static char buf[1024 * 1024];
  size_t len = sizeof buf;
  int mib[] = {CTL_KERN, KERN_PROCARGS2, p->kp_proc.p_pid};
  snprintf(out, size, "(%s)", p->kp_proc.p_comm);
  if (sysctl(mib, 3, buf, &len, NULL, 0) != 0 || len <= sizeof(int)) return;
  int argc;
  memcpy(&argc, buf, sizeof argc);
  char *at = buf + sizeof argc, *end = buf + len;
  while (at < end && *at) at++;   // the executable's path
  while (at < end && !*at) at++;  // its padding
  size_t n = 0;
  for (int i = 0; i < argc && at < end && n + 2 < size; i++) {
    if (i > 0) out[n++] = ' ';
    for (; at < end && *at; at++)
      if (n + 1 < size) out[n++] = (*at == '\n' || *at == '\r') ? ' ' : *at;
    at++;
  }
  if (n > 0) out[n] = '\0';
}

// ---- the sweep ------------------------------------------------------------

static struct kinfo_proc *list_processes(size_t *count) {
  int mib[] = {CTL_KERN, KERN_PROC, KERN_PROC_ALL};
  for (int attempt = 0; attempt < 8; attempt++) {
    size_t len = 0;
    if (sysctl(mib, 3, NULL, &len, NULL, 0) != 0) return NULL;
    len += 64 * sizeof(struct kinfo_proc);
    struct kinfo_proc *all = malloc(len);
    if (!all) return NULL;
    if (sysctl(mib, 3, all, &len, NULL, 0) == 0) {
      *count = len / sizeof *all;
      return all;
    }
    free(all);  // the list outgrew the buffer: ask again
  }
  return NULL;
}

static bool is_programs(const struct kinfo_proc *p, pid_t program) {
  pid_t pid = p->kp_proc.p_pid;
  if (pid <= 1 || pid == getpid()) return false;
  if (p->kp_proc.p_stat == SZOMB || (p->kp_proc.p_flag & P_WEXIT)) return false;
  if (pid == program || p->kp_eproc.e_pgid == program) return true;
  // Another account's, by its effective and its real user: it could not be
  // signalled, and inside an OS sandbox the kernel may refuse, and log, the
  // question.
  if (p->kp_eproc.e_ucred.cr_uid != geteuid() &&
      p->kp_eproc.e_pcred.p_ruid != getuid())
    return false;
  return responsibility_get_pid_responsible_for_pid(pid) == getpid();
}

// SIGKILL all that is the program's until EMPTY_PASSES in a row find none: one
// that forked between the listing and its kill left a child for the next.
static void sweep(pid_t program) {
  static pid_t seen[MAX_SEEN];
  size_t seen_count = 0;
  int empty = 0;
  uint64_t from = clock_gettime_nsec_np(CLOCK_UPTIME_RAW);
  for (;;) {
    size_t count = 0;
    struct kinfo_proc *all = list_processes(&count);
    if (!all) {
      fprintf(stderr, "keeper: the processes could not be listed: %s\n",
              strerror(errno));
      killpg(program, SIGKILL);
      return;
    }
    size_t alive = 0;
    bool last = clock_gettime_nsec_np(CLOCK_UPTIME_RAW) - from >= SWEEP_BOUND_NS;
    for (size_t i = 0; i < count; i++) {
      const struct kinfo_proc *p = &all[i];
      if (!is_programs(p, program)) continue;
      pid_t pid = p->kp_proc.p_pid;
      alive++;
      bool known = pid == program;  // the program itself was not left behind
      for (size_t s = 0; s < seen_count && !known; s++) known = seen[s] == pid;
      char command[1024];
      if (!known || last) command_of(p, command, sizeof command);
      int refused = kill(pid, SIGKILL) == 0 ? 0 : errno;
      if (refused == ESRCH) continue;
      if (!known && !refused) {
        if (seen_count < MAX_SEEN) seen[seen_count++] = pid;
        record("left", pid, command);
      }
      if (last) record("refused", pid, command);
    }
    free(all);
    empty = alive == 0 ? empty + 1 : 0;
    if (empty == EMPTY_PASSES) {
      record("swept", 0, NULL);
      return;
    }
    if (last && alive > 0) {
      fprintf(stderr, "keeper: %zu process(es) could not be ended\n", alive);
      return;
    }
    usleep(SWEEP_PAUSE_US);
  }
}

// ---- running the program --------------------------------------------------

// Exit as the program did.
static void exit_as(int status) {
  if (WIFSIGNALED(status)) {
    int sig = WTERMSIG(status);
    struct rlimit none = {0, 0};
    setrlimit(RLIMIT_CORE, &none);
    signal(sig, SIG_DFL);
    sigset_t set;
    sigemptyset(&set);
    sigaddset(&set, sig);
    sigprocmask(SIG_UNBLOCK, &set, NULL);
    kill(getpid(), sig);
    _exit(128 + sig);
  }
  _exit(WEXITSTATUS(status));
}

static pid_t start(char **argv, const sigset_t *mask, sig_t *handlers) {
  pid_t pid = fork();
  if (pid != 0) return pid;
  setsid();
  for (size_t i = 0; i < ENDING_COUNT; i++) signal(ENDING[i], handlers[i]);
  sigprocmask(SIG_SETMASK, mask, NULL);
  execvp(argv[0], argv);
  fprintf(stderr, "keeper: cannot run %s: %s\n", argv[0], strerror(errno));
  _exit(127);
}

static int keep(pid_t parent, const char *record_path, char **program_argv) {
  // Out of the caller's group: a signal to that whole group must not take the
  // one process that would end the others.
  setsid();
  record_fd = open(record_path, O_WRONLY | O_CREAT | O_APPEND | O_CLOEXEC, 0600);
  if (record_fd < 0) fail(record_path, errno);
  int queue = kqueue();
  if (queue < 0) fail("kqueue", errno);

  // Blocked and read from the queue. The program gets the mask and the ignored
  // signals it would have had.
  sig_t handlers[ENDING_COUNT];
  sigset_t ending, before;
  sigemptyset(&ending);
  for (size_t i = 0; i < ENDING_COUNT; i++) sigaddset(&ending, ENDING[i]);
  sigprocmask(SIG_BLOCK, &ending, &before);
  struct kevent change;
  for (size_t i = 0; i < ENDING_COUNT; i++) {
    handlers[i] = signal(ENDING[i], SIG_DFL);
    EV_SET(&change, ENDING[i], EVFILT_SIGNAL, EV_ADD, 0, 0, NULL);
    if (kevent(queue, &change, 1, NULL, 0, NULL) != 0) fail("kevent", errno);
  }
  EV_SET(&change, parent, EVFILT_PROC, EV_ADD, NOTE_EXIT, 0, NULL);
  bool orphaned = kevent(queue, &change, 1, NULL, 0, NULL) != 0;
  if (orphaned && errno != ESRCH) fail("watching the parent", errno);
  // Checked after the watches are armed: an exit or a signal from before them is
  // seen here, one from after them in the queue. Nothing has been started yet.
  if (orphaned || getppid() != parent) return 0;
  sigset_t pending;
  sigpending(&pending);
  for (size_t i = 0; i < ENDING_COUNT; i++)
    if (sigismember(&pending, ENDING[i])) {
      sigprocmask(SIG_UNBLOCK, &ending, NULL);  // ends the keeper by it
      _exit(128 + ENDING[i]);
    }

  pid_t program = start(program_argv, &before, handlers);
  if (program < 0) fail("fork", errno);
  // With its start time: a pid alone could later be another process's.
  char started[32] = "0";
  struct proc_bsdinfo info;
  if (proc_pidinfo(program, PROC_PIDTBSDINFO, 0, &info, sizeof info) ==
      sizeof info)
    snprintf(started, sizeof started, "%llu",
             (unsigned long long)info.pbi_start_tvsec * 1000000ULL +
                 (unsigned long long)info.pbi_start_tvusec);
  record("program", program, started);

  EV_SET(&change, program, EVFILT_PROC, EV_ADD, NOTE_EXIT, 0, NULL);
  // ESRCH: it has exited already, and is this keeper's to reap.
  if (kevent(queue, &change, 1, NULL, 0, NULL) == 0) {
    struct kevent event;
    while (kevent(queue, NULL, 0, &event, 1, NULL) < 0 && errno == EINTR) {
    }
  } else if (errno != ESRCH) {
    fprintf(stderr, "keeper: watching the program: %s\n", strerror(errno));
  }
  // Whatever woke it — the program's exit, the parent's, a signal — the run is
  // over. The program stays unreaped until the sweep is done: its pid, so its
  // group's id, is nobody else's.
  sweep(program);
  int status = 0;
  while (waitpid(program, &status, 0) < 0)
    if (errno != EINTR) fail("waitpid", errno);
  exit_as(status);
  return 0;
}

int main(int argc, char **argv) {
  if (argc >= 5 && strcmp(argv[1], KEPT) == 0)
    return keep((pid_t)atoi(argv[2]), argv[3], argv + 4);
  if (argc < 4 || atoi(argv[1]) <= 1) {
    fprintf(stderr, "usage: keeper <parent> <record> <program> [args…]\n");
    _exit(127);
  }
  if (!responsibility_spawnattrs_setdisclaim ||
      !responsibility_get_pid_responsible_for_pid) {
    fprintf(stderr, "keeper: this macOS's libSystem has no responsibility SPI\n");
    _exit(127);
  }
  char self[PROC_PIDPATHINFO_MAXSIZE];
  uint32_t size = sizeof self;
  if (_NSGetExecutablePath(self, &size) != 0) fail("its own path", ENAMETOOLONG);

  // Start again as its own responsible process, in place (same pid, stdio).
  char **again = calloc((size_t)argc + 2, sizeof *again);
  if (!again) fail("calloc", errno);
  again[0] = argv[0];
  again[1] = KEPT;
  for (int i = 1; i < argc; i++) again[i + 1] = argv[i];
  posix_spawnattr_t attrs;
  int rc = posix_spawnattr_init(&attrs);
  if (rc == 0) rc = responsibility_spawnattrs_setdisclaim(&attrs, 1);
  if (rc == 0) rc = posix_spawnattr_setflags(&attrs, POSIX_SPAWN_SETEXEC);
  if (rc == 0) rc = posix_spawn(NULL, self, NULL, &attrs, again, environ);
  fail("starting again, disclaimed", rc);
}
