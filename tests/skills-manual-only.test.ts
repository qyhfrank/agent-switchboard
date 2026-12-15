import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { runExplain, runImport, runRemoveSource, runSync } from '../src/engine/cli.js';
import {
  effectiveManualOnly,
  loadConfig,
  selectionDelta,
  withPluginExpansion,
} from '../src/engine/config.js';
import {
  buildPluginExpansion,
  manualOnlySkillMarkdown,
  scanLibrary,
  withManualOnlySkills,
} from '../src/engine/library.js';
import type { Report } from '../src/engine/report.js';
import { readSourceCatalog } from '../src/engine/sources.js';
import {
  entryFor,
  installApps,
  runMain,
  type ScratchHomes,
  seedMarketplace,
  seedSkill,
  seedSource,
  seedTree,
  skillDoc,
  skillsParentDir,
  withScratchHomes,
  writeUserConfig,
} from './helpers/scratch.js';

/**
 * `[skills].manual_only`: a selected skill renders manual-only for the scope
 * that lists it. Its distributed SKILL.md gains `disable-model-invocation:
 * true`, the bundle gains the Codex policy, and the source is never written.
 */

const POLICY = 'policy:\n  allow_implicit_invocation: false\n';

function render(source: string | Buffer): string {
  const rendered = manualOnlySkillMarkdown(Buffer.from(source));
  assert.ok(rendered, 'the source has frontmatter');
  return rendered.toString('utf-8');
}

function config(skills: readonly string[], manualOnly?: readonly string[], extra = ''): string {
  const list = (ids: readonly string[]) => ids.map((id) => JSON.stringify(id)).join(', ');
  return [
    '[applications]',
    'enabled = ["claude-code", "codex"]',
    '',
    '[skills]',
    `enabled = [${list(skills)}]`,
    ...(manualOnly ? [`manual_only = [${list(manualOnly)}]`] : []),
    '',
    extra,
  ].join('\n');
}

function targets(homes: ScratchHomes, id: string): string[] {
  return [
    path.join(skillsParentDir(homes, 'claude-code'), id),
    path.join(skillsParentDir(homes, 'agents'), id),
  ];
}

function skillRows(report: Report, id: string) {
  return report.entries.filter((entry) => entry.type === 'skills' && entry.id === id);
}

function assertOutcomes(report: Report, id: string, outcome: string): void {
  const rows = skillRows(report, id);
  assert.equal(rows.length, 2, JSON.stringify(report.entries, null, 2));
  for (const row of rows) assert.equal(row.outcome, outcome, JSON.stringify(row));
  assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
}

function skillFile(dir: string): string {
  return fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf-8');
}

// ---------------------------------------------------------------------------
// SKILL.md rendering
// ---------------------------------------------------------------------------

test('an absent entry goes last in the frontmatter and the body keeps every byte', () => {
  const source =
    '---\nname: research\n# kept comment\ndescription: |\n  Line one.\n  Line two.\n---\n\n' +
    'Body with --- and\ndisable-model-invocation: false\n';
  assert.equal(
    render(source),
    '---\nname: research\n# kept comment\ndescription: |\n  Line one.\n  Line two.\n' +
      'disable-model-invocation: true\n---\n\n' +
      'Body with --- and\ndisable-model-invocation: false\n'
  );
});

test('an existing entry is rewritten in place, quoted or not', () => {
  for (const [entry, expected] of [
    ['disable-model-invocation: false', 'disable-model-invocation: true'],
    ['disable-model-invocation:   "no"  # later', 'disable-model-invocation: true'],
    ['"disable-model-invocation": false', 'disable-model-invocation: true'],
    ['disable-model-invocation:\n  false', 'disable-model-invocation: true'],
  ] as const) {
    assert.equal(
      render(`---\nname: a\n${entry}\ndescription: d\n---\nBody.\n`),
      `---\nname: a\n${expected}\ndescription: d\n---\nBody.\n`,
      entry
    );
  }
});

test('a nested key of the same name is not the top-level entry', () => {
  assert.equal(
    render('---\nname: a\nmetadata:\n  disable-model-invocation: false\ndescription: d\n---\n'),
    '---\nname: a\nmetadata:\n  disable-model-invocation: false\ndescription: d\n' +
      'disable-model-invocation: true\n---\n'
  );
});

test('CRLF line endings, a BOM and non-UTF-8 body bytes survive the edit', () => {
  const crlf = '---\r\nname: a\r\ndescription: d\r\n---\r\n\r\nBody.\r\n';
  assert.equal(
    render(crlf),
    '---\r\nname: a\r\ndescription: d\r\ndisable-model-invocation: true\r\n---\r\n\r\nBody.\r\n'
  );
  assert.equal(
    render('---\r\nname: a\r\ndisable-model-invocation: false\r\n---\r\nBody.\r\n'),
    '---\r\nname: a\r\ndisable-model-invocation: true\r\n---\r\nBody.\r\n'
  );

  const bom = Buffer.from([0xef, 0xbb, 0xbf]);
  const latin = Buffer.from([0xe9, 0xff, 0x0a]);
  const source = Buffer.concat([bom, Buffer.from('---\nname: a\ndescription: d\n---\n'), latin]);
  assert.deepEqual(
    manualOnlySkillMarkdown(source),
    Buffer.concat([
      bom,
      Buffer.from('---\nname: a\ndescription: d\ndisable-model-invocation: true\n---\n'),
      latin,
    ])
  );
});

test('UTF-8 text in the frontmatter and body keeps every byte', () => {
  const source = '---\nname: 研究\ndescription: café ☕ 🚀\n---\n\n正文 ünïcödé\n';
  assert.equal(
    render(source),
    '---\nname: 研究\ndescription: café ☕ 🚀\ndisable-model-invocation: true\n---\n\n正文 ünïcödé\n'
  );
  assert.equal(
    render('---\nname: 研究\ndisable-model-invocation: "否"\ndescription: é\n---\n'),
    '---\nname: 研究\ndisable-model-invocation: true\ndescription: é\n---\n'
  );
});

test('a replaced value takes its blank lines and inner comments, not the ones after it', () => {
  for (const [entry, expected] of [
    // A multiline value with a blank line inside it is replaced whole.
    ['disable-model-invocation: >\n  no\n\n  really', 'disable-model-invocation: true'],
    ['disable-model-invocation:\n  # why\n  false', 'disable-model-invocation: true'],
    // A comment or blank line after the value is not part of it.
    [
      'disable-model-invocation: false\n  # indented note\n\n# top note',
      'disable-model-invocation: true\n  # indented note\n\n# top note',
    ],
    [
      'disable-model-invocation:\n  false\n\n  # trailing',
      'disable-model-invocation: true\n\n  # trailing',
    ],
  ] as const) {
    assert.equal(
      render(`---\nname: a\n${entry}\ndescription: d\n---\nBody.\n`),
      `---\nname: a\n${expected}\ndescription: d\n---\nBody.\n`,
      entry
    );
  }
  assert.equal(
    render('---\nname: a\ndescription: |\n  One.\n\n  Two.\n---\n'),
    '---\nname: a\ndescription: |\n  One.\n\n  Two.\ndisable-model-invocation: true\n---\n'
  );
});

test('SKILL.md without frontmatter has no manual-only render', () => {
  assert.equal(manualOnlySkillMarkdown(Buffer.from('# Just a body\n')), null);
});

// ---------------------------------------------------------------------------
// Inventory transformation
// ---------------------------------------------------------------------------

test('a listed skill gains the entry and the Codex policy while its source stays as it is', async () => {
  await withScratchHomes(async (homes) => {
    const dir = seedSkill(homes, 'research', { files: { 'assets/a.txt': 'a\n' } });
    seedSkill(homes, 'other');
    const before = skillFile(dir);
    const inventory = scanLibrary({ types: ['skills'] });

    const rendered = withManualOnlySkills(inventory, new Set(['research']));

    const research = rendered.components.find((component) => component.id === 'research');
    assert.deepEqual(
      research?.files?.map((file) => file.rel),
      ['agents/openai.yaml', 'assets/a.txt', 'SKILL.md']
    );
    assert.equal(
      research?.files?.find((file) => file.rel === 'SKILL.md')?.bytes.toString(),
      render(before)
    );
    assert.equal(
      research?.files?.find((file) => file.rel === 'agents/openai.yaml')?.bytes.toString(),
      POLICY
    );
    assert.equal(research?.metadata['disable-model-invocation'], true);
    assert.equal(
      rendered.components.find((component) => component.id === 'other'),
      inventory.components.find((component) => component.id === 'other'),
      'an unlisted skill is the scanned component itself'
    );
    assert.equal(skillFile(dir), before);
    assert.equal(fs.existsSync(path.join(dir, 'agents')), false);
    assert.equal(
      inventory.components.find((component) => component.id === 'research')?.files?.length,
      2,
      'the scanned inventory is not mutated'
    );
  });
});

test('a skill already manual-only, or shipping its own Codex policy, keeps those bytes', async () => {
  await withScratchHomes(async (homes) => {
    const custom = 'interface:\n  display_name: Own\n';
    seedTree(path.join(homes.asbHome, 'skills'), {
      'already/SKILL.md':
        '---\nname: already\ndescription: d\ndisable-model-invocation: true\n---\nBody.\n',
      'own/SKILL.md': skillDoc('own'),
      'own/agents/openai.yaml': custom,
    });
    const inventory = scanLibrary({ types: ['skills'] });

    const rendered = withManualOnlySkills(inventory, new Set(['already', 'own']));

    assert.equal(
      rendered.components.find((component) => component.id === 'already'),
      inventory.components.find((component) => component.id === 'already')
    );
    const own = rendered.components.find((component) => component.id === 'own');
    assert.equal(
      own?.files?.find((file) => file.rel === 'agents/openai.yaml')?.bytes.toString(),
      custom
    );
    assert.match(
      own?.files?.find((file) => file.rel === 'SKILL.md')?.bytes.toString() ?? '',
      /disable-model-invocation: true\n---/
    );
  });
});

test('a frontmatter the line edit cannot prove fails that skill instead of guessing', async () => {
  await withScratchHomes(async (homes) => {
    seedTree(path.join(homes.asbHome, 'skills'), {
      'flow/SKILL.md': '---\n{name: flow, description: d}\n---\nBody.\n',
    });
    const inventory = scanLibrary({ types: ['skills'] });
    assert.equal(inventory.failed.length, 0, 'the library itself reads the skill');

    const rendered = withManualOnlySkills(inventory, new Set(['flow']));

    assert.equal(rendered.components.length, 0);
    assert.equal(rendered.failed[0]?.id, 'flow');
    assert.equal(rendered.failed[0]?.detail, 'manual-only');
    assert.match(rendered.failed[0]?.error ?? '', /Cannot render skill "flow" manual-only/);
  });
});

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

test('manual_only resolves per scope: the selection file at user scope, .asb.toml alone in a project', async () => {
  await withScratchHomes(async (homes) => {
    const project = path.join(homes.root, 'project');
    fs.mkdirSync(project);
    writeUserConfig(homes, config(['a'], ['a', 'b']));
    fs.writeFileSync(path.join(homes.asbHome, 'bare.toml'), config(['a']));
    fs.writeFileSync(path.join(homes.asbHome, 'manual.toml'), config(['a'], ['c']));

    assert.deepEqual(loadConfig().skills.manualOnly, ['a', 'b']);
    assert.deepEqual(loadConfig({ profile: 'bare' }).skills.manualOnly, []);
    assert.deepEqual(loadConfig({ profile: 'manual' }).skills.manualOnly, ['c']);

    fs.writeFileSync(path.join(project, '.asb.toml'), '[skills]\nenabled = ["b"]\n');
    assert.deepEqual(
      loadConfig({ project }).skills.manualOnly,
      [],
      'a user-scope list never reaches the project'
    );
    fs.writeFileSync(path.join(project, '.asb.toml'), '[skills]\nmanual_only = ["d"]\n');
    const overlay = loadConfig({ project });
    assert.deepEqual(overlay.skills.manualOnly, ['d']);
    assert.deepEqual(overlay.selection.skills, ['a'], 'manual_only selects nothing');
  });
});

test('manual_only rejects misspellings and misplacement with the nearest key', async () => {
  await withScratchHomes(async (homes) => {
    writeUserConfig(homes, '[skills]\nmanual_onyl = ["a"]\n');
    assert.throws(() => loadConfig(), /unknown key "skills\.manual_onyl".*"manual_only"/);

    writeUserConfig(homes, '[commands]\nmanual_only = ["a"]\n');
    assert.throws(() => loadConfig(), /unknown key "commands\.manual_only"/);

    writeUserConfig(homes, '[applications.codex.skills]\nmanual_only = ["a"]\n');
    assert.throws(() => loadConfig(), /unknown key "applications\.codex\.skills\.manual_only"/);

    writeUserConfig(homes, '[skills]\nmanual_only = "a"\n');
    assert.throws(() => loadConfig(), /at "skills\.manual_only"/);
  });
});

test('a short plugin ref in manual_only resolves to the canonical skill id', async () => {
  await withScratchHomes(async (homes) => {
    seedMarketplace(homes, 'shop', 'shop', 'pack', {
      'skills/deploy/SKILL.md': skillDoc('deploy'),
    });
    writeUserConfig(homes, config(['pack:deploy'], ['pack:deploy']));
    const base = loadConfig();
    const catalog = readSourceCatalog(base);
    const inventory = scanLibrary({ plugins: catalog.plugins });
    const resolved = withPluginExpansion(base, buildPluginExpansion(catalog.plugins, inventory));

    assert.deepEqual([...effectiveManualOnly(resolved)], ['pack@shop:deploy']);
  });
});

// ---------------------------------------------------------------------------
// Sync lifecycle
// ---------------------------------------------------------------------------

test('sync distributes a manual-only render, then reports it unchanged', async () => {
  await withScratchHomes(async (homes) => {
    installApps(homes, 'claude-code', 'codex');
    const source = seedSkill(homes, 'research');
    const before = skillFile(source);
    writeUserConfig(homes, config(['research'], ['research']));

    const preview = await runSync({ dryRun: true });
    assertOutcomes(preview, 'research', 'written');
    for (const target of targets(homes, 'research')) assert.equal(fs.existsSync(target), false);

    assertOutcomes(await runSync(), 'research', 'written');
    for (const target of targets(homes, 'research')) {
      assert.equal(skillFile(target), render(before), target);
      assert.equal(fs.readFileSync(path.join(target, 'agents', 'openai.yaml'), 'utf-8'), POLICY);
    }
    assert.equal(skillFile(source), before, 'the library source is never written');
    assert.equal(fs.existsSync(path.join(source, 'agents')), false);

    assertOutcomes(await runSync({ dryRun: true }), 'research', 'unchanged');
    assertOutcomes(await runSync(), 'research', 'unchanged');

    const { slices } = await runExplain('research');
    const synced = slices.filter((slice) => slice.app !== null);
    assert.equal(synced.length, 2, JSON.stringify(slices));
    for (const slice of synced) {
      assert.equal(slice.outcome, 'unchanged');
      assert.equal(slice.provenance, 'identity');
    }
  });
});

test('manual_only alone distributes nothing', async () => {
  await withScratchHomes(async (homes) => {
    installApps(homes, 'claude-code', 'codex');
    seedSkill(homes, 'research');
    writeUserConfig(homes, config([], ['research']));

    const report = await runSync();

    assert.equal(report.exitCode, 0);
    assert.deepEqual(skillRows(report, 'research'), []);
    for (const target of targets(homes, 'research')) assert.equal(fs.existsSync(target), false);
  });
});

test('toggling manual_only rewrites the copies and clears the synthesized policy', async () => {
  await withScratchHomes(async (homes) => {
    installApps(homes, 'claude-code', 'codex');
    const source = seedSkill(homes, 'research');
    const auto = skillFile(source);
    const states = [undefined, ['research'], [], ['research']] as const;

    for (const [index, manualOnly] of states.entries()) {
      writeUserConfig(homes, config(['research'], manualOnly));
      const manual = manualOnly?.length === 1;

      assertOutcomes(await runSync(), 'research', 'written');
      for (const target of targets(homes, 'research')) {
        assert.equal(skillFile(target), manual ? render(auto) : auto, `${index}: ${target}`);
        assert.equal(fs.existsSync(path.join(target, 'agents')), manual, `${index}: ${target}`);
      }
      assertOutcomes(await runSync({ dryRun: true }), 'research', 'unchanged');
      assertOutcomes(await runSync(), 'research', 'unchanged');
    }
    assert.equal(skillFile(source), auto);

    writeUserConfig(homes, config([], ['research']));
    const removed = await runSync();
    assertOutcomes(removed, 'research', 'removed');
    for (const target of targets(homes, 'research')) assert.equal(fs.existsSync(target), false);
  });
});

test('a plugin skill renders manual-only without touching its managed source', async () => {
  await withScratchHomes(async (homes) => {
    installApps(homes, 'claude-code', 'codex');
    const plugin = seedSource(homes, 'pack', { 'skills/deploy/SKILL.md': skillDoc('deploy') });
    const sourceFile = path.join(plugin, 'skills', 'deploy', 'SKILL.md');
    writeUserConfig(homes, config([], ['pack:deploy'], '[plugins]\nenabled = ["pack"]\n'));

    const report = await runSync();

    const rows = skillRows(report, 'pack:deploy');
    assert.equal(rows.length, 2, JSON.stringify(report.entries, null, 2));
    for (const row of rows) {
      assert.equal(row.outcome, 'written');
      assert.ok(row.path);
      assert.equal(skillFile(row.path), render(skillDoc('deploy')));
      assert.equal(fs.readFileSync(path.join(row.path, 'agents', 'openai.yaml'), 'utf-8'), POLICY);
    }
    assert.equal(fs.readFileSync(sourceFile, 'utf-8'), skillDoc('deploy'));
    assert.deepEqual(fs.readdirSync(path.dirname(sourceFile)), ['SKILL.md']);
    for (const row of skillRows(await runSync(), 'pack:deploy')) {
      assert.equal(row.outcome, 'unchanged');
    }
  });
});

test('a project renders its own manual_only list and the user scope keeps its own', async () => {
  await withScratchHomes(async (homes) => {
    installApps(homes, 'claude-code');
    const project = path.join(homes.root, 'project');
    fs.mkdirSync(project);
    const sources = Object.fromEntries(
      ['a', 'b', 'c', 'd'].map((id) => [id, skillFile(seedSkill(homes, id))])
    );
    writeUserConfig(
      homes,
      '[applications]\nenabled = ["claude-code"]\n\n[skills]\nenabled = ["a"]\nmanual_only = ["b"]\n'
    );
    fs.writeFileSync(
      path.join(project, '.asb.toml'),
      '[skills]\nmanual_only = ["a", "c", "d"]\n\n[applications.claude-code.skills]\nadd = ["b", "c"]\n'
    );

    const report = await runSync({ project });

    assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
    const user = skillsParentDir(homes, 'claude-code');
    const repo = path.join(project, '.claude', 'skills');
    assert.equal(
      skillFile(path.join(user, 'a')),
      sources.a,
      "the project's list does not reach the user copy"
    );
    assert.equal(
      skillFile(path.join(repo, 'b')),
      sources.b,
      "the user scope's list does not reach the project copy"
    );
    assert.equal(skillFile(path.join(repo, 'c')), render(sources.c as string));
    assert.equal(fs.existsSync(path.join(repo, 'c', 'agents', 'openai.yaml')), true);
    assert.equal(
      skillFile(path.join(repo, 'a')),
      render(sources.a as string),
      'an inherited skill the project lists gets a manual-only project copy'
    );
    assert.equal(fs.existsSync(path.join(repo, 'd')), false, 'listing an id selects nothing');

    for (const id of ['a', 'c']) {
      for (const entry of skillRows(await runSync({ project }), id)) {
        assert.equal(entry.outcome, 'unchanged');
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Project override of a skill the user scope already distributes
// ---------------------------------------------------------------------------

const USER_APPS = '[applications]\nenabled = ["claude-code"]\n\n';

function scratchProject(homes: ScratchHomes): string {
  const project = path.join(homes.root, 'project');
  fs.mkdirSync(project);
  return project;
}

function writeProject(project: string, content: string): void {
  fs.writeFileSync(path.join(project, '.asb.toml'), content);
}

function projectCopy(project: string, id: string): string {
  return path.join(project, '.claude', 'skills', id);
}

function scopedRows(report: Report, id: string, scope: 'user' | 'project') {
  return skillRows(report, id).filter((entry) => entry.scope === scope);
}

/** Both scopes resolved against the library, as a project sync resolves them. */
function resolvedScopes(project: string) {
  const base = loadConfig();
  const catalog = readSourceCatalog(base);
  const inventory = scanLibrary({ plugins: catalog.plugins });
  const expansion = buildPluginExpansion(catalog.plugins, inventory);
  return {
    base: withPluginExpansion(base, expansion),
    overlay: withPluginExpansion(loadConfig({ project }), expansion),
  };
}

test('a project that selects a user-scope manual-only skill gets an automatic copy, removed with the selection', async () => {
  await withScratchHomes(async (homes) => {
    installApps(homes, 'claude-code');
    const project = scratchProject(homes);
    const auto = skillFile(seedSkill(homes, 'research'));
    writeUserConfig(
      homes,
      `${USER_APPS}[skills]\nenabled = ["research"]\nmanual_only = ["research"]\n`
    );
    writeProject(project, '[skills]\nenabled = ["research"]\n');
    const user = path.join(skillsParentDir(homes, 'claude-code'), 'research');
    const copy = projectCopy(project, 'research');

    const preview = await runSync({ project, dryRun: true });
    assert.deepEqual(
      scopedRows(preview, 'research', 'project').map((entry) => entry.outcome),
      ['written'],
      JSON.stringify(preview.entries, null, 2)
    );
    assert.equal(fs.existsSync(copy), false);

    const report = await runSync({ project });
    assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
    assert.equal(skillFile(copy), auto, 'the project copy is automatic');
    assert.equal(fs.existsSync(path.join(copy, 'agents')), false);
    assert.equal(skillFile(user), render(auto), 'the user copy stays manual-only');

    assert.deepEqual(
      scopedRows(await runSync({ project }), 'research', 'project').map((entry) => entry.outcome),
      ['unchanged']
    );
    const { slices } = await runExplain('research', { project, types: ['skills'] });
    assert.deepEqual(
      slices
        .filter((slice) => slice.app !== null)
        .map((slice) => `${slice.scope}/${slice.outcome}`),
      ['user/unchanged', 'project/unchanged'],
      JSON.stringify(slices, null, 2)
    );

    // The project drops the skill: its copy goes, the user copy stays.
    writeProject(project, '[skills]\nenabled = []\n');
    const removed = await runSync({ project });
    assert.deepEqual(
      scopedRows(removed, 'research', 'project').map((entry) => entry.outcome),
      ['removed'],
      JSON.stringify(removed.entries, null, 2)
    );
    assert.equal(fs.existsSync(copy), false);
    assert.equal(skillFile(user), render(auto));
  });
});

test('a project that only inherits a user-scope manual-only skill carries no copy of it', async () => {
  await withScratchHomes(async (homes) => {
    installApps(homes, 'claude-code');
    const project = scratchProject(homes);
    seedSkill(homes, 'research');
    writeUserConfig(
      homes,
      `${USER_APPS}[skills]\nenabled = ["research"]\nmanual_only = ["research"]\n`
    );

    for (const local of [
      '[mcp]\nenabled = []\n',
      '[plugins]\nenabled = []\n',
      '[applications.claude-code.skills]\nremove = ["other"]\n',
      // Agreeing with the user scope needs no copy either.
      '[skills]\nenabled = ["research"]\nmanual_only = ["research"]\n',
    ]) {
      writeProject(project, local);
      const { base, overlay } = resolvedScopes(project);
      assert.deepEqual(selectionDelta(overlay, base, 'claude-code', 'skills'), [], local);

      const report = await runSync({ project });
      assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
      assert.deepEqual(scopedRows(report, 'research', 'project'), [], local);
      assert.equal(fs.existsSync(projectCopy(project, 'research')), false, local);
      const { slices } = await runExplain('research', { project, types: ['skills'] });
      assert.deepEqual(
        slices.filter((slice) => slice.scope === 'project' && slice.app !== null),
        [],
        local
      );
    }
  });
});

test('a project lists a user-scope automatic skill manual-only, selected or inherited', async () => {
  await withScratchHomes(async (homes) => {
    installApps(homes, 'claude-code');
    const project = scratchProject(homes);
    const auto = skillFile(seedSkill(homes, 'research'));
    writeUserConfig(homes, `${USER_APPS}[skills]\nenabled = ["research"]\n`);
    const user = path.join(skillsParentDir(homes, 'claude-code'), 'research');
    const copy = projectCopy(project, 'research');

    for (const local of [
      '[skills]\nenabled = ["research"]\nmanual_only = ["research"]\n',
      '[skills]\nmanual_only = ["research"]\n',
    ]) {
      writeProject(project, local);
      const report = await runSync({ project });
      assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
      assert.equal(skillFile(copy), render(auto), local);
      assert.equal(fs.readFileSync(path.join(copy, 'agents', 'openai.yaml'), 'utf-8'), POLICY);
      assert.equal(skillFile(user), auto, 'the user copy stays automatic');
    }

    // A project list that removes the skill from the app selects nothing.
    writeProject(
      project,
      '[skills]\nmanual_only = ["research"]\n\n[applications.claude-code.skills]\nremove = ["research"]\n'
    );
    const { base, overlay } = resolvedScopes(project);
    assert.deepEqual(selectionDelta(overlay, base, 'claude-code', 'skills'), []);

    // Dropping the list retires the project copy.
    writeProject(project, '[skills]\nenabled = ["research"]\n');
    const removed = await runSync({ project });
    assert.deepEqual(
      scopedRows(removed, 'research', 'project').map((entry) => entry.outcome),
      ['removed'],
      JSON.stringify(removed.entries, null, 2)
    );
    assert.equal(fs.existsSync(copy), false);
    assert.equal(skillFile(user), auto);
  });
});

test('a project override matches plugin skills under any alias and through every selection channel', async () => {
  await withScratchHomes(async (homes) => {
    installApps(homes, 'claude-code');
    const project = scratchProject(homes);
    seedMarketplace(homes, 'shop', 'shop', 'pack', {
      'skills/deploy/SKILL.md': skillDoc('deploy'),
    });
    const id = 'pack@shop:deploy';
    writeUserConfig(
      homes,
      `${USER_APPS}[skills]\nenabled = ["pack:deploy"]\nmanual_only = ["${id}"]\n`
    );
    const delta = (local: string): string[] => {
      writeProject(project, local);
      const { base, overlay } = resolvedScopes(project);
      return selectionDelta(overlay, base, 'claude-code', 'skills');
    };

    for (const local of [
      `[skills]\nenabled = ["${id}"]\n`,
      '[plugins]\nenabled = ["pack"]\n',
      '[plugins]\nenabled = ["pack@shop"]\n',
      '[applications.claude-code.skills]\nadd = ["pack:deploy"]\n',
      `[applications.claude-code.skills]\nenabled = ["${id}"]\n`,
      '[applications.claude-code.plugins]\nadd = ["pack"]\n',
    ]) {
      assert.deepEqual(delta(local), [id], local);
    }
    for (const local of [
      // A plugin whose skill the project excludes selects nothing of its own.
      '[plugins]\nenabled = ["pack"]\n\n[plugins.exclude]\nskills = ["pack:deploy"]\n',
      // Listed manual-only in both scopes, under different spellings.
      '[skills]\nenabled = ["pack:deploy"]\nmanual_only = ["pack:deploy"]\n',
      // Removed from the app, so not selected at all.
      '[skills]\nenabled = ["pack:deploy"]\n\n[applications.claude-code.skills]\nremove = ["pack:deploy"]\n',
    ]) {
      assert.deepEqual(delta(local), [], local);
    }

    writeUserConfig(homes, `${USER_APPS}[skills]\nenabled = ["${id}"]\n`);
    assert.deepEqual(delta('[skills]\nmanual_only = ["pack:deploy"]\n'), [id]);

    writeProject(project, '[skills]\nmanual_only = ["pack:deploy"]\n');
    const report = await runSync({ project });
    assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
    const written = report.entries.filter(
      (entry) => entry.type === 'skills' && entry.scope === 'project'
    );
    assert.deepEqual(
      written.map((entry) => entry.outcome),
      ['written'],
      JSON.stringify(report.entries, null, 2)
    );
    assert.equal(skillFile(written[0]?.path as string), render(skillDoc('deploy')));
  });
});

test('a skill the render cannot prove is reported in the scope that lists it and left alone', async () => {
  await withScratchHomes(async (homes) => {
    installApps(homes, 'claude-code');
    const project = path.join(homes.root, 'project');
    fs.mkdirSync(project);
    seedTree(path.join(homes.asbHome, 'skills'), {
      'flow/SKILL.md': '---\n{name: flow, description: d}\n---\nBody.\n',
    });
    writeUserConfig(homes, '[applications]\nenabled = ["claude-code"]\n');
    fs.writeFileSync(
      path.join(project, '.asb.toml'),
      '[skills]\nenabled = ["flow"]\nmanual_only = ["flow"]\n'
    );

    const report = await runSync({ project });

    const failed = report.entries.filter(
      (entry) => entry.id === 'flow' && entry.outcome === 'failed'
    );
    assert.deepEqual(
      failed.map((entry) => [entry.scope, entry.detail]),
      [['project', 'manual-only']],
      JSON.stringify(report.entries, null, 2)
    );
    assert.equal(fs.existsSync(path.join(project, '.claude', 'skills', 'flow')), false);
  });
});

const FLOW = '---\n{name: flow, description: d}\n---\nBody.\n';

/**
 * The failure rows of one id: what `sync`/`status` with `--type skills` and
 * `explain --type skills` each report, plus unfiltered explain, which must
 * still report it once per scope.
 */
async function assertManualOnlyFailure(
  id: string,
  scope: 'user' | 'project',
  opts: { project?: string } = {}
): Promise<void> {
  const failed = (entries: readonly { outcome: string; detail?: string; scope?: string }[]) =>
    entries
      .filter((entry) => entry.outcome === 'failed')
      .map((entry) => `${entry.scope}/${entry.detail}`);
  for (const dryRun of [true, false]) {
    const report = await runSync({ ...opts, dryRun, types: ['skills'] });
    const rows = report.entries.filter((entry) => entry.id === id);
    assert.deepEqual(failed(rows), [`${scope}/manual-only`], JSON.stringify(rows, null, 2));
    assert.equal(
      rows.some((entry) => entry.outcome === 'removed'),
      false,
      JSON.stringify(rows, null, 2)
    );
  }
  for (const types of [['skills'], undefined]) {
    const { slices } = await runExplain(id, { ...opts, ...(types ? { types } : {}) });
    assert.deepEqual(failed(slices), [`${scope}/manual-only`], JSON.stringify(slices, null, 2));
  }
}

test('a render failure keeps a copy an earlier source distributed, in either scope', async () => {
  // User scope: a plugin skill is distributed, then a library skill of the
  // same id shadows it and cannot be rendered manual-only.
  await withScratchHomes(async (homes) => {
    installApps(homes, 'claude-code');
    seedSource(homes, 'pack', { 'skills/flow/SKILL.md': skillDoc('flow') });
    const user = '[applications]\nenabled = ["claude-code"]\n\n[skills]\nenabled = ["pack:flow"]\n';
    writeUserConfig(homes, user);
    assert.equal(entryFor(await runSync(), { id: 'pack:flow' })?.outcome, 'written');
    const copy = path.join(skillsParentDir(homes, 'claude-code'), 'pack:flow');
    const before = skillFile(copy);

    seedTree(path.join(homes.asbHome, 'skills'), { 'pack:flow/SKILL.md': FLOW });
    writeUserConfig(homes, `${user}manual_only = ["pack:flow"]\n`);

    await assertManualOnlyFailure('pack:flow', 'user');
    assert.equal(skillFile(copy), before);
  });

  // Project scope: the same switch inside a repository.
  await withScratchHomes(async (homes) => {
    installApps(homes, 'claude-code');
    const project = path.join(homes.root, 'project');
    fs.mkdirSync(project);
    seedSource(homes, 'pack', { 'skills/flow/SKILL.md': skillDoc('flow') });
    writeUserConfig(homes, '[applications]\nenabled = ["claude-code"]\n');
    const local = '[skills]\nenabled = ["pack:flow"]\n';
    fs.writeFileSync(path.join(project, '.asb.toml'), local);
    await runSync({ project });
    const copy = path.join(project, '.claude', 'skills', 'pack:flow');
    const before = skillFile(copy);

    seedTree(path.join(homes.asbHome, 'skills'), { 'pack:flow/SKILL.md': FLOW });
    fs.writeFileSync(path.join(project, '.asb.toml'), `${local}manual_only = ["pack:flow"]\n`);

    await assertManualOnlyFailure('pack:flow', 'project', { project });
    assert.equal(skillFile(copy), before);
  });
});

test('a render failure keeps only its own skill: another deleted from its source still retires', async () => {
  await withScratchHomes(async (homes) => {
    installApps(homes, 'claude-code');
    seedTree(path.join(homes.asbHome, 'skills'), { 'flow/SKILL.md': FLOW });
    const gone = seedSkill(homes, 'gone');
    writeUserConfig(
      homes,
      '[applications]\nenabled = ["claude-code"]\n\n[skills]\nenabled = ["flow", "gone"]\n'
    );
    await runSync();
    const copies = skillsParentDir(homes, 'claude-code');
    assert.equal(fs.existsSync(path.join(copies, 'gone')), true);

    fs.rmSync(gone, { recursive: true });
    writeUserConfig(
      homes,
      '[applications]\nenabled = ["claude-code"]\n\n[skills]\nenabled = ["flow"]\nmanual_only = ["flow"]\n'
    );
    const report = await runSync();

    assert.equal(entryFor(report, { id: 'flow' })?.detail, 'manual-only');
    assert.equal(fs.existsSync(path.join(copies, 'flow')), true, 'the failed skill keeps its copy');
    assert.equal(
      entryFor(report, { id: 'gone' })?.outcome,
      'removed',
      JSON.stringify(report.entries, null, 2)
    );
    assert.equal(fs.existsSync(path.join(copies, 'gone')), false);
  });
});

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

test('importing a manual-only copy restores the source SKILL.md in the library', async () => {
  await withScratchHomes(async (homes) => {
    installApps(homes, 'claude-code');
    const source = seedSkill(homes, 'research');
    const plugin = seedSource(homes, 'pack', { 'skills/deploy/SKILL.md': skillDoc('deploy') });
    const auto = skillFile(source);
    writeUserConfig(
      homes,
      '[applications]\nenabled = ["claude-code"]\n\n[skills]\nenabled = ["research", "pack:deploy"]\n' +
        'manual_only = ["research", "pack:deploy"]\n'
    );
    await runSync();
    const copies = skillsParentDir(homes, 'claude-code');
    fs.writeFileSync(path.join(copies, 'research', 'notes.md'), 'edited in the app\n');

    const result = await runImport('claude-code', undefined, { types: ['skills'], force: true });

    assert.equal(result.exitCode, 0, JSON.stringify(result.entries));
    assert.equal(skillFile(source), auto);
    assert.equal(fs.readFileSync(path.join(source, 'notes.md'), 'utf-8'), 'edited in the app\n');
    assert.equal(fs.existsSync(path.join(source, 'agents')), false);
    const imported = path.join(homes.asbHome, 'skills', 'pack:deploy');
    assert.equal(skillFile(imported), skillDoc('deploy'));
    assert.equal(fs.existsSync(path.join(imported, 'agents')), false);
    assert.equal(
      fs.readFileSync(path.join(plugin, 'skills', 'deploy', 'SKILL.md'), 'utf-8'),
      skillDoc('deploy')
    );
  });
});

test('importing a hand-edited manual-only copy keeps the edit', async () => {
  await withScratchHomes(async (homes) => {
    installApps(homes, 'claude-code');
    const source = seedSkill(homes, 'research');
    writeUserConfig(
      homes,
      '[applications]\nenabled = ["claude-code"]\n\n[skills]\nenabled = ["research"]\nmanual_only = ["research"]\n'
    );
    await runSync();
    const copy = path.join(skillsParentDir(homes, 'claude-code'), 'research', 'SKILL.md');
    const edited = `${fs.readFileSync(copy, 'utf-8')}More guidance.\n`;
    fs.writeFileSync(copy, edited);

    await runImport('claude-code', undefined, { types: ['skills'], force: true });

    assert.equal(skillFile(source), edited, "an edit beyond the render is the user's");
    assert.equal(entryFor(await runSync(), { id: 'research' })?.outcome, 'unchanged');
  });
});

test('importing a rendered SKILL.md linked to another app copy never writes through the link', async () => {
  await withScratchHomes(async (homes) => {
    installApps(homes, 'claude-code', 'codex');
    seedSource(homes, 'pack', { 'skills/deploy/SKILL.md': skillDoc('deploy') });
    writeUserConfig(homes, config(['pack:deploy'], ['pack:deploy']));
    await runSync();
    const [claude, shared] = targets(homes, 'pack:deploy') as [string, string];
    const linked = path.join(shared, 'SKILL.md');
    const rendered = fs.readFileSync(linked, 'utf-8');
    fs.rmSync(path.join(claude, 'SKILL.md'));
    fs.symlinkSync(linked, path.join(claude, 'SKILL.md'));

    const result = await runImport('claude-code', undefined, { types: ['skills'], force: true });

    assert.equal(result.exitCode, 0, JSON.stringify(result.entries));
    assert.equal(fs.readFileSync(linked, 'utf-8'), rendered, 'the link target is untouched');
    const imported = path.join(homes.asbHome, 'skills', 'pack:deploy', 'SKILL.md');
    assert.equal(fs.lstatSync(imported).isFile(), true, 'the library holds a regular file');
    assert.equal(fs.readFileSync(imported, 'utf-8'), skillDoc('deploy'));
  });
});

test('importing a rendered copy leaves a library SKILL.md that already matches alone', async () => {
  await withScratchHomes(async (homes) => {
    installApps(homes, 'claude-code');
    const source = seedSkill(homes, 'research');
    writeUserConfig(
      homes,
      '[applications]\nenabled = ["claude-code"]\n\n[skills]\nenabled = ["research"]\nmanual_only = ["research"]\n'
    );
    await runSync();
    const file = path.join(source, 'SKILL.md');
    const past = new Date('2020-01-01T00:00:00Z');
    fs.utimesSync(file, past, past);
    const before = fs.statSync(file);

    const result = await runImport('claude-code', undefined, { types: ['skills'], force: true });

    assert.equal(result.exitCode, 0, JSON.stringify(result.entries));
    assert.equal(result.entries[0]?.reason, undefined, 'nothing was overwritten');
    const after = fs.statSync(file);
    assert.equal(after.ino, before.ino);
    assert.equal(after.mtimeMs, before.mtimeMs);
  });
});

test('a rendered copy imports as its source after manual_only or the profile changes', async () => {
  await withScratchHomes(async (homes) => {
    installApps(homes, 'claude-code');
    const source = seedSkill(homes, 'research');
    const auto = skillFile(source);
    writeUserConfig(homes, config(['research'], ['research']));
    await runSync();
    const copy = path.join(skillsParentDir(homes, 'claude-code'), 'research', 'SKILL.md');
    assert.equal(fs.readFileSync(copy, 'utf-8'), render(auto));

    // The entry left the list, but no sync has restored the copy yet.
    writeUserConfig(homes, config(['research']));
    await runImport('claude-code', undefined, { types: ['skills'], force: true });
    assert.equal(skillFile(source), auto);

    // A profile without the list is active instead.
    writeUserConfig(homes, config(['research'], ['research']));
    fs.writeFileSync(path.join(homes.asbHome, 'bare.toml'), config(['research']));
    assert.equal((await runMain(['profile', 'default', 'bare'])).code, 0);
    assert.deepEqual(loadConfig().skills.manualOnly, []);
    await runImport('claude-code', undefined, { types: ['skills'], force: true });
    assert.equal(skillFile(source), auto);
    assert.equal(fs.readFileSync(copy, 'utf-8'), render(auto), 'the app copy is not touched');
  });
});

test('an edit to a copy of a source already manual-only imports as written', async () => {
  await withScratchHomes(async (homes) => {
    installApps(homes, 'claude-code');
    seedTree(path.join(homes.asbHome, 'skills'), {
      'research/SKILL.md':
        '---\nname: research\ndescription: d\ndisable-model-invocation: true # old\n---\nBody.\n',
    });
    const source = path.join(homes.asbHome, 'skills', 'research');
    writeUserConfig(homes, config(['research'], ['research']));
    await runSync();
    const copy = path.join(skillsParentDir(homes, 'claude-code'), 'research', 'SKILL.md');
    const edited = fs.readFileSync(copy, 'utf-8').replace(' # old', '');
    fs.writeFileSync(copy, edited);

    await runImport('claude-code', undefined, { types: ['skills'], force: true });

    assert.equal(skillFile(source), edited);
  });
});

// ---------------------------------------------------------------------------
// Selection edits
// ---------------------------------------------------------------------------

test('removing a source retires its skills from manual_only, canonical and short', async () => {
  await withScratchHomes(async (homes) => {
    installApps(homes, 'claude-code');
    seedMarketplace(homes, 'shop', 'shop', 'pack', {
      'skills/deploy/SKILL.md': skillDoc('deploy'),
      'skills/build/SKILL.md': skillDoc('build'),
    });
    seedSkill(homes, 'research');
    writeUserConfig(
      homes,
      [
        '[applications]',
        'enabled = ["claude-code"]',
        '',
        '[skills]',
        'enabled = ["research", "pack:deploy"]',
        'manual_only = ["research", "pack:deploy", "pack@shop:build"]  # keep',
        '',
        '[plugins.sources]',
        `shop = ${JSON.stringify(path.join(homes.asbHome, 'plugins', 'shop'))}`,
        '',
      ].join('\n')
    );
    await runSync();

    const report = await runRemoveSource('shop');

    assert.equal(report.exitCode, 0, JSON.stringify(report.entries, null, 2));
    const retired = report.entries.filter((entry) => entry.detail === 'retired');
    assert.deepEqual(
      retired.map((entry) => `${entry.id}: ${entry.reason}`).sort(),
      [
        'pack:deploy: disabled in [skills] because source "shop" provided it',
        'pack:deploy: removed from [skills].manual_only because source "shop" provided it',
        'pack@shop:build: removed from [skills].manual_only because source "shop" provided it',
      ],
      JSON.stringify(report.entries, null, 2)
    );
    const after = loadConfig();
    assert.deepEqual(after.skills.manualOnly, ['research']);
    assert.deepEqual(after.selection.skills, ['research']);
    assert.match(
      fs.readFileSync(path.join(homes.asbHome, 'config.toml'), 'utf-8'),
      /manual_only = \["research"\]\s+# keep/
    );
  });
});

test('disable and enable keep a skill in manual_only', async () => {
  await withScratchHomes(async (homes) => {
    installApps(homes, 'claude-code');
    const source = seedSkill(homes, 'research');
    writeUserConfig(homes, config(['research'], ['research']));
    await runSync();
    const copy = path.join(skillsParentDir(homes, 'claude-code'), 'research');

    assert.equal((await runMain(['disable', 'research', '--type', 'skills'])).code, 0);
    assert.deepEqual(loadConfig().selection.skills, []);
    assert.deepEqual(loadConfig().skills.manualOnly, ['research']);

    assert.equal((await runMain(['enable', 'research', '--type', 'skills'])).code, 0);
    assert.deepEqual(loadConfig().selection.skills, ['research']);
    assert.deepEqual(loadConfig().skills.manualOnly, ['research']);
    await runSync();
    assert.equal(skillFile(copy), render(skillFile(source)));
  });
});
