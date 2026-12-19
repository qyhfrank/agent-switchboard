import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { parse as parseToml } from '@iarna/toml';
import { appRow, appRows, projectAppRows } from '../src/engine/apps.js';
import { runExplain, runSync } from '../src/engine/cli.js';
import { loadConfig } from '../src/engine/config.js';
import type { Report } from '../src/engine/report.js';
import {
  installApps,
  type ScratchHomes,
  seedMcpLibrary,
  seedSkill,
  withScratchHomes,
  writeUserConfig,
} from './helpers/scratch.js';

/**
 * Antigravity (`agy`) is a builtin: rules and skills under ~/.gemini/config,
 * MCP servers in its native shape under compact keys, and project MCP servers
 * in a dedicated plugin that an explicit run activates. A `[targets.agy]`
 * table written before the builtin keeps working and gets the same MCP
 * handling.
 */

const LEGACY_TARGET = `[targets.agy]
detect = "~/.gemini/antigravity-cli"

[targets.agy.rules]
file_path = "~/.gemini/config/AGENTS.md"

[targets.agy.skills]
parent_dir = "~/.gemini/config/skills"
project_shared = true

[targets.agy.mcp]
format = "json"
config_path = "~/.gemini/config/mcp_config.json"
project_config_path = ".agents/plugins/asb/mcp_config.json"
root_key = "mcpServers"

[targets.agy.hooks]
dialect = "antigravity"
plugin_dir = "~/.gemini/config/plugins/asb-hooks"
project_plugin_dir = ".agents/plugins/asb-hooks"
`;

const SERVERS = {
  'poki:poki-mcp': { command: 'poki', args: ['serve'], description: 'Poki tools' },
  'xcode:xcode': { command: 'xcode-mcp', env: { TOKEN: 'secret' } },
  'cloudflare@cloudflare:cloudflare': {
    type: 'http',
    url: 'https://mcp.example.invalid/mcp',
    headers: { Authorization: 'Bearer token' },
  },
  'alpha@shop:search': { command: 'search' },
  legacy: { type: 'sse', url: 'https://sse.example.invalid/sse' },
};

function installAgy(homes: ScratchHomes): void {
  fs.mkdirSync(path.join(homes.agentsHome, '.gemini', 'antigravity-cli'), { recursive: true });
}

function userConfig(apps: readonly string[], servers: readonly string[], extra = ''): string {
  const list = (ids: readonly string[]) => ids.map((id) => JSON.stringify(id)).join(', ');
  return `[applications]\nenabled = [${list(apps)}]\n\n[mcp]\nenabled = [${list(servers)}]\n\n${extra}`;
}

function projectServers(project: string, servers: readonly string[]): void {
  const list = servers.map((id) => JSON.stringify(id)).join(', ');
  fs.writeFileSync(path.join(project, '.asb.toml'), `[mcp]\nenabled = [${list}]\n`);
}

function globalHost(homes: ScratchHomes): string {
  return path.join(homes.agentsHome, '.gemini', 'config', 'mcp_config.json');
}

function pluginDir(project: string, name = 'asb'): string {
  return path.join(project, '.agents', 'plugins', name);
}

function readJson(filePath: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>;
}

function serverKeys(filePath: string): string[] {
  return Object.keys((readJson(filePath).mcpServers ?? {}) as Record<string, unknown>).sort();
}

function writes(report: Report): string[] {
  return report.entries
    .filter((entry) => entry.outcome !== 'unchanged' && entry.outcome !== 'skipped')
    .map((entry) => `${entry.app}:${entry.path}:${entry.outcome}`);
}

/** Every recorded key slice at `keyPath` in `host` now claims `next` instead. */
function rekeyOwnership(
  homes: ScratchHomes,
  host: string,
  keyPath: readonly string[],
  next: readonly string[]
): void {
  const dir = path.join(homes.stateHome, 'distribution');
  let found = 0;
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    const state = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      slices: { path: string; keyPath?: string[] }[];
    };
    for (const slice of state.slices) {
      if (slice.path === host && JSON.stringify(slice.keyPath) === JSON.stringify(keyPath)) {
        slice.keyPath = [...next];
        found++;
      }
    }
    fs.writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
  }
  assert.equal(found, 1, `one recorded slice at ${keyPath.join('.')} in ${host}`);
}

test('agy is a builtin with Antigravity rules, skills, hooks and MCP destinations', async () => {
  await withScratchHomes((homes) => {
    const home = path.join(homes.agentsHome, '.gemini', 'config');
    const row = appRow('agy');
    assert.equal(row?.detectDir(homes), path.join(homes.agentsHome, '.gemini', 'antigravity-cli'));
    assert.equal(row?.rules?.path(homes), path.join(home, 'AGENTS.md'));
    assert.equal(row?.rules?.projectPath, undefined);
    assert.ok(row?.skills && 'dir' in row.skills);
    assert.equal(row.skills.dir(homes), path.join(home, 'skills'));
    assert.equal(row.skills.shared, undefined, 'global skills are its own');
    assert.equal(row.skills.projectShared, true, 'project skills are the shared .agents/skills');
    assert.equal(row?.hooks?.dialect, 'antigravity');
    assert.equal(row?.hooks?.path(homes), path.join(home, 'plugins', 'asb-hooks', 'hooks.json'));
    assert.equal(row?.mcp?.path(homes), path.join(home, 'mcp_config.json'));
    assert.equal(row?.mcp?.sanitize, true);
    assert.equal(row?.mcp?.projectActivation, 'plugin');

    const project = path.join(homes.root, 'project');
    const scoped = projectAppRows([row], project)[0];
    assert.deepEqual(scoped?.skills, { shared: true });
    assert.equal(scoped?.mcp?.path(homes), path.join(pluginDir(project), 'mcp_config.json'));
    assert.equal(
      scoped?.hooks?.path(homes),
      path.join(project, '.agents', 'plugins', 'asb-hooks', 'hooks.json')
    );
  });
});

test('user sync writes native Antigravity servers under compact keys and skips SSE', async () => {
  await withScratchHomes(async (homes) => {
    installAgy(homes);
    seedMcpLibrary(homes, SERVERS);
    writeUserConfig(homes, userConfig(['agy'], Object.keys(SERVERS)));

    const report = await runSync({});
    assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
    assert.deepEqual(readJson(globalHost(homes)).mcpServers, {
      'poki-mcp': { command: 'poki', args: ['serve'] },
      xcode: { command: 'xcode-mcp', env: { TOKEN: 'secret' } },
      cloudflare: {
        url: 'https://mcp.example.invalid/mcp',
        headers: { Authorization: 'Bearer token' },
      },
      'alpha-shop-search': { command: 'search' },
    });
    const sse = report.entries.find((entry) => entry.app === 'agy' && entry.id === 'legacy');
    assert.equal(sse?.outcome, 'skipped');
    assert.equal(sse?.detail, 'unsupported');
    assert.equal(JSON.stringify(report.entries).includes('secret'), false);

    // explain finds a server by the key on disk as well as by its id.
    for (const target of ['poki-mcp', 'poki:poki-mcp']) {
      const { slices } = await runExplain(target, { types: ['mcp'] });
      assert.deepEqual(
        slices.map((slice) => [slice.app, slice.outcome]),
        [['agy', 'unchanged']],
        target
      );
    }

    assert.deepEqual(writes(await runSync({})), []);
  });
});

test('two selected ids that compact to one key fail the app instead of taking turns', async () => {
  await withScratchHomes(async (homes) => {
    installAgy(homes);
    installApps(homes, 'claude-code');
    seedMcpLibrary(homes, { poki: { command: 'top' }, 'poki:poki': { command: 'plugin' } });
    writeUserConfig(homes, userConfig(['agy', 'claude-code'], ['poki', 'poki:poki']));

    const report = await runSync({});
    const failed = report.entries.find((entry) => entry.app === 'agy' && entry.type === 'mcp');
    assert.equal(failed?.outcome, 'failed');
    assert.equal(failed?.detail, 'render-error');
    assert.match(failed?.reason ?? '', /"poki" and "poki:poki" both become "poki"/);
    assert.equal(fs.existsSync(globalHost(homes)), false);
    // Claude Code keeps the ids as written, so the same pair is fine there.
    const claude = readJson(path.join(homes.agentsHome, '.claude.json'));
    assert.deepEqual(Object.keys(claude.mcpServers as object).sort(), ['poki', 'poki:poki']);
  });
});

test('a fresh project activates its Antigravity plugin over compact server keys', async () => {
  await withScratchHomes(async (homes) => {
    installAgy(homes);
    const project = path.join(homes.root, 'project');
    fs.mkdirSync(project);
    seedMcpLibrary(homes, SERVERS);
    writeUserConfig(homes, userConfig(['agy'], []));
    projectServers(project, ['poki:poki-mcp', 'xcode:xcode']);

    const report = await runSync({ project });
    assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
    const dir = pluginDir(project);
    assert.deepEqual(serverKeys(path.join(dir, 'mcp_config.json')), ['poki-mcp', 'xcode']);
    assert.deepEqual(readJson(path.join(dir, 'plugin.json')), { name: 'asb' });
    assert.deepEqual(fs.readdirSync(dir).sort(), ['mcp_config.json', 'plugin.json']);

    assert.deepEqual(writes(await runSync({ project })), []);
  });
});

test('a renamed server key retires its old key and activates the plugin in one pass', async () => {
  await withScratchHomes(async (homes) => {
    installAgy(homes);
    installApps(homes, 'codex');
    const project = path.join(homes.root, 'project');
    fs.mkdirSync(project);
    seedMcpLibrary(homes, SERVERS);
    writeUserConfig(
      homes,
      userConfig(['agy', 'codex'], [], '[applications.codex.mcp]\nadd = ["poki:poki-mcp"]\n')
    );
    projectServers(project, ['poki:poki-mcp', 'xcode:xcode']);
    assert.equal((await runSync({ project })).exitCode, 0);

    // The keys an earlier version wrote: the id as authored for Antigravity,
    // the naive rewrite for Codex, and no plugin manifest yet.
    const host = path.join(pluginDir(project), 'mcp_config.json');
    const manifest = path.join(pluginDir(project), 'plugin.json');
    const doc = readJson(host) as { mcpServers: Record<string, unknown> };
    const { 'poki-mcp': poki, ...rest } = doc.mcpServers;
    fs.writeFileSync(
      host,
      `${JSON.stringify({ mcpServers: { 'poki:poki-mcp': poki, ...rest } })}\n`
    );
    rekeyOwnership(homes, host, ['mcpServers', 'poki-mcp'], ['mcpServers', 'poki:poki-mcp']);
    fs.unlinkSync(manifest);
    const codex = path.join(homes.agentsHome, '.codex', 'config.toml');
    fs.writeFileSync(
      codex,
      fs
        .readFileSync(codex, 'utf8')
        .replace('[mcp_servers.poki-mcp]', '[mcp_servers.poki-poki-mcp]')
    );
    rekeyOwnership(homes, codex, ['mcp_servers', 'poki-mcp'], ['mcp_servers', 'poki-poki-mcp']);

    const report = await runSync({ project });
    assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
    assert.deepEqual(serverKeys(host), ['poki-mcp', 'xcode']);
    assert.deepEqual(readJson(manifest), { name: 'asb' });
    const servers = (parseToml(fs.readFileSync(codex, 'utf8')) as { mcp_servers: object })
      .mcp_servers;
    assert.deepEqual(Object.keys(servers), ['poki-mcp']);

    assert.deepEqual(writes(await runSync({ project })), []);
  });
});

test('a plugin host still holding a server asb does not own is not activated', async () => {
  await withScratchHomes(async (homes) => {
    installAgy(homes);
    const project = path.join(homes.root, 'project');
    const host = path.join(pluginDir(project), 'mcp_config.json');
    fs.mkdirSync(path.dirname(host), { recursive: true });
    fs.writeFileSync(host, '{"mcpServers": {"poki:poki-mcp": {"command": "poki"}}}\n');
    seedMcpLibrary(homes, SERVERS);
    writeUserConfig(homes, userConfig(['agy'], []));
    projectServers(project, ['poki:poki-mcp']);

    const report = await runSync({ project });
    assert.equal(report.exitCode, 1);
    const refused = report.entries.find(
      (entry) => entry.path === path.join(pluginDir(project), 'plugin.json')
    );
    assert.equal(refused?.outcome, 'conflict');
    assert.match(refused?.reason ?? '', /unrelated files or servers/);
    assert.equal(fs.existsSync(path.join(pluginDir(project), 'plugin.json')), false);
    assert.deepEqual(serverKeys(host), ['poki-mcp', 'poki:poki-mcp']);
  });
});

test('an existing [targets.agy] keeps overriding the builtin with Antigravity MCP handling', async () => {
  await withScratchHomes(async (homes) => {
    const row = (extra: string) => {
      writeUserConfig(homes, userConfig(['agy'], [], extra));
      return appRows(loadConfig()).filter((candidate) => candidate.id === 'agy');
    };
    const legacy = row(LEGACY_TARGET);
    assert.equal(legacy.length, 1);
    assert.equal(legacy[0]?.mcp?.sanitize, true);
    assert.equal(legacy[0]?.mcp?.projectActivation, 'plugin');
    assert.deepEqual(legacy[0]?.mcp?.dialect({ type: 'stdio', command: 'x', description: 'd' }), {
      command: 'x',
    });
    assert.equal(legacy[0]?.mcp?.dialect({ type: 'sse', url: 'u' }), null);

    const mcp = (lines: string) =>
      row(`[targets.agy.mcp]\nformat = "json"\nroot_key = "mcpServers"\n${lines}`)[0]?.mcp;
    const oldPlugin = mcp(
      'config_path = "~/elsewhere/mcp.json"\nproject_config_path = ".agents/plugins/asb-mcp/mcp_config.json"\n'
    );
    assert.equal(oldPlugin?.sanitize, true);
    assert.equal(oldPlugin?.projectActivation, 'plugin');
    const globalOnly = mcp('config_path = "~/.gemini/config/mcp_config.json"\n');
    assert.equal(globalOnly?.sanitize, true);
    assert.equal(globalOnly?.projectActivation, undefined);
    // The table's own transforms compose with the Antigravity fields.
    const withDefaults = mcp(
      'config_path = "~/.gemini/config/mcp_config.json"\nproject_config_path = ".agents/plugins/asb/mcp_config.json"\ndefaults = { disabled = false }\n'
    );
    assert.equal(withDefaults?.sanitize, true);
    assert.equal(withDefaults?.projectActivation, 'plugin');
    assert.deepEqual(withDefaults?.dialect({ type: 'stdio', command: 'x', description: 'd' }), {
      command: 'x',
      disabled: false,
    });
    const withEnv = mcp(
      'config_path = "~/.gemini/config/mcp_config.json"\nenv_transform = { key_name = "name" }\n'
    );
    assert.equal(withEnv?.sanitize, true);
    assert.deepEqual(withEnv?.dialect({ type: 'stdio', command: 'x', env: { A: '1' } }), {
      command: 'x',
      env: [{ name: 'A', value: '1' }],
    });

    const elsewhere = mcp(
      'config_path = "~/elsewhere/mcp.json"\nproject_config_path = ".agents/mcp.json"\n'
    );
    assert.equal(elsewhere?.sanitize, false);
    assert.equal(elsewhere?.projectActivation, undefined);
    assert.equal(elsewhere?.dialect({ type: 'stdio', command: 'x' })?.type, 'stdio');
    writeUserConfig(
      homes,
      userConfig(
        ['agy'],
        [],
        '[targets.other.mcp]\nformat = "json"\nconfig_path = "~/.gemini/config/mcp_config.json"\n'
      )
    );
    const other = appRows(loadConfig()).find((candidate) => candidate.id === 'other')?.mcp;
    assert.equal(other?.sanitize, false, 'only the agy id is a pre-builtin Antigravity target');
  });
});

test('a [targets.agy] plugin with defaults keeps the manifest it already activated', async () => {
  await withScratchHomes(async (homes) => {
    installAgy(homes);
    const project = path.join(homes.root, 'project');
    fs.mkdirSync(project);
    seedMcpLibrary(homes, SERVERS);
    const target = LEGACY_TARGET.replace(
      'root_key = "mcpServers"\n',
      'root_key = "mcpServers"\ndefaults = { disabled = false }\n'
    );
    writeUserConfig(homes, userConfig(['agy'], [], target));
    projectServers(project, ['poki:poki-mcp']);

    const report = await runSync({ project });
    assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
    const manifest = path.join(pluginDir(project), 'plugin.json');
    assert.deepEqual(readJson(manifest), { name: 'asb' });
    assert.deepEqual(readJson(path.join(pluginDir(project), 'mcp_config.json')).mcpServers, {
      'poki-mcp': { command: 'poki', args: ['serve'], disabled: false },
    });
    assert.deepEqual(writes(await runSync({ project })), []);
    assert.ok(fs.existsSync(manifest));
  });
});

test('a project synced through [targets.agy] needs no write once the target is removed', async () => {
  await withScratchHomes(async (homes) => {
    installAgy(homes);
    const project = path.join(homes.root, 'project');
    fs.mkdirSync(project);
    seedMcpLibrary(homes, SERVERS);
    writeUserConfig(homes, userConfig(['agy'], ['xcode:xcode'], LEGACY_TARGET));
    projectServers(project, ['poki:poki-mcp']);
    const report = await runSync({ project });
    assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
    assert.deepEqual(serverKeys(globalHost(homes)), ['xcode']);
    assert.deepEqual(serverKeys(path.join(pluginDir(project), 'mcp_config.json')), ['poki-mcp']);
    assert.ok(fs.existsSync(path.join(pluginDir(project), 'plugin.json')));

    writeUserConfig(homes, userConfig(['agy'], ['xcode:xcode']));
    assert.deepEqual(writes(await runSync({ project })), []);
  });
});

test('a project moved from the asb-mcp plugin to asb retires the old plugin once asb is live', async () => {
  await withScratchHomes(async (homes) => {
    installAgy(homes);
    const project = path.join(homes.root, 'project');
    fs.mkdirSync(project);
    seedMcpLibrary(homes, SERVERS);
    writeUserConfig(
      homes,
      userConfig(
        ['agy'],
        [],
        LEGACY_TARGET.replace(
          '.agents/plugins/asb/mcp_config.json',
          '.agents/plugins/asb-mcp/mcp_config.json'
        )
      )
    );
    projectServers(project, ['poki:poki-mcp']);
    assert.equal((await runSync({ project })).exitCode, 0);
    const old = pluginDir(project, 'asb-mcp');
    assert.deepEqual(serverKeys(path.join(old, 'mcp_config.json')), ['poki-mcp']);
    assert.ok(fs.existsSync(path.join(old, 'plugin.json')));

    writeUserConfig(homes, userConfig(['agy'], []));
    const first = await runSync({ project });
    assert.equal(first.exitCode, 0, JSON.stringify(first.entries, null, 2));
    assert.deepEqual(serverKeys(path.join(pluginDir(project), 'mcp_config.json')), ['poki-mcp']);
    assert.ok(fs.existsSync(path.join(pluginDir(project), 'plugin.json')));

    const second = await runSync({ project });
    assert.equal(second.exitCode, 0, JSON.stringify(second.entries, null, 2));
    assert.deepEqual(serverKeys(path.join(old, 'mcp_config.json')), []);
    assert.equal(fs.existsSync(path.join(old, 'plugin.json')), false);
    assert.deepEqual(writes(await runSync({ project })), []);
  });
});

test('builtin agy skills match the [targets.agy.skills] layout at both scopes', async () => {
  await withScratchHomes(async (homes) => {
    installAgy(homes);
    installApps(homes, 'codex');
    const project = path.join(homes.root, 'project');
    fs.mkdirSync(project);
    for (const id of ['global', 'local']) seedSkill(homes, id);
    writeUserConfig(
      homes,
      '[applications]\nenabled = ["codex", "agy"]\n[skills]\nenabled = ["global"]\n'
    );
    fs.writeFileSync(path.join(project, '.asb.toml'), '[skills]\nenabled = ["local"]\n');

    const report = await runSync({ project });
    assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
    for (const file of [
      path.join(homes.agentsHome, '.agents/skills/global/SKILL.md'),
      path.join(homes.agentsHome, '.gemini/config/skills/global/SKILL.md'),
      path.join(project, '.agents/skills/local/SKILL.md'),
    ])
      assert.ok(fs.existsSync(file), file);
    assert.equal(fs.existsSync(path.join(project, '.gemini')), false);

    writeUserConfig(
      homes,
      `[applications]\nenabled = ["codex", "agy"]\n[skills]\nenabled = ["global"]\n[targets.agy.skills]\nparent_dir = "~/.gemini/config/skills"\nproject_shared = true\n`
    );
    assert.deepEqual(writes(await runSync({ project })), []);
  });
});

test('an activation is refused when another app sharing the host rewrote its server', async () => {
  await withScratchHomes(async (homes) => {
    installAgy(homes);
    installApps(homes, 'claude-code');
    const project = path.join(homes.root, 'project');
    fs.mkdirSync(project);
    seedMcpLibrary(homes, { poki: { command: 'a' }, 'poki:poki': { command: 'b' } });
    // A pre-builtin agy target whose project host is Claude Code's .mcp.json.
    const shared = [
      '[distribution.project]',
      'collision = "takeover"',
      '[targets.agy]',
      'detect = "~/.gemini/antigravity-cli"',
      '[targets.agy.mcp]',
      'format = "json"',
      'config_path = "~/.gemini/config/mcp_config.json"',
      'project_config_path = ".mcp.json"',
      '',
    ].join('\n');
    writeUserConfig(homes, userConfig(['claude-code', 'agy'], [], shared));
    const projectFile = path.join(project, '.asb.toml');
    fs.writeFileSync(projectFile, '[applications.claude-code.mcp]\nadd = ["poki"]\n');
    assert.equal((await runSync({ project })).exitCode, 0);
    fs.appendFileSync(projectFile, '[applications.agy.mcp]\nadd = ["poki:poki"]\n');

    const report = await runSync({ project, approveMcp: true });
    const host = readJson(path.join(project, '.mcp.json')) as {
      mcpServers: Record<string, unknown>;
    };
    assert.deepEqual(host.mcpServers.poki, { command: 'b' });
    const settings = path.join(project, '.claude', 'settings.local.json');
    const approvals = fs.existsSync(settings)
      ? (readJson(settings).enabledMcpjsonServers ?? [])
      : [];
    assert.deepEqual(approvals, [], 'Claude never approves the server agy wrote');
    const refused = report.entries.find((entry) => entry.path === settings);
    assert.equal(refused?.outcome, 'conflict', JSON.stringify(report.entries, null, 2));
    assert.match(refused?.reason ?? '', /poki in .* would not hold this app's server/);
  });
});

test('explain follows sync for compact keys, recorded ownership and collisions', async () => {
  await withScratchHomes(async (homes) => {
    installAgy(homes);
    const project = path.join(homes.root, 'project');
    fs.mkdirSync(project);
    // Identical definitions: the unselected top-level id sits at the key the
    // selected plugin server occupies, and is not a retirement.
    seedMcpLibrary(homes, { poki: { command: 'poki' }, 'poki:poki': { command: 'poki' } });
    writeUserConfig(
      homes,
      userConfig(['agy'], [], '[distribution.project]\ncollision = "warn-skip"\n')
    );
    projectServers(project, ['poki:poki']);
    assert.equal((await runSync({ project })).exitCode, 0);
    const outcomes = async (target: string) =>
      (await runExplain(target, { project, types: ['mcp'] })).slices.map((slice) => [
        slice.app,
        slice.outcome,
      ]);
    assert.deepEqual(await outcomes('poki'), [['agy', 'unchanged']]);

    // An owned key whose library definition changed is rewritten, not a conflict.
    seedMcpLibrary(homes, { poki: { command: 'poki' }, 'poki:poki': { command: 'poki2' } });
    const preview = await runSync({ project, dryRun: true });
    assert.ok(
      preview.entries.some((entry) => entry.app === 'agy' && entry.outcome === 'written'),
      JSON.stringify(preview.entries, null, 2)
    );
    assert.deepEqual(await outcomes('poki'), [['agy', 'written']]);

    // Two selected ids on one key fail the host in sync and in explain alike.
    projectServers(project, ['poki', 'poki:poki']);
    const failing = await runSync({ project, dryRun: true });
    assert.ok(failing.entries.some((entry) => entry.app === 'agy' && entry.outcome === 'failed'));
    for (const target of ['poki', 'poki:poki', 'agy']) {
      const { slices } = await runExplain(target, { project, types: ['mcp'] });
      const failed = slices.find((slice) => slice.app === 'agy' && slice.scope === 'project');
      assert.equal(failed?.outcome, 'failed', target);
      assert.equal(failed?.detail, 'render-error', target);
      assert.match(failed?.reason ?? '', /both become "poki"/, target);
    }
  });
});

test('explain masks credentials carried in server URLs and arguments', async () => {
  await withScratchHomes(async (homes) => {
    installAgy(homes);
    seedMcpLibrary(homes, {
      remote: { type: 'http', url: 'https://user:hunter2@mcp.example.invalid/mcp?api_key=SECRET1' },
      legacy: { serverUrl: 'https://TOKEN2@mcp.example.invalid/mcp#key=SECRET3' },
      bridge: {
        command: 'npx',
        args: ['mcp-remote', 'https://mcp.example.invalid/sse?token=SECRET4'],
      },
      plain: { type: 'http', url: 'https://example.com/mcp' },
    });
    writeUserConfig(homes, userConfig(['agy'], ['remote', 'legacy', 'bridge', 'plain']));
    assert.equal((await runSync({})).exitCode, 0);

    const { slices } = await runExplain('agy', { types: ['mcp'] });
    const text = JSON.stringify(slices);
    for (const secret of ['hunter2', 'SECRET1', 'TOKEN2', 'SECRET3', 'SECRET4'])
      assert.equal(text.includes(secret), false, secret);
    const desired = (id: string) =>
      JSON.parse(slices.find((slice) => slice.components[0]?.id === id)?.desired ?? 'null');
    assert.deepEqual(desired('remote'), { url: 'https://user:***@mcp.example.invalid/mcp' });
    assert.deepEqual(desired('legacy'), { serverUrl: 'https://***@mcp.example.invalid/mcp' });
    assert.deepEqual(desired('plain'), { url: 'https://example.com/mcp' });
    // The host itself keeps the real values.
    assert.ok(fs.readFileSync(globalHost(homes), 'utf8').includes('SECRET1'));
  });
});
