import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { runExplain, runSync } from '../src/engine/cli.js';
import { loadConfig } from '../src/engine/config.js';
import { renderAntigravityHook } from '../src/engine/dialects.js';
import { scanLibrary } from '../src/engine/library.js';
import type { Report, ReportEntry } from '../src/engine/report.js';
import { HOOK_DIR, readJson, writeJson } from './helpers/hooks.js';
import {
  inCwd,
  installApps,
  runMain,
  type ScratchHomes,
  seedMarketplace,
  withScratchHomes,
  writeUserConfig,
} from './helpers/scratch.js';

/**
 * Antigravity hooks: the builtin `agy` row, or a custom `[targets.<id>.hooks]`
 * cell with `dialect = "antigravity"`, distributes each hook's native
 * `dialects.antigravity` variant as a named entry of a dedicated plugin's
 * `hooks.json`, with `plugin.json` beside it and bundles under `bundles/`.
 * Claude-style hooks are never translated for it.
 */

// biome-ignore lint/suspicious/noTemplateCurlyInString: the placeholder is literal
const PLUGIN_ROOT = '${CLAUDE_PLUGIN_ROOT}';
const SCRIPT = '#!/bin/sh\necho "{}"\n';

const TARGET = `[targets.agy]
detect = "~/.gemini/antigravity-cli"

[targets.agy.hooks]
dialect = "antigravity"
plugin_dir = "~/.gemini/config/plugins/asb-hooks"
project_plugin_dir = ".agents/plugins/asb-hooks"
`;

function pluginDir(homes: ScratchHomes): string {
  return path.join(homes.agentsHome, '.gemini', 'config', 'plugins', 'asb-hooks');
}

function config(apps: readonly string[], hooks: readonly string[], target = TARGET): string {
  const list = (ids: readonly string[]) => ids.map((id) => JSON.stringify(id)).join(', ');
  return `[applications]\nenabled = [${list(apps)}]\nassume_installed = [${list(apps)}]\n\n[hooks]\nenabled = [${list(hooks)}]\n\n${target}`;
}

function seedHookFile(homes: ScratchHomes, id: string, body: unknown): void {
  writeJson(path.join(homes.asbHome, 'hooks', `${id}.json`), body);
}

/** A bundle with an executable script both dialects run through the placeholder. */
function seedGuard(homes: ScratchHomes): void {
  const dir = path.join(homes.asbHome, 'hooks', 'guard');
  writeJson(path.join(dir, 'hook.json'), {
    hooks: {
      PreToolUse: [
        { matcher: 'Bash', hooks: [{ type: 'command', command: `${HOOK_DIR}/check.sh` }] },
      ],
    },
    dialects: {
      antigravity: {
        _asb_note: 'stripped',
        PreToolUse: [
          {
            matcher: 'run_command',
            _asb_group: true,
            hooks: [
              { type: 'command', command: `"${HOOK_DIR}/check.sh" --strict`, timeout: 5, x: 1 },
              { type: 'http', url: 'https://example.invalid' },
            ],
          },
        ],
        UserPromptSubmit: [{ type: 'command', command: 'echo unsupported-event' }],
      },
    },
  });
  fs.writeFileSync(path.join(dir, 'check.sh'), SCRIPT, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'lib.txt'), 'data\n', { mode: 0o644 });
}

function seedLibrary(homes: ScratchHomes): void {
  seedGuard(homes);
  seedHookFile(homes, 'reminder', {
    dialects: {
      antigravity: {
        enabled: false,
        PreInvocation: [{ command: 'echo remind' }],
      },
    },
  });
  seedHookFile(homes, 'claude-only', {
    hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo stop' }] }] },
  });
}

const GUARD_ENTRY = {
  PreToolUse: [
    {
      matcher: 'run_command',
      hooks: [{ type: 'command', command: '"./bundles/guard/check.sh" --strict', timeout: 5 }],
    },
  ],
};
const REMINDER_ENTRY = { enabled: false, PreInvocation: [{ command: 'echo remind' }] };

function agyRows(report: Report): ReportEntry[] {
  return report.entries.filter((entry) => entry.app === 'agy' && entry.type === 'hooks');
}

function mode(filePath: string): number {
  return fs.statSync(filePath).mode & 0o777;
}

test('the Antigravity render keeps only the events, handlers and fields Antigravity runs', () => {
  assert.deepEqual(
    renderAntigravityHook(
      {
        enabled: true,
        SessionStart: [{ command: `${HOOK_DIR}/start.sh`, _asb_id: 'x' }, { type: 'prompt' }],
        PostToolUse: [
          { matcher: '*', hooks: [{ type: 'http', url: 'u' }] },
          { hooks: [{ type: 'command', command: `${PLUGIN_ROOT}/hooks/post.sh` }] },
        ],
        Notification: [{ command: 'echo no' }],
      },
      './bundles/demo'
    ),
    {
      enabled: true,
      SessionStart: [{ command: './bundles/demo/start.sh' }],
      PostToolUse: [{ hooks: [{ type: 'command', command: './bundles/demo/post.sh' }] }],
    }
  );
  assert.equal(renderAntigravityHook({ Notification: [{ command: 'echo' }] }, undefined), null);
  assert.equal(renderAntigravityHook({ enabled: true }, undefined), null);
});

test('hooks target configuration is strict and keeps the MCP plugin directory separate', async () => {
  await withScratchHomes((homes) => {
    writeUserConfig(homes, config(['agy'], []));
    const loaded = loadConfig();
    assert.equal(loaded.targets.agy?.hooks?.plugin_dir, '~/.gemini/config/plugins/asb-hooks');

    const cases: [string, RegExp][] = [
      [
        '[targets.agy.hooks]\ndialect = "antigravity"\nplugin_dirr = "~/p"\n',
        /unknown key "targets\.agy\.hooks\.plugin_dirr" — did you mean "plugin_dir"\?/,
      ],
      [
        '[targets.agy.hooks]\ndialect = "claude"\nplugin_dir = "~/p"\n',
        /targets\.agy\.hooks\.dialect/,
      ],
      ['[targets.agy.hooks]\ndialect = "antigravity"\n', /targets\.agy\.hooks\.plugin_dir/],
      ['[targets.agy.hooks]\nplugin_dir = "~/p"\n', /targets\.agy\.hooks\.dialect/],
      [
        `[targets.agy.hooks]
dialect = "antigravity"
plugin_dir = "~/p"
project_plugin_dir = ".agents/plugins/asb/"
[targets.agy.mcp]
format = "json"
config_path = "~/.gemini/config/mcp_config.json"
project_config_path = ".agents/plugins/asb/mcp_config.json"
`,
        /targets\.agy\.hooks\.project_plugin_dir.*must differ from the MCP host directory/,
      ],
    ];
    for (const [body, pattern] of cases) {
      writeUserConfig(homes, body);
      assert.throws(loadConfig, pattern, body);
    }
  });
});

test('a hook file may define only an Antigravity variant, and a malformed one fails alone', async () => {
  await withScratchHomes((homes) => {
    seedHookFile(homes, 'native', { dialects: { antigravity: { Stop: [{ command: 'echo' }] } } });
    seedHookFile(homes, 'grouped-flat', {
      dialects: { antigravity: { Stop: [{ matcher: '*', hooks: [{ command: 'echo' }] }] } },
    });
    seedHookFile(homes, 'no-command', {
      dialects: { antigravity: { PreToolUse: [{ hooks: [{ type: 'command' }] }] } },
    });
    seedHookFile(homes, 'fraction', {
      dialects: { antigravity: { Stop: [{ command: 'echo', timeout: 1.5 }] } },
    });
    seedHookFile(homes, 'typo', { dialects: { antigravty: {} } });
    seedHookFile(homes, 'empty', { name: 'empty' });

    const inventory = scanLibrary({ types: ['hooks'] });
    const native = inventory.components.find((component) => component.id === 'native');
    assert.deepEqual(native?.hooks, {});
    assert.deepEqual(native?.antigravity, { Stop: [{ command: 'echo' }] });
    assert.deepEqual(inventory.failed.map((failure) => failure.id).sort(), [
      'empty',
      'fraction',
      'grouped-flat',
      'no-command',
      'typo',
    ]);
    const flat = inventory.failed.find((failure) => failure.id === 'grouped-flat');
    assert.match(flat?.error ?? '', /only PreToolUse and PostToolUse take matcher groups/);
  });
});

test('user sync writes the plugin, renders only native variants and skips Claude-only hooks', async () => {
  await withScratchHomes(async (homes) => {
    installApps(homes, 'claude-code');
    seedLibrary(homes);
    writeUserConfig(homes, config(['claude-code', 'agy'], ['guard', 'reminder', 'claude-only']));
    const dir = pluginDir(homes);

    const preview = await runSync({ dryRun: true });
    assert.equal(fs.existsSync(dir), false, 'a dry run writes nothing');
    assert.ok(
      agyRows(preview).some(
        (entry) => entry.path === path.join(dir, 'plugin.json') && entry.outcome === 'written'
      )
    );

    const report = await runSync();
    assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
    assert.deepEqual(readJson(path.join(dir, 'plugin.json')), { name: 'asb-hooks' });
    assert.deepEqual(readJson(path.join(dir, 'hooks.json')), {
      guard: GUARD_ENTRY,
      reminder: REMINDER_ENTRY,
    });
    assert.equal(fs.readFileSync(path.join(dir, 'bundles', 'guard', 'check.sh'), 'utf8'), SCRIPT);
    assert.equal(mode(path.join(dir, 'bundles', 'guard', 'check.sh')) & 0o111, 0o111);
    assert.equal(mode(path.join(dir, 'bundles', 'guard', 'lib.txt')) & 0o111, 0);
    assert.equal(fs.existsSync(path.join(dir, 'bundles', 'guard', 'hook.json')), true);

    const rows = agyRows(report);
    const skipped = rows.find((entry) => entry.id === 'claude-only');
    assert.equal(skipped?.outcome, 'skipped');
    assert.equal(skipped?.detail, 'unsupported');
    assert.match(skipped?.reason ?? '', /no dialects\.antigravity variant/);

    // The Antigravity-only hook never reaches Claude Code, and its bundle-less
    // Claude render keeps the cross-app hook pointing at Claude's own copy.
    const claudeRows = report.entries.filter(
      (entry) => entry.app === 'claude-code' && entry.type === 'hooks'
    );
    assert.equal(claudeRows.find((entry) => entry.id === 'reminder')?.detail, 'unsupported');
    const settings = readJson(path.join(homes.agentsHome, '.claude', 'settings.json')) as {
      hooks: Record<string, Array<{ hooks: Array<{ command: string }> }>>;
    };
    assert.deepEqual(Object.keys(settings.hooks).sort(), ['PreToolUse', 'Stop']);
    assert.equal(
      settings.hooks.PreToolUse[0]?.hooks[0]?.command,
      path.join(homes.agentsHome, '.claude', 'hooks', 'managed', 'guard', 'check.sh')
    );

    const again = await runSync({ types: ['hooks'] });
    assert.equal(again.exitCode, 0);
    assert.deepEqual(
      agyRows(again)
        .filter((entry) => entry.id !== 'claude-only')
        .map((entry) => entry.outcome)
        .filter((outcome) => outcome !== 'unchanged'),
      []
    );

    const status = await runMain(['status']);
    assert.equal(status.code, 0, status.err);
  });
});

test('the builtin agy row adopts the plugin a [targets.agy] table wrote', async () => {
  await withScratchHomes(async (homes) => {
    seedLibrary(homes);
    writeUserConfig(homes, config(['agy'], ['guard', 'reminder']));
    assert.equal((await runSync()).exitCode, 0);

    writeUserConfig(homes, config(['agy'], ['guard', 'reminder'], ''));
    const report = await runSync();
    assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
    assert.deepEqual(
      agyRows(report).filter((entry) => entry.outcome !== 'unchanged'),
      []
    );
    assert.deepEqual(readJson(path.join(pluginDir(homes), 'hooks.json')), {
      guard: GUARD_ENTRY,
      reminder: REMINDER_ENTRY,
    });

    writeUserConfig(homes, config(['agy'], [], ''));
    assert.equal((await runSync()).exitCode, 0);
    assert.equal(fs.existsSync(pluginDir(homes)), false);
  });
});

test('deselecting every hook retires the plugin directory it created', async () => {
  await withScratchHomes(async (homes) => {
    seedLibrary(homes);
    writeUserConfig(homes, config(['agy'], ['guard', 'reminder']));
    assert.equal((await runSync()).exitCode, 0);
    const dir = pluginDir(homes);

    writeUserConfig(homes, config(['agy'], ['reminder']));
    const partial = await runSync();
    assert.equal(partial.exitCode, 0, JSON.stringify(partial.entries, null, 2));
    assert.deepEqual(readJson(path.join(dir, 'hooks.json')), { reminder: REMINDER_ENTRY });
    assert.equal(fs.existsSync(path.join(dir, 'bundles')), false);
    assert.equal(fs.existsSync(path.join(dir, 'plugin.json')), true);

    writeUserConfig(homes, config(['agy'], []));
    const report = await runSync();
    assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
    assert.equal(fs.existsSync(dir), false, JSON.stringify(report.entries, null, 2));
    assert.equal(fs.existsSync(path.dirname(dir)), true, 'the plugins root stays');
  });
});

test('retirement keeps user entries and files, and the manifest they still need', async () => {
  await withScratchHomes(async (homes) => {
    seedLibrary(homes);
    writeUserConfig(homes, config(['agy'], ['guard']));
    assert.equal((await runSync()).exitCode, 0);
    const dir = pluginDir(homes);
    const hooksPath = path.join(dir, 'hooks.json');
    const mine = { Stop: [{ command: 'echo mine' }] };
    writeJson(hooksPath, { ...readJson(hooksPath), mine });
    fs.writeFileSync(path.join(dir, 'notes.md'), 'mine\n');

    writeUserConfig(homes, config(['agy'], []));
    const report = await runSync();
    assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
    assert.deepEqual(readJson(hooksPath), { mine });
    assert.equal(fs.readFileSync(path.join(dir, 'notes.md'), 'utf8'), 'mine\n');
    assert.equal(fs.existsSync(path.join(dir, 'bundles')), false);
    assert.deepEqual(readJson(path.join(dir, 'plugin.json')), { name: 'asb-hooks' });
    const kept = agyRows(report).find((entry) => entry.path === path.join(dir, 'plugin.json'));
    assert.equal(kept?.outcome, 'skipped');
    assert.match(kept?.reason ?? '', /hooks\.json, notes\.md/);
  });
});

test('disabling the app or removing the hooks cell retires the whole plugin', async () => {
  for (const after of ['app', 'cell'] as const) {
    await withScratchHomes(async (homes) => {
      seedLibrary(homes);
      writeUserConfig(homes, config(['agy', 'claude-code'], ['guard', 'reminder']));
      installApps(homes, 'claude-code');
      assert.equal((await runSync()).exitCode, 0);
      const dir = pluginDir(homes);
      assert.equal(fs.existsSync(path.join(dir, 'hooks.json')), true);

      writeUserConfig(
        homes,
        after === 'app'
          ? config(['claude-code'], ['guard', 'reminder'])
          : config(['agy', 'claude-code'], ['guard', 'reminder'], '[targets.agy]\ndetect = "~"\n')
      );
      const report = await runSync();
      assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
      assert.equal(fs.existsSync(dir), false, `${after}: ${JSON.stringify(report.entries)}`);
    });
  }
});

test('a plugin directory holding unrelated files is never activated', async () => {
  await withScratchHomes(async (homes) => {
    seedLibrary(homes);
    writeUserConfig(homes, config(['agy'], ['reminder']));
    const dir = pluginDir(homes);
    fs.mkdirSync(path.join(dir, 'skills'), { recursive: true });

    const report = await runSync();
    assert.equal(report.exitCode, 1);
    const conflict = agyRows(report).find((entry) => entry.outcome === 'conflict');
    assert.match(conflict?.reason ?? '', /Refusing to activate .* skills/);
    assert.deepEqual(fs.readdirSync(dir), ['skills']);
  });
});

test('an edited manifest is preserved, and so is a manifest the user wrote', async () => {
  await withScratchHomes(async (homes) => {
    seedLibrary(homes);
    writeUserConfig(homes, config(['agy'], ['reminder']));
    assert.equal((await runSync()).exitCode, 0);
    const manifest = path.join(pluginDir(homes), 'plugin.json');
    const edited = '{"name":"asb-hooks","author":"me"}\n';
    fs.writeFileSync(manifest, edited);

    const conflicted = await runSync();
    assert.equal(
      agyRows(conflicted).find((entry) => entry.path === manifest)?.reason,
      'Preserved a modified plugin manifest'
    );
    writeUserConfig(homes, config(['agy'], []));
    const retired = await runSync();
    assert.equal(fs.readFileSync(manifest, 'utf8'), edited);
    assert.equal(agyRows(retired).find((entry) => entry.path === manifest)?.outcome, 'left-behind');
  });

  await withScratchHomes(async (homes) => {
    seedLibrary(homes);
    const manifest = path.join(pluginDir(homes), 'plugin.json');
    writeJson(manifest, { name: 'mine' });
    writeUserConfig(homes, config(['agy'], ['reminder']));
    assert.equal((await runSync()).exitCode, 0);
    writeUserConfig(homes, config(['agy'], []));
    assert.equal((await runSync()).exitCode, 0);
    assert.deepEqual(readJson(manifest), { name: 'mine' });
    assert.equal(fs.existsSync(path.join(pluginDir(homes), 'hooks.json')), false);
  });
});

test('plugin hooks reach Antigravity through their own bundle path', async () => {
  await withScratchHomes(async (homes) => {
    seedMarketplace(homes, 'shop', 'shop', 'demo', {
      'hooks/guard.json': JSON.stringify({
        dialects: {
          antigravity: {
            Stop: [{ command: `node "${PLUGIN_ROOT}/hooks/helper.js"` }],
          },
        },
      }),
      'hooks/helper.js': 'console.log("{}");\n',
    });
    const source = path.join(homes.asbHome, 'plugins', 'shop');
    writeUserConfig(
      homes,
      `${config(['agy'], ['demo@shop:guard'])}
[plugins]
enabled = ["demo@shop"]

[plugins.sources]
shop = ${JSON.stringify(source)}
`
    );
    const report = await runSync();
    assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
    const dir = pluginDir(homes);
    assert.deepEqual(readJson(path.join(dir, 'hooks.json')), {
      'demo@shop:guard': { Stop: [{ command: 'node "./bundles/demo@shop:guard/helper.js"' }] },
    });
    assert.equal(fs.existsSync(path.join(dir, 'bundles', 'demo@shop:guard', 'helper.js')), true);
  });
});

test('project scope writes its own plugin under the project and retires it', async () => {
  await withScratchHomes(async (homes) => {
    seedLibrary(homes);
    writeUserConfig(homes, config(['agy'], []));
    const project = path.join(homes.root, 'project');
    fs.mkdirSync(project);
    fs.writeFileSync(path.join(project, '.asb.toml'), '[hooks]\nenabled = ["guard"]\n');
    const dir = path.join(project, '.agents', 'plugins', 'asb-hooks');

    const report = await inCwd(project, () => runSync({ project }));
    assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
    assert.deepEqual(readJson(path.join(dir, 'plugin.json')), { name: 'asb-hooks' });
    assert.deepEqual(readJson(path.join(dir, 'hooks.json')), { guard: GUARD_ENTRY });
    assert.equal(mode(path.join(dir, 'bundles', 'guard', 'check.sh')) & 0o111, 0o111);
    assert.equal(fs.existsSync(pluginDir(homes)), false, 'user scope selected nothing');
    assert.ok(
      agyRows(report).every((entry) => entry.scope === 'project'),
      JSON.stringify(report.entries)
    );

    fs.writeFileSync(path.join(project, '.asb.toml'), '[hooks]\nenabled = []\n');
    const retired = await inCwd(project, () => runSync({ project }));
    assert.equal(retired.exitCode, 0, JSON.stringify(retired.entries, null, 2));
    assert.equal(fs.existsSync(dir), false, JSON.stringify(retired.entries, null, 2));
  });
});

test('a project entry asb cannot prove is its own is preserved and never activated', async () => {
  await withScratchHomes(async (homes) => {
    seedLibrary(homes);
    writeUserConfig(homes, config(['agy'], []));
    const project = path.join(homes.root, 'project');
    const dir = path.join(project, '.agents', 'plugins', 'asb-hooks');
    const theirs = { Stop: [{ command: 'echo theirs' }] };
    writeJson(path.join(dir, 'hooks.json'), { guard: theirs, reminder: theirs });
    const select = (ids: string) =>
      fs.writeFileSync(
        path.join(project, '.asb.toml'),
        `[distribution.project]\ncollision = "warn-skip"\n\n[hooks]\nenabled = [${ids}]\n`
      );

    // Every selected entry is the repository's: nothing of asb's lands.
    select('"guard", "reminder"');
    const report = await runSync({ project });
    assert.deepEqual(
      agyRows(report)
        .filter((entry) => entry.id !== null)
        .map((entry) => [entry.id, entry.outcome]),
      [
        ['guard', 'conflict'],
        ['reminder', 'conflict'],
      ]
    );
    assert.deepEqual(readJson(path.join(dir, 'hooks.json')), { guard: theirs, reminder: theirs });
    assert.deepEqual(fs.readdirSync(dir), ['hooks.json'], 'no bundle and no plugin.json');

    // One entry would land, but the manifest would also load the other.
    fs.writeFileSync(
      path.join(project, '.asb.toml'),
      '[distribution.project]\ncollision = "warn-skip"\n\n[hooks]\nenabled = ["guard", "claude-only"]\n'
    );
    writeJson(path.join(dir, 'hooks.json'), { reminder: theirs });
    const mixed = await runSync({ project });
    assert.equal(mixed.exitCode, 1);
    assert.match(
      agyRows(mixed).find((entry) => entry.outcome === 'conflict')?.reason ?? '',
      /Refusing to activate .*hooks\.json entry "reminder"/
    );
    assert.deepEqual(fs.readdirSync(dir), ['hooks.json']);
    assert.deepEqual(readJson(path.join(dir, 'hooks.json')), { reminder: theirs });

    // Beside an active plugin, a conflicted bundle hook still copies nothing.
    fs.rmSync(dir, { recursive: true });
    select('"reminder"');
    assert.equal((await runSync({ project })).exitCode, 0);
    writeJson(path.join(dir, 'hooks.json'), { reminder: REMINDER_ENTRY, guard: theirs });
    select('"guard", "reminder"');
    const beside = await runSync({ project });
    assert.equal(agyRows(beside).find((entry) => entry.id === 'guard')?.outcome, 'conflict');
    assert.equal(fs.existsSync(path.join(dir, 'bundles')), false);
    assert.deepEqual(readJson(path.join(dir, 'hooks.json')), {
      reminder: REMINDER_ENTRY,
      guard: theirs,
    });
  });
});

test("a directory with a foreign hooks.json or bundle is not activated until it is asb's", async () => {
  for (const seed of ['entry', 'bundle'] as const) {
    await withScratchHomes(async (homes) => {
      seedLibrary(homes);
      const dir = pluginDir(homes);
      if (seed === 'entry') writeJson(path.join(dir, 'hooks.json'), { mine: { Stop: [] } });
      else fs.mkdirSync(path.join(dir, 'bundles', 'other'), { recursive: true });
      writeUserConfig(homes, config(['agy'], ['reminder']));

      const report = await runSync();
      assert.equal(report.exitCode, 1, seed);
      assert.match(
        agyRows(report).find((entry) => entry.outcome === 'conflict')?.reason ?? '',
        seed === 'entry' ? /hooks\.json entry "mine"/ : /bundles\/other/
      );
      assert.equal(fs.existsSync(path.join(dir, 'plugin.json')), false, seed);
      if (seed === 'entry')
        assert.deepEqual(readJson(path.join(dir, 'hooks.json')), { mine: { Stop: [] } });
      else assert.equal(fs.existsSync(path.join(dir, 'hooks.json')), false);
    });
  }

  // A manifest deleted from asb's own plugin comes back.
  await withScratchHomes(async (homes) => {
    seedLibrary(homes);
    writeUserConfig(homes, config(['agy'], ['guard', 'reminder']));
    assert.equal((await runSync()).exitCode, 0);
    fs.rmSync(path.join(pluginDir(homes), 'plugin.json'));
    const report = await runSync();
    assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
    assert.deepEqual(readJson(path.join(pluginDir(homes), 'plugin.json')), { name: 'asb-hooks' });
  });
});

test('an entry leaves hooks.json even while another selected hook is unsupported', async () => {
  await withScratchHomes(async (homes) => {
    seedLibrary(homes);
    writeUserConfig(homes, config(['agy'], ['guard', 'reminder', 'claude-only']));
    assert.equal((await runSync()).exitCode, 0);
    const dir = pluginDir(homes);

    // guard stays selected but drops its Antigravity variant.
    const guardFile = path.join(homes.asbHome, 'hooks', 'guard', 'hook.json');
    const { dialects: _dropped, ...claudeOnly } = readJson(guardFile);
    writeJson(guardFile, claudeOnly);
    const dropped = await runSync();
    assert.equal(dropped.exitCode, 0, JSON.stringify(dropped.entries, null, 2));
    assert.equal(agyRows(dropped).find((entry) => entry.id === 'guard')?.detail, 'unsupported');
    assert.deepEqual(readJson(path.join(dir, 'hooks.json')), { reminder: REMINDER_ENTRY });
    assert.equal(fs.existsSync(path.join(dir, 'bundles')), false);
  });

  await withScratchHomes(async (homes) => {
    seedLibrary(homes);
    writeUserConfig(homes, config(['agy'], ['guard', 'reminder', 'claude-only']));
    assert.equal((await runSync()).exitCode, 0);
    const dir = pluginDir(homes);

    // guard is deleted from the library and reminder edited by hand, both deselected.
    fs.rmSync(path.join(homes.asbHome, 'hooks', 'guard'), { recursive: true });
    const hooksPath = path.join(dir, 'hooks.json');
    writeJson(hooksPath, {
      ...readJson(hooksPath),
      reminder: { Stop: [{ command: 'echo edited' }] },
    });
    writeUserConfig(homes, config(['agy'], ['claude-only']));
    const report = await runSync();
    assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
    assert.equal(fs.existsSync(dir), false, JSON.stringify(report.entries, null, 2));
  });
});

test("with a manifest the user wrote, disabling the target still clears asb's files", async () => {
  for (const after of ['app', 'cell'] as const) {
    await withScratchHomes(async (homes) => {
      seedLibrary(homes);
      const dir = pluginDir(homes);
      writeJson(path.join(dir, 'plugin.json'), { name: 'mine' });
      writeUserConfig(homes, config(['agy', 'claude-code'], ['guard', 'reminder']));
      installApps(homes, 'claude-code');
      assert.equal((await runSync()).exitCode, 0);
      assert.equal(fs.existsSync(path.join(dir, 'bundles', 'guard')), true);

      writeUserConfig(
        homes,
        after === 'app'
          ? config(['claude-code'], ['guard', 'reminder'])
          : config(['agy', 'claude-code'], ['guard', 'reminder'], '[targets.agy]\ndetect = "~"\n')
      );
      const report = await runSync();
      assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
      assert.deepEqual(fs.readdirSync(dir), ['plugin.json'], after);
      assert.deepEqual(readJson(path.join(dir, 'plugin.json')), { name: 'mine' });
    });
  }
});

test('explain shows the named entry, its render and the manifest', async () => {
  await withScratchHomes(async (homes) => {
    seedLibrary(homes);
    writeUserConfig(homes, config(['agy'], ['guard']));
    const before = await runExplain('guard', { types: ['hooks'] });
    const hooksPath = path.join(pluginDir(homes), 'hooks.json');
    assert.equal(
      before.slices.find((slice) => slice.app === 'agy' && slice.path === hooksPath)?.provenance,
      null
    );

    assert.equal((await runSync()).exitCode, 0);
    const { slices } = await runExplain('guard', { types: ['hooks'] });
    const entry = slices.find(
      (slice) => slice.app === 'agy' && slice.path === hooksPath && slice.outcome === 'unchanged'
    );
    assert.equal(entry?.provenance, 'identity');
    assert.equal(entry?.currentHash, entry?.desiredHash);
    assert.deepEqual(JSON.parse(entry?.desired ?? 'null'), { guard: GUARD_ENTRY });
    const manifest = slices.find(
      (slice) => slice.path === path.join(pluginDir(homes), 'plugin.json')
    );
    assert.equal(manifest?.provenance, 'identity');
    assert.equal(manifest?.desired, '{"name":"asb-hooks"}\n');
    assert.ok(
      slices.some((slice) => slice.path === path.join(pluginDir(homes), 'bundles', 'guard'))
    );
  });
});
