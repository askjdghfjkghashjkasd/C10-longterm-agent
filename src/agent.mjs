// 工具层 + 循环层：受策略约束的工具调用，与 KSTAR 四层记忆驱动的执行循环。
// 关键约束：工具白名单 + 拒绝清单；单次任务步数上限；失败必须落成 Result 而不是静默忽略。
import { readdirSync, statSync } from 'node:fs';
import { MemoryStore } from './memory.mjs';
import { SkillRegistry } from './skills.mjs';

export const DEFAULT_POLICY = {
  allowTools: ['time.now', 'fs.count', 'fs.stat', 'shell.echo'],
  denyTools: ['shell.exec'],
  maxSteps: 8,
};

export class ToolLayer {
  constructor(policy) {
    this.policy = policy || DEFAULT_POLICY;
    this.tools = {
      'time.now': () => new Date().toISOString(),
      'fs.count': (args) => ({ dir: args.dir, entries: readdirSync(args.dir).length }),
      'fs.stat': (args) => {
        const s = statSync(args.path);
        return { path: args.path, size: s.size, isDir: s.isDirectory() };
      },
      'shell.echo': (args) => ({ text: args.text }),
      'shell.exec': () => {
        throw new Error('shell.exec 被策略禁止');
      },
    };
  }

  allowed(name) {
    if (this.policy.denyTools.includes(name)) return false;
    return this.policy.allowTools.includes(name);
  }

  call(name, args) {
    if (!this.allowed(name)) return { ok: false, detail: '工具 ' + name + ' 未授权' };
    const fn = this.tools[name];
    if (!fn) return { ok: false, detail: '未知工具 ' + name };
    try {
      return { ok: true, value: fn(args || {}) };
    } catch (err) {
      return { ok: false, detail: err.message };
    }
  }
}

export class LongTermAgent {
  constructor(opts) {
    this.home = opts.home;
    this.memory = new MemoryStore(this.home);
    this.skills = new SkillRegistry(this.memory, opts.threshold || 3);
    this.tools = new ToolLayer(opts.policy);
  }

  // 规划：优先复用已固化技能，其次走内置意图路由，都没有则只记录不执行
  plan(intent, ctx) {
    const sig = SkillRegistry.signature(intent);
    const skill = this.memory.findSkillByIntent(sig);
    if (skill && skill.steps.length) return { source: 'skill', steps: skill.steps };
    const text = String(intent);
    if (/数|计数|count/.test(text) && ctx.dir) {
      return { source: 'route', steps: [{ tool: 'fs.count', args: { dir: ctx.dir } }] };
    }
    if (/时间|几点|now/.test(text)) {
      return { source: 'route', steps: [{ tool: 'time.now', args: {} }] };
    }
    if (/执行|shell|run/.test(text)) {
      return { source: 'route', steps: [{ tool: 'shell.exec', args: { cmd: ctx.cmd || '' } }] };
    }
    return { source: 'none', steps: [] };
  }

  run(intent, ctx) {
    const context = ctx || {};
    const situation = this.memory.addSituation(intent, context);
    const task = this.memory.addTask(intent, situation.id);
    const plan = this.plan(intent, context);
    const executed = [];
    let ok = true;
    let note = '';

    if (!plan.steps.length) {
      note = '没有可复用技能，也没有匹配的内置路由：仅记录情境，未执行工具';
    }

    for (const step of plan.steps.slice(0, this.tools.policy.maxSteps)) {
      const r = this.tools.call(step.tool, step.args);
      this.memory.addAction(task.id, step.tool, step.args, r.ok, r.ok ? '' : r.detail);
      executed.push({ tool: step.tool, ok: r.ok, value: r.value, detail: r.detail });
      if (!r.ok) {
        ok = false;
        note = note || r.detail;
        break;
      }
    }

    this.memory.closeTask(task.id, ok ? 'ok' : 'fail', note);
    const evolved = this.evolve();
    this.memory.save();
    return { taskId: task.id, plan: plan.source, steps: executed, outcome: ok ? 'ok' : 'fail', note, evolved };
  }

  // 系统进化：失败沉淀为规则，重复任务沉淀为技能
  evolve() {
    const rules = this.memory.distillRules();
    const skills = this.skills.abstract();
    return { rules, skills };
  }
}
