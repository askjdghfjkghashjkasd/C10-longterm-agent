// 记忆层：KSTAR 四层记忆（Situation / Task / Action / Result）+ 提炼层（Rule / Skill）
// 设计约束：只追加不改写；同一次事件的 S/T/A/R 通过 taskId 串成可回放的 episode。
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const LAYERS = ['situations', 'tasks', 'actions', 'results', 'rules', 'skills'];

function blank() {
  const d = { version: 1, createdAt: new Date().toISOString() };
  for (const l of LAYERS) d[l] = [];
  return d;
}

export class MemoryStore {
  constructor(dir) {
    this.dir = dir;
    this.path = join(dir, 'memory.json');
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    this.data = existsSync(this.path) ? JSON.parse(readFileSync(this.path, 'utf8')) : blank();
  }

  save() {
    writeFileSync(this.path, JSON.stringify(this.data, null, 2), 'utf8');
    return this;
  }

  _add(layer, rec) {
    const id = layer.slice(0, 1) + (this.data[layer].length + 1);
    const row = Object.assign({ id, at: new Date().toISOString() }, rec);
    this.data[layer].push(row);
    return row;
  }

  addSituation(text, ctx) {
    return this._add('situations', { text, ctx: ctx || {} });
  }

  addTask(text, situationId) {
    return this._add('tasks', { text, situationId, state: 'open' });
  }

  addAction(taskId, tool, args, ok, detail) {
    return this._add('actions', { taskId, tool, args: args || {}, ok, detail: detail || '' });
  }

  closeTask(taskId, outcome, note) {
    const t = this.data.tasks.find((x) => x.id === taskId);
    if (t) t.state = outcome === 'ok' ? 'done' : 'blocked';
    return this._add('results', { taskId, outcome, note: note || '' });
  }

  addRule(text, source) {
    const dupe = this.data.rules.find((r) => r.text === text);
    if (dupe) return dupe;
    return this._add('rules', { text, source });
  }

  addSkill(name, spec) {
    const dupe = this.data.skills.find((s) => s.name === name);
    if (dupe) return dupe;
    return this._add('skills', Object.assign({ name }, spec));
  }

  findSkillByIntent(intent) {
    return this.data.skills.find((s) => s.intents.includes(intent)) || null;
  }

  // 回放一次 episode：S -> T -> A* -> R
  episode(taskId) {
    const task = this.data.tasks.find((x) => x.id === taskId);
    if (!task) return null;
    return {
      situation: this.data.situations.find((x) => x.id === task.situationId) || null,
      task,
      actions: this.data.actions.filter((x) => x.taskId === taskId),
      result: this.data.results.find((x) => x.taskId === taskId) || null,
    };
  }

  // 提炼：反复失败的行动 -> 一条可复用规则（下次先校验再重试）
  distillRules() {
    const byTool = new Map();
    for (const a of this.data.actions) {
      if (a.ok) continue;
      byTool.set(a.tool, (byTool.get(a.tool) || 0) + 1);
    }
    const created = [];
    for (const [tool, n] of byTool) {
      if (n < 2) continue;
      const text = '工具 ' + tool + ' 已失败 ' + n + ' 次：先校验参数与授权，再重试';
      const before = this.data.rules.length;
      this.addRule(text, 'actions:' + tool);
      if (this.data.rules.length > before) created.push(text);
    }
    return created;
  }

  stats() {
    const s = {};
    for (const l of LAYERS) s[l] = this.data[l].length;
    return s;
  }
}
