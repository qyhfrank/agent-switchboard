# Agent Switchboard

Agent Switchboard (ASB) keeps one library of rules, commands, agents, skills,
hooks, MCP servers, and plugins synchronized across supported coding agents.
The engine plans from a captured filesystem state, writes only what it can
prove is its own, and reports the same outcome vocabulary in text and JSON.

One `asb sync` maintains two scopes: your machine's agent configuration, from a
single selection file, and the repository you run it in, from that repository's
own `.asb.toml`.

## Requirements

- Node.js 20 or newer
- Git for managed remote sources

## Quick start

```bash
npm install --global agent-switchboard
mkdir -p ~/.asb
asb add /path/to/plugin-or-library
asb enable
asb status
asb sync --dry-run
asb sync
```

`asb enable` without ids opens the interactive picker. A library may also be
managed directly under `ASB_HOME` with the layout shown below.

## Commands

```text
asb sync                         reconcile installed applications
asb status [idGlob]              preview selection and per-app reality
asb enable [ids...]              select components or plugins
asb disable [ids...]             deselect components or plugins
asb explain <target>             show owner, hashes, and desired content
asb add <git-url|path>           add a plugin source
asb remove <name>                remove a source and retire its enabled ids
asb import <app> [path]          copy app-side content into the library
asb init                         create a project .asb.toml scaffold
asb profile default [name]       show or save the machine default profile
asb profile default --clear      remove the saved default
```

Use `asb <subcommand> --help` for the complete option set. The reconciliation
commands accept these common filters and scopes:

```text
-n, --dry-run                    plan and report without writes or clones
--update                         refresh managed clones before planning
--no-update                      suppress explicit and configured refresh
--source <name>                  filter rows by source
--app <app>                      filter rows by application
--type <type>                    filter rows by component type
-p, --profile <name>             selection file to use in place of config.toml
-P, --project <dir>              project root; otherwise the cwd's .asb.toml
--json                           emit machine-readable output
```

`status` additionally accepts `--all` and an optional `idGlob`. `explain`
returns exit code 1 when nothing matches or any matched slice is something asb
declined to act on, whether the run itself passed or not.

## Output

A report answers whether you are in sync rather than logging what ran. In an
interactive terminal a run with nothing to do is one line:

```text
✓ asb sync · profile aws · 120 components in sync across 5 apps
```

A run that did something groups its changes under the app that received them,
collects what needs a person under `needs attention`, tallies the rest, and
ends on the verdict:

```text
asb sync · profile aws

claude-code
  ✓ updated  ~/.claude/CLAUDE.md
  − removed  feishu-cli:feishu-cli-docs · lark-cli:lark-doc · lark-cli:lark-shared
cursor
  − removed  feishu-cli:feishu-cli-docs · lark-cli:lark-doc · lark-cli:lark-shared

needs attention
  ⚠ rl-harness  library source absent
    enabled but its source content is not there; expected ~/Documents/Projects/rl-harness; its components are not distributed until it returns

1 updated · 6 removed · 110 in sync
✓ finished with 1 warning
```

`asb status` is that layout in the future tense, with the last completed sync
in its header outside project scope:

```text
asb status · profile aws · last sync 2026-08-03 17:50

pending
  → claude-code · CLAUDE.md will be updated
needs attention
  ⚠ rl-harness · library source absent

110 in sync · 1 pending · 1 warning
→ asb sync applies 1 change
```

Severity reads from the glyph alone when there is no color: `✓` applied, `−`
removed, `→` pending or the next command to run, `⚠` a warning that leaves the
run passing, `✗` a failure that does not. `absent` is content this machine does
not have, which warns; `missing` is a selection that resolves to nothing or a
fetch that did not happen, which fails. `sync --dry-run` states itself in one
banner above the report instead of marking every row. Color follows chalk's
detection, so `NO_COLOR`, `FORCE_COLOR`, `TERM=dumb`, and CI are honored.

This layout is for interactive terminals. Piped or redirected output keeps the
plain text of earlier releases, so a wrapper script reading it sees no change,
and `--json` is unaffected by either.

## Library and configuration

ASB resolves its home from `ASB_HOME`, then `~/.asb`. A typical library is:

```text
~/.asb/
├── config.toml
├── work.toml
├── mcp.json
├── rules/
├── commands/
├── agents/
├── skills/<id>/SKILL.md
├── hooks/
└── plugins/
```

One selection file is the base of a run: `~/.asb/config.toml`, or
`~/.asb/work.toml` when the selected profile is `work`. A profile stands in
place of the user configuration's selection rather than patching it:
`[applications]`, the component sections, and `[plugins].enabled` come from it
alone, and a selection section it omits selects nothing that run. Machine
infrastructure (`[plugins].sources`, `[plugins].auto_update`, `[targets]`,
`[distribution]`, `[ui]`) always comes from `config.toml`, so a
profile carries a selection and never a copy of the machine setup. A profile
that enables no applications reconciles nothing, and the report says so. A
project's `.asb.toml` layers over the base to say what the repository adds:
tables merge key by key, and an array replaces the array under it.

Use an existing profile as this machine's default:

```bash
asb profile default work
asb profile default
asb profile default --clear
```

The selector stores `work` followed by a newline in `$XDG_CONFIG_HOME/asb/profile`,
or `~/.config/asb/profile` when `XDG_CONFIG_HOME` is empty or relative.
The name resolves against the active `ASB_HOME`, so the library can be shared
while each machine keeps its own default. Surrounding whitespace is accepted;
spaces within one name are allowed, but multiple lines and unsafe names are rejected.
A missing or empty selector uses the user configuration. A saved name whose
profile file is missing fails until the default is replaced or cleared.

| Priority | Selection source |
| --- | --- |
| 1 | Explicit `-p <name>` |
| 2 | `ASB_PROFILE` |
| 3 | Saved machine default |
| 4 | User configuration (`ASB_CONFIG`, otherwise `<ASB_HOME>/config.toml`) |

The explicit and environment overrides leave the saved default unchanged and
bypass an invalid saved selection. `asb`, `sync`, `status`, and `explain` read
the effective selection. `enable` and `disable`, including their interactive
pickers, edit that selection file. Explicit `-P` edits only the project's
`.asb.toml`; combining explicit `-p` and `-P` for an edit is rejected.
Infrastructure and source declarations belong to the user configuration,
including when `ASB_CONFIG` redirects it.

Default management does not synchronize applications or initialize a project.
It accepts `--json` and `--clear`, with a name and `--clear` mutually exclusive;
scope and reconciliation flags are unavailable. Query output includes `saved`,
`effective`, and `source` fields in the JSON report entry. The source is `env`,
`default`, or `user`. Clearing also works when the saved value is malformed or
its profile file has been removed.

```toml
[applications]
enabled = ["claude-code", "codex"]
assume_installed = []

[rules]
enabled = ["shared-policy"]

[commands]
enabled = ["review"]

[agents]
enabled = ["reviewer"]

[skills]
enabled = ["research"]

[hooks]
enabled = ["notify"]

[mcp]
enabled = ["filesystem"]

[plugins]
enabled = ["team-tools"]
auto_update = false
```

Per-application tables may replace, add, or remove a component selection:

```toml
[applications.codex.skills]
add = ["codex-only"]
remove = ["research"]

[applications.cursor.rules]
enabled = ["cursor-policy"]
```

Configuration is strict. Unknown keys, invalid target shapes and type errors fail before planning.

## Supported applications

| Application | Rules | Commands | Agents | Skills | Hooks | MCP |
|---|---:|---:|---:|---:|---:|---:|
| Claude Code (`claude-code`) | yes | yes | yes | yes | yes | yes |
| Claude Desktop (`claude-desktop`) |  |  |  |  |  | yes |
| WorkBuddy (`workbuddy`) |  |  |  | yes |  | yes |
| Codex (`codex`) | yes |  | yes | yes | yes | yes |
| OpenCode (`opencode`) | yes | yes | yes | yes |  | yes |
| Cursor (`cursor`) | yes | yes | yes | yes |  | yes |
| Trae (`trae`) | yes |  |  | yes |  | yes |
| Trae CN (`trae-cn`) | yes |  |  | yes |  | yes |
| TRAE CLI (`traecli`) | yes | yes | yes | yes |  | yes |
| Pi (`pi`) | yes | yes |  | yes |  | yes |
| DeepSeek Harness (`dsh`) | yes |  |  | yes |  |  |
| Devin (`devin`) | yes |  | yes | yes | yes | yes |
| Antigravity CLI (`agy`) | yes |  |  | yes | yes | yes |

The table shows user-scope support. Claude Desktop, Codex agents, TRAE CLI
commands, agents and MCP, and Antigravity rules have no project destination. `asb status --all`
reports unsupported cells as `app-lacks-type`.

WorkBuddy reads user skills from `~/.workbuddy/skills` and MCP servers from
`~/.workbuddy/mcp.json`. Enable `workbuddy` under `[applications]` and select
skills and MCP servers normally. ASB preserves unrelated MCP entries; WorkBuddy
may still ask you to trust a newly added connector. Reopen WorkBuddy if its
connector list does not refresh. This target has no supported ASB destinations
for rules, commands, agents, hooks, or project configuration. WorkBuddy's
personalization setting accepts a short custom prompt (up to 1,500 UTF-16 code
units); it is not a destination for distributing full rule files.

Pi uses `~/.pi/agent/AGENTS.md` for global rules and
`~/.pi/agent/prompts/<id>.md` for commands. Project commands go to `.pi/prompts/`.
Command output preserves `description`, `argument-hint` and body parameters
such as `$ARGUMENTS`. Pi MCP writes `mcpServers` in `~/.pi/agent/mcp.json` or
`.pi/mcp.json`; stdio and HTTP servers are supported, while SSE servers are
reported as skipped.

DeepSeek Harness uses `~/.dsh/AGENTS.md` for global rules. Skills are copied
unchanged: for dsh, use a kebab-case `name`, a `description`, and hyphenated
invocation fields such as `disable-model-invocation` and `user-invocable`.

Codex reads a skill's invocation policy from `agents/openai.yaml` instead of
`SKILL.md`. When a skill sets `disable-model-invocation: true` and has no
`agents/openai.yaml` of its own, ASB adds one with
`policy.allow_implicit_invocation: false` to the distributed bundle, so library
and plugin skills do not need to carry the file. A skill that ships its own
`agents/openai.yaml` keeps it unchanged. `asb import` leaves out a copy that
matches the generated file exactly.

`[skills].manual_only` distributes selected skills as manual-only without
editing their source, including plugin skills in a checkout ASB manages:

```toml
[skills]
enabled = ["research", "team-tools:deploy"]
manual_only = ["team-tools:deploy"]
```

Each copy of a listed skill gets `disable-model-invocation: true` in its
`SKILL.md` frontmatter, plus the Codex policy above unless the skill ships its
own `agents/openai.yaml`. An existing top-level `disable-model-invocation`
entry is replaced along with its indented value lines; otherwise the field goes
last in the frontmatter. The rest of the file is unchanged. If the edit would
change how any other field parses, ASB reports the skill as failed for that
scope and leaves its existing copies in place. Listing an id does not select
it. The list applies only to the scope of its file: user scope reads
`config.toml` or the active profile, and a project reads only its own
`.asb.toml`. A project normally skips skills that user scope already
distributes, but it writes its own copy of such a skill when its `.asb.toml`
renders it differently: listing a user-scope manual-only skill in
`[skills].enabled` (or selecting it through its own `[plugins].enabled` or app
override) gives the project an automatic copy, and listing a user-scope
automatic skill in `[skills].manual_only` gives it a manual-only copy. A
project that only inherits a skill gets no copy. Removing an id from the list
restores the source `SKILL.md` on the next sync, which stays manual-only if
the source sets the field itself, and removes the Codex policy file ASB
generated for it. When an app's copy differs
from the library source only by that field, `asb import` keeps the source
`SKILL.md`.

Devin (`devin`) covers Devin CLI and Devin Desktop, which share
`~/.config/devin` (`%APPDATA%\devin` on Windows). Global rules go to
`AGENTS.md`, agents to `agents/<id>.md`, hooks to the `hooks` key of
`config.json`, and MCP servers to `mcp_config.json` there. Project agents, MCP
and hooks go to `.devin/agents/`, `.devin/mcp_config.json` and
`.devin/config.local.json`. Agent `model` and tool lists come only from
`extras.devin`, because Claude Code's model aliases and tool names are not
Devin's. Hooks keep Devin's events and `command` or `prompt` handlers, and
matchers name Devin's tools: `Bash` becomes `exec`, `Edit` and `MultiEdit`
become `edit|apply_patch`. A remote server's `type` is also written as
Devin's `transport`.

Devin imports Claude Code's rules, skills, MCP servers and hooks by default,
which would load each distributed item twice. While Devin is active, ASB sets
`read_config_from.claude = false` in `~/.config/devin/config.json` and never
removes it. A value you set yourself is preserved and reported as a conflict.

Antigravity CLI (`agy`) keeps its user configuration in `~/.gemini/config`:
global rules go to `AGENTS.md`, skills to `skills/`, MCP servers to
`mcp_config.json`, and hooks to the `plugins/asb-hooks` plugin. In a project,
skills go to the shared `.agents/skills`, MCP servers to the plugin
`.agents/plugins/asb` (see [Project MCP activation](#project-mcp-activation)),
and hooks to the plugin `.agents/plugins/asb-hooks` (see
[Antigravity hooks](#antigravity-hooks)). Antigravity reads only its own server
fields, so ASB writes `command`, `args`, `env`, `cwd`, `url` or `serverUrl`,
`headers`, `disabled` and `variables`, and drops `type`, `description` and
anything else. Antigravity cannot reach a legacy SSE server, which is reported
as skipped (`unsupported`). The paths follow the
[Antigravity skill documentation](https://antigravity.google/docs/skills).

An existing `[targets.workbuddy]` or `[targets.agy]` definition takes precedence
over the built-in target, including its paths and supported types. Keep it to
retain custom destinations. To use the built-in defaults, remove only the
`[targets.<id>]` tables, keep your `[applications.<id>]` selections, and inspect
`asb sync --dry-run --app <id>` before syncing. Removing a target with
different paths can retire its previously managed output. A `[targets.agy.mcp]`
table that writes to `~/.gemini/config/mcp_config.json`, or to a project plugin
at `.agents/plugins/asb/mcp_config.json` or
`.agents/plugins/asb-mcp/mcp_config.json`, gets the built-in server names and
fields, and a project plugin path also gets plugin activation, so a
configuration that still carries it writes what Antigravity loads. Its own
`defaults` and `env_transform` still apply on top. A
`[targets.agy]` definition with the built-in paths needs no write after you
remove it.

### Shared destinations

Codex, OpenCode, Cursor, TRAE CLI, Pi, dsh and Devin read skills from
`~/.agents/skills` and project `.agents/skills`. ASB uses these shared locations
by default. In each scope, the shared directory holds the intersection of
selections from enabled, detected readers using the shared destination. Each
reader receives its remaining selected skills in its own directory. An `add`
therefore reaches that app, and a `remove` withholds the skill from that app.
TRAE CLI has no own skills directory: any remainder is a conflict naming the
app and skill. Align the readers' selections to resolve it. A conflicting
shared bundle is preserved, and the sync exits with an error.
Claude Code and the Trae IDE applications keep their own skills directories.
Antigravity CLI reads the project `.agents/skills` but keeps user skills in its
own `~/.gemini/config/skills`.

Choose an app's own directory explicitly with:

```toml
[applications.cursor.skills]
destination = "own"
```

`destination = "shared"` is the default for shared readers. The option is
invalid on apps without a shared reader, and `"own"` is invalid for TRAE CLI.
An app set to `"own"` still reads skills placed in the shared directory for
other apps, so this setting can expose two copies and does not isolate that
app's selection from the shared directory. Cursor and OpenCode can also read
Claude's skills through their native compatibility paths.

Own skill destinations include `.codex/skills`, `.cursor/skills`,
`.config/opencode/skills`, `.pi/agent/skills`, `.dsh/skills`,
`.config/devin/skills` and `.gemini/config/skills` under the user
home; OpenCode uses its platform configuration directory on Windows. Their
project destinations are `.codex/skills`, `.cursor/skills`, `.opencode/skills`,
`.pi/skills`, `.dsh/skills` and `.devin/skills`. When a destination changes, ASB writes the new
copy first. A later sync removes copies whose recorded contents or current
render prove they are unchanged; edited copies are preserved and reported.

Global rules stay in each application's own file. Project rules for Claude
Code, Codex, OpenCode, Cursor, TRAE CLI, Pi, dsh and Devin share the managed region in
`AGENTS.md`, which Claude Code reads when the project has no `CLAUDE.md`.

Applications that write one rules file, the project `AGENTS.md` or global rules
files linked to the same file, share its managed region, which holds the union
of the rules they select. A selection limits what ASB distributes, not what an
application may read. Each rule keeps its place from the first application in
`[applications].enabled` that selects it, so applications that select the same
rules render exactly as each would alone. An application that selects no rules
contributes nothing, and deselection removes a rule once no sharing application
selects it. The region follows the scope's `[rules].includeDelimiters`. A
dedicated rules file, such as Cursor's `.mdc` or a custom target, that is the
same file as another application's rules file is a conflict, because one file
cannot hold both formats.

### Custom targets

Configuration-defined targets can add other applications without runtime
code. Define one or more cells under `[targets.<id>]`, for example:

```toml
[targets.my-agent.commands]
target_dir = "~/.my-agent/commands"
project_target_dir = ".my-agent/commands"

[targets.my-agent.mcp]
format = "json"
config_path = "~/.my-agent/mcp.json"
root_key = "mcpServers"
```

A path you write into `[targets.<id>]` is your choice, not a name ASB claims,
so nothing at it is ever removed for sitting there. A `rules.file_path` whose
component selection is empty is reported and left, and no sibling of it is
touched.

Custom skills targets declare shared readership separately for each scope.
`shared` reads user-level `~/.agents/skills`; `project_shared` reads project
`.agents/skills`. Both default to false. `parent_dir` and
`project_parent_dir` name optional own directories for skills outside the
shared selection. Set `parent_dir` or `shared = true` for user scope.

For example, Grok reads both shared directories and has own directories:

```toml
[targets.grok]
detect = "~/.grok"

[targets.grok.skills]
parent_dir = "~/.grok/skills"
shared = true
project_parent_dir = ".grok/skills"
project_shared = true
```

These readers participate in the scope's shared selection, capture, filtering
and ownership cleanup. A directory set directly to the scope's `.agents/skills`
is also recognized as shared, and cannot serve as an own fallback. A reader
without an own fallback reports a conflict when the shared selection cannot
satisfy it. Other applications pointing at the same own directory must agree
on its selection; conflicting bundles are preserved instead of combining
selections that would expose excluded skills.

The paths follow the [Grok skill documentation](https://docs.x.ai/build/features/skills-plugins-marketplaces).
Grok must trust a project before its project skills become available. ASB
distributes files; it does not change application trust settings.

A custom `[targets.<id>.hooks]` cell takes `dialect = "antigravity"` and a
plugin directory; see [Antigravity hooks](#antigravity-hooks).

## Sources and plugins

`asb add` accepts a local directory or Git URL. `--as` sets its namespace,
`--ref` pins a branch, tag, or commit, and `--subtree` selects subtree mode.
`asb add` and `asb remove` edit `config.toml`, which owns sources under every
profile. A `[plugins.sources]` table in a profile or in a repository's
`.asb.toml` is inert: one report row, no clone, no refresh, and the selections
around it resolve against the machine's own library. Managed clones are made
ready before inventory. Use `asb sync --update` to refresh them or
`--no-update` to suppress `plugins.auto_update`.

Plugin components are namespaced as `plugin:component`. A plugin reference may
use `plugin@source` when the same plugin name exists in multiple sources.
External marketplace entries are materialized only when selected content needs
them.

`asb remove <source>` retires every id that came from the source, in the
top-level lists, the plugin list, any per-application override and
`[skills].manual_only`, takes the
slices they distributed, and only then drops the declaration and any managed
checkout. Distribution records let the sweep reach previously managed output
even when an application has been disabled. Its sweep covers both scopes of the run, so a project in
play loses that source's slices in the same pass; a `.asb.toml` that still
names a retired id afterwards reports it `missing`, like any other selection
nothing resolves. If a filesystem error prevents removal, the source and its
distribution records remain available for retry. A local directory you pointed
at is never deleted.

## Ownership

ASB records the slices it distributes in machine-local state. Records contain
component and source identities, destination paths, containment roots, and
content hashes. They never contain rule bodies, scripts, hook commands, or MCP
credentials. A slice can therefore be reclaimed after its library entry has
been deleted, its selection has been removed, or its application has been
disabled.

Five shapes carry the comparison. A dedicated file compares by its bytes; a
distributed bundle by its file set, contents, and executable bits; a key
inside a structured host by the serialized value at that key, never by the
key's name; and a region between ASB's delimiters inside a file it shares is
proven by the delimiters themselves, so bytes outside them survive every sync.
Each hook group compares by its structured value independently of its neighbors.

Cleanup uses the recorded slice as ownership authority. Files and bundles are
removed even when their contents changed; structured hosts lose only the
recorded keys or hook groups, and rule hosts lose only their managed region.
A partly removed bundle remains retryable. Existing
rule markers continue to authorize removal of their enclosed region.

An unavailable source, malformed component, missing selection file, or
enabled application that cannot be detected does not authorize cleanup.
Disabling an application explicitly does. A project run cleans only that
project; ASB does not search other repositories. `--app`, `--type`, and
`--source` restrict cleanup as well as writes. `--dry-run` changes neither
targets nor distribution records.

Records are written before applying output changes, and retained if an action
fails. State errors stop distribution instead of silently forgetting what was
managed. Profiles share the same destination records, while different library
homes, application homes, and project roots have separate records. A deleted
component still named by selection retains its identity until that reference
is removed, so subsequent syncs do not recreate its output.

Outputs from older installations can be adopted when a normal sync recognizes
their current render. Run a sync before removing their sources. If both the
source and all ownership evidence are already gone, ASB cannot safely identify
unknown historical copies; those need manual removal. It never clears an
entire shared application directory merely because a source disappeared.

`asb explain <target>` names what proves a slice right now: `identity` for a
target holding the render, `marker` for a delimited region, `native-manager`
for work an application's own plugin manager owns, and `unproven` when nothing
does.

The state directory (`XDG_STATE_HOME/asb`, else `~/.local/state/asb`) holds
`run.lock`, `last-run.json`, and `distribution/*.json`. Keep the distribution
records on the machine that owns the targets; they are not a shared library
cache and should not be deleted to refresh library content.

## MCP ownership

MCP definitions live in `ASB_HOME/mcp.json` under `mcpServers`. ASB masks
credential values in `explain` and report output while preserving environment
variable names, and shows URLs in server values, such as `url`, `serverUrl` or
an argument, without userinfo, query string or fragment.

A server key ASB recorded is removed once no selection puts a server there,
even if its value was edited since. Without a record, ASB removes a key only
while it holds the library's exact render, and reports an edited copy as left
behind. A hand-written server sharing a library id you have not selected is
never read, written, or removed. Selecting that id is the instruction to put the library's
definition at that key, and the value there is replaced. ASB does not create
empty MCP host files, and an existing empty container is evidence of nothing.
An owned value is replaced whole rather than merged, so a drifted one
conflicts instead of absorbing unknown foreign subkeys.

Writers preserve unrelated bytes in shared JSON, JSONC, YAML, and TOML hosts.
They cannot restore comments or formatting already removed by an earlier
whole-file writer.

### Server names

Codex, Cursor, Trae, Trae CN, TRAE CLI, Pi and Antigravity accept only
`[a-zA-Z0-9_-]` in server names, so ASB stores each server there under a key
with every other character replaced by `-`. The other applications store the
id as written. A plugin server's id, `plugin:server` or
`plugin@marketplace:server`, is shortened first: a marketplace equal to the
plugin is dropped, and then a plugin that the server name already starts with.
`poki:poki-mcp` is stored as `poki-mcp`, `xcode:xcode` as `xcode` and
`cloudflare@cloudflare:cloudflare` as `cloudflare`, while `alpha@shop:search`
stays `alpha-shop-search`. Antigravity names each tool
`mcp_<plugin>_<server>_<tool>` within 64 characters, so a short key leaves room
for tool names.

Two selected ids that become one key, such as `poki` and `poki:poki`, fail that
application's MCP sync until one leaves the selection. When a server's key
changes, as it does for these shorter names, the next sync writes the new key
and removes the old one it recorded in the same pass. `asb explain` finds a
server by its stored key as well as its id.

### Project MCP activation

Run `asb sync -P <project> --approve-mcp` to approve selected Claude Code
servers in that project's `.claude/settings.local.json`. Preview with
`--dry-run`. The approval applies to a whole project and cannot be combined with
`--source`. Only use this in a trusted checkout. Claude grants approval by
server name, so review changes to `.mcp.json` before opening a different
branch. Plain sync does not grant new approvals. Local disabled entries and
explicit `enableAllProjectMcpServers` settings take precedence. When a server
leaves the selection, ASB removes only the approvals it added.

Antigravity loads project MCP servers only from a plugin. When
`asb sync -P <project>` leaves `.agents/plugins/asb/mcp_config.json` holding
only the selected servers, in a directory that holds nothing else, ASB creates
`plugin.json` beside it. The check reads the file as the run leaves it, so a
renamed key and a new manifest land in one pass. Neither a manifest nor a Claude
Code approval is written while another application sharing the host has
replaced one of the servers it names. ASB preserves an existing
manifest and refuses to activate a directory with unrelated files or servers.
It retires its own manifest with the last server. A `[targets.agy]` project
destination of `.agents/plugins/asb-mcp/mcp_config.json` is activated the same
way. After you move to `asb`, the first sync writes the new plugin, and the
next one retires the servers and manifest in `asb-mcp`, leaving an empty
`mcp_config.json` there for you to delete.

## Project configuration

Run `asb init` in a repository to write a commented `.asb.toml` scaffold. Every
`asb sync` reconciles user scope first, from the base selection file, and then
project scope when `-P <dir>` names a root or the invocation directory holds an
`.asb.toml`. Detection reads that directory alone: a subdirectory of a
repository is not the repository, and `-P` overrides whatever the invocation
directory holds. A root that is or contains the agents home is refused with a
report row, because one tree cannot be both scopes; nothing under it is written
or removed for the project. The reconciliation commands `asb`, `sync`,
`status`, and `explain` detect; an edit never does. `enable` and `disable`
write to the file `-P` or `-p` names, otherwise to `config.toml`, and
`asb init` writes its scaffold into the directory you run it in.

A repository receives the increment: per app and per type, what its `.asb.toml`
selects over the base file, and nothing else. User-level content is already
visible to every app in every directory, so a copy of it in the repository
would load twice.

```toml
# ~/.asb/config.toml
[skills]
enabled = ["research"]

# repo/.asb.toml
[skills]
enabled = ["repo-conventions"]
```

`cd repo && asb sync` writes `research` under `~/.claude/skills` and
`repo-conventions` under `repo/.claude/skills`; the repository holds no copy of
`research`. Naming a user-scope id in `.asb.toml` adds nothing, because the
base already selects it. The increment only adds: nothing in a `.asb.toml`
withholds user-scope content from one repository, and no project file rewrites
a global target, whatever directory the run happens from.

Rules, commands, agents, skills, hooks, and MCP cells have project
destinations. An increment for a cell that has none is reported as skipped,
naming the app, the type, and the ids: nothing lands silently, and nothing
lands globally. Source lifecycle and native plugin manager rows belong to user
scope and stay there. The rules region in the repository's `AGENTS.md` composes
the increment rules, so agent context stops carrying twice what
`~/.claude/CLAUDE.md` already gives it.

Claude Code's default `instructionFiles` setting (`claude-md-or-agents-md`)
loads the root `AGENTS.md` when the project has no `CLAUDE.md` of its own.
Claude Code and other applications that read `AGENTS.md` share one managed
region holding the union of their project rules, as described under
Shared destinations.
A sync with Claude Code selected removes a root `CLAUDE.md` that is exactly the
relative link `CLAUDE.md -> AGENTS.md`, and a `.claude/CLAUDE.md` that holds
only the managed rules region.
A root `CLAUDE.md` that is the same file as `AGENTS.md`, through a link in
either direction such as `AGENTS.md -> CLAUDE.md`, needs nothing: ASB writes the
region through the link, keeps the link, and Claude Code reads the region from
`CLAUDE.md`.
Any other root `CLAUDE.md` or `.claude/CLAUDE.md` is preserved and reported as a
conflict when the project selects rules, including under
`collision = "takeover"`, because Claude Code reads it instead of `AGENTS.md`.
Deselection removes the managed region while preserving repository content.

```toml
[distribution.project]
mode = "managed"
collision = "takeover"
```

Project modes are `managed`, `exclusive`, and `none`; `none` leaves the project
phase out of the run entirely. Managed mode never touches content at ids the
selection does not name. For a selected target that holds something other than
the current render, the collision policy decides: `takeover` (the default)
writes the render, so a copy distributed before a library edit follows the
edit; `warn-skip` preserves the target and reports it instead; `error` refuses
the whole project phase when any target would collide.

The project phase proves what it owns against the same library render the user
phase compares to. Because a repository is shared, a target ASB cannot
attribute is preserved and named rather than swept. The rules region inside
`AGENTS.md` is delimited, and those delimiters are its proof, so it is
rewritten and removed like any other marked region while bytes outside it are
left alone.

Codex project trust is the one thing the project phase writes outside the
repository, and it is written only when `-P` names the project: a run inside a
repository you cloned leaves the machine's trusted projects as it found them.
The write is add-only. ASB preserves an existing trusted value, refuses
untrusted or malformed values, and provides no trust-removal path.

One lock covers both phases, and the project phase captures the filesystem
after the user phase has applied, so it plans against what the run just wrote.
One report covers the run: user rows first, then project rows, `scope` on every
JSON entry, and one exit code.

## Hooks

A hook group in an application's configuration is ASB's when its command runs
a file ASB distributed, or when it equals a group the library renders. Codex
records trust against array positions, so its selected ASB groups form a
canonical prefix in configured order. Groups ASB cannot attribute keep their
content and relative order after that prefix. Other applications rewrite ASB
groups where they already sit.

A definition hook owns no directory, so a hand-written group byte-identical to
its render is taken as ASB's rather than duplicated beside itself. An unowned
group that shares an event and a concrete non-empty matcher with a library
hook is reported as left-behind and left for you to remove; groups with no
matcher or an empty matcher stay silent so foreign installers are not flagged.

Cursor has no hooks target. Cursor's agent already loads the hooks in Claude
Code's `~/.claude/settings.json` and project `.claude/settings.local.json`, and
it drops a duplicate only when the command string matches exactly, so a second
copy written for Cursor would run each hook twice.

### Antigravity hooks

Antigravity CLI loads hooks from plugins, so the built-in `agy` target writes
them to a dedicated plugin directory that ASB manages:
`~/.gemini/config/plugins/asb-hooks`, and `.agents/plugins/asb-hooks` in a
project. A custom target takes the same layout with its own directories:

```toml
[targets.my-agent.hooks]
dialect = "antigravity"
plugin_dir = "~/.my-agent/plugins/asb-hooks"
project_plugin_dir = ".my-agent/plugins/asb-hooks"
```

`dialect` and `plugin_dir` are required, and `project_plugin_dir` is the
project destination. Keep the directory separate from an MCP plugin such as
`.agents/plugins/asb`: a hooks directory equal to the directory holding the
same target's MCP `config_path` or `project_config_path` is a configuration
error.

Antigravity's hook events and handlers differ from Claude Code's, so ASB does
not translate Claude-style hooks for it. A hook reaches Antigravity only through
a native variant under `dialects.antigravity`, next to or instead of the
Claude-style `hooks` key. A hook with only `hooks` is reported as skipped
(`unsupported`) for Antigravity, and a hook with only the variant is skipped
for the other applications. For example, a bundle's `hooks/guard/hook.json`:

```json
{
  "hooks": {
    "PreToolUse": [{ "matcher": "Bash", "hooks": [{ "type": "command", "command": "${HOOK_DIR}/check.sh" }] }]
  },
  "dialects": {
    "antigravity": {
      "enabled": true,
      "PreToolUse": [{ "matcher": "run_command", "hooks": [{ "type": "command", "command": "${HOOK_DIR}/check.sh", "timeout": 5 }] }],
      "PreInvocation": [{ "command": "echo starting" }]
    }
  }
}
```

`SessionStart`, `PreInvocation`, `PostInvocation` and `Stop` list handlers
directly. `PreToolUse` and `PostToolUse` take matcher groups, each with an
optional `matcher` and a non-empty `hooks` list. A handler needs a `command`; a
`type` other than `command` is dropped, and `timeout` must be a positive
integer. ASB keeps only `enabled`, these events, and the `type`, `command`,
`timeout` and `matcher` fields, so unknown events, other fields and `_asb*`
keys never reach Antigravity. A variant left with no event is skipped. A file
or `hook.json` that has neither `hooks` nor `dialects.antigravity`, or puts a
matcher group under a flat event, fails to load.

Each selected hook becomes a top-level entry named by its id in the plugin's
`hooks.json`. A bundle hook's files are copied to `bundles/<id>/` with their
executable bits, and `${HOOK_DIR}` or `${CLAUDE_PLUGIN_ROOT}/hooks` becomes
`./bundles/<id>`, relative to the plugin. When at least one entry of ASB's
lands and the directory has no manifest yet, ASB writes `plugin.json` as
`{"name":"<directory name>"}`. It refuses to activate a directory that already
holds anything it did not write, including `hooks.json` entries or bundles it
cannot prove are its own, and reports a conflict instead.

Entries follow the MCP ownership rules: ASB updates and removes its own
entries and preserves entries you add. A project entry that differs from the
render and that ASB cannot prove is its own is preserved unless
`collision = "takeover"`. When the last hook leaves the selection, or the target
or application is disabled, ASB removes its entries, its bundles, an emptied
`hooks.json`, its `plugin.json` and then the empty directory. It keeps
`plugin.json` while the directory still holds your entries or files, and it
preserves a manifest you edited or wrote yourself; beside such a manifest it
still removes its own entries, bundles and emptied `hooks.json`. `asb status`,
`asb sync --dry-run`, `asb sync --type hooks`, `-P` and `asb explain <id>`
cover the target like any other hooks destination.

## Development

```bash
npm install
npm run typecheck
npm run lint
npm test
npm run build
```

`npm test` runs `tests/*.test.ts`, one file per feature area. The
sources-checkouts, sources-lifecycle, entries-cache, apply-safety, and
plugins-native suites spawn Git, node, or native-manager subprocesses and may
be denied by restricted sandboxes; the remaining suites do not need subprocess
permission.

### Releasing

Publish patch releases through the Release workflow. Start on a clean `main`
branch synchronized with `origin`. Bump the package without creating a tag,
move the `Unreleased` changelog entries under the new version, and commit both:

```bash
npm version patch --no-git-tag-version
git add package.json CHANGELOG.md
git commit -m "chore(release): v<version>"
```

Run the release gates against that exact commit:

```bash
pnpm lint
pnpm typecheck
pnpm run build
pnpm test
```

After the final audit and user-journey checks pass, create the tag and push it
to GitHub (`origin`):

```bash
git tag -a v<version> -m "chore(release): v<version>"
git push origin main --follow-tags
```

Do not run `npm publish` locally. Pushing the tag to GitHub triggers
`.github/workflows/publish.yml`. After the workflow publishes, install the
released version with `npm install -g agent-switchboard@<version>` and verify
`asb --version`.
