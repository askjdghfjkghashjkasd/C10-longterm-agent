// 技能层：把重复任务抽象成可调用技能。
// 触发条件必须可观测：同一 intent 签名出现次数 >= threshold，且尚未注册同名技能。
export class SkillRegistry {
  constructor(memory, threshold) {
    this.memory = memory;
    this.threshold = threshold || 3;
  }

  abstract() {
    const counts = new Map();
    for (const t of this.memory.data.tasks) {
      const sig = SkillRegistry.signature(t.text);
      counts.set(sig, (counts.get(sig) || 0) + 1);
    }
    const created = [];
    for (const [sig, n] of counts) {
      if (n < this.threshold) continue;
      if (this.memory.findSkillByIntent(sig)) continue;
      const first = this.memory.data.tasks.find((t) => SkillRegistry.signature(t.text) === sig);
      const steps = this.memory.data.actions
        .filter((a) => a.taskId === first.id && a.ok)
        .map((a) => ({ tool: a.tool, args: a.args }));
      if (!steps.length) continue;
      const skill = this.memory.addSkill('skill:' + sig, {
        intents: [sig],
        steps,
        promotedFrom: n,
        note: '由 ' + n + ' 次重复任务自动固化',
      });
      created.push(skill.name);
    }
    return created;
  }

  // 归一化：数字、标点、空白、大小写差异视为同一意图
  static signature(text) {
    return String(text)
      .toLowerCase()
      .replace(/[0-9]+/g, '<n>')
      .replace(/[\s,.:;!?'+\u3000\u3001\u3002\uFF1A\uFF1B\uFF01\uFF1F\uFF08\uFF09\u3010\u3011]/g, '')
      .slice(0, 40);
  }
}
