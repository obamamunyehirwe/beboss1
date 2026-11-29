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

  it('translates iPhone administration and device states', () => {
    expect(translateBeBoss('Enrolled iPhone', 'rw')).toBe('iPhone yanditswe');
    expect(translateBeBoss('Enrolled iPhone', 'fr')).toBe('iPhone inscrit');
    expect(translateBeBoss('Enrolled iPhone', 'sw')).toBe('iPhone iliyosajiliwa');
  });

  it('translates Master Admin console and remote APNs labels in all selected languages', () => {
    const labels = [
      'Master Admin Console',
      'Payment verification queue',
      'Remote Apple push registration',
      'Registered · server delivery configured',
      'Remove remote push registration'
    ];
    for (const language of ['rw', 'fr', 'sw'] as const) {
      for (const label of labels) {
        expect(translateBeBoss(label, language)).not.toBe(label);
      }
    }
  });

  it('translates the iOS trial and offline-security messages', () => {
    const phrase = 'The four-day trial is recorded locally. Paid access and remote entitlement changes must be verified by BeBoss Cloud.';
    for (const language of ['rw', 'fr', 'sw'] as const) {
      expect(translateBeBoss(phrase, language)).not.toBe(phrase);
    }
  });

  it('preserves dynamic server text when no reviewed translation exists', () => {
    const dynamicText = 'A shop-specific server response';
    expect(translateBeBoss(dynamicText, 'rw')).toBe(dynamicText);
  });
});
