// Guards the isomorphic + deterministic rules from docs/ARCHITECTURE.md for packages/core/src.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../src', import.meta.url));

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') && !p.endsWith('.test.ts') ? [p] : [];
  });
}

/** strip // and /* comments so docs may mention forbidden words */
function code(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('core source rules', () => {
  const all = files(SRC);

  it('is isomorphic: no Node built-ins or node-only globals', () => {
    for (const f of all) {
      const c = code(readFileSync(f, 'utf8'));
      expect(c, relative(SRC, f)).not.toMatch(/from ['"](node:|fs|path|crypto|os|http|https|net|child_process|worker_threads)['"/]/);
      expect(c, relative(SRC, f)).not.toMatch(/\b(process\.|Buffer\.|require\()/);
    }
  });

  it('deterministic modules use no clock, randomness or floats', () => {
    const deterministic = all.filter((f) => /[/\\](state|rewards|genesis|encoding|validate)[/\\]/.test(f));
    expect(deterministic.length).toBeGreaterThan(0);
    for (const f of deterministic) {
      const c = code(readFileSync(f, 'utf8'));
      const name = relative(SRC, f);
      expect(c, name).not.toMatch(/\bDate\b/);
      expect(c, name).not.toMatch(/Math\.(random|sqrt|pow|exp|log|round|ceil)\b/);
      expect(c, name).not.toMatch(/\bperformance\.now\b/);
      expect(c, name).not.toMatch(/\bparseFloat\b|\btoFixed\b/);
      expect(c, name).not.toMatch(/\basync\b|\bawait\b|\bsetTimeout\b/);
    }
  });

  it('consensus reads time only through injected now()/timers', () => {
    for (const f of all.filter((x) => /[/\\](consensus)[/\\]/.test(x))) {
      const c = code(readFileSync(f, 'utf8'));
      expect(c, relative(SRC, f)).not.toMatch(/Date\.now|Math\.random|performance\.now/);
      // bare global timer calls (method signatures like `setTimeout(cb: ...)` in interfaces are fine)
      expect(c, relative(SRC, f)).not.toMatch(/(^|[^.\w])set(Timeout|Interval)\(\s*(?!\w+\??\s*:)/m);
    }
  });
});
