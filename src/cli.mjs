#!/usr/bin/env node
// 接口层：把长期智能体暴露成 CLI，所有输出为 JSON，便于被上层（人或其他 Agent）调用。
import { LongTermAgent } from './agent.mjs';
import { join } from 'node:path';

const [, , cmd, ...rest] = process.argv;

function flag(name, fallback) {
  const hit = rest.find((a) => a.startsWith('--' + name + '='));
  return hit ? hit.split('=').slice(1).join('=') : fallback;
}

const home = flag('home', join(process.cwd(), 'data'));
const agent = new LongTermAgent({ home });

function out(obj) {
  process.stdout.write(JSON.stringify(obj, null, 2) + '\n');
}

switch (cmd) {
  case 'run': {
    const intent = rest.filter((a) => !a.startsWith('--')).join(' ').trim();
    if (!intent) {
      process.stderr.write('用法: cli.mjs run "意图描述" [--dir=路径] [--cmd=命令]\n');
      process.exit(2);
    }
    out(agent.run(intent, { dir: flag('dir', null), cmd: flag('cmd', null) }));
    break;
  }
  case 'memory':
    out({ home, stats: agent.memory.stats() });
    break;
  case 'skills':
    out({ skills: agent.memory.data.skills });
    break;
  case 'rules':
    out({ rules: agent.memory.data.rules });
    break;
  case 'episode': {
    const id = rest[0];
    const ep = agent.memory.episode(id);
    if (!ep) {
      process.stderr.write('未找到 task ' + id + '\n');
      process.exit(1);
    }
    out(ep);
    break;
  }
  case 'evolve':
    out(agent.evolve());
    break;
  default:
    out({ commands: ['run', 'memory', 'skills', 'rules', 'episode', 'evolve'] });
}
