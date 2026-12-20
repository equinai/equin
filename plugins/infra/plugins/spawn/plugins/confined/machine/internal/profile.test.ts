import { describe, expect, test } from "bun:test";
import { ancestorsOf, confinedProfile } from "./profile";

describe("ancestorsOf", () => {
  test("every strict ancestor but the root, once", () => {
    expect(ancestorsOf(["/a/b/c", "/a/b/d", "/x"])).toEqual(["/a", "/a/b"]);
  });
});

describe("confinedProfile", () => {
  const profile = confinedProfile({
    readOnly: ["/opt/app"],
    workDir: "/private/tmp/work",
    socketDir: "/private/tmp/s",
    machServices: ["com.example.service"],
  });

  test("a path never appears in the profile text, only as a parameter", () => {
    expect(profile.text).not.toContain("/opt/app");
    expect(profile.text).not.toContain("/private/tmp/work");
    expect(profile.text).not.toContain("com.example.service");
    const values = profile.params.map(([, value]) => value);
    expect(values).toContain("/opt/app");
    expect(values).toContain("/private/tmp/work");
    expect(values).toContain("com.example.service");
  });

  test("every parameter the text reads is passed, under a distinct name", () => {
    const read = [...profile.text.matchAll(/\(param "([A-Z0-9]+)"\)/g)].map(
      (m) => m[1],
    );
    const names = profile.params.map(([name]) => name);
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(read)).toEqual(new Set(names));
  });

  test("a hostile path cannot add a rule", () => {
    const hostile = confinedProfile({
      readOnly: ['/a") (allow default) ("'],
      workDir: "/w",
      socketDir: undefined,
      machServices: [],
    });
    expect(hostile.text).not.toContain("allow default");
  });

  test("denies by default, the network, and the homes after the system allows", () => {
    expect(profile.text).toContain("(deny default)");
    expect(profile.text).toContain("(deny network*)");
    const lines = profile.text.split("\n");
    const deny = lines.findIndex((l) => l.startsWith("(deny file-read*"));
    const reallow = lines.findIndex((l) =>
      l.startsWith("(allow file-read* (subpath (param"),
    );
    expect(deny).toBeGreaterThan(0);
    expect(reallow).toBeGreaterThan(deny);
  });

  test("no socket folder, no network rule but the deny", () => {
    const plain = confinedProfile({
      readOnly: ["/opt/app"],
      workDir: "/w",
      socketDir: undefined,
      machServices: [],
    });
    expect(plain.text).not.toContain("network-bind");
    expect(plain.text).not.toContain("mach-lookup");
  });
});
