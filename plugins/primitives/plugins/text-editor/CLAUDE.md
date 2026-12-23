# text-editor

Generic Lexical-based rich text editor primitive — an extensible shell where
plugins inject features via the `TextEditor.Plugin` slot; its inline tokens
are the families registered with `token-extension/web`'s `registerTokenFamily`
— one registry with every read surface.

The editor manages two-way markdown-to-Lexical sync, submit behavior
(Enter / Cmd+Enter), and accepts an optional `bottomSlot` prop for UI
rendered inside the LexicalComposer boundary below the text area (so
slot components can call `useLexicalComposerContext()`).

Every editor is one image gallery (`overlay/image-viewer`'s `<ImageGallery>`):
the images its tokens draw (pasted images) open one viewer that steps through
all of them with ← / →.

Feature-specific behaviors live in sub-plugins that contribute via the
Plugin slot.

The box is themable end to end: its corners are the shape group's
`radiusCard` (`rounded-card`), its padding the density group's `padComposer`
(none by default), the editable text's and placeholder's padding
`padComposerText` (`xs` × `sm` by default), and its fill the palette's
`composer` (transparent, or `input` at 30% in dark mode, by default). A
`bottomSlot` row that wants the text's inset reads `padComposerActions`
(`p-composer-actions`), as the prompt editor's action row does.

To give ONE field a different box (a hero prompt), wrap it in a sub-theme
that sets these tokens (`defineSubTheme` + `ThemeEngine.SubTheme` +
`<Theme name={subThemeScope(…)} surface="none">`, see
[`ui/theme-engine`](../../../ui/plugins/theme-engine/CLAUDE.md#sub-themes-a-region-that-wears-a-few-values-on-top)) —
never a look prop or a className. Home's New app prompt is the example
(`apps/home/new-app`, `newAppPromptTheme`).

## `PromptMarkdown` — text a person writes for an agent

Anything a person writes FOR AN AGENT is written in this editor, never a
ui-kit `Textarea` / `Input`: only the editor takes pasted images and files and
draws chips. `core/` makes that the type, not a rule to remember:

- `PromptMarkdown` is a branded string; `PromptMarkdownSchema`
  (`z.string().brand<"PromptMarkdown", "inout">()`) declares it in an
  endpoint body (`.check(z.maxLength(n))` keeps the brand). A body field of
  that schema has no spelling that takes a `Textarea`'s `e.target.value` — a
  plain `string` is a tsc error at the `mutateAsync` / `fetchEndpoint` call
  (rung 1/2 of "Fix the cause": the wrong call does not compile). The bodies
  so declared: a conversation turn, an AskUserQuestion answer (both paths),
  a decision's note, a proposal's decision note.
- **The editor is the producer**: `onChange`, a kept binding's value (a store
  whose schema is `PromptMarkdownSchema` — pin it with
  `defineStore<PromptMarkdown>` / `defineKept<PromptMarkdown>`),
  `useTakeMarkdownWith` and `useReadMarkdown` hand out `PromptMarkdown`.
- Helpers that keep the brand: `EMPTY_PROMPT`, `trimPrompt`, `isBlankPrompt`.
- Text that did not come out of the editor just now says where it came
  from: `writtenPrompt(text)` — the code wrote it (a fixed instruction, a
  template from config, a `<go>` choice the agent offered, the code's framing
  around the user's parts); `storedPrompt(text)` — a prompt read back from
  where one was kept (a stopped turn's rewound text, an answer parsed back
  from the transcript). Neither is ever called on a plain field's text.
- The server resolves it: `deliverEventTurn` (`tasks/orchestration/message`)
  takes the user's parts as `PromptMarkdown` and resolves their attachment
  refs itself; the turn / answer handlers call `resolvePromptAttachments`.

## Node extensions

A `NodeExtension` is the one declaration that makes a token round-trip — this
editor's name for the shared `InlineTokenExtension` (see the `token-extension`
sub-plugin, which derives the (de)serialization pair from one node
declaration). The editor core applies that registry on **every** way text
enters the editor, so an extension is never wired per-entry-point:

- the `value` prop round-trip (`applyMarkdownToEditor`),
- the imperative caret insert (`insertRef` → `$insertMarkdownSnippet`),
- **paste** (`TokenPastePlugin`) — pasted text carrying an extension token
  materializes the node instead of landing as literal characters. It gates on
  `hasToken`, so a paste with no token falls through untouched to
  Lexical's default handler, and it sits at `COMMAND_PRIORITY_LOW`: below the
  image/file paste handlers, above the default insert.

### The registry is read at CALL time, and folds in lazy sources

The registry is `token-extension/web`'s (`registerTokenFamily` takes a family
— its editor half AND its required read half, how `<Markdown>` draws the same
token; `registerTokenFamilySource` takes a LOOKUP, called afresh on every
read). There is no editor-only registration: that is what let the editor draw
a chip every read surface showed as raw text. The source form exists for a plugin whose token
set is itself a registry — the `inline-chip` sub-plugin's chips, which fill in
as the plugin tiers load. Registering a finished list there would freeze whatever had
loaded at that instant, and the rest of the chips would render as plain
characters with nothing failing.

So `getNodeExtensions()` must never be memoized by a caller, and the editor
reads it at render / at insert time rather than holding a snapshot. (Both halves
come from `token-extension`'s `createSourcedRegistry`, sited there so the page
editor's registry can share one implementation of the call-time rule.)

This replaced a `TextEditorSlots.NodeExtensions` SLOT, whose contributions were
readable only through a React hook: that confined the extension set to render,
and the same idea could not be mirrored into the page editor at all, whose
registry readers are headless.

### Tokens that span lines

The value round-trip is one paragraph per source line, so a token is normally
one line. A family registered with `spansLines: true` is scanned over the
WHOLE text first (`$tokenizedTextLines`): its token is one node in the line it
starts on, and the text after it continues that line. Serialization and the
caret mapping measure a node by its serialized length, so nothing else changes.
Opt-in, because a one-line pattern written with `[\s\S]*?` would otherwise
start matching across lines.

## The caret

- **A `value` re-apply carries the caret.** The rebuild destroys the selection
  and Lexical parks it at the *start*, so `applyMarkdownToEditor` captures it as
  raw-source offsets and restores it. With none worth carrying (a restore into
  an untouched editor) it lands at the END — where a draft is continued.
- **An unfocused editor keeps no caret.** A value applied while the focus is
  elsewhere leaves the state's selection null: a caret left there is written
  to the DOM by the next untagged update, and a DOM selection inside a
  contenteditable focuses it (stealing the focus, scrolling every ancestor —
  a phone's keyboard rises). An insert into a caret-less editor appends at
  the end.
- **`useInsertMarkdown` is the only insert**, for the toolbar affordances and
  the `insertRef` handle alike. Never hand-roll `selection.insertText`: it
  leaves a literal `\n` inside a text node, which has no caret rect the browser
  can place, and skips the extension deserialization.
- **An inserted quote starts on its own line** (`$insertMarkdownSnippet`): a
  snippet starting with `>` gets a line break when the caret's line has text,
  and one ending in a quote gets a blank line before the text that follows. A
  caller passes the quote alone and never looks at the caret.

## Provisional text (`useProvisionalText`)

Text drawn in the field that is not part of it yet — the words a dictation
engine heard but has not settled (`prompt-editor/voice-input`'s mic).
`show(text)` draws it faintly at the caret (`""` removes it), `settle(text)`
replaces it with real text through the one insert, as one undoable step.

- It is a `ProvisionalTextNode` — an inline decorator every editor registers,
  so the caret never enters it and typing never lands in it.
- **Never part of the value**: the serializer and the caret mapping skip it
  (`markdown.ts`), so `onChange`, a kept draft and a submit never carry it.
  Showing it changes no markdown, adds no undo entry and takes no focus.
- One live node per editor: `ProvisionalTextPlugin` removes any other that
  appears (an undo restoring a state taken while it showed).

## Sub-plugins

- **`paste-images`** — Image paste/drop support. Registers an `ImageNode`
  extension and contributes the paste/drop Lexical command handler via
  `TextEditor.Plugin`. Also owns the attachment markdown helpers
  (`extractAttachmentIds`, `rewriteAttachmentMarkdown`, etc.).
- **`pasted-text`** — A large paste becomes a folded, editable pasted block,
  sent as a `<pasted_content>` tag. Its token spans lines: see "Tokens that
  span lines" above.
- **`inline-chip`** — Inline chips (`att-…`, `<ui-context>`): `inlineChip()`
  declares one, and one generic node renders every declared chip in every
  `TextEditor` and on read surfaces. See its `CLAUDE.md`.

<!-- AUTOGENERATED:BEGIN — do not edit; regenerated by `./equin build` -->

## Plugin reference

- Description: Generic Lexical-based rich text editor primitive — the prompt field: what it hands out (onChange, its kept value, useTakeMarkdownWith / useReadMarkdown) is PromptMarkdown (core), the only text an endpoint taking a person's words for an agent accepts. Plugins inject behaviors via the Plugin slot; its inline tokens are the families registered with token-extension/web's registerTokenFamily (one registry with every read surface).
- Web:
  - Slots: `TextEditorSlots.Plugin`
  - Slot contributors:
    - `TextEditorSlots.Plugin` ← `active-data.go`
    - `TextEditorSlots.Plugin` ← `primitives.text-editor.paste-images`
    - `TextEditorSlots.Plugin` ← `primitives.text-editor.pasted-text`
  - Uses:
    - `primitives/css/fill.Fill`
    - `primitives/css/line.Line`
    - `primitives/css/rigid.rigidClass`
    - `primitives/css/spacing.Stack`
    - `primitives/css/ui-kit.cn`
    - `primitives/css/ui-kit.controlsGapClassFor`
    - `primitives/css/ui-kit.useControlSize`
    - `primitives/css/yield.yieldClass`
    - `primitives/dom/auto-scroll.unownedScroller`
    - `primitives/latest-ref.useLatestRef`
    - `primitives/lazy-component.lazyComponent`
    - `primitives/overlay/image-viewer.ImageGallery`
    - `primitives/slot-render.defineRenderSlot`
    - `primitives/text-editor/decorator-nav.DecoratorNavPlugin`
    - `primitives/text-editor/token-extension.tokenFamilies`
    - `primitives/text-editor/token-extension/node.TokenBoundaryPlugin`
    - `primitives/text-editor/token-extension/node.TokenPastePlugin`
    - `primitives/undo-redo.localUndoProps`
  - Exports (types):
    - `ComposerBoxEdge`
    - `NodeClasses`
    - `NodeExtension`
    - `TextEditorOptions`
    - `TextEditorPluginProps`
    - `TextEditorProps`
    - `TextEditorText`
  - Exports (values):
    - `ComposerActions`
    - `ComposerBox`
    - `ComposerLine`
    - `ComposerText`
    - `SUBMIT_KEY_COMMAND`
    - `TextEditor`
    - `TextEditorSlots`
    - `useInsertMarkdown`
    - `useNodeClasses`
    - `useProvisionalText`
    - `useReadMarkdown`
    - `useTakeMarkdownWith`
- Cross-plugin:
  - Uses tokens:
    - `ui/tokens/color-palette --composer`
    - `ui/tokens/color-palette --faint-foreground`
    - `ui/tokens/color-palette --foreground`
    - `ui/tokens/color-palette --input`
    - `ui/tokens/color-palette --primary`
    - `ui/tokens/color-palette --warning`
    - `ui/tokens/density --pad-composer`
    - `ui/tokens/density --pad-composer-actions`
    - `ui/tokens/density --pad-composer-text`
    - `ui/tokens/density --space-smd`
    - `ui/tokens/shape --radius-card`
    - `ui/tokens/type-scale --font-scale`
    - `ui/tokens/type-scale --font-size-body`
    - `ui/tokens/type-scale --font-weight-normal`
    - `ui/tokens/type-scale --line-height-body`
  - Imported by: 27 plugins — full list in [REFERENCE.md](./REFERENCE.md)
    - `conversations` ×11
    - `primitives` ×6
    - `tasks` ×5
    - `active-data` ×2
    - `apps/website/improve`
    - `hints/ask`
    - `screenshot`
- Exemptions:
  - Exempts itself from: `react-compiler:no-silent-skips` — `web/components/text-editor-impl.tsx` (debt)
- Core:
  - Exports (types): `PromptMarkdown`
  - Exports (values):
    - `EMPTY_PROMPT`
    - `isBlankPrompt`
    - `PromptMarkdownSchema`
    - `storedPrompt`
    - `trimPrompt`
    - `writtenPrompt`
- Sub-plugins:
  - **`caret-motion`** — The caret-crossing channel for Lexical editors: a mover that relocates a caret ACROSS something announces it in the direction of travel, and every consumer of a synthesized caret position observes…
  - **`caret-trigger`** — Caret-anchored trigger primitive for Lexical editors: derives open-state from editor text and a single-owner arbiter.
  - **`clipboard-event`** — clipboardEventOf: the ClipboardEvent a Lexical PASTE / COPY / CUT command carries, or null — their payloads are unions (an InputEvent paste, a keyboard-dispatched copy) and only a ClipboardEvent…
  - **`composer`** [1 sub-plugin] — Composer field: a TextEditor whose control bar lives INSIDE its own border, via the editor's bottomSlot. One box, one focus ring, one density.
  - **`decorator-nav`** — Caret crossing over inline decorator nodes for Lexical editors: one ArrowLeft/ArrowRight steps to the far side instead of stalling on the contenteditable=false span.
  - **`inline-chip`** — Inline chips for every text surface: inlineChip() declares one (a self-certifying pattern, the surfaces it belongs on, and the component that renders it) and records it in a module registry; one…
  - **`paste-images`** [exempt] — File paste/drop/pick support for the text editor. Uploads files via the attachments primitive and renders them inline: an image as a thumbnail chip that opens the full-window image viewer, any other…
  - **`pasted-text`** — A large paste (10+ lines or 1000+ characters) in any text editor becomes a pasted block: a folded box with a 'Pasted log / code / JSON / text' header and its line count, unfolding on click to its…
  - **`token-extension`** [1 sub-plugin] — The one registry of inline token families for text addressed to an agent: registerTokenFamily({ id, node, pattern, spansLines?, read }) — the editor half (pattern ⨯ node) and the REQUIRED read half…

<!-- AUTOGENERATED:END -->
