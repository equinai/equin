import type { z } from "zod";
import { defineServerContribution } from "@plugins/framework/plugins/server-core/core";
import type {
  ConversationId,
  TaskId,
} from "@plugins/tasks/plugins/task-ids/core";
import {
  PERMISSION_ID_RE,
  type GrantLevel,
  type GrantScope,
  type PermissionLevel,
  type SignedScope,
} from "../../core";
import type { _privilegedGrants } from "./tables";

/** One row of `privileged_grants`: an answered (or waiting) request for one permission. */
export type GrantRecord = typeof _privilegedGrants.$inferSelect;

/**
 * How long a grant of a permission lasts:
 * - `window` — minutes the agent asks for (a default, a cap), closed early by
 *   a hand-back, the session's end or the user;
 * - `once` — one act equin does itself as the user approves it ({@link OneAct}):
 *   nothing is handed to the agent but its result;
 * - `call` — one exact call the agent makes (a guard bypass);
 * - `task` — until the task settles.
 *
 * `window` and `once` are granted today: a request for a permission of another
 * lifetime is refused, saying so.
 */
export type PermissionLifetime<S extends GrantScope = GrantScope> =
  | { kind: "window"; defaultMinutes: number; maxMinutes: number }
  | ({ kind: "once"; defaultMinutes: number; maxMinutes: number } & OneAct<S>)
  | { kind: "call" }
  | { kind: "task" };

/**
 * The act a `once` permission approves. Its minutes are the longest it may
 * run. Whatever it starts ends by calling the machine half's `finishOnce`,
 * once, whether the act worked, failed or was lost: that closes the grant and
 * tells the agent.
 */
export interface OneAct<S extends GrantScope> {
  /** Hand the approved act to a durable job. Must not wait for it. A throw closes the grant with nothing done. */
  start(grant: GrantRecord, scope: S): Promise<void>;
  /** The user's Close now. `stopping`: its end calls `finishOnce`. `not-running`: nothing will, so the grant is closed here. */
  stop(grant: GrantRecord): Promise<"stopping" | "not-running">;
}

/** Who asks: the conversation, its task, and its checkout (the attempt id a worktree is named after). Never the agent's word. */
export interface PermissionAsker {
  conversationId: ConversationId;
  taskId: TaskId;
  checkout: string;
}

/** What a request's input resolved to: the scope the grant stores, or why not. */
export type ResolvedScope<S> =
  | { kind: "scope"; scope: S }
  | { kind: "refused"; message: string }
  /** The user already allows it for good: nobody is asked, `message` says what to do now. */
  | { kind: "held"; message: string };

/**
 * A permission the launcher applies, as an agent's process starts: a folder on
 * its write list. So a running agent has it only once it is restarted, which
 * the turn telling it does — sent after its current turn ends, since one typed
 * into a running turn restarts nothing. Whichever backend launched the agent
 * takes the request (its launches read its own record), not only main's.
 */
export interface AtNextStart<S extends GrantScope> {
  /** Make the grant real for the agent's next start, before anything is told. A throw closes the grant, and the user reads why. */
  open(grant: GrantRecord, scope: S, expiresAt: Date): Promise<void>;
  /** The user closed it (Close now): take it back from the agent's next start on. Done before the close is recorded or told; a throw leaves the grant open, and the user reads why. */
  closeByUser(grant: GrantRecord): Promise<void>;
  /**
   * What the user's "Always allow" does, offered beside a one-time Allow on a
   * request a click approves — never on a signed one, nor once the user raised
   * the permission to Touch ID. Null: not offered.
   */
  always: {
    /** Let every agent, from its next start on. A throw as `open`'s. */
    allow(grant: GrantRecord, scope: S): Promise<void>;
    /** The body of the wake-up turn: what the agent may do now. */
    opened(scope: S): string;
  } | null;
}

/** What an agent is handed when its grant opens. */
export interface OpenedGrant {
  /** When it ends, ISO. */
  until: string;
  /** The bearer token of a `credential: "token"` permission; null otherwise. */
  token: string | null;
}

/**
 * Who decides, and what that level needs — so a permission that could not be
 * asked for does not compile. The permission's, never the request's: an agent
 * cannot ask for a lower one, and the user may raise it to Touch ID
 * (Settings → Permissions). `level` is a function when it depends on the scope
 * (a folder under `~/Downloads` approved, `~/.ssh` signed); it is fixed on the
 * grant when it is asked.
 *
 * - `noted` needs `noteWith`; a grant level needs `signedScope`, `approved`
 *   too: the user may raise it, and it is then signed.
 * - A function that may answer `noted` needs both.
 */
export type PermissionDecision<S extends GrantScope> =
  | {
      level: "signed";
      signedScope: SignScope<S>;
      /**
       * A plain click approves while main has no approver passkey at all (and
       * the browser cannot make one). Only for a permission main itself
       * enforces: a verifier elsewhere checks a signature a click never makes.
       */
      signedFallback?: "click-while-no-passkey";
      noteWith?: undefined;
    }
  | {
      level: "approved" | ((scope: S) => GrantLevel);
      signedScope: SignScope<S>;
      signedFallback?: undefined;
      noteWith?: undefined;
    }
  | {
      level: "noted";
      noteWith: NoteWith<S>;
      signedScope?: undefined;
      signedFallback?: undefined;
    }
  | {
      level: (scope: S) => PermissionLevel;
      signedScope: SignScope<S>;
      noteWith: NoteWith<S>;
      signedFallback?: undefined;
    };

/**
 * What the statement signs about the scope (its `scope` minus `notAfter`).
 * Whoever verifies the signature elsewhere reads these keys, so they are a
 * wire format: changing them changes the signed bytes.
 */
type SignScope<S> = (
  scope: S,
  asker: { conversationId: string; taskId: string },
) => SignedScope;

/**
 * What the agent runs instead of asking (a guard's bypass command).
 * `request_permission` answers a noted permission with it: an agent never
 * waits on the user for something it can note.
 */
type NoteWith<S> = (scope: S) => string;

/** What every permission declares, whatever its level. */
interface PermissionBase<S extends GrantScope, I> {
  /** `<area>.<name>` (`PERMISSION_ID_RE`). A signed permission's statement carries it as `kind`. */
  id: string;
  /** What it unlocks, in one line for the user, as Settings → Permissions lists it: "Change main, your own instance". */
  summary: string;
  /** What a grant is for. Validates a scope before it is stored, and every typed read (`scopeOf`). */
  scope: z.ZodType<S>;
  /**
   * When the agent must not choose the whole scope: `input` is what it passes,
   * `resolve` fills the rest from who asks and from main's own records (its
   * checkout, a server's id and name), or refuses in words. Absent: the agent
   * passes the scope itself.
   */
  ask?: {
    input: z.ZodType<I>;
    resolve(input: I, asker: PermissionAsker): Promise<ResolvedScope<S>>;
  };
  /** The grant in a few words, as the health report's row and its id chip read it: "Write to main". */
  title(scope: S): string;
  /** The line the user reads, as the end of "An agent asks to …": "change main". */
  subject(scope: S): string;
  lifetime: PermissionLifetime<S>;
  /**
   * The exact text the user approves, when `subject` cannot hold it (a whole
   * command). Shown whole, and a surface that has no room for it offers no
   * Approve.
   */
  verbatim?(scope: S): string;
  /**
   * When to ask and what the scope's fields are: this permission's paragraph
   * of `request_permission`'s description.
   */
  guidance: string;
  /**
   * Where what happens under a grant is kept, for the user to read on it:
   * `writes` — main counts and audits each one (`countWrite`, the audit's
   * `write.allowed`), and the card lists them; `{ elsewhere }` — a sentence:
   * "Every command, in the box's journal". Absent: only its request and its
   * answer are recorded.
   */
  recorded?: "writes" | { elsewhere: string };
  /** How the agent uses the grant now it is open: the body of its wake-up turn (its header and the hand-back line are the engine's). */
  opened(grant: GrantRecord, scope: S, opened: OpenedGrant): string;
  /** What holds once it is closed, as one sentence: "Its token no longer writes to main." */
  afterClose(scope: S): string;
  /**
   * A grant of this permission opened, closed, or was written under: tell
   * whoever shows or enforces it elsewhere. Called after the change is
   * committed; must not throw into the caller (detach and report).
   */
  onChange?(grant: GrantRecord): void;
}

/**
 * A permission: one declared kind of thing an agent cannot do by default.
 * Declared ONCE, by the plugin that enforces it, and contributed
 * (`Permissions.Permission`): the request tool, the records, the approval,
 * what the agent is told and what the user reads all follow the declaration
 * and name no permission.
 *
 * `S` is the scope a grant stores; `I` what the agent passes as `scope` to
 * `request_permission` (the same, unless `ask` resolves one into the other).
 */
export type PermissionDeclaration<S extends GrantScope, I = S> = PermissionBase<
  S,
  I
> &
  PermissionDecision<S> &
  PermissionHandOver<S>;

/** How a grant reaches the agent: a token it sends back, a restart, or (neither) its enforcer asking. */
type PermissionHandOver<S extends GrantScope> =
  | {
      /**
       * `token`: opening mints a bearer token (only its hash is stored) the
       * agent is handed once and sends back; found by `findGrantByToken`.
       * Absent: a signed grant keeps the signed assertion, and its enforcer
       * asks main (or verifies the signature itself).
       */
      credential?: "token";
      atNextStart?: undefined;
    }
  | { credential?: undefined; atNextStart: AtNextStart<S> };

/** A declared permission: its declaration, and the typed read of a grant's scope. */
export type Permission<S extends GrantScope, I = S> = PermissionDeclaration<
  S,
  I
> & {
  /** `grant`'s scope, parsed by this permission's schema. Throws when the grant is another permission's, or its stored scope does not parse (a broken row). */
  scopeOf(grant: Pick<GrantRecord, "id" | "permission" | "scope">): S;
};

/** A permission whose scope types the caller does not know (the engine's view). */
// `any`: the registry holds permissions of every scope type; each function is called only with what its own schema parsed.
export type AnyPermission = Permission<any, any>;

/**
 * Declare a permission. What its level needs is checked by tsc
 * ({@link PermissionDecision}); a malformed id is refused here.
 */
export function definePermission<S extends GrantScope, I = S>(
  decl: PermissionDeclaration<S, I>,
): Permission<S, I> {
  if (!PERMISSION_ID_RE.test(decl.id))
    throw new Error(
      `definePermission: "${decl.id}" is not a permission id (<area>.<name>, lowercase)`,
    );
  return {
    ...decl,
    scopeOf(grant) {
      if (grant.permission !== decl.id)
        throw new Error(
          `grant ${grant.id} is a ${grant.permission} grant, not ${decl.id}`,
        );
      const parsed = decl.scope.safeParse(grant.scope);
      if (!parsed.success)
        throw new Error(
          `grant ${grant.id}: its stored scope is not a ${decl.id} scope: ${parsed.error.message}`,
        );
      return parsed.data;
    },
  };
}

/**
 * The permission registry. A plugin contributes each permission it enforces:
 * `contributions: [Permissions.Permission(boxWindow)]` in its server barrel.
 */
export const Permissions = {
  Permission: defineServerContribution<AnyPermission>(
    "privileged-access.permission",
    { docLabel: (p) => p.id },
  ),
};

/** Every declared permission, read at CALL time (plugins register at boot), by id. Two declarations of one id throw. */
export function listPermissions(): readonly AnyPermission[] {
  const all = Permissions.Permission.getContributions();
  const seen = new Set<string>();
  for (const p of all) {
    if (seen.has(p.id)) throw new Error(`permission ${p.id} is declared twice`);
    seen.add(p.id);
  }
  return [...all].sort((a, b) => a.id.localeCompare(b.id));
}

/** The declared permission `id`, or null: its plugin is not in this build (a grant asked before it left keeps its own words — `title`, `subject`). */
export function findPermission(id: string): AnyPermission | null {
  return listPermissions().find((p) => p.id === id) ?? null;
}

/** The level `permission` declares for `scope` (the user's raise is `levels.ts`'s). */
export function declaredLevel(
  permission: AnyPermission,
  scope: GrantScope,
): PermissionLevel {
  return typeof permission.level === "function"
    ? (permission.level as (scope: GrantScope) => PermissionLevel)(scope)
    : permission.level;
}

/** Tell each grant's permission it changed (opened, closed, written under): `onChange`, for those that declare one. */
export function notifyGrantsChanged(grants: readonly GrantRecord[]): void {
  for (const grant of grants)
    findPermission(grant.permission)?.onChange?.(grant);
}
