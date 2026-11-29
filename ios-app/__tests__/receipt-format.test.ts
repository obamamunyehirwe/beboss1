import { wrapReceiptLines } from '../src/services/receipt-format';

describe('receipt paper formatting', () => {
  it('keeps each line within the 58 mm character width', () => {
    const lines = wrapReceiptLines([
      'BeBoss Nyamata',
      'A very long product name for a customer receipt x2 125000 RWF',
      '-'.repeat(32)
    ], 32);
    expect(lines.every(line => line.length <= 32)).toBe(true);
    expect(lines.join('\n')).toContain('A very long product name');
  });

  it('keeps each line within the 80 mm character width and splits very long words', () => {
    const lines = wrapReceiptLines(['X'.repeat(60), 'Long shop address for an extended receipt layout'], 48);
    expect(lines.every(line => line.length <= 48)).toBe(true);
    expect(lines[0]).toBe('X'.repeat(48));
  });
});
