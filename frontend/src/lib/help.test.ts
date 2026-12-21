import { describe, expect, it } from 'vitest';
import { askHelp } from './help';

// 20 questions as people would type them (none copied from an answer's own question), with the answer each should get.
const REAL: [string, string][] = [
  ['what does grade C mean', 'grade'],
  ['how is the health score calculated?', 'grade'],
  ['im allergic to peanuts, is the filter safe', 'allergy'],
  ['can I set a vegan diet', 'diet'],
  ['how to scan a product with my camera', 'scan'],
  ['search says it fixed my spelling', 'search'],
  ['find a better alternative to my crisps', 'swap'],
  ['will it work without internet', 'offline'],
  ['add to home screen on my phone', 'install'],
  ['it keeps saying waking up, is it down?', 'waking'],
  ['do I have to sign up', 'account'],
  ['where is my data kept', 'stored'],
  ['delete my account', 'export'],
  ['reset password', 'password'],
  ['night mode please', 'theme'],
  ['why did it suggest these ideas for my craving', 'ideas'],
  ['what happens when I write that I feel stressed', 'journal'],
  ['where does the product data come from', 'data'],
  ['compare two snacks side by side', 'compare'],
  ['found a bug, where do I report it', 'bug'],
];

// Not about this app: it must say it doesn't know rather than pick something.
const OFF_TOPIC = ['who won the cricket world cup', 'write me a poem about the sea', 'what is the capital of France', '<script>alert(1)</script>', ''];

describe('Ask about Smart Snack', () => {
  it('answers 20 real questions', () => {
    const wrong = REAL.filter(([q, id]) => askHelp(q)?.id !== id).map(([q, id]) => `${q} → ${askHelp(q)?.id ?? 'none'} (want ${id})`);
    console.log(`help accuracy: ${REAL.length - wrong.length}/${REAL.length}`);
    expect(wrong).toEqual([]);
  });
  it('says it does not know for questions about anything else', () => {
    for (const q of OFF_TOPIC) expect(askHelp(q), q).toBeNull();
  });
});
