import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LongTermAgent, DEFAULT_POLICY } from '../src/agent.mjs';
import { SkillRegistry } from '../src/skills.mjs';

function freshAgent() {
  const home = mkdtempSync(join(tmpdir(), 'c10-'));
  const agent = new LongTermAgent({ home, threshold: 3 });
  return { agent, home, cleanup: () => rmSync(home, { recursive: true, force: true }) };
}

test('一次任务落成完整 KSTAR episode，并可回放', () => {
  const { agent, cleanup } = freshAgent();
  try {
    const r = agent.run('数一下目录', { dir: process.cwd() });
    assert.equal(r.outcome, 'ok');
    assert.equal(r.plan, 'route');
    const ep = agent.memory.episode(r.taskId);
    assert.ok(ep.situation, '情境层必须有记录');
    assert.equal(ep.task.state, 'done');
    assert.equal(ep.actions.length, 1);
    assert.equal(ep.actions[0].tool, 'fs.count');
    assert.equal(ep.result.outcome, 'ok');
  } finally {
    cleanup();
  }
});

test('未授权工具被策略拒绝，结果记为 fail 而不是静默成功', () => {
  const { agent, cleanup } = freshAgent();
  try {
    const r = agent.run('执行 rm -rf /', { cmd: 'rm -rf /' });
    assert.equal(r.outcome, 'fail');
    assert.equal(r.steps[0].tool, 'shell.exec');
    assert.equal(r.steps[0].ok, false);
    assert.match(r.note, /未授权/);
    const ep = agent.memory.episode(r.taskId);
    assert.equal(ep.task.state, 'blocked');
    assert.equal(ep.result.outcome, 'fail');
  } finally {
    cleanup();
  }
});

test('同一意图重复到达阈值后自动固化为技能，后续直接复用', () => {
  const { agent, cleanup } = freshAgent();
  try {
    for (let i = 0; i < 3; i++) agent.run('数一下目录', { dir: process.cwd() });
    assert.equal(agent.memory.data.skills.length, 1);
    const skill = agent.memory.data.skills[0];
    assert.equal(skill.promotedFrom, 3);
    assert.deepEqual(skill.steps[0].tool, 'fs.count');

    const r = agent.run('数一下目录', { dir: process.cwd() });
    assert.equal(r.plan, 'skill', '第 4 次应走技能复用而不是重新路由');
    assert.equal(r.outcome, 'ok');
  } finally {
    cleanup();
  }
});

test('失败沉淀为规则，且不重复堆积同一条规则', () => {
  const { agent, cleanup } = freshAgent();
  try {
    agent.run('执行第一条命令', { cmd: 'x' });
    agent.run('执行第二条命令', { cmd: 'y' });
    const rules = agent.memory.data.rules;
    assert.equal(rules.length, 1, '同一工具的失败只能沉淀一条规则');
    assert.match(rules[0].text, /shell\.exec/);

    agent.evolve();
    assert.equal(agent.memory.data.rules.length, 1, '重复提炼不应产生重复规则');
  } finally {
    cleanup();
  }
});

test('记忆持久化：进程重启后仍能读到技能与规则', () => {
  const { agent, home, cleanup } = freshAgent();
  try {
    for (let i = 0; i < 3; i++) agent.run('数一下目录', { dir: process.cwd() });
    const reopened = new LongTermAgent({ home, threshold: 3 });
    assert.equal(reopened.memory.data.skills.length, 1);
    assert.equal(reopened.memory.stats().tasks, 3);
    const r = reopened.run('数一下目录', { dir: process.cwd() });
    assert.equal(r.plan, 'skill');
  } finally {
    cleanup();
  }
});

test('技能签名归一化：数字与标点差异视为同一意图', () => {
  assert.equal(SkillRegistry.signature('统计 12 个文件'), SkillRegistry.signature('统计 7 个文件'));
  assert.equal(SkillRegistry.signature('Count files!'), SkillRegistry.signature('count files'));
  assert.notEqual(SkillRegistry.signature('统计文件'), SkillRegistry.signature('删除文件'));
});

test('步数上限生效，策略默认不允许 shell.exec', () => {
  assert.equal(DEFAULT_POLICY.maxSteps, 8);
  assert.ok(DEFAULT_POLICY.denyTools.includes('shell.exec'));
  const { agent, cleanup } = freshAgent();
  try {
    const r = agent.run('没有匹配路由的意图', {});
    assert.equal(r.plan, 'none');
    assert.equal(r.steps.length, 0);
    assert.equal(r.outcome, 'ok');
    assert.match(r.note, /仅记录情境/);
  } finally {
    cleanup();
  }
});
