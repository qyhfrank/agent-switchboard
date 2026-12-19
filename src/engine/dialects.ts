import fs from 'node:fs';
import os from 'node:os';
import { parse as tomlParse, stringify as tomlStringify } from '@iarna/toml';
import { parse as yamlParse, stringify as yamlStringify } from 'yaml';
import type {
  AntigravityHookSpec,
  Component,
  HookEventMap,
  HookGroup,
  HookHandler,
} from './library.js';
import { tomlKey } from './shapes.js';

/**
 * Per-app content transforms. Only genuine transforms are functions; every
 * other per-app variation is a column in the apps table.
 */

/** mdc frontmatter wrap used by cursor/trae/trae-cn rules targets. */
export function wrapMdcFrontmatter(body: string): string {
  const lines = ['---', 'description: Rules', 'alwaysApply: true', '---', ''];
  if (body.length > 0) lines.push(body);
  return lines.join('\n');
}

/** Identity render for apps that read the composed document as-is. */
export function rawBody(body: string): string {
  return body;
}

// ---------------------------------------------------------------------------
// Commands and agents
// ---------------------------------------------------------------------------

/** Shared path-segment encoding; ownership maps the path back to the id. */
export function encodeComponentId(id: string): string {
  return id.replace(/[^A-Za-z0-9_.-]/g, '-');
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function platformExtras(
  component: Component,
  platform: string
): Record<string, unknown> | undefined {
  return record(record(component.metadata.extras)?.[platform]);
}

function platformFrontmatter(
  component: Component,
  platform: string,
  passthrough: readonly string[] = []
): Record<string, unknown> {
  const frontmatter: Record<string, unknown> = {};
  if (component.metadata.description) frontmatter.description = component.metadata.description;
  for (const key of passthrough) {
    const value = component.metadata[key];
    if (value !== undefined) frontmatter[key] = value;
  }
  Object.assign(frontmatter, platformExtras(component, platform));
  return frontmatter;
}

export function wrapFrontmatter(fields: Record<string, unknown>, body: string): string {
  const yaml = yamlStringify(fields, { lineWidth: 0 }).trimEnd();
  return `---\n${yaml}\n---\n${body.startsWith('\n') ? body : `\n${body}`}`;
}

const IMPORT_FRONTMATTER = /^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?/;

/** App Markdown → library Markdown; app-only fields survive under extras. */
export function importFrontmatterEntry(filePath: string, platform: string): string {
  const source = fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, '');
  const match = source.match(IMPORT_FRONTMATTER);
  if (source.trimStart().startsWith('---') && !match) {
    throw new Error(`frontmatter is missing a closing delimiter (---): ${filePath}`);
  }
  const parsed = match ? yamlParse(match[1] ?? '') : {};
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`frontmatter must evaluate to an object: ${filePath}`);
  }
  const metadata = parsed as Record<string, unknown>;
  const { description, ...extras } = metadata;
  const frontmatter: Record<string, unknown> = { extras: { [platform]: extras } };
  if (typeof description === 'string' && description.trim()) frontmatter.description = description;
  return wrapFrontmatter(frontmatter, source.slice(match?.[0].length ?? 0));
}

/** Body-only app Markdown → library Markdown. */
export function importPlainEntry(filePath: string, platform: string): string {
  return wrapFrontmatter(
    { extras: { [platform]: {} } },
    fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, '')
  );
}

/** Codex role TOML → library agent Markdown. */
export function importCodexAgent(filePath: string): string {
  const parsed = tomlParse(fs.readFileSync(filePath, 'utf-8')) as Record<string, unknown>;
  const { developer_instructions, ...extras } = parsed;
  return wrapFrontmatter(
    { extras: { codex: extras } },
    typeof developer_instructions === 'string' ? developer_instructions : ''
  );
}

export function renderClaudeCommand(component: Component): string {
  return wrapFrontmatter(platformFrontmatter(component, 'claude-code'), component.content);
}

function renderClaudeShapeAgent(component: Component, platform: string): string {
  const frontmatter = platformFrontmatter(component, platform, ['model']);
  if (typeof frontmatter.name !== 'string' || frontmatter.name.trim().length === 0) {
    frontmatter.name = component.id;
  }
  return wrapFrontmatter(frontmatter, component.content);
}

export function renderClaudeAgent(component: Component): string {
  return renderClaudeShapeAgent(component, 'claude-code');
}

export function renderTraecliAgent(component: Component): string {
  return renderClaudeShapeAgent(component, 'traecli');
}

export function renderCursorCommand(component: Component): string {
  return `${component.content.trimEnd()}\n`;
}

const CURSOR_AGENT_FIELDS: ReadonlySet<string> = new Set([
  'name',
  'description',
  'model',
  'readonly',
  'is_background',
]);

export function renderCursorAgent(component: Component): string {
  const candidate = platformFrontmatter(component, 'cursor');
  const frontmatter: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(candidate)) {
    if (CURSOR_AGENT_FIELDS.has(key)) frontmatter[key] = value;
  }
  if (typeof frontmatter.name !== 'string' || frontmatter.name.trim().length === 0) {
    frontmatter.name = component.id;
  }
  if (typeof frontmatter.model !== 'string' || frontmatter.model.trim().length === 0) {
    frontmatter.model = 'inherit';
  }
  return wrapFrontmatter(frontmatter, component.content);
}

export function renderOpencodeCommand(component: Component): string {
  return wrapFrontmatter(platformFrontmatter(component, 'opencode'), component.content);
}

export function renderPiCommand(component: Component): string {
  const fields = platformFrontmatter(component, 'pi', ['argument-hint']);
  return wrapFrontmatter(
    Object.fromEntries(
      Object.entries(fields).filter(([key]) => key === 'description' || key === 'argument-hint')
    ),
    component.content
  );
}

const DEVIN_AGENT_FIELDS: ReadonlySet<string> = new Set([
  'name',
  'description',
  'model',
  'allowed-tools',
  'tools',
  'max-nesting',
]);

/**
 * Devin subagent profile. `model` and the tool list come only from
 * `extras.devin`: the library's own `model` and Claude's tool names are not
 * values Devin accepts.
 */
export function renderDevinAgent(component: Component): string {
  const candidate = platformFrontmatter(component, 'devin');
  const frontmatter: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(candidate)) {
    if (DEVIN_AGENT_FIELDS.has(key)) frontmatter[key] = value;
  }
  if (typeof frontmatter.name !== 'string' || frontmatter.name.trim().length === 0) {
    frontmatter.name = component.id;
  }
  return wrapFrontmatter(frontmatter, component.content);
}

export function renderOpencodeAgent(component: Component): string {
  return wrapFrontmatter(platformFrontmatter(component, 'opencode'), component.content);
}

const CODEX_ROLE_FIELDS = [
  'model',
  'model_reasoning_effort',
  'model_reasoning_summary',
  'model_verbosity',
  'sandbox_mode',
] as const;

export function renderCodexAgent(component: Component): string | null {
  const extras = platformExtras(component, 'codex');
  if (!extras || Object.keys(extras).length === 0) return null;
  const value: Record<string, unknown> = {};
  for (const key of CODEX_ROLE_FIELDS) {
    if (extras[key] !== undefined && extras[key] !== null) value[key] = extras[key];
  }
  const instructions = component.content.trim();
  if (instructions) value.developer_instructions = instructions;
  return tomlStringify(value as Parameters<typeof tomlStringify>[0]);
}

export function codexAgentConfigValue(
  component: Component,
  filename: string
): Record<string, unknown> {
  return {
    description: component.metadata.description || `${component.id} agent role`,
    config_file: `agents/${filename}`,
  };
}

export function renderCodexAgentConfigTable(
  keyPath: readonly string[],
  value: Record<string, unknown>
): string {
  return [
    `[${keyPath.map(tomlKey).join('.')}]`,
    `description = ${tomlStringify.value(value.description as string)}`,
    `config_file = ${tomlStringify.value(value.config_file as string)}`,
  ].join('\n');
}

export function envMapToKvArray(
  env: Record<string, string>,
  keyName = 'key',
  valueName = 'value'
): Record<string, string>[] {
  return Object.entries(env).map(([key, value]) => ({ [keyName]: key, [valueName]: value }));
}

export function keyedArrayToRecord(
  entries: readonly Record<string, unknown>[],
  keyField: string
): Record<string, Record<string, unknown>> {
  const result: Record<string, Record<string, unknown>> = {};
  for (const entry of entries) {
    const identity = entry[keyField];
    if (typeof identity !== 'string' || identity.length === 0) {
      throw new Error(`keyed array member is missing identity field "${keyField}"`);
    }
    if (identity in result)
      throw new Error(`keyed array contains duplicate identity "${identity}"`);
    const { [keyField]: _identity, ...value } = entry;
    result[identity] = value;
  }
  return result;
}

export function applyDefaults(
  value: Record<string, unknown>,
  defaults: Record<string, unknown>
): Record<string, unknown> {
  const result = { ...value };
  for (const [key, item] of Object.entries(defaults)) {
    if (result[key] === undefined) result[key] = item;
  }
  return result;
}

export function joinFields(
  value: Record<string, unknown>,
  joins: Record<string, string>
): Record<string, unknown> {
  const result = { ...value };
  for (const [key, separator] of Object.entries(joins)) {
    if (Array.isArray(result[key])) result[key] = result[key].join(separator);
  }
  return result;
}

export function omitFields(
  value: Record<string, unknown>,
  omitted: readonly string[]
): Record<string, unknown> {
  const skipped = new Set(omitted);
  return Object.fromEntries(Object.entries(value).filter(([key]) => !skipped.has(key)));
}

export function pickFields(
  value: Record<string, unknown>,
  included: readonly string[]
): Record<string, unknown> {
  return Object.fromEntries(included.filter((key) => key in value).map((key) => [key, value[key]]));
}

export function renameFields(
  value: Record<string, unknown>,
  renamed: Record<string, string>
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [renamed[key] ?? key, item])
  );
}

export interface FrontmatterTransformSpec {
  rename?: Record<string, string>;
  omit?: readonly string[];
  include?: readonly string[];
  join?: Record<string, string>;
  defaults?: Record<string, unknown>;
}

/** Fixed pipeline: defaults, join, include else omit, rename. */
export function transformFrontmatter(
  value: Record<string, unknown>,
  spec: FrontmatterTransformSpec
): Record<string, unknown> {
  let result = spec.defaults ? applyDefaults(value, spec.defaults) : { ...value };
  if (spec.join) result = joinFields(result, spec.join);
  if (spec.include) result = pickFields(result, spec.include);
  else if (spec.omit) result = omitFields(result, spec.omit);
  if (spec.rename) result = renameFields(result, spec.rename);
  return result;
}

export interface McpTransformSpec {
  envTransform?: { keyName?: string; valueName?: string };
  defaults?: Record<string, unknown>;
}

/** MCP member pipeline: env map to kv-array, then defaults. */
export function transformMcpServer(value: McpServerValue, spec: McpTransformSpec): McpServerValue {
  let result = { ...value };
  if (spec.envTransform && record(result.env)) {
    result.env = envMapToKvArray(
      result.env as Record<string, string>,
      spec.envTransform.keyName,
      spec.envTransform.valueName
    );
  }
  if (spec.defaults) result = applyDefaults(result, spec.defaults);
  return result;
}

export function renderCustomEntry(
  component: Component,
  platform: string,
  spec?: FrontmatterTransformSpec
): string {
  const base = platformFrontmatter(component, platform);
  return wrapFrontmatter(spec ? transformFrontmatter(base, spec) : base, component.content);
}

export function renderTraecliCommand(component: Component): string {
  return wrapFrontmatter(
    transformFrontmatter(platformFrontmatter(component, 'traecli'), {
      join: { allowed_tools: ',' },
      rename: { allowed_tools: 'allowed-tools', argument_hint: 'argument-hint' },
    }),
    component.content
  );
}

/**
 * `preferHomeVar`: a distributed command path under the home
 * directory is recorded as `$HOME/...`, so machines sharing one dotfile tree
 * read the value they would each have written. The substitution is bound to
 * path-token starts, so for `/home/ada` neither `/home/ada2/x` nor
 * `/backup/home/ada/x` is rewritten.
 */
export function preferHomeVar(command: string, home: string = os.homedir()): string {
  const root = home.replace(/\/+$/, '');
  if (root.length === 0) return command;
  const escaped = root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return command.replace(new RegExp(`(^|[\\s"'\`=(:;&|<>])${escaped}/`, 'g'), '$1$HOME/');
}

const HOOK_DIR_PLACEHOLDERS = [
  // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional literal placeholder
  '${HOOK_DIR}',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional literal placeholder
  '${CLAUDE_PLUGIN_ROOT}/hooks',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional literal placeholder
  '${CLAUDE_PLUGIN_ROOT}\\hooks',
  '$env:CLAUDE_PLUGIN_ROOT\\hooks',
];

/** A library command with its bundle-directory placeholders pointing at `bundleDir`. */
export function resolveHookDir(command: string, bundleDir: string | undefined): string {
  if (!bundleDir) return command;
  return HOOK_DIR_PLACEHOLDERS.reduce(
    (resolved, placeholder) => resolved.replaceAll(placeholder, bundleDir),
    command
  );
}

/** Antigravity events whose arrays list handlers directly. */
export const ANTIGRAVITY_FLAT_EVENTS = [
  'SessionStart',
  'PreInvocation',
  'PostInvocation',
  'Stop',
] as const;
/** Antigravity tool events whose arrays hold matcher groups. */
export const ANTIGRAVITY_GROUPED_EVENTS = ['PreToolUse', 'PostToolUse'] as const;

const ANTIGRAVITY_EVENTS: ReadonlyMap<string, 'flat' | 'grouped'> = new Map([
  ...ANTIGRAVITY_FLAT_EVENTS.map((event) => [event, 'flat'] as const),
  ...ANTIGRAVITY_GROUPED_EVENTS.map((event) => [event, 'grouped'] as const),
]);

function antigravityHandler(
  handler: unknown,
  bundleDir: string | undefined
): Record<string, unknown> | null {
  const value = record(handler);
  if (!value || (value.type ?? 'command') !== 'command' || typeof value.command !== 'string') {
    return null;
  }
  return {
    ...(value.type !== undefined ? { type: value.type } : {}),
    command: resolveHookDir(value.command, bundleDir),
    ...(value.timeout !== undefined ? { timeout: value.timeout } : {}),
  };
}

/**
 * One named entry of an Antigravity `hooks.json`, rendered from a library
 * hook's `dialects.antigravity` spec. Only the fields and events Antigravity
 * runs survive, so `_asb*` metadata and unknown keys never reach the host.
 * Bundle placeholders resolve to `bundleDir`, a path relative to the plugin
 * directory Antigravity runs hook commands from. Null when nothing survives.
 */
export function renderAntigravityHook(
  spec: AntigravityHookSpec,
  bundleDir: string | undefined
): Record<string, unknown> | null {
  const rendered: Record<string, unknown> = {};
  if (typeof spec.enabled === 'boolean') rendered.enabled = spec.enabled;
  let events = 0;
  for (const [event, entries] of Object.entries(spec)) {
    const structure = ANTIGRAVITY_EVENTS.get(event);
    if (!structure || !Array.isArray(entries)) continue;
    const kept =
      structure === 'flat'
        ? entries
            .map((handler) => antigravityHandler(handler, bundleDir))
            .filter((handler) => handler !== null)
        : entries.flatMap((entry) => {
            const group = record(entry);
            const handlers = (Array.isArray(group?.hooks) ? group.hooks : [])
              .map((handler) => antigravityHandler(handler, bundleDir))
              .filter((handler) => handler !== null);
            if (!group || handlers.length === 0) return [];
            return [
              {
                ...(typeof group.matcher === 'string' ? { matcher: group.matcher } : {}),
                hooks: handlers,
              },
            ];
          });
    if (kept.length === 0) continue;
    rendered[event] = kept;
    events++;
  }
  return events > 0 ? rendered : null;
}

const CODEX_EVENTS: ReadonlySet<string> = new Set([
  'PreToolUse',
  'PermissionRequest',
  'PostToolUse',
  'PreCompact',
  'PostCompact',
  'SessionStart',
  'SubagentStart',
  'SubagentStop',
  'UserPromptSubmit',
  'Stop',
]);

const CODEX_HANDLER_KEYS: ReadonlySet<string> = new Set([
  'type',
  'command',
  'commandWindows',
  'command_windows',
  'timeout',
  'async',
  'statusMessage',
]);

function codexSupports(handler: HookHandler): boolean {
  if (handler.type !== 'command' || typeof handler.command !== 'string') return false;
  const commandWindows = handler.commandWindows ?? handler.command_windows;
  if (commandWindows !== undefined && typeof commandWindows !== 'string') return false;
  if (
    handler.timeout !== undefined &&
    !(
      typeof handler.timeout === 'number' &&
      Number.isSafeInteger(handler.timeout) &&
      handler.timeout >= 0
    )
  ) {
    return false;
  }
  if (handler.async !== undefined && handler.async !== false) return false;
  if (handler.statusMessage !== undefined && typeof handler.statusMessage !== 'string')
    return false;
  return Object.keys(handler).every((key) => CODEX_HANDLER_KEYS.has(key));
}

/**
 * Codex compatibility filter: unsupported events, handler types
 * and options are dropped rather than published, and surviving handlers are
 * rebuilt from the allowlist so no unknown key (`_asb*` metadata included)
 * reaches hooks.json. An entry filtered down to nothing distributes nothing.
 */
export function filterCodexHooks(hooks: HookEventMap): HookEventMap {
  const filtered: HookEventMap = {};
  for (const [event, groups] of Object.entries(hooks)) {
    if (!CODEX_EVENTS.has(event)) continue;
    const kept: HookGroup[] = [];
    for (const group of groups) {
      const handlers = group.hooks.filter(codexSupports).map((handler) => {
        const commandWindows = handler.commandWindows ?? handler.command_windows;
        return {
          type: 'command' as const,
          command: handler.command as string,
          ...(commandWindows !== undefined ? { commandWindows } : {}),
          ...(handler.timeout !== undefined ? { timeout: handler.timeout } : {}),
          ...(handler.async !== undefined ? { async: handler.async } : {}),
          ...(handler.statusMessage !== undefined ? { statusMessage: handler.statusMessage } : {}),
        };
      });
      if (handlers.length > 0) {
        kept.push({
          ...(typeof group.matcher === 'string' ? { matcher: group.matcher } : {}),
          hooks: handlers,
        });
      }
    }
    if (kept.length > 0) filtered[event] = kept;
  }
  return filtered;
}

const DEVIN_EVENTS: ReadonlySet<string> = new Set([
  'PreToolUse',
  'PostToolUse',
  'PermissionRequest',
  'UserPromptSubmit',
  'Stop',
  'PostCompaction',
  'SessionStart',
  'SessionEnd',
]);

/** Claude Code tool names and the Devin tools that do the same work. */
const DEVIN_TOOL_NAMES: Readonly<Record<string, readonly string[]>> = {
  Bash: ['exec'],
  Read: ['read'],
  Write: ['write'],
  Edit: ['edit', 'apply_patch'],
  MultiEdit: ['edit', 'apply_patch'],
  Grep: ['grep'],
  Glob: ['glob'],
  WebFetch: ['webfetch'],
};

const CLAUDE_TOOL_TOKEN = new RegExp(
  `(?<![A-Za-z0-9_])(${Object.keys(DEVIN_TOOL_NAMES).join('|')})(?![A-Za-z0-9_])`,
  'g'
);

/**
 * A matcher is a regex over tool names, and library hooks are written against
 * Claude Code's. Each Claude name becomes its Devin alternation; a plain
 * `a|b|c` list is flattened and deduplicated. Names inside a longer token,
 * such as `mcp__cc__Bash`, are another tool's and stay as written.
 */
export function devinMatcher(matcher: string): string {
  const parts = matcher.split('|');
  if (parts.every((part) => /^[A-Za-z0-9_]+$/.test(part))) {
    return [...new Set(parts.flatMap((part) => DEVIN_TOOL_NAMES[part] ?? [part]))].join('|');
  }
  return matcher.replace(CLAUDE_TOOL_TOKEN, (name) => {
    const names = DEVIN_TOOL_NAMES[name] as readonly string[];
    return names.length === 1 ? names[0] : `(?:${names.join('|')})`;
  });
}

function devinHandler(handler: HookHandler): Record<string, unknown> | null {
  if (
    handler.timeout !== undefined &&
    !(
      typeof handler.timeout === 'number' &&
      Number.isSafeInteger(handler.timeout) &&
      handler.timeout >= 0
    )
  ) {
    return null;
  }
  const timeout = handler.timeout !== undefined ? { timeout: handler.timeout } : {};
  if (handler.type === 'command' && typeof handler.command === 'string') {
    return { type: 'command', command: handler.command, ...timeout };
  }
  if (handler.type === 'prompt' && typeof handler.prompt === 'string') {
    return { type: 'prompt', prompt: handler.prompt, ...timeout };
  }
  return null;
}

/**
 * Devin compatibility filter: events Devin does not fire and handler types it
 * does not run are dropped, surviving handlers keep only the fields Devin
 * reads, and matchers are translated to Devin's tool names.
 */
export function filterDevinHooks(hooks: HookEventMap): HookEventMap {
  const filtered: HookEventMap = {};
  for (const [event, groups] of Object.entries(hooks)) {
    if (!DEVIN_EVENTS.has(event)) continue;
    const kept: HookGroup[] = [];
    for (const group of groups) {
      const handlers = group.hooks
        .map(devinHandler)
        .filter((handler): handler is Record<string, unknown> => handler !== null);
      if (handlers.length === 0) continue;
      kept.push({
        ...(typeof group.matcher === 'string' ? { matcher: devinMatcher(group.matcher) } : {}),
        hooks: handlers as HookGroup['hooks'],
      });
    }
    if (kept.length > 0) filtered[event] = kept;
  }
  return filtered;
}

// ---------------------------------------------------------------------------
// MCP: the per-app server-value transforms, keyed from the table
// ---------------------------------------------------------------------------

export type McpServerValue = Record<string, unknown>;

function mcpNameChars(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, '-');
}

/**
 * The key an app that rejects names outside `[a-zA-Z0-9_-]` stores a server
 * under; that key, not the id, is compared against the render. A plugin id
 * (`plugin:server` or `plugin@marketplace:server`) drops a marketplace that
 * repeats the plugin, and then a plugin the server name already starts with,
 * so `poki:poki-mcp` is `poki-mcp` and `cloudflare@cloudflare:cloudflare` is
 * `cloudflare`. The key is short because apps such as Antigravity also spend
 * it in every tool name they derive from the server.
 */
export function sanitizeMcpName(name: string): string {
  const colon = name.indexOf(':');
  if (colon <= 0 || colon === name.length - 1) return mcpNameChars(name);
  const head = name.slice(0, colon);
  const server = mcpNameChars(name.slice(colon + 1));
  const at = head.indexOf('@');
  const plugin = at < 0 ? head : head.slice(0, at);
  const marketplace = at < 0 || head.slice(at + 1) === plugin ? null : head.slice(at + 1);
  if (marketplace !== null) return mcpNameChars(`${plugin}@${marketplace}:${server}`);
  const prefix = mcpNameChars(plugin);
  if (
    prefix.length > 0 &&
    (server === prefix || server.startsWith(`${prefix}-`) || server.startsWith(`${prefix}_`))
  )
    return server;
  return `${prefix}-${server}`;
}

/**
 * Load-time type inference. Dialects branch on
 * the type, so it is settled once in the library rather than per dialect, and
 * the inferred value is what verbatim apps write.
 */
export function inferServerType(server: McpServerValue): McpServerValue {
  if (typeof server.type === 'string') return server;
  if (typeof server.url === 'string' && server.url.length > 0) return { ...server, type: 'http' };
  if (typeof server.command === 'string' && server.command.length > 0) {
    return { ...server, type: 'stdio' };
  }
  return server;
}

/** Verbatim apps (claude-code, claude-desktop, cursor) write the definition as authored. */
export function verbatimServer(server: McpServerValue): McpServerValue {
  return server;
}

/** Devin names the remote transport `transport`; the rest is read as authored. */
export function devinServer(server: McpServerValue): McpServerValue {
  if (server.type === 'http' || server.type === 'sse') return { ...server, transport: server.type };
  return server;
}

const ANTIGRAVITY_SERVER_FIELDS = [
  'command',
  'args',
  'env',
  'cwd',
  'url',
  'serverUrl',
  'headers',
  'disabled',
  'variables',
] as const;

/**
 * Antigravity runs stdio (`command`) and Streamable HTTP (`url`, or the legacy
 * `serverUrl`) servers and reads only its own fields, so the library's `type`
 * and `description` are dropped. It cannot reach a legacy SSE server, which
 * renders as nothing.
 */
export function antigravityServer(server: McpServerValue): McpServerValue | null {
  return server.type === 'sse' ? null : pickFields(server, ANTIGRAVITY_SERVER_FIELDS);
}

export function piServer(server: McpServerValue): McpServerValue | null {
  return server.type === 'sse' ? null : server;
}

/**
 * opencode mapping: remote when typed http/sse or carrying a
 * url, local otherwise. `command` becomes `[cmd, ...args]`, `env` becomes
 * `environment`, and every asb-written entry carries `enabled: true`.
 */
export function opencodeServer(server: McpServerValue): McpServerValue {
  const remote = server.type === 'http' || server.type === 'sse' || typeof server.url === 'string';
  const next: McpServerValue = {};
  if (remote) {
    next.type = 'remote';
    if (typeof server.url === 'string') next.url = server.url;
    if (server.headers && typeof server.headers === 'object') next.headers = server.headers;
  } else {
    next.type = 'local';
    const args = Array.isArray(server.args) ? server.args : [];
    if (typeof server.command === 'string' && server.command.length > 0) {
      next.command = [server.command, ...args];
    }
    if (server.env && typeof server.env === 'object') next.environment = server.env;
  }
  next.enabled = true;
  return next;
}

/**
 * `stripMcpType`: Trae infers transport from url vs command and
 * rejects an explicit `type`. The value written is the whole server without
 * it, so a stale `type` in the target is replaced away rather than merged
 * around.
 */
export function traeServer(server: McpServerValue): McpServerValue {
  const { type: _type, ...rest } = server;
  return rest;
}

/** Codex rejects the library's server description in strict config mode. */
export function codexServer(server: McpServerValue): McpServerValue | null {
  const { description: _description, ...rest } = server;
  return tomlServer(rest);
}

const CODEX_KEY_ORDER: readonly string[] = [
  'command',
  'args',
  'url',
  'cwd',
  'bearer_token_env_var',
  'env_file',
  'required',
  'enabled_tools',
  'disabled_tools',
  'env_vars',
  'startup_timeout_sec',
  'startup_timeout_ms',
  'tool_timeout_sec',
];

const CODEX_SPECIAL_KEYS: ReadonlySet<string> = new Set([
  'env',
  'headers',
  'http_headers',
  'env_http_headers',
  'type',
  'enabled',
]);

const CODEX_INLINE_TABLES: ReadonlySet<string> = new Set(['http_headers', 'env_http_headers']);

function isTomlPrimitive(value: unknown): boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

function isTomlEmittable(value: unknown): boolean {
  return isTomlPrimitive(value) || (Array.isArray(value) && value.every(isTomlPrimitive));
}

/** A string map with sorted keys and coerced values, or undefined when empty. */
function stringMap(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined && item !== null)
    .sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return undefined;
  return Object.fromEntries(entries.map(([key, item]) => [key, String(item)]));
}

/**
 * `buildNestedToml` semantics as a value: canonical key order,
 * `headers` renamed to `http_headers` with an explicit one winning, sorted
 * inline-table headers, `env` sorted and string-coerced, unknown keys last in
 * alphabetical order, and `type`/`enabled` never emitted. Codex reads stdio
 * and http only, so an sse server renders as nothing at all.
 *
 * The result is exactly what `renderCodexTable` serializes and what parsing
 * that table back yields, so a slice compares equal across a round trip.
 */
export function tomlServer(server: McpServerValue): McpServerValue | null {
  if (server.type === 'sse') return null;
  const value: McpServerValue = {};
  for (const key of CODEX_KEY_ORDER) {
    const item = server[key];
    if (item === undefined || item === null || !isTomlEmittable(item)) continue;
    value[key] = item;
  }
  const httpHeaders = stringMap(server.http_headers ?? server.headers);
  if (httpHeaders) value.http_headers = httpHeaders;
  const envHttpHeaders = stringMap(server.env_http_headers);
  if (envHttpHeaders) value.env_http_headers = envHttpHeaders;
  const env = stringMap(server.env);
  if (env) value.env = env;
  const known = new Set([...CODEX_KEY_ORDER, ...CODEX_SPECIAL_KEYS]);
  for (const key of Object.keys(server)
    .filter((candidate) => !known.has(candidate))
    .sort((a, b) => a.localeCompare(b))) {
    const item = server[key];
    if (item === undefined || item === null || !isTomlEmittable(item)) continue;
    value[key] = item;
  }
  return value;
}

/** One `[mcp_servers.<name>]` table: the canonical value, serialized. */
export function renderCodexTable(keyPath: readonly string[], value: McpServerValue): string {
  const lines = [`[${keyPath.map(tomlKey).join('.')}]`];
  for (const [key, item] of Object.entries(value)) {
    if (key === 'env') {
      for (const [name, entry] of Object.entries(item as Record<string, string>)) {
        lines.push(`env.${tomlKey(name)} = ${tomlStringify.value(entry)}`);
      }
      continue;
    }
    if (CODEX_INLINE_TABLES.has(key)) {
      const pairs = Object.entries(item as Record<string, string>)
        .map(([name, entry]) => `${tomlStringify.value(name)} = ${tomlStringify.value(entry)}`)
        .join(', ');
      lines.push(`${key} = { ${pairs} }`);
      continue;
    }
    lines.push(`${tomlKey(key)} = ${tomlStringify.value(item as string)}`);
  }
  return lines.join('\n');
}
