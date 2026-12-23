import { describe, expect, test } from "bun:test";
import {
  DENIAL_MARKER,
  confirmedRefusal,
  parseKernelDenials,
  refusalRecorded,
} from "./denials";
import { sandboxRefusalOf } from "./refusal";

const logged = (...messages: string[]) =>
  [
    ...messages.map((eventMessage) => JSON.stringify({ eventMessage })),
    '{"count":3,"finished":1}',
    "",
  ].join("\n");

// Startup noise every sandboxed command logs.
const NOISE =
  "Sandbox: zsh(1) deny(1) sysctl-read kern.iossupportversion\nCMD64_x_SBX";

function confirm(
  output: string,
  command: string,
  messages: string[],
  failed = false,
) {
  return confirmedRefusal({
    refusal: sandboxRefusalOf(output, failed)!,
    output,
    failed,
    command,
    denials: parseKernelDenials(logged(NOISE, ...messages)),
  });
}

describe("parseKernelDenials", () => {
  test("the measured shapes", () => {
    expect(
      parseKernelDenials(
        logged(
          "Sandbox: touch(24068) deny(1) file-write-create /h/u/my file\nCMD64_x_SBX",
          "System Policy: mkdir(23601) deny(1) file-write-create /usr/x",
          "1 duplicate report for Sandbox: zsh(24376) deny(1) forbidden-exec-sugid",
          "something else",
        ),
      ),
    ).toEqual([
      {
        process: "touch",
        operation: "file-write-create",
        target: "/h/u/my file",
      },
      { process: "mkdir", operation: "file-write-create", target: "/usr/x" },
      { process: "zsh", operation: "forbidden-exec-sugid", target: null },
    ]);
  });
});

describe("confirmedRefusal", () => {
  const line = "mkdir: /usr/a-1: Operation not permitted";

  test("a refusal line only printed is none (report-1797982535-2mguk1)", () => {
    expect(confirm(line, "cat transcript.jsonl", [])).toBeNull();
    // Another agent's denial in the same seconds does not confirm it.
    expect(
      confirm(line, "cat transcript.jsonl", [
        "Sandbox: touch(9) deny(1) file-write-create /h/u/other",
        "Sandbox: touch(9) deny(1) file-write-create /usr/a-12",
      ]),
    ).toBeNull();
  });

  test("a denied path the output names", () => {
    expect(
      confirm(line, "mkdir /usr/a-1; echo ok", [
        "System Policy: mkdir(9) deny(1) file-write-create /usr/a-1",
      ])?.paths,
    ).toEqual(["/usr/a-1"]);
  });

  test("the path is the kernel's: a relative name, a rename's target", () => {
    expect(
      confirm("mkdir: x: Operation not permitted", "cd ~; mkdir x", [
        "Sandbox: mkdir(9) deny(1) file-write-create /h/u/x",
      ])?.paths,
    ).toEqual(["/h/u/x"]);
    expect(
      confirm(
        "mv: rename /tmp/a to /h/u/b: Operation not permitted",
        "mv /tmp/a ~/b",
        ["Sandbox: mv(9) deny(1) file-write-create /h/u/b"],
        true,
      )?.paths,
    ).toEqual(["/h/u/b"]);
  });

  test("lines naming no path: the command's own path, else unconfirmed", () => {
    const bare = "PermissionError: [Errno 1] Operation not permitted";
    const denied = "Sandbox: Python(9) deny(1) file-write-create /h/u/s.sock";
    expect(
      confirm(bare, "python3 -c \"s.bind('/h/u/s.sock')\"", [denied])?.paths,
    ).toEqual(["/h/u/s.sock"]);
    expect(confirm(bare, "python3 bind.py", [denied])).toMatchObject({
      paths: [],
      operation: null,
    });
    expect(confirm(bare, "cat out.txt", [])).toBeNull();
    expect(
      confirm("(eval):1: operation not permitted: ps", "ps", [
        "Sandbox: zsh(9) deny(1) forbidden-exec-sugid",
      ])?.paths,
    ).toEqual([]);
  });

  test("a program that may not run, by its path, in each caller's wording", () => {
    const by = (name: string) =>
      `Sandbox: ${name}(9) deny(1) forbidden-exec-sugid`;
    for (const [line, name] of [
      ["bash: /bin/ps: Operation not permitted", "bash"],
      ["/tmp/p.sh: line 2: /bin/ps: Operation not permitted", "bash"],
      ["(eval):8: operation not permitted: /bin/ps", "zsh"],
      [
        "PermissionError: [Errno 1] Operation not permitted: '/bin/ps'",
        "Python",
      ],
    ]) {
      expect(confirm(line!, "./p.sh", [by(name!)], true)?.operation).toBe(
        "forbidden-exec-sugid",
      );
      expect(confirm(line!, "./p.sh", [], true)).toBeNull();
    }
    // Another agent's `ps` does not confirm a quoted write.
    expect(confirm(line, "cat log", [by("bash")])).toBeNull();
  });

  test("a signal from a script, whose line names the script", () => {
    expect(
      confirm(
        "/tmp/p.sh: line 4: kill: (1) - Operation not permitted",
        "./p.sh",
        ["Sandbox: bash(9) deny(1) signal"],
        true,
      ),
    ).not.toBeNull();
  });

  test("a temp file beside the path the tool names (sed -i)", () => {
    expect(
      confirm(
        "sed: /h/u/f: Operation not permitted",
        "sed -i '' s/a/b/ /h/u/f",
        ["Sandbox: sed(9) deny(1) file-write-create /h/u/.!123!f"],
        true,
      )?.paths,
    ).toEqual(["/h/u/.!123!f"]);
  });

  test("another process's denied read of the same file name confirms nothing", () => {
    expect(
      confirm(line, "cat config", [
        "Sandbox: git(9) deny(1) file-read-data /h/u/.ssh/config",
        "Sandbox: Foo(9) deny(1) process-info-pidinfo",
      ]),
    ).toBeNull();
  });

  test("a link into /private, and a path with a blank", () => {
    expect(
      confirm(
        "PermissionError: [Errno 1] Operation not permitted: '/var/db/my f'",
        "python3 x.py",
        ["Sandbox: Python(9) deny(1) file-write-create /private/var/db/my f"],
        true,
      )?.paths,
    ).toEqual(["/private/var/db/my f"]);
  });

  test("an unquoted path with a blank", () => {
    expect(
      confirm("mkdir: /h/u/my dir: Operation not permitted", "mkdir $D", [
        "Sandbox: mkdir(9) deny(1) file-write-create /h/u/my dir",
      ])?.paths,
    ).toEqual(["/h/u/my dir"]);
  });

  test("the marker of the read itself, or another agent's, confirms nothing", () => {
    const marker = `Sandbox: touch(9) deny(1) file-write-create ${DENIAL_MARKER}1`;
    for (const quoted of [
      "(eval):1: operation not permitted: ps",
      "PermissionError: [Errno 1] Operation not permitted",
    ])
      expect(confirm(quoted, "cat log", [marker])).toBeNull();
  });

  test("a path given through a link", () => {
    expect(
      confirm("touch: /h/u/link/x: Operation not permitted", "touch $F", [
        "Sandbox: touch(9) deny(1) file-write-create /Volumes/D/real/x",
      ])?.paths,
    ).toEqual(["/Volumes/D/real/x"]);
  });
});

describe("what was denied (report-1797985998-izah2h)", () => {
  // Other processes' denials, there in any second of a busy machine.
  const OTHERS = [
    "Sandbox: perl(9) deny(1) forbidden-exec-sugid",
    "Sandbox: touch(9) deny(1) file-write-create /h/u/other",
    "Sandbox: zsh(9) deny(1) file-write-create /h/u/other2",
    "Sandbox: Chrome(9) deny(1) mach-register x",
  ];
  const PS = "Sandbox: zsh(9) deny(1) forbidden-exec-sugid";
  const cases: [line: string, denied: string, operation: string][] = [
    [
      "(eval):1: operation not permitted: ps",
      "Sandbox: zsh(9) deny(1) forbidden-exec-sugid\nCMD64_x_SBX",
      "forbidden-exec-sugid",
    ],
    [
      "taskpolicy: setpriority(): Operation not permitted",
      "Sandbox: taskpolicy(9) deny(1) system-sched self\nCMD64_x_SBX",
      "system-sched",
    ],
    [
      "renice: 1: setpriority: Operation not permitted",
      "Sandbox: renice(9) deny(1) system-sched others",
      "system-sched",
    ],
    [
      "PermissionError: [Errno 1] Operation not permitted",
      "Sandbox: Python(9) deny(1) signal initproc",
      "signal",
    ],
    [
      "error: unable to unlink old '.claude/skills/plan/SKILL.md': Operation not permitted",
      "Sandbox: git(9) deny(1) file-write-unlink /h/u/repo/wt/.claude/skills/plan/SKILL.md",
      "file-write-unlink",
    ],
  ];
  test("the operation is the stopped process's own, among others'", () => {
    for (const [line, denied, operation] of cases)
      expect(confirm(line, "x", [...OTHERS, denied], true)?.operation).toBe(
        operation,
      );
  });

  test("a line nothing recorded is about: no guess from others' denials", () => {
    for (const line of [
      "Error: spawn EPERM: operation not permitted",
      "touch: .claude/skills/x: Operation not permitted",
      "PermissionError: [Errno 1] Operation not permitted: 'ps'",
    ])
      expect(confirm(line, "x", [...OTHERS, PS], true)?.operation).toBeNull();
  });

  test("a redirection zsh refused is no `ps`, whoever ran one", () => {
    const line = "(eval):1: operation not permitted: /h/u/f";
    expect(confirm(line, "echo > ~/f", [...OTHERS, PS])).toBeNull();
    expect(
      confirm("(eval):1: operation not permitted: .claude/x", "x", [PS])
        ?.operation,
    ).toBeNull();
  });

  test("a line about a file is never someone's `ps`", () => {
    for (const [line, name] of [
      ["bash: line 1: /h/u/f: Operation not permitted", "bash"],
      [
        "PermissionError: [Errno 1] Operation not permitted: '/h/u/f'",
        "python3.12",
      ],
      ["cp: /sbin/foo: Operation not permitted", "zsh"],
      ["(eval):1: operation not permitted: /usr/local/bin/foo", "zsh"],
    ])
      expect(
        confirm(
          line!,
          "x",
          [`Sandbox: ${name!}(9) deny(1) forbidden-exec-sugid`],
          true,
        ),
      ).toBeNull();
  });

  test("a refused connection, by its tool", () => {
    expect(
      confirm("ping: sendto: Operation not permitted", "ping 1.1.1.1", [
        ...OTHERS,
        "Sandbox: ping(9) deny(1) network-outbound 1.1.1.1:0",
      ]),
    ).toMatchObject({ paths: [], operation: "network-outbound" });
  });

  test("a limit and a refused write in one call: the write, once it is recorded", () => {
    const out =
      "(eval):1: operation not permitted: ps\nmkdir: /h/u/x: Operation not permitted";
    const at = (messages: string[]) => ({
      refusal: sandboxRefusalOf(out, true)!,
      output: out,
      failed: true,
      command: "ps; mkdir ~/x",
      denials: parseKernelDenials(logged(...messages)),
    });
    expect(refusalRecorded(at([PS]))).toBe(false);
    const both = at([PS, "Sandbox: mkdir(9) deny(1) file-write-create /h/u/x"]);
    expect(refusalRecorded(both)).toBe(true);
    expect(confirmedRefusal(both)).toMatchObject({
      paths: ["/h/u/x"],
      operation: "file-write-create",
    });
  });

  test("recorded only by a denial that is about the call: anyone else's settles nothing", () => {
    const recorded = (line: string, messages: string[]) =>
      refusalRecorded({
        refusal: sandboxRefusalOf(line, true)!,
        output: line,
        failed: true,
        command: "x",
        denials: parseKernelDenials(logged(NOISE, ...messages)),
      });
    for (const [line, denied] of cases) {
      expect(recorded(line, OTHERS)).toBe(false);
      expect(recorded(line, [...OTHERS, denied])).toBe(true);
    }
  });
});
