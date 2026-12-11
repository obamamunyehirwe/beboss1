import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { hasReviewedTranslation, normalizeLanguage, translateBeBoss } from '../src/services/localization';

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

  it('has reviewed translations for static text, native alerts and scanner text across iOS screens', () => {
    const files = [
      resolve(__dirname, '../App.tsx'),
      resolve(__dirname, '../src/MasterAdminConsole.tsx'),
      resolve(__dirname, '../src/services/hardware.tsx')
    ];
    const labels = new Set<string>();
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/<Text\b[^>]*>([^<>]*?)<\/Text>/gs)) {
        const label = match[1].replace(/\s+/g, ' ').trim();
        if (label && label.length < 180 && !label.includes('{') && /[A-Za-z]/.test(label)) labels.add(label);
      }
      for (const match of source.matchAll(/\b(?:title|label|placeholder)=["']([^"']+)["']/g)) {
        if (match[1].length < 160 && /[A-Za-z]/.test(match[1])) labels.add(match[1]);
      }
    }

    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/(?:showBeBossAlert|confirm)\(\s*(['"])(.*?)\1(?:\s*,\s*(['"])(.*?)\3)?/gs)) {
        if (match[2] && /[A-Za-z]/.test(match[2])) labels.add(match[2]);
        if (match[4] && /[A-Za-z]/.test(match[4])) labels.add(match[4]);
      }
      for (const match of source.matchAll(/text:\s*(['"])(.*?)\1/g)) {
        if (match[2] && /[A-Za-z]/.test(match[2])) labels.add(match[2]);
      }
      for (const match of source.matchAll(/translateBeBossCurrent\(\s*(['"])(.*?)\1/g)) {
        if (match[2]) labels.add(match[2]);
      }
    }

    // A reviewed entry may intentionally retain the same brand or technical
    // term (for example, BeBoss, Bluetooth, WhatsApp or SMS) in every locale.
    // Validate dictionary coverage rather than requiring the displayed string
    // to differ from English. Initial/avatar and example-email placeholders are
    // not translatable interface labels.
    const intentionalLiterals = new Set(['B', 'teammate@example.com']);
    const missing: Array<{ language: string; label: string }> = [];
    for (const language of ['rw', 'fr', 'sw'] as const) {
      for (const label of labels) {
        if (intentionalLiterals.has(label)) continue;
        if (!hasReviewedTranslation(label, language)) missing.push({ language, label });
      }
    }
    expect(missing).toEqual([]);
  });
});
