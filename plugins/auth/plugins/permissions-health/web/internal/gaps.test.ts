import { expect, test } from "bun:test";
import { defineOAuthPermission } from "@plugins/auth/core";
import type { AuthAccountState, AuthStateValue } from "@plugins/auth/core";
import {
  accountGaps,
  accountsHealth,
  gapSentence,
  needsReconnect,
  serviceSentence,
} from "./gaps";

const nameOf = (id: string) => (id === "google" ? "Google" : id);
const connected: AuthAccountState = {
  connected: true,
  kind: "oauth2",
  credentialsConfigured: true,
};
const NONE = { state: "known" as const, requirements: [] };
const CONTACTS = "https://www.googleapis.com/auth/contacts.readonly";
const OTHER = "https://www.googleapis.com/auth/contacts.other.readonly";
const contactPhotos = {
  permission: defineOAuthPermission({
    providerId: "google",
    scopes: [CONTACTS, OTHER],
    feature: "Contact photos as sender pictures in Mail",
    whenMissing: "attention",
  }),
};
const BIGQUERY = "https://www.googleapis.com/auth/bigquery.readonly";
const cloudSpend = {
  permission: defineOAuthPermission({
    providerId: "google",
    scopes: [BIGQUERY],
    feature: "Read your Google Cloud billing export",
    whenMissing: "info",
  }),
};
const ready = (providers: AuthStateValue["providers"]) => ({
  status: "ready" as const,
  data: { providers },
  refetch: () => Promise.resolve(),
});

test("an account whose grant lacks a worktree's read-only scope needs reconnecting, named", () => {
  const status = accountsHealth(
    ready({
      google: {
        ...connected,
        ungranted: {
          main: [],
          checkouts: ["https://www.googleapis.com/auth/gmail.readonly"],
        },
      },
    }),
    NONE,
    nameOf,
  );
  expect(status).toMatchObject({
    state: "attention",
    title: "Google needs reconnecting",
  });
  expect("summary" in status && status.summary).toContain("gmail.readonly");
});

test("a scope main asked for and lacks, and a refused refresh, are gaps too", () => {
  const gaps = accountGaps(
    {
      providers: {
        google: {
          ...connected,
          ungranted: { main: ["pubsub"], checkouts: [] },
        },
        notion: { ...connected, needsReconsent: true },
        maps: { ...connected, kind: "apikey" },
      },
    },
    [],
    nameOf,
  );
  expect(gaps.map((g) => g.providerId)).toEqual(["google", "notion"]);
});

test("every account granting what is asked is ok; no accounts store is absent", () => {
  expect(
    accountsHealth(
      ready({
        google: { ...connected, ungranted: { main: [], checkouts: [] } },
      }),
      NONE,
      nameOf,
    ).state,
  ).toBe("ok");
  expect(
    accountsHealth(
      { status: "unavailable", message: "no computer" } as never,
      NONE,
      nameOf,
    ),
  ).toEqual({ state: "absent" });
  expect(
    accountsHealth(
      { status: "loading", refetch: () => Promise.resolve() },
      NONE,
      nameOf,
    ),
  ).toEqual({ state: "unknown" });
});

test("a declared requirement the grant lacks is a gap named by its feature, before anything asked", () => {
  const status = accountsHealth(
    ready({
      google: {
        ...connected,
        scopes: ["openid"],
        ungranted: { main: [], checkouts: [] },
      },
    }),
    { state: "known", requirements: [contactPhotos] },
    nameOf,
  );
  expect(status).toMatchObject({
    state: "attention",
    title: "Google needs reconnecting",
    summary:
      "Google doesn't grant: Contact photos as sender pictures in Mail. Reconnect to grant it.",
  });
});

test("a scope only asked at runtime is named by its label", () => {
  const [gap] = accountGaps(
    {
      providers: {
        google: {
          ...connected,
          scopes: [CONTACTS, OTHER],
          ungranted: {
            main: ["https://www.googleapis.com/auth/pubsub"],
            checkouts: [],
          },
        },
      },
    },
    [contactPhotos],
    nameOf,
  );
  expect(gap).toMatchObject({
    main: ["https://www.googleapis.com/auth/pubsub"],
    features: [],
    askedOnly: ["https://www.googleapis.com/auth/pubsub"],
  });
  expect(gapSentence(gap!)).toBe(
    "Google doesn't grant: pubsub. Reconnect to grant it.",
  );
});

test("a scope both declared and asked is one gap, named by its feature", () => {
  const [gap] = accountGaps(
    {
      providers: {
        google: {
          ...connected,
          scopes: [OTHER],
          ungranted: { main: [CONTACTS], checkouts: [] },
        },
      },
    },
    [contactPhotos],
    nameOf,
  );
  expect(gap).toMatchObject({
    main: [CONTACTS],
    features: ["Contact photos as sender pictures in Mail"],
    askedOnly: [],
  });
});

test("a disconnected account is no declared gap; a pending declared set is unknown, never ok", () => {
  expect(
    accountGaps(
      { providers: { google: { ...connected, connected: false } } },
      [contactPhotos],
      nameOf,
    ),
  ).toEqual([]);
  expect(
    accountsHealth(
      ready({
        google: { ...connected, ungranted: { main: [], checkouts: [] } },
      }),
      { state: "pending" },
      nameOf,
    ),
  ).toEqual({ state: "unknown" });
});

test("a requirement whose switch failed to read is unknown, named — not left checking", () => {
  expect(
    accountsHealth(
      ready({
        google: { ...connected, ungranted: { main: [], checkouts: [] } },
      }),
      {
        state: "failed",
        reason: "Back up to Google Drive",
        message: "config read failed",
      },
      nameOf,
    ),
  ).toEqual({
    state: "unknown",
    summary: 'Couldn\'t read whether "Back up to Google Drive" is on',
  });
});

const peopleOff = {
  service: "people.googleapis.com",
  title: "People API",
  activationUrl:
    "https://console.developers.google.com/apis/api/people.googleapis.com/overview?project=557239862955",
  what: "Mail's contact photos (People API people/me/connections)",
  at: 1,
};

test("an API found off is a setup, not a reconnect: named, with no reconnect sentence", () => {
  const state = {
    providers: {
      google: {
        ...connected,
        scopes: [CONTACTS, OTHER],
        ungranted: { main: [], checkouts: [] },
        servicesDisabled: [peopleOff],
      },
    },
  };
  const gaps = accountGaps(state, [contactPhotos], nameOf);
  expect(gaps).toHaveLength(1);
  expect(needsReconnect(gaps[0]!)).toBe(false);
  expect(gapSentence(gaps[0]!)).toBeNull();
  const status = accountsHealth(
    ready(state.providers),
    { state: "known", requirements: [contactPhotos] },
    nameOf,
  );
  expect(status).toMatchObject({
    state: "attention",
    title: "Google needs setup: turn on People API",
  });
  expect("summary" in status && status.summary).toBe(
    serviceSentence(gaps[0]!, peopleOff),
  );
  expect(serviceSentence(gaps[0]!, peopleOff)).toContain(
    "Mail's contact photos",
  );
});

test("an API found off beside a missing scope needs both", () => {
  const status = accountsHealth(
    ready({
      google: {
        ...connected,
        ungranted: { main: [], checkouts: [] },
        servicesDisabled: [peopleOff],
      },
    }),
    { state: "known", requirements: [contactPhotos] },
    nameOf,
  );
  expect(status).toMatchObject({
    state: "attention",
    title: "Google needs reconnecting and setup",
  });
});

test("a missing optional permission is shown in grey, never a reconnect — asked for at runtime or not", () => {
  const google = {
    ...connected,
    scopes: [CONTACTS, OTHER],
    ungranted: { main: [BIGQUERY], checkouts: [] },
  };
  const [gap] = accountGaps(
    { providers: { google } },
    [contactPhotos, cloudSpend],
    nameOf,
  );
  expect(needsReconnect(gap!)).toBe(false);
  expect(
    accountsHealth(
      ready({ google }),
      { state: "known", requirements: [contactPhotos, cloudSpend] },
      nameOf,
    ),
  ).toEqual({
    state: "info",
    marks: [],
    title: "Optional access not granted",
    summary:
      "Google doesn't grant, optional: Read your Google Cloud billing export.",
  });
});

test("an optional permission never hides one that needs attention", () => {
  const status = accountsHealth(
    ready({
      google: { ...connected, ungranted: { main: [], checkouts: [] } },
    }),
    { state: "known", requirements: [cloudSpend, contactPhotos] },
    nameOf,
  );
  expect(status).toMatchObject({
    state: "attention",
    summary:
      "Google doesn't grant: Contact photos as sender pictures in Mail. Reconnect to grant it.",
  });
});
