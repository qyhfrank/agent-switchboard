# Changelog

## Unreleased

## 0.5.28

- Antigravity CLI (`agy`) is a builtin application. Global rules go to `~/.gemini/config/AGENTS.md`, skills to `~/.gemini/config/skills` and the project `.agents/skills`, hooks to the `asb-hooks` plugins, and MCP servers to `~/.gemini/config/mcp_config.json` and the project plugin `.agents/plugins/asb/mcp_config.json`. Servers carry only Antigravity's own fields, so `type` and `description` no longer reach it, and a legacy SSE server is reported as skipped. An existing `[targets.agy]` definition keeps its paths. When its MCP table names Antigravity's own files, it gets the same server names, fields and plugin activation, with its own `defaults` and `env_transform` applied on top, and once its paths match the builtin's, removing it needs no write.
- Applications that accept only `[a-zA-Z0-9_-]` in server names store a plugin server under a shorter key: a marketplace equal to the plugin is dropped, and then a plugin that the server name already starts with. `poki:poki-mcp` becomes `poki-mcp` instead of `poki-poki-mcp`, and `cloudflare@cloudflare:cloudflare` becomes `cloudflare`, which leaves Antigravity room for tool names. The next sync replaces each recorded old key in one pass, and `asb explain` also finds a server by its stored key.
- Activating an Antigravity MCP plugin with `asb sync -P` compares its servers by their stored keys and reads `mcp_config.json` as the run leaves it, so a key that the same run retires no longer blocks the manifest until a later sync. Neither the manifest nor a `--approve-mcp` approval is written while another application sharing the host has replaced one of the servers it names.
- `asb explain` shows URLs in MCP server values, such as `url`, `serverUrl` or an argument, without userinfo, query string or fragment, so an API key or token there is not printed. It now also reports MCP servers exactly as sync plans them, including a name collision, a recorded key the run rewrites, and a key another selected server occupies.

## 0.5.27

- Hooks can reach Antigravity CLI. A custom `[targets.<id>.hooks]` cell with `dialect = "antigravity"` and `plugin_dir` (plus an optional `project_plugin_dir`) names a dedicated plugin directory, where ASB writes each selected hook as a named entry in `hooks.json`, copies bundles to `bundles/<id>/` with relative `./bundles/<id>` command paths, and creates `plugin.json`. Hooks reach Antigravity only through a native `dialects.antigravity` variant in the hook file, and a hook file may now define only that variant. Claude-style hooks are reported as skipped for Antigravity instead of translated. ASB retires its entries, bundles, manifest and the empty directory on deselection, and preserves entries and files it did not write. Cursor gets no hooks target, because Cursor's agent already loads Claude Code's hooks.
- Sync retires a stale managed entry from a hooks or MCP host file even while another selected hook or server is reported as unsupported for that application. Before, any unsupported component on the same file kept every retired entry in place.

## 0.5.26

- Explicit project sync can create the manifest for a dedicated Antigravity MCP plugin. Use `asb sync -P <project> --approve-mcp` to grant project-local Claude Code approvals for selected servers. ASB retires its own approvals and manifests on deselection.

## 0.5.25

- Sync removes the unsupported MCP server `description` field from managed Codex entries, including existing project entries. Other applications keep their current mappings.

## 0.5.24

- `[skills].manual_only` lists skills to distribute as manual-only without editing their source, which also covers plugin skills in a checkout ASB manages. Each distributed copy gets `disable-model-invocation: true` in its `SKILL.md` frontmatter and, unless the skill ships its own `agents/openai.yaml`, the Codex policy. Listing a skill does not enable it. A project's `.asb.toml` list applies only to that project's copies, and the user scope list applies only to user scope. A project can override a user-scope skill for itself: selecting a user-scope manual-only skill in its own `.asb.toml` writes an automatic project copy, and listing a user-scope automatic skill in its `[skills].manual_only` writes a manual-only project copy. A project that only inherits the skill gets no copy. Removing a skill from the list restores its source `SKILL.md` and removes the generated policy file. A skill whose frontmatter cannot take the field without changing other fields is reported as failed, and its existing copies stay in place. `asb remove <source>` also drops the source's skills from the list.

## 0.5.23

- A skill whose `SKILL.md` sets `disable-model-invocation: true` is distributed with an `agents/openai.yaml` that sets `policy.allow_implicit_invocation: false`, so Codex also treats it as manual-only. A skill that ships its own `agents/openai.yaml` keeps it unchanged, and `asb import` no longer copies the generated file back into the library. Library and plugin skills that carried this exact file only for Codex can drop it without changing what is distributed.

## 0.5.22

- A shared skills directory such as `~/.agents/skills` is updated again on hosts where one of its applications is enabled but not installed. Earlier versions kept the recorded output there and reported `source-unavailable` whenever any sharing application, such as Devin on a machine without it, was missing, even though an installed application still selected the same skills.

## 0.5.21

- WorkBuddy (`workbuddy`) is a builtin application for user skills in `~/.workbuddy/skills` and MCP servers in `~/.workbuddy/mcp.json`; unrelated MCP entries are preserved. An existing `[targets.workbuddy]` definition keeps its paths instead of failing as a collision with the builtin.

## 0.5.20

- Devin (`devin`) is a builtin application for Devin CLI and Devin Desktop: global and project rules, agents, shared or own skills, hooks and MCP servers. Agent models and tools come from `extras.devin`, hook matchers are translated to Devin's tool names, and remote MCP servers carry Devin's `transport`. While Devin is active, ASB sets `read_config_from.claude = false` in `~/.config/devin/config.json` so Devin no longer loads Claude Code's copies of the same rules, skills, MCP servers and hooks; a value the user set is preserved and reported.

## 0.5.19

- Applications that write one rules file, the project `AGENTS.md` or global rules files linked to the same file, now share its managed region with the union of the rules they select instead of reporting a shared-writer conflict. Each rule keeps its place from the first application in `[applications].enabled` that selects it, an application that selects no rules contributes nothing, and deselection removes a rule once no sharing application selects it. The region follows the scope's `[rules].includeDelimiters`. A dedicated rules file that is the same file as another application's managed region remains a conflict.

## 0.5.18

- A project whose root `CLAUDE.md` and `AGENTS.md` are the same file, through a link in either direction such as `AGENTS.md -> CLAUDE.md`, no longer reports a rules conflict. ASB writes the managed region through the link and keeps the link, and Claude Code reads the region from `CLAUDE.md`. A project that selects no rules never reports a conflict for its root `CLAUDE.md`. A shared-writer conflict on a linked `AGENTS.md` names the file it resolves to.

## 0.5.17

- Custom skills targets can declare `shared` and `project_shared` independently, with optional own directories. Shared readership now includes custom targets in capture, app filters, project containment checks and ownership cleanup.
- Skills directories pointing at `.agents/skills` participate in the shared selection instead of combining incompatible application selections. Applications sharing another destination also report conflicting selections. A reader without an own fallback reports an error for an unsatisfied selection, preserving any existing shared bundle.
- Missing project destinations identify the ASB configuration gap and suggest the custom target fields to configure, without implying the application lacks project skills.

## 0.5.16

- Python bytecode caches (`__pycache__`) and pytest caches (`.pytest_cache`) are no part of a skill or hook bundle. Library caches are not distributed, caches that running a copy's scripts writes no longer make the next sync rewrite it, and retiring a bundle removes them with it.

## 0.5.15

- The shared project `AGENTS.md` region follows the scope's `[rules].includeDelimiters`. A per-app `includeDelimiters`, such as one set for Claude Code's own `CLAUDE.md`, no longer makes the region's contributors conflict when they select the same rules.

## 0.5.14

- Claude Code project rules reach Claude Code through the root `AGENTS.md`, which Claude Code's default `instructionFiles` setting loads when the project has no `CLAUDE.md` of its own. Syncs no longer write the root `CLAUDE.md -> AGENTS.md` link, and a sync with Claude Code selected removes the link that 0.5.10 through 0.5.13 wrote; dry runs report the removal. Other root `CLAUDE.md` files and links, and a `.claude/CLAUDE.md` holding more than the managed rules region, are preserved and reported as conflicts because Claude Code reads them instead of `AGENTS.md`. Deselection removes a `.claude/CLAUDE.md` holding only the managed region and preserves other repository content.

## 0.5.13

- Skills default to shared directories for applications that read them natively. Shared directories hold the active readers' common selection. Applications with an own skills directory receive their remaining skills there; other applications report those remainders as skipped. Set `[applications.<id>.skills] destination = "own"` to use that application's own directory.
- Cursor project rules use the managed region in the project's `AGENTS.md`.
- Pi supports rules, skills, prompt templates, and MCP configuration. DeepSeek Harness (`dsh`) supports rules and skills.
- Retiring a skill copy also removes the empty directories it carried, so the next sync no longer reports the same removal again.

## 0.5.12

- Distribution reconciliation now persists machine-local ownership records for files, bundles, rule regions, hook groups, and structured keys. Sync removes stale output after a component is deleted, deselected, or its application is disabled, and directly overwrites recorded output that drifted from the managed render. Unavailable sources, path escapes, and unrecorded foreign content remain protected.

## 0.5.11

- Claude Code native plugin deselection uninstalls ASB-recorded user installations and removes unused ASB-registered marketplaces. Dry runs report removal rows. Pre-existing plugins, other installation scopes, and externally registered marketplaces remain untouched. Source conflicts block cleanup, unresolved selections retain marketplaces, and partial failures preserve recovery state and migration compensation.

## 0.5.10

- Claude Code project rules share the root `AGENTS.md` managed region through a relative `CLAUDE.md -> AGENTS.md` link. Independent root files and other links remain intact and report conflicts. Shared contributors must select the same project rules, and deselection preserves repository content and the canonical link.

## 0.5.9

- `asb profile default [name]` saves or reports a machine-specific default in the XDG configuration directory; `--clear` removes it. Configuration reads and selection edits use `-p`, then `ASB_PROFILE`, then the saved default. Explicit project edits target `.asb.toml`.

## 0.5.8

### Hook bundle cleanup

- **A deselected hook bundle is removed even when the application config
  has nothing left to rewrite.** `asb sync` computed the removal of a
  bundle directory under `hooks/managed/` that it could prove its own,
  then dropped it whenever the app had no hook selected and its config
  already carried no ASB group, so a bundle stranded by an earlier
  version stayed on disk on every later run. The removal is now reported
  and executed on the same byte proof as before; the config file is still
  not rewritten.

## 0.5.7

### Project collision default

- **`[distribution.project] collision` defaults to `takeover`.** A distributed
  project copy is a mirror of its library entry, and editing the mirror is not
  supported; when the library moves on, the next sync brings every selected
  project target to the new render instead of stranding it as
  `conflict (foreign)` until someone deletes it by hand. The conservative
  policies are unchanged and now explicit: `warn-skip` preserves an occupied
  target and reports it, `error` refuses the whole project phase. A repository
  that relied on the old default sets `collision = "warn-skip"` in its
  `.asb.toml`.
- **Collision reasons state the byte proof instead of naming retired
  machinery.** The preserved rows said "the peer manifest does not own it" and
  "the hook state does not own it"; 0.5 derives ownership from the render and
  keeps no such records. The reasons now say the target does not match the
  current render, and name `collision = "takeover"` as the way to adopt it.

## 0.5.6

### Delimiter mode flips

- **A regression test locks the `includeDelimiters` flip on existing renders.**
  Flipping the global or per-app delimiter setting rewrites a previously marked
  render in place, with or without local sync state: ownership rests on the
  region wrapper, not the per-rule markers. The test pins the transition a
  fleet-wide delimiter config change rides on; runtime behavior is unchanged.

## 0.5.5

### Content absent from this machine

- **A new `absent` outcome joins the report and JSON vocabulary at warning
  severity.** Enabled content whose source lives on this machine and whose
  files are not on disk warns and exits 0: the selection and the sources agree,
  and a laptop that has not pulled the directory yet is not a broken run. The
  plugin's dedicated slices stay where they are, composed aggregates render
  from what the machine has, and the row says the components sit out until the
  content returns. `missing` keeps what a person has to fix: a selection
  nothing resolves, a retired or mistyped id, a profile that is not there, a
  fetch that failed, and content under a source declaring a remote asb was
  told to clone from.
- **`status --all` reports a configured local source directory that is not on
  this machine as `absent` instead of resolved.** The inventory used to call
  every configured source resolved, which read as "asb found it" for a
  directory that was never restored to this machine. A source declaring a
  remote keeps its story in the readiness rows, where the pending clone is
  named.
- **The tally counts each warning under its own name.** Every warning-severity
  row was printed as `left-behind`, so any other warning was reported under a
  name that was not its own.

## 0.5.4

### Cross-machine Codex hook trust

- **Selected ASB hook groups form a canonical configured-order prefix in
  Codex.** Machines with different local hooks assign the same positional
  trust keys to their shared ASB hooks, while unowned groups keep their content
  and relative order at the tail. Writes that shift surviving hooks after a
  deselection also report the required Codex trust review.

### Test suite reorganized by feature area

- **`tests/v05/` is gone; the suite lives flat in `tests/`, one file per
  feature area.** Milestone-era files (`m6-suite-floor`, `audit-final`,
  `dogfood-final`) dissolved into the domain files that own their behaviors;
  redundant assertions were consolidated. `npm test` no longer needs a prior
  `npm run build`.

## 0.5.3

### Hooks unproven residuals

- **Unowned hook groups report `left-behind (unproven)` only when they share
  an event and a concrete non-empty matcher with a library hook.** Missing and
  empty matchers no longer establish kinship, so foreign installers that only
  share an event (for example a parallel Codex hooks installer) stay silent.
  The reason names the likely library id. Groups are still never auto-deleted.

## 0.5.2

### One sync, two scopes

`asb sync` reconciles the machine's user scope and, when a project is in play,
that repository's own additions: two phases of one run, under one lock, with
one report and one exit code.

- **A profile replaces the user configuration's selection instead of layering
  over it.** `-p aws`, or `ASB_PROFILE=aws`, takes `[applications]`, the
  component sections, and `[plugins].enabled` from `~/.asb/aws.toml` alone. A
  selection section the profile omits selects nothing, so content `config.toml`
  distributed earlier is deselected for that run and removed wherever the
  render proves it. Machine infrastructure (`[plugins].sources`,
  `[plugins].auto_update`, `[targets]`, `[extensions]`, `[distribution]`,
  `[ui]`) still comes from `config.toml`, so a profile carries a selection and
  never a copy of the machine setup. A profile meaning "the user configuration
  plus tweaks" has to write its selection out in full; one enabling no
  applications reconciles nothing, and the report says so. The two files used
  to deep-merge.
- **`[plugins.sources]` outside `config.toml` is inert.** A source declared in
  a profile or in a repository's `.asb.toml` is reported once and never cloned
  or refreshed: sources live in `config.toml`, and every selection resolves
  against the machine's own library. `asb add` and `asb remove` write there
  under any profile.
- **`-P <dir>` is no longer a project-only run.** Every run reconciles user
  scope first and the project after it; `-P` names the project root. A script
  that used `-P` for an isolated project pass reconciles the machine as well.
- **`./.asb.toml` is detected.** `asb`, `sync`, `status`, and `explain` run the
  project phase when the invocation directory holds an `.asb.toml` — that
  directory only, never a parent, and never against an explicit `-P`. A root
  that is or contains the agents home is refused with a report row, because one
  tree cannot be both scopes. An edit keeps explicit targeting: `enable` and
  `disable` write to the file `-P` or `-p` names, otherwise to `config.toml`.
- **A project receives the increment, not the whole selection.** Per app and
  type, project destinations get what `<root>/.asb.toml` selects over the base
  file and nothing more, compared after alias resolution and plugin expansion.
  User-level content is already visible to every app in every directory, so a
  repository synced by an earlier version loses its user-level duplicates on
  the first run of this version wherever the render proves them, and a drifted
  copy is reported `left-behind`. The `AGENTS.md` region composes increment
  rules only, and an increment for an app and type whose cell has no project
  destination is reported rather than dropped. A project still only adds: no
  spelling in `.asb.toml` withholds user-scope content from one repository.
- **Codex project trust is written only under an explicit `-P`.** A detected
  project plans its phase without the trust row, so `asb sync` inside a
  repository you cloned never adds it to the machine's trusted projects.
- **Report entries carry their scope.** Text output reads the whole user phase
  before the project rows, and JSON entries carry `scope`. The last-run marker
  is written by every real run, the user phase's to write, where a run given a
  project used to leave it unwritten.

### Migration notes

- **MIG-16, profile semantics:** Breaking. A profile replaces the user
  configuration's selection instead of layering over it, so a profile written
  as a patch selects only what it spells out and the run removes the rest
  wherever the render proves it. Write the selection out in full;
  infrastructure keys are inherited from `config.toml` and need no copy.

### Reports render as a screen in an interactive terminal

When stdout is a terminal, a report answers "am I in sync?" instead of logging
what the run did. A run with nothing to do is one line. A run that did
something groups its changes under the app that received them, collects every
row that needs a person under a `needs attention` block with the redacted
reason beneath each one, counts the rest in a one-line tally, and closes on a
single verdict line that says what the exit code says.

- Severity is carried by a glyph and a color, and by the glyph alone when there
  is no color: `✓` applied, `−` removed, `→` pending or the next command to
  run, `⚠` a warning that leaves the run passing, `✗` a failure that does not.
  Paths under the home directory are shown with `~`.
- `sync --dry-run` states itself once in a banner above the report rather than
  prefixing every row with `[dry-run]`. `status` is a preview already and
  carries no banner.
- The last run moved from the end of the `sync` report into the `status`
  header, as `last sync <time>`: it is a fact about the machine, not about the
  run in front of you. Project scope omits it, and so does the non-terminal
  layout.
- Color follows chalk's own detection, so `NO_COLOR`, `FORCE_COLOR`,
  `TERM=dumb`, and CI are honored. Dropping the color changes no text.

Output that is not going to a terminal is byte-identical to 0.5.1. A pipe, a
redirect, or a script reads the lines it read before. `--json` structure and
content, the outcome vocabulary, and the exit codes are untouched.

## 0.5.1

### Skills ownership is derived, not recorded

Skill bundles are no longer planned from the ownership ledger. A bundle is
compared against its library render, and that comparison decides everything:

- A selected skill whose bundle differs is written in one pass. The two-step
  `adopted (convention)` then `written (updated)` sequence is gone, as is the
  `conflict` a hand-edited bundle used to raise. The library is the source of
  truth for a distributed copy; edit the library entry, not the copy.
- A distributed bundle mirrors its library directory. Files the render does
  not name are cleared, which is what keeps a synced bundle byte-identical to
  its render and therefore removable later without a stored record.
- A deselected bundle is removed on that byte proof. Failing it, a bundle whose
  id matches a library skill under a skills parent the app table declares is
  swept as `removed (stale-copy)`. This clears copies distributed before
  ownership was derived, which no record can attribute and which otherwise
  report as `left-behind (unproven)` on every run.

A directory you wrote by hand under a library skill's id is destroyed by that
sweep. Bundles holding symlinks or special files are still never removed.

### Ownership is derived for every component type

What was true for skills is now true for rules, commands, agents, hooks, and
MCP servers: a slice is ASB's while it holds what the library renders, and no
run consults a record to decide.

- **The ownership stores are deleted.** `<state dir>/ledger.json`, the project
  manifests under `<ASB_HOME>/state/manifests/`, and the hook peer state under
  `<ASB_HOME>/state/hooks/` are removed on the first run of this version. The
  state directory keeps `run.lock` and a new `last-run.json`.
- **0.4 interoperation ends.** A 0.4 peer sharing one `ASB_HOME` read those
  stores and 0.5 no longer writes them, so the two versions can no longer share
  a library. Finish migrating before running this version against a home a 0.4
  install still uses.
- **`adopted` is gone from the output.** A target already holding the render is
  reported `unchanged` and nothing is written; the `adopted (convention)` step
  that used to precede a write no longer exists.
- **Predecessor hook groups are reported, not migrated.** A group a 0.4 install
  wrote whose command names no distributed file cannot be attributed, so it is
  reported once per run and left for you to delete. A group byte-identical to
  what the library renders is taken as ASB's rather than duplicated beside
  itself, which reverses the previous "byte equality is not proof" rule for
  definition hooks.
- **A recognized hook group keeps its array index.** Codex records trust
  against a group's position, so a group that did not change is rewritten where
  it already sits instead of being appended behind whatever else is in the
  file.
- **Nothing ASB writes into your configuration carries its name.** The Cursor
  and Trae rules files are `rules.mdc` and `rules.md`, replacing `asb-rules.*`,
  which are swept on the next run. Only those built-in paths carry the old
  spelling, so a `[targets.<id>].rules` path you chose is left alone along with
  anything beside it. The rules region delimiters are
  `<!-- rules:start -->` and `<!-- rules:end -->`; the previous spelling is
  still recognized when locating an existing region, so a file written by an
  earlier version is rewritten once rather than gaining a second region. A rule
  id of `rules` is rejected, since it would collide with the new filename.
- **`asb remove <source>` takes what the source distributed.** It retires the
  ids — in the global lists, the plugin list, and any per-application override
  — distributes once while the library can still render them, and only then
  drops the declaration and any managed checkout. A slice it could not take
  keeps the source in place for a later attempt. Previously it removed the
  source and told you to sync afterwards, which now would leave every
  distributed file behind with nothing able to attribute it.
- **Disabling an id reaches a per-application `enabled` list.** That spelling
  replaces the global selection for its app and ignores `remove`, so a disable
  that only wrote `remove` used to leave the id selected there.
- **A project region in `AGENTS.md` is proven by its delimiters.** An edit
  inside the region is overwritten on the next project sync, exactly as it is
  in a shared file under your home directory. Bytes outside the region are
  untouched.

### Reports collapse repeated outcomes

Entries sharing an outcome, detail, and reason render as one line naming the
first four subjects and counting the rest, restoring 0.4's `... (+N more)`
behavior. A run resolving forty bundles the same way is one line, not forty.

## 0.5.0

### Migration notes

- **MIG-01, strict plugin configuration:** Unknown keys under `[plugins]` are
  rejected. Supported predecessor spellings are migrated before strict schema
  validation; other unknown top-level, nested, target, and transform keys fail
  before planning.
- **MIG-02, predecessor marketplace cache:** The predecessor
  `state/marketplace-plugins` cache is read only to retire identity-verified
  entries. Version 0.5 does not write it.
- **MIG-03, source removal:** `asb remove` retires plugin-expanded enabled ids
  contributed by the removed source.
- **MIG-04, empty MCP hosts:** Version 0.5 neither creates empty MCP host files
  nor treats an empty container as ownership evidence.
- **MIG-05, byte preservation:** Shared-document writers preserve unrelated
  bytes. They cannot restore comments or formatting already destroyed by a
  predecessor whole-file rewrite.
- **MIG-06, managed MCP values:** An owned MCP value is replaced wholly. A
  value that no longer equals the render conflicts instead of deep-merging with
  foreign subkeys.
- **MIG-07, Codex project trust:** Trust is add-only. Existing trusted values
  are preserved, untrusted or malformed values are refused, and ASB provides
  no removal path.
- **MIG-08, import boundaries:** `asb import` supports commands, agents,
  skills, and hooks. There is no rules import; rules remain library-authored.
- **MIG-09, marketplace refresh:** `asb sync --update --source <name>` both
  refreshes the marketplace and reconciles that source in the same run.
- **MIG-10, custom target ids:** Configuration fails when a custom target id
  collides with a builtin app id; custom targets cannot override builtins.
- **MIG-11, Codex agent eligibility:** A selected agent without the Codex role
  metadata is reported as `skipped (no-codex-role)` and no role file is made.
- **MIG-12, entry filenames:** Component ids use an ASCII-safe filename
  encoding. Non-ASCII and other unsafe characters become `-`; collisions fail
  closed before either component is written.
- **MIG-13, project initialization:** `asb init` writes a dormant, commented scaffold.
  Detected apps are annotations, and `AGENTS.md` is optional.
- **MIG-14, remote source add:** `asb add` materializes the checkout or subtree
  before persisting its declaration; a failed materialization writes no source.
- **MIG-15, Codex skills import:** The default Codex skills import reads
  `.codex/skills` and ignores its reserved `.system` directory.

### Compatibility boundaries

- Executable target extensions are replaced by `[targets.<id>]` data. Leftover
  `.mjs` and `.js` files remain untouched.
- A hook group is attributed by the managed path in its command or by equality
  with a rendered group. Predecessor markers are still recognized, and a group
  neither signal reaches keeps its content and its position.
- Configuration validation is strict after the explicit compatibility
  migrations for `active`, the agents/subagents split, legacy plugin forms,
  legacy home resolution, and `[extensions]` parser tolerance.
