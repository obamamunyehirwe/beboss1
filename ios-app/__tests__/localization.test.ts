import { normalizeLanguage, translateBeBoss } from '../src/services/localization';

describe('BeBoss localization', () => {
  it('supports English, Kinyarwanda, French and Swahili', () => {
    expect(normalizeLanguage('en')).toBe('en');
    expect(normalizeLanguage('rw')).toBe('rw');
    expect(normalizeLanguage('fr')).toBe('fr');
    expect(normalizeLanguage('sw')).toBe('sw');
  });

  it('falls back to English for unsupported language values', () => {
    expect(normalizeLanguage('pt')).toBe('en');
    expect(translateBeBoss('Dashboard', 'en')).toBe('Dashboard');
  });

  it('translates core shop navigation and settings labels', () => {
    expect(translateBeBoss('Customers & credit', 'rw')).toBe('Abakiriya n’imyenda');
    expect(translateBeBoss('Customers & credit', 'fr')).toBe('Clients et crédits');
    expect(translateBeBoss('Customers & credit', 'sw')).toBe('Wateja na madeni');
    expect(translateBeBoss('Language', 'rw')).toBe('Ururimi');
  });
});
