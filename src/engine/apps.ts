import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConfigError, type CustomTargetSpec, type Homes, type ResolvedConfig } from './config.js';
import {
  antigravityServer,
  codexAgentConfigValue,
  codexServer,
  devinServer,
  encodeComponentId,
  type FrontmatterTransformSpec,
  filterCodexHooks,
  filterDevinHooks,
  importCodexAgent,
  importFrontmatterEntry,
  importPlainEntry,
  type McpServerValue,
  opencodeServer,
  piServer,
  rawBody,
  renderClaudeAgent,
  renderClaudeCommand,
  renderCodexAgent,
  renderCodexAgentConfigTable,
  renderCodexTable,
  renderCursorAgent,
  renderCursorCommand,
  renderCustomEntry,
  renderDevinAgent,
  renderOpencodeAgent,
  renderOpencodeCommand,
  renderPiCommand,
  renderTraecliAgent,
  renderTraecliCommand,
  sanitizeMcpName,
  tomlServer,
  traeServer,
  transformMcpServer,
  verbatimServer,
  wrapMdcFrontmatter,
} from './dialects.js';
import type { Component, HookEventMap } from './library.js';
import { type KeysFormat, keyedArraySegment } from './shapes.js';
import type { NativeTarget } from './sources.js';

/**
 * The app × type table. Variation that fits a column is a column: detect
 * probe, per-type target rows (shape, path, create, render, containment
 * root), reserved names. Paths and formats are values.
 */

function opencodeRoot(agentsHome: string): string {
  return process.platform === 'win32'
    ? path.join(agentsHome, 'AppData', 'Roaming', 'opencode')
    : path.join(agentsHome, '.config', 'opencode');
}

function devinRoot(agentsHome: string): string {
  return process.platform === 'win32'
    ? path.join(agentsHome, 'AppData', 'Roaming', 'devin')
    : path.join(agentsHome, '.config', 'devin');
}

/** Antigravity CLI's user configuration directory. */
function antigravityRoot(agentsHome: string): string {
  return path.join(agentsHome, '.gemini', 'config');
}

function vendorDataDir(agentsHome: string, appName: string): string {
  switch (os.platform()) {
    case 'darwin':
      return path.join(agentsHome, 'Library', 'Application Support', appName);
    case 'win32':
      return path.join(agentsHome, 'AppData', 'Roaming', appName);
    default:
      return path.join(agentsHome, '.config', appName);
  }
}

export interface RulesTargetRow {
  /** Directory whose resolved tree contains the target; the containment root. */
  root(homes: Homes, targetPath?: string): string;
  path(homes: Homes): string;
  /** Project destination; absent means this cell is global-only. */
  projectPath?(projectRoot: string): string;
  render(body: string, targetPath?: string): string;
  /** Whole-file target vs a host asb shares with the user. */
  dedicated: boolean;
  /**
   * The filename is this table's, so location alone proves the slice and
   * authorizes both the sweep on deselection and the sweep of the name an
   * earlier version used. A target whose path comes from configuration is the
   * user's choice and carries no such claim.
   */
  ownsName?: boolean;
}

export interface SkillsTargetRow {
  /** Reads the vendor-neutral skills directory in this scope. */
  shared?: true;
  /** Project readership override; builtin rows inherit shared when omitted. */
  projectShared?: boolean;
  /** Directory whose resolved tree contains the skills parent; the containment root. */
  root(homes: Homes): string;
  /** Managed parent directory: each distributed skill is a child bundle of this. */
  dir(homes: Homes): string;
  /** Project managed parent; absent means this cell is global-only. */
  projectDir?(projectRoot: string): string;
  /** Child directory names that belong to the app itself, never scanned or claimed. */
  reserved: readonly string[];
  /** Supports importing this app's skills into the library. */
  importable?: boolean;
}

/** One component per file inside an app-owned directory. */
export interface EntryTargetRow {
  root(homes: Homes): string;
  dir(homes: Homes): string;
  /** Project destination; absent means this cell is global-only. */
  projectDir?(projectRoot: string): string;
  filename(id: string): string;
  /** Null is an explicit per-app eligibility skip. */
  render(component: Component): string | null;
  importer?: { extensions: readonly string[]; read(filePath: string): string };
  config?: EntryConfigTargetRow;
}

export interface EntryConfigTargetRow {
  root(homes: Homes): string;
  path(homes: Homes): string;
  format: 'toml';
  component(
    component: Component,
    filename: string
  ): { keyPath: string[]; value: Record<string, unknown>; text: string };
  activation?: { keyPath: string[]; value: unknown };
}

export interface HooksTargetRow {
  /** Directory whose resolved tree contains the config and the bundles; the containment root. */
  root(homes: Homes): string;
  /** JSON config whose `hooks` key holds the event map. */
  path(homes: Homes): string;
  /** Managed parent: each distributed bundle hook is a child directory of this. */
  bundleDir(homes: Homes): string;
  projectPath?(projectRoot: string): string;
  projectBundleDir?(projectRoot: string): string;
  /** The file exists only to carry hooks, so an emptied one is removed outright. */
  deleteWhenEmpty: boolean;
  /** The app-native subset of the library shape, when the app supports less than Claude. */
  filter?: (hooks: HookEventMap) => HookEventMap;
  /** Import the user hook map from this row's host document. */
  importable?: boolean;
  /**
   * Native hook grammar. `antigravity` renders each hook's own
   * `dialects.antigravity` variant as a named entry of the `hooks.json` at
   * `path`, inside a plugin directory asb activates with a `plugin.json`
   * beside it; hooks without that variant are skipped, never translated.
   */
  dialect?: 'antigravity';
  /**
   * Reported alongside a write when the app gates newly written hooks behind
   * its own review step, so a distribution that lands is not mistaken for one
   * that runs.
   */
  reviewNotice?: string;
}

/**
 * Apps that ship their own plugin manager. There is no file to own: the
 * manager's reported state stands in for ownership, and asb speaks to it
 * through its own CLI.
 */
export interface NativeManagerRow {
  /** Manager CLI, found on the run's PATH. */
  bin: string;
  /** Marketplace manifest family this manager reads. */
  target: NativeTarget;
  /** Document carrying the portable-marketplace declaration. */
  settings(homes: Homes): string;
}

/**
 * An MCP server map inside a document the app and the user also own. Every
 * per-app difference that is data lives here; only the four real value
 * transforms are functions.
 */
export interface McpTargetRow {
  /** Directory whose resolved tree contains the host document. */
  root(homes: Homes): string;
  /**
   * Host document. Resolved once per run during capture — opencode's probe
   * reads the disk, so the planner takes the path from the capture.
   */
  path(homes: Homes): string;
  /**
   * Every candidate host location the app may keep its server map in — the
   * guard must see dormant alternates, not just the selector's pick.
   */
  paths?: (homes: Homes) => string[];
  /** Project host document; absent means this cell is global-only. */
  projectPath?(projectRoot: string): string;
  format: KeysFormat;
  /** Container key holding the server map. */
  rootKey: string;
  /** Record by default; YAML targets may address array members by identity. */
  structure?: 'record' | 'keyed-array';
  keyField?: string;
  /** The app rejects names outside `[a-zA-Z0-9_-]`, so keys are rewritten. */
  sanitize: boolean;
  /** Server-value transform; `verbatimServer` writes the definition as authored. */
  dialect(server: McpServerValue): McpServerValue | null;
  /** Child-map keys whose values explain must mask after this row's dialect. */
  credentialKeys: readonly string[];
  /**
   * Set when the dialect rewrites env maps to kv-arrays: the member field
   * holding the env name. Explain keeps that field visible and masks every
   * other member field.
   */
  envKeyName?: string;
  /** TOML hosts: how one addressed table serializes. JSON writes the value. */
  render?(keyPath: readonly string[], value: McpServerValue): string;
  /** A minimal host may be materialized when the document is absent. */
  create: boolean;
  /**
   * How an explicit project run makes the servers it wrote active. `plugin`:
   * the project host is the `mcp_config.json` of a plugin directory asb
   * dedicates to it, activated by a `plugin.json` beside it. `approvals`:
   * `--approve-mcp` records the servers in the project's local settings.
   */
  projectActivation?: 'plugin' | 'approvals';
}

/** The key a server occupies in this row's host. */
export function mcpDiskKey(row: Pick<McpTargetRow, 'sanitize'>, id: string): string {
  return row.sanitize ? sanitizeMcpName(id) : id;
}

/** Key path of the server stored under `key` in this row's host. */
export function mcpKeyPath(
  row: Pick<McpTargetRow, 'rootKey' | 'structure' | 'keyField'>,
  key: string
): string[] {
  return row.structure === 'keyed-array'
    ? [keyedArraySegment(row.rootKey, row.keyField ?? 'name', key)]
    : [row.rootKey, key];
}

/**
 * Scalar settings an active app needs for asb's distribution to be the one it
 * loads. Written at user scope while the app is active and never removed: the
 * value is what a user configuring the app by hand writes too, so nothing in
 * it tells the two apart.
 */
export interface AppSettingsRow {
  root(homes: Homes): string;
  /** JSON document the app also owns; comments survive the edit. */
  path(homes: Homes): string;
  values: readonly { keyPath: readonly string[]; value: string | number | boolean }[];
  /** Why the values are set, for the report line when one is already different. */
  purpose: string;
}

export interface AppRow {
  id: string;
  detectDir(homes: Homes): string;
  rules?: RulesTargetRow;
  commands?: EntryTargetRow;
  agents?: EntryTargetRow;
  skills?:
    | SkillsTargetRow
    | { shared: true; projectShared?: boolean; projectDir?(projectRoot: string): string };
  hooks?: HooksTargetRow;
  mcp?: McpTargetRow;
  native?: NativeManagerRow;
  settings?: AppSettingsRow;
}

export function ownSkills(row: AppRow | undefined): SkillsTargetRow | undefined {
  return row?.skills && 'dir' in row.skills ? row.skills : undefined;
}

/** probe: a commented opencode.jsonc wins over opencode.json. */
function opencodeConfigPath(root: string): string {
  const jsonc = path.join(root, 'opencode.jsonc');
  return fs.existsSync(jsonc) ? jsonc : path.join(root, 'opencode.json');
}

const MCP_CREDENTIAL_KEYS = ['env', 'headers', 'http_headers', 'env_http_headers'] as const;

const JSON_MCP_ROW = {
  format: 'json',
  rootKey: 'mcpServers',
  dialect: verbatimServer,
  credentialKeys: MCP_CREDENTIAL_KEYS,
  create: true,
} as const;

/** Shared skills destination and its native readers. */
export const AGENTS_SKILLS_UNION = {
  get members(): readonly string[] {
    return APP_ROWS.filter((row) => row.skills?.shared).map((row) => row.id);
  },
  root: (homes: Homes, projectRoot?: string): string =>
    path.join(projectRoot ?? homes.agentsHome, '.agents'),
  dir: (homes: Homes, projectRoot?: string): string =>
    path.join(projectRoot ?? homes.agentsHome, '.agents', 'skills'),
  reserved: ['.system'] as readonly string[],
  // Capture scans on this predicate (an enabled-member superset); the
  // planner additionally requires detection, so an enabled but uninstalled
  // member leaves its state protected. Recorded outputs reconcile separately.
  participates: (enabled: readonly string[], table: readonly AppRow[]): boolean =>
    table.some((row) => row.skills?.shared && enabled.includes(row.id)),
};

export const APP_ROWS: readonly AppRow[] = [
  {
    id: 'claude-code',
    detectDir: (homes) => path.join(homes.agentsHome, '.claude'),
    rules: {
      root: (homes) => path.join(homes.agentsHome, '.claude'),
      path: (homes) => path.join(homes.agentsHome, '.claude', 'CLAUDE.md'),
      projectPath: (root) => path.join(root, 'AGENTS.md'),
      render: rawBody,
      dedicated: false,
    },
    commands: {
      root: (homes) => path.join(homes.agentsHome, '.claude'),
      dir: (homes) => path.join(homes.agentsHome, '.claude', 'commands'),
      projectDir: (root) => path.join(path.resolve(root), '.claude', 'commands'),
      filename: (id) => `${encodeComponentId(id)}.md`,
      render: renderClaudeCommand,
      importer: {
        extensions: ['.md', '.markdown'],
        read: (filePath) => importFrontmatterEntry(filePath, 'claude-code'),
      },
    },
    agents: {
      root: (homes) => path.join(homes.agentsHome, '.claude'),
      dir: (homes) => path.join(homes.agentsHome, '.claude', 'agents'),
      projectDir: (root) => path.join(path.resolve(root), '.claude', 'agents'),
      filename: (id) => `${encodeComponentId(id)}.md`,
      render: renderClaudeAgent,
      importer: {
        extensions: ['.md', '.markdown'],
        read: (filePath) => importFrontmatterEntry(filePath, 'claude-code'),
      },
    },
    skills: {
      root: (homes) => path.join(homes.agentsHome, '.claude'),
      dir: (homes) => path.join(homes.agentsHome, '.claude', 'skills'),
      projectDir: (root) => path.join(root, '.claude', 'skills'),
      reserved: [],
      importable: true,
    },
    hooks: {
      root: (homes) => path.join(homes.agentsHome, '.claude'),
      path: (homes) => path.join(homes.agentsHome, '.claude', 'settings.json'),
      bundleDir: (homes) => path.join(homes.agentsHome, '.claude', 'hooks', 'managed'),
      projectPath: (root) => path.join(root, '.claude', 'settings.local.json'),
      projectBundleDir: (root) => path.join(root, '.claude', 'hooks', 'managed'),
      deleteWhenEmpty: false,
      importable: true,
    },
    mcp: {
      ...JSON_MCP_ROW,
      // Claude Code reads ~/.claude.json, not a file under .claude/.
      root: (homes) => homes.agentsHome,
      path: (homes) => path.join(homes.agentsHome, '.claude.json'),
      projectPath: (root) => path.join(root, '.mcp.json'),
      // Claude Code accepts colons and dots in server names.
      sanitize: false,
      projectActivation: 'approvals',
    },
    native: {
      bin: 'claude',
      target: 'claude-code',
      settings: (homes) => path.join(homes.agentsHome, '.claude', 'settings.json'),
    },
  },
  {
    // MCP is the only type Claude Desktop takes, and only at global scope.
    id: 'claude-desktop',
    detectDir: (homes) => vendorDataDir(homes.agentsHome, 'Claude'),
    mcp: {
      ...JSON_MCP_ROW,
      root: (homes) => vendorDataDir(homes.agentsHome, 'Claude'),
      path: (homes) =>
        path.join(vendorDataDir(homes.agentsHome, 'Claude'), 'claude_desktop_config.json'),
      sanitize: false,
    },
  },
  {
    id: 'workbuddy',
    detectDir: (homes) => path.join(homes.agentsHome, '.workbuddy'),
    skills: {
      root: (homes) => path.join(homes.agentsHome, '.workbuddy'),
      dir: (homes) => path.join(homes.agentsHome, '.workbuddy', 'skills'),
      reserved: [],
      importable: true,
    },
    mcp: {
      ...JSON_MCP_ROW,
      root: (homes) => path.join(homes.agentsHome, '.workbuddy'),
      path: (homes) => path.join(homes.agentsHome, '.workbuddy', 'mcp.json'),
      sanitize: false,
    },
  },
  {
    id: 'codex',
    detectDir: (homes) => path.join(homes.agentsHome, '.codex'),
    rules: {
      root: (homes) => path.join(homes.agentsHome, '.codex'),
      path: (homes) => path.join(homes.agentsHome, '.codex', 'AGENTS.md'),
      projectPath: (root) => path.join(root, 'AGENTS.md'),
      render: rawBody,
      dedicated: false,
    },
    agents: {
      root: (homes) => path.join(homes.agentsHome, '.codex'),
      dir: (homes) => path.join(homes.agentsHome, '.codex', 'agents'),
      filename: (id) => `${encodeComponentId(id)}.toml`,
      render: renderCodexAgent,
      importer: { extensions: ['.toml'], read: importCodexAgent },
      config: {
        root: (homes) => path.join(homes.agentsHome, '.codex'),
        path: (homes) => path.join(homes.agentsHome, '.codex', 'config.toml'),
        format: 'toml',
        component: (component, filename) => {
          const keyPath = ['agents', component.id];
          const value = codexAgentConfigValue(component, filename);
          return { keyPath, value, text: renderCodexAgentConfigTable(keyPath, value) };
        },
        activation: { keyPath: ['features', 'multi_agent'], value: true },
      },
    },
    skills: {
      shared: true,
      root: (homes) => path.join(homes.agentsHome, '.codex'),
      dir: (homes) => path.join(homes.agentsHome, '.codex', 'skills'),
      projectDir: (root) => path.join(root, '.codex', 'skills'),
      reserved: ['.system'],
      importable: true,
    },
    hooks: {
      root: (homes) => path.join(homes.agentsHome, '.codex'),
      path: (homes) => path.join(homes.agentsHome, '.codex', 'hooks.json'),
      bundleDir: (homes) => path.join(homes.agentsHome, '.codex', 'hooks', 'managed'),
      projectPath: (root) => path.join(root, '.codex', 'hooks.json'),
      projectBundleDir: (root) => path.join(root, '.codex', 'hooks', 'managed'),
      deleteWhenEmpty: true,
      filter: filterCodexHooks,
      // Codex records trust against each hook's current hash and skips new or
      // changed non-managed hooks until they are reviewed. Interactive Codex
      // warns at startup; `codex exec` just runs without them.
      reviewNotice:
        'Codex skips new or changed hooks until they are trusted: run /hooks in Codex to review them, or headless codex exec runs without them',
    },
    mcp: {
      root: (homes) => path.join(homes.agentsHome, '.codex'),
      path: (homes) => path.join(homes.agentsHome, '.codex', 'config.toml'),
      projectPath: (root) => path.join(root, '.codex', 'config.toml'),
      format: 'toml',
      rootKey: 'mcp_servers',
      sanitize: true,
      dialect: codexServer,
      credentialKeys: MCP_CREDENTIAL_KEYS,
      render: renderCodexTable,
      create: true,
    },
    native: {
      bin: 'codex',
      target: 'codex',
      settings: (homes) => path.join(homes.agentsHome, '.codex', 'config.toml'),
    },
  },
  {
    id: 'opencode',
    detectDir: (homes) => opencodeRoot(homes.agentsHome),
    rules: {
      root: (homes) => opencodeRoot(homes.agentsHome),
      path: (homes) => path.join(opencodeRoot(homes.agentsHome), 'AGENTS.md'),
      projectPath: (root) => path.join(root, 'AGENTS.md'),
      render: rawBody,
      dedicated: false,
    },
    commands: {
      root: (homes) => opencodeRoot(homes.agentsHome),
      dir: (homes) => path.join(opencodeRoot(homes.agentsHome), 'commands'),
      projectDir: (root) => path.join(path.resolve(root), '.opencode', 'commands'),
      filename: (id) => `${encodeComponentId(id)}.md`,
      render: renderOpencodeCommand,
      importer: {
        extensions: ['.md', '.markdown'],
        read: (filePath) => importFrontmatterEntry(filePath, 'opencode'),
      },
    },
    agents: {
      root: (homes) => opencodeRoot(homes.agentsHome),
      dir: (homes) => path.join(opencodeRoot(homes.agentsHome), 'agents'),
      projectDir: (root) => path.join(path.resolve(root), '.opencode', 'agents'),
      filename: (id) => `${encodeComponentId(id)}.md`,
      render: renderOpencodeAgent,
      importer: {
        extensions: ['.md', '.markdown'],
        read: (filePath) => importFrontmatterEntry(filePath, 'opencode'),
      },
    },
    skills: {
      shared: true,
      root: (homes) => opencodeRoot(homes.agentsHome),
      dir: (homes) => path.join(opencodeRoot(homes.agentsHome), 'skills'),
      projectDir: (root) => path.join(root, '.opencode', 'skills'),
      reserved: [],
    },
    mcp: {
      ...JSON_MCP_ROW,
      root: (homes) => opencodeRoot(homes.agentsHome),
      path: (homes) => opencodeConfigPath(opencodeRoot(homes.agentsHome)),
      paths: (homes) => {
        const root = opencodeRoot(homes.agentsHome);
        return [path.join(root, 'opencode.jsonc'), path.join(root, 'opencode.json')];
      },
      projectPath: (root) => opencodeConfigPath(path.join(root, '.opencode')),
      rootKey: 'mcp',
      sanitize: false,
      dialect: opencodeServer,
      credentialKeys: [...MCP_CREDENTIAL_KEYS, 'environment'],
    },
  },
  {
    id: 'cursor',
    detectDir: (homes) => path.join(homes.agentsHome, '.cursor'),
    rules: {
      root: (homes) => path.join(homes.agentsHome, '.cursor'),
      path: (homes) => path.join(homes.agentsHome, '.cursor', 'rules', 'rules.mdc'),
      projectPath: (root) => path.join(root, 'AGENTS.md'),
      render: wrapMdcFrontmatter,
      dedicated: true,
      ownsName: true,
    },
    commands: {
      root: (homes) => path.join(homes.agentsHome, '.cursor'),
      dir: (homes) => path.join(homes.agentsHome, '.cursor', 'commands'),
      projectDir: (root) => path.join(path.resolve(root), '.cursor', 'commands'),
      filename: (id) => `${encodeComponentId(id)}.md`,
      render: renderCursorCommand,
      importer: {
        extensions: ['.md', '.markdown'],
        read: (filePath) => importPlainEntry(filePath, 'cursor'),
      },
    },
    agents: {
      root: (homes) => path.join(homes.agentsHome, '.cursor'),
      dir: (homes) => path.join(homes.agentsHome, '.cursor', 'agents'),
      projectDir: (root) => path.join(path.resolve(root), '.cursor', 'agents'),
      filename: (id) => `${encodeComponentId(id)}.md`,
      render: renderCursorAgent,
      importer: {
        extensions: ['.md', '.markdown'],
        read: (filePath) => importFrontmatterEntry(filePath, 'cursor'),
      },
    },
    skills: {
      shared: true,
      root: (homes) => path.join(homes.agentsHome, '.cursor'),
      dir: (homes) => path.join(homes.agentsHome, '.cursor', 'skills'),
      projectDir: (root) => path.join(root, '.cursor', 'skills'),
      reserved: [],
      importable: true,
    },
    mcp: {
      ...JSON_MCP_ROW,
      root: (homes) => path.join(homes.agentsHome, '.cursor'),
      path: (homes) => path.join(homes.agentsHome, '.cursor', 'mcp.json'),
      projectPath: (root) => path.join(root, '.cursor', 'mcp.json'),
      sanitize: true,
    },
  },
  {
    id: 'trae',
    detectDir: (homes) => vendorDataDir(homes.agentsHome, 'Trae'),
    rules: {
      root: (homes) => path.join(homes.agentsHome, '.trae'),
      path: (homes) => path.join(homes.agentsHome, '.trae', 'user_rules', 'rules.md'),
      projectPath: (root) => path.join(root, '.trae', 'rules', 'rules.md'),
      render: wrapMdcFrontmatter,
      dedicated: true,
      ownsName: true,
    },
    skills: {
      root: (homes) => path.join(homes.agentsHome, '.trae'),
      dir: (homes) => path.join(homes.agentsHome, '.trae', 'skills'),
      projectDir: (root) => path.join(root, '.trae', 'skills'),
      reserved: [],
    },
    mcp: {
      ...JSON_MCP_ROW,
      // The MCP host lives in the vendor data dir, not the ~/.trae dotdir
      // the rules row writes.
      root: (homes) => vendorDataDir(homes.agentsHome, 'Trae'),
      path: (homes) => path.join(vendorDataDir(homes.agentsHome, 'Trae'), 'User', 'mcp.json'),
      projectPath: (root) => path.join(root, '.trae', 'mcp.json'),
      sanitize: true,
      dialect: traeServer,
    },
  },
  {
    id: 'trae-cn',
    detectDir: (homes) => vendorDataDir(homes.agentsHome, 'Trae CN'),
    rules: {
      root: (homes) => path.join(homes.agentsHome, '.trae-cn'),
      path: (homes) => path.join(homes.agentsHome, '.trae-cn', 'user_rules', 'rules.md'),
      projectPath: (root) => path.join(root, '.trae', 'rules', 'rules.md'),
      render: wrapMdcFrontmatter,
      dedicated: true,
      ownsName: true,
    },
    skills: {
      root: (homes) => path.join(homes.agentsHome, '.trae-cn'),
      dir: (homes) => path.join(homes.agentsHome, '.trae-cn', 'skills'),
      projectDir: (root) => path.join(root, '.trae', 'skills'),
      reserved: [],
    },
    mcp: {
      ...JSON_MCP_ROW,
      root: (homes) => vendorDataDir(homes.agentsHome, 'Trae CN'),
      path: (homes) => path.join(vendorDataDir(homes.agentsHome, 'Trae CN'), 'User', 'mcp.json'),
      projectPath: (root) => path.join(root, '.trae', 'mcp.json'),
      sanitize: true,
      dialect: traeServer,
    },
  },
  {
    id: 'pi',
    detectDir: (homes) => path.join(homes.agentsHome, '.pi', 'agent'),
    rules: {
      root: (homes) => path.join(homes.agentsHome, '.pi', 'agent'),
      path: (homes) => path.join(homes.agentsHome, '.pi', 'agent', 'AGENTS.md'),
      projectPath: (root) => path.join(root, 'AGENTS.md'),
      render: rawBody,
      dedicated: false,
    },
    skills: {
      shared: true,
      root: (homes) => path.join(homes.agentsHome, '.pi', 'agent'),
      dir: (homes) => path.join(homes.agentsHome, '.pi', 'agent', 'skills'),
      projectDir: (root) => path.join(root, '.pi', 'skills'),
      reserved: [],
      importable: true,
    },
    commands: {
      root: (homes) => path.join(homes.agentsHome, '.pi', 'agent'),
      dir: (homes) => path.join(homes.agentsHome, '.pi', 'agent', 'prompts'),
      projectDir: (root) => path.join(root, '.pi', 'prompts'),
      filename: (id) => `${encodeComponentId(id)}.md`,
      render: renderPiCommand,
      importer: {
        extensions: ['.md', '.markdown'],
        read: (filePath) => importFrontmatterEntry(filePath, 'pi'),
      },
    },
    mcp: {
      ...JSON_MCP_ROW,
      root: (homes) => path.join(homes.agentsHome, '.pi', 'agent'),
      path: (homes) => path.join(homes.agentsHome, '.pi', 'agent', 'mcp.json'),
      projectPath: (root) => path.join(root, '.pi', 'mcp.json'),
      sanitize: true,
      dialect: piServer,
    },
  },
  {
    id: 'dsh',
    detectDir: (homes) => path.join(homes.agentsHome, '.dsh'),
    rules: {
      root: (homes) => path.join(homes.agentsHome, '.dsh'),
      path: (homes) => path.join(homes.agentsHome, '.dsh', 'AGENTS.md'),
      projectPath: (root) => path.join(root, 'AGENTS.md'),
      render: rawBody,
      dedicated: false,
    },
    skills: {
      shared: true,
      root: (homes) => path.join(homes.agentsHome, '.dsh'),
      dir: (homes) => path.join(homes.agentsHome, '.dsh', 'skills'),
      projectDir: (root) => path.join(root, '.dsh', 'skills'),
      reserved: [],
      importable: true,
    },
  },
  {
    // TRAE CLI 2.0: a codex fork sharing ~/.trae with the Trae IDE rows.
    // ~/.trae/skills stays owned by the trae row; this reader uses shared skills.
    id: 'traecli',
    detectDir: (homes) => path.join(homes.agentsHome, '.trae', 'cli'),
    skills: { shared: true },
    rules: {
      root: (homes) => path.join(homes.agentsHome, '.trae'),
      path: (homes) => path.join(homes.agentsHome, '.trae', 'AGENTS.md'),
      projectPath: (root) => path.join(root, 'AGENTS.md'),
      render: rawBody,
      dedicated: false,
    },
    commands: {
      root: (homes) => path.join(homes.agentsHome, '.trae'),
      dir: (homes) => path.join(homes.agentsHome, '.trae', 'commands'),
      filename: (id) => `${encodeComponentId(id)}.md`,
      render: renderTraecliCommand,
    },
    agents: {
      root: (homes) => path.join(homes.agentsHome, '.trae'),
      dir: (homes) => path.join(homes.agentsHome, '.trae', 'agents'),
      filename: (id) => `${encodeComponentId(id)}.md`,
      // traecli's own migration imports ~/.claude/agents verbatim, so the
      // agent document shape is Claude's; the extras namespace is its own.
      render: renderTraecliAgent,
    },
    mcp: {
      root: (homes) => path.join(homes.agentsHome, '.trae'),
      path: (homes) => path.join(homes.agentsHome, '.trae', 'traecli.toml'),
      format: 'toml',
      rootKey: 'mcp_servers',
      sanitize: true,
      dialect: tomlServer,
      credentialKeys: MCP_CREDENTIAL_KEYS,
      render: renderCodexTable,
      create: true,
    },
  },
  {
    // Devin CLI and Devin Desktop share one harness and these paths. Devin
    // imports Claude Code's rules, skills, MCP servers and hooks by default;
    // the settings row turns that import off so asb's Devin cells are the
    // only copy it loads.
    id: 'devin',
    detectDir: (homes) => devinRoot(homes.agentsHome),
    rules: {
      root: (homes) => devinRoot(homes.agentsHome),
      path: (homes) => path.join(devinRoot(homes.agentsHome), 'AGENTS.md'),
      projectPath: (root) => path.join(root, 'AGENTS.md'),
      render: rawBody,
      dedicated: false,
    },
    agents: {
      root: (homes) => devinRoot(homes.agentsHome),
      dir: (homes) => path.join(devinRoot(homes.agentsHome), 'agents'),
      projectDir: (root) => path.join(path.resolve(root), '.devin', 'agents'),
      filename: (id) => `${encodeComponentId(id)}.md`,
      render: renderDevinAgent,
      importer: {
        extensions: ['.md', '.markdown'],
        read: (filePath) => importFrontmatterEntry(filePath, 'devin'),
      },
    },
    skills: {
      shared: true,
      root: (homes) => devinRoot(homes.agentsHome),
      dir: (homes) => path.join(devinRoot(homes.agentsHome), 'skills'),
      projectDir: (root) => path.join(root, '.devin', 'skills'),
      reserved: [],
      importable: true,
    },
    hooks: {
      root: (homes) => devinRoot(homes.agentsHome),
      path: (homes) => path.join(devinRoot(homes.agentsHome), 'config.json'),
      bundleDir: (homes) => path.join(devinRoot(homes.agentsHome), 'hooks', 'managed'),
      // Devin gitignores `.local.` files itself, as Claude does settings.local.json.
      projectPath: (root) => path.join(root, '.devin', 'config.local.json'),
      projectBundleDir: (root) => path.join(root, '.devin', 'hooks', 'managed'),
      deleteWhenEmpty: false,
      filter: filterDevinHooks,
    },
    mcp: {
      ...JSON_MCP_ROW,
      root: (homes) => devinRoot(homes.agentsHome),
      path: (homes) => path.join(devinRoot(homes.agentsHome), 'mcp_config.json'),
      projectPath: (root) => path.join(root, '.devin', 'mcp_config.json'),
      // Devin loads names with colons and dots.
      sanitize: false,
      dialect: devinServer,
    },
    settings: {
      root: (homes) => devinRoot(homes.agentsHome),
      path: (homes) => path.join(devinRoot(homes.agentsHome), 'config.json'),
      values: [{ keyPath: ['read_config_from', 'claude'], value: false }],
      purpose: 'Devin also loads Claude Code rules, skills, MCP servers and hooks',
    },
  },
  {
    // Antigravity CLI. Project skills come from the shared .agents/skills;
    // project MCP servers and hooks each live in a plugin directory asb
    // dedicates to them under .agents/plugins.
    id: 'agy',
    detectDir: (homes) => path.join(homes.agentsHome, '.gemini', 'antigravity-cli'),
    rules: {
      root: (homes) => antigravityRoot(homes.agentsHome),
      path: (homes) => path.join(antigravityRoot(homes.agentsHome), 'AGENTS.md'),
      render: rawBody,
      dedicated: true,
    },
    skills: {
      projectShared: true,
      root: (homes) => antigravityRoot(homes.agentsHome),
      dir: (homes) => path.join(antigravityRoot(homes.agentsHome), 'skills'),
      reserved: [],
    },
    hooks: {
      root: (homes) => path.join(antigravityRoot(homes.agentsHome), 'plugins', 'asb-hooks'),
      path: (homes) =>
        path.join(antigravityRoot(homes.agentsHome), 'plugins', 'asb-hooks', 'hooks.json'),
      bundleDir: (homes) =>
        path.join(antigravityRoot(homes.agentsHome), 'plugins', 'asb-hooks', 'bundles'),
      projectPath: (root) => path.join(root, '.agents', 'plugins', 'asb-hooks', 'hooks.json'),
      projectBundleDir: (root) => path.join(root, '.agents', 'plugins', 'asb-hooks', 'bundles'),
      deleteWhenEmpty: true,
      dialect: 'antigravity',
    },
    mcp: {
      ...JSON_MCP_ROW,
      root: (homes) => antigravityRoot(homes.agentsHome),
      path: (homes) => path.join(antigravityRoot(homes.agentsHome), 'mcp_config.json'),
      projectPath: (root) => path.join(root, '.agents', 'plugins', 'asb', 'mcp_config.json'),
      // Antigravity derives tool names from the key and accepts no colons.
      sanitize: true,
      dialect: antigravityServer,
      projectActivation: 'plugin',
    },
  },
];

export function appRow(id: string): AppRow | undefined {
  return APP_ROWS.find((row) => row.id === id);
}

function customPath(value: string, homes: Homes): string {
  if (value === '~') return homes.agentsHome;
  if (value.startsWith('~/')) return path.join(homes.agentsHome, value.slice(2));
  return path.resolve(value);
}

function customEntryRow(
  id: string,
  spec: NonNullable<CustomTargetSpec['commands']>
): EntryTargetRow {
  const pattern = spec.filename_pattern ?? '{id}.md';
  const platform = spec.platform_key ?? id;
  return {
    root: (homes) => customPath(spec.target_dir, homes),
    dir: (homes) => customPath(spec.target_dir, homes),
    ...(spec.project_target_dir
      ? { projectDir: (root: string) => path.resolve(root, spec.project_target_dir as string) }
      : {}),
    filename: (componentId) => pattern.replace('{id}', encodeComponentId(componentId)),
    render: (component) =>
      renderCustomEntry(
        component,
        platform,
        spec.frontmatter as FrontmatterTransformSpec | undefined
      ),
  };
}

/**
 * A `[targets.agy.mcp]` table written before `agy` was builtin and naming
 * Antigravity's own hosts gets the builtin's key names and server fields, and
 * a project plugin path its plugin activation, so a configuration that still
 * carries it writes what Antigravity loads. The table's own `defaults` and
 * `env_transform` still apply on top. Null for any other target.
 * Compatibility only: remove once configurations no longer carry
 * `[targets.agy.mcp]`.
 */
function legacyAntigravityMcp(
  id: string,
  mcp: NonNullable<CustomTargetSpec['mcp']>,
  homes: Homes
): Pick<McpTargetRow, 'sanitize' | 'projectActivation'> | null {
  if (id !== 'agy') return null;
  const plugin =
    mcp.project_config_path !== undefined &&
    /^\.agents\/plugins\/(asb|asb-mcp)\/mcp_config\.json$/.test(
      path.posix.normalize(mcp.project_config_path.replaceAll('\\', '/'))
    );
  const global =
    customPath(mcp.config_path, homes) ===
    path.join(antigravityRoot(homes.agentsHome), 'mcp_config.json');
  if (!plugin && !global) return null;
  return { sanitize: true, ...(plugin ? { projectActivation: 'plugin' as const } : {}) };
}

function compileCustomRow(id: string, spec: CustomTargetSpec, homes: Homes): AppRow {
  const detect = spec.detect ?? (spec.mcp ? path.dirname(spec.mcp.config_path) : null);
  const row: AppRow = {
    id,
    detectDir: (homes) => (detect ? customPath(detect, homes) : homes.agentsHome),
  };
  if (spec.rules) {
    const rules = spec.rules;
    row.rules = {
      root: (homes) => path.dirname(customPath(rules.file_path, homes)),
      path: (homes) => customPath(rules.file_path, homes),
      ...(rules.project_file_path
        ? {
            projectPath: (root: string) => path.resolve(root, rules.project_file_path as string),
          }
        : {}),
      render: rules.format === 'mdc' ? wrapMdcFrontmatter : rawBody,
      dedicated: true,
    };
  }
  if (spec.commands) row.commands = customEntryRow(id, spec.commands);
  if (spec.agents) row.agents = customEntryRow(id, spec.agents);
  if (spec.skills) {
    const skills = spec.skills;
    const parent = skills.parent_dir ? customPath(skills.parent_dir, homes) : undefined;
    const sharedPath = parent === AGENTS_SKILLS_UNION.dir(homes);
    row.skills = {
      ...(parent && !sharedPath
        ? {
            root: () => parent,
            dir: () => parent,
            reserved: [],
            ...(skills.shared ? { shared: true as const } : {}),
          }
        : { shared: true as const }),
      projectShared: skills.project_shared ?? false,
      ...(skills.project_parent_dir
        ? {
            projectDir: (root: string) => path.resolve(root, skills.project_parent_dir as string),
          }
        : {}),
    };
  }
  if (spec.hooks) {
    const hooks = spec.hooks;
    const projectDir = hooks.project_plugin_dir;
    // The plugin directory is the containment root: asb writes nothing outside it.
    row.hooks = {
      root: (homes) => customPath(hooks.plugin_dir, homes),
      path: (homes) => path.join(customPath(hooks.plugin_dir, homes), 'hooks.json'),
      bundleDir: (homes) => path.join(customPath(hooks.plugin_dir, homes), 'bundles'),
      ...(projectDir
        ? {
            projectPath: (root: string) => path.resolve(root, projectDir, 'hooks.json'),
            projectBundleDir: (root: string) => path.resolve(root, projectDir, 'bundles'),
          }
        : {}),
      deleteWhenEmpty: true,
      dialect: hooks.dialect,
    };
  }
  if (spec.mcp) {
    const mcp = spec.mcp;
    const envTransform = mcp.env_transform
      ? { keyName: mcp.env_transform.key_name, valueName: mcp.env_transform.value_name }
      : undefined;
    const antigravity = legacyAntigravityMcp(id, mcp, homes);
    row.mcp = {
      root: (homes) => path.dirname(customPath(mcp.config_path, homes)),
      path: (homes) => customPath(mcp.config_path, homes),
      ...(mcp.project_config_path
        ? {
            projectPath: (root: string) => path.resolve(root, mcp.project_config_path as string),
          }
        : {}),
      format: mcp.format,
      rootKey: mcp.root_key ?? 'mcpServers',
      structure: mcp.structure ?? 'record',
      keyField: mcp.key_field ?? 'name',
      sanitize: false,
      dialect: (server) => {
        const native = antigravity ? antigravityServer(server) : server;
        return native === null
          ? null
          : transformMcpServer(native, {
              ...(envTransform ? { envTransform } : {}),
              ...(mcp.defaults ? { defaults: mcp.defaults } : {}),
            });
      },
      credentialKeys: MCP_CREDENTIAL_KEYS,
      ...(envTransform ? { envKeyName: envTransform.keyName ?? 'key' } : {}),
      create: true,
      ...antigravity,
    };
  }
  return row;
}

/**
 * Builtins that shipped after a custom target of the same id was the way to
 * reach the app. An explicit `[targets.<id>]` keeps replacing the builtin row
 * until its owner removes it.
 */
const OVERRIDABLE_BUILTINS: ReadonlySet<string> = new Set(['workbuddy', 'agy']);

/** Builtins plus strict config-defined rows, preserving pre-builtin targets. */
export function appRows(
  config: Pick<ResolvedConfig, 'targets' | 'apps' | 'homes' | 'project'>
): readonly AppRow[] {
  const builtin = new Set(APP_ROWS.map((row) => row.id));
  const custom: AppRow[] = [];
  for (const [id, spec] of Object.entries(config.targets)) {
    if (builtin.has(id) && !OVERRIDABLE_BUILTINS.has(id)) {
      throw new ConfigError(
        `Invalid configuration: target id "${id}" collides with builtin "${id}"; choose another id.`
      );
    }
    custom.push(compileCustomRow(id, spec, config.homes));
  }
  const rows = [...APP_ROWS.filter((row) => !config.targets[row.id]), ...custom];
  for (const [id, override] of Object.entries(config.apps.overrides)) {
    const destination = override.skills?.destination;
    if (destination === undefined) continue;
    const row = (config.project ? projectAppRows(rows, config.project) : rows).find(
      (candidate) => candidate.id === id
    );
    if (!row?.skills?.shared || (destination === 'own' && !ownSkills(row))) {
      throw new ConfigError(
        `Invalid configuration: ${id} skills do not support destination = "${destination}"`
      );
    }
  }
  return rows;
}

/**
 * Project scope is the same data table with unsupported cells removed and
 * explicit project columns fixed to one canonical root. No global path is a
 * fallback, and native managers are global-only.
 */
export function projectAppRows(table: readonly AppRow[], projectRoot: string): readonly AppRow[] {
  const root = path.resolve(projectRoot);
  return table.map((row) => {
    const project: AppRow = { id: row.id, detectDir: row.detectDir };
    if (row.rules?.projectPath) {
      const rules = row.rules;
      const shared = rules.projectPath?.(root) === path.join(root, 'AGENTS.md');
      project.rules = {
        ...rules,
        ...(shared ? { dedicated: false, ownsName: false, render: rawBody } : {}),
        root: () => root,
        path: () => rules.projectPath?.(root) as string,
      };
    }
    for (const type of ['commands', 'agents'] as const) {
      const entry = row[type];
      if (!entry?.projectDir) continue;
      project[type] = {
        ...entry,
        root: () => root,
        dir: () => entry.projectDir?.(root) as string,
        config: undefined,
      };
    }
    const skills = row.skills;
    const shared = skills?.projectShared ?? skills?.shared ?? false;
    const dir = skills?.projectDir?.(root);
    if (shared || dir === path.join(root, '.agents', 'skills')) project.skills = { shared: true };
    if (dir && dir !== path.join(root, '.agents', 'skills')) {
      project.skills = {
        ...(shared ? { shared: true } : {}),
        root: () => root,
        dir: () => dir,
        reserved: ownSkills(row)?.reserved ?? [],
      };
    }
    if (row.hooks?.projectPath && row.hooks.projectBundleDir) {
      const hooks = row.hooks;
      project.hooks = {
        ...hooks,
        root: () => root,
        path: () => hooks.projectPath?.(root) as string,
        bundleDir: () => hooks.projectBundleDir?.(root) as string,
      };
    }
    if (row.mcp?.projectPath) {
      const mcp = row.mcp;
      project.mcp = {
        ...mcp,
        root: () => root,
        path: () => mcp.projectPath?.(root) as string,
      };
    }
    return project;
  });
}
