import { describe, expect, it } from 'vitest';
import { isLocalOcrUrl } from '../src/lib/ocr';

describe('isLocalOcrUrl', () => {
  it('recognises the local development servers', () => {
    expect(isLocalOcrUrl('http://localhost:8011')).toBe(true);
    expect(isLocalOcrUrl('http://127.0.0.1:8011')).toBe(true);
    expect(isLocalOcrUrl('http://[::1]:8011')).toBe(true);
  });

  it('treats any deployed host as remote, including Cloud Run', () => {
    expect(
      isLocalOcrUrl('https://kickabouts-ocr-akeen4rlgq-uc.a.run.app'),
    ).toBe(false);
    expect(isLocalOcrUrl('https://ocr.example.com')).toBe(false);
  });

  it('treats a malformed URL as remote, so the caller demands its key', () => {
    // Failing open here would disable the credential check on a typo.
    expect(isLocalOcrUrl('ocr-api.test')).toBe(false);
    expect(isLocalOcrUrl('')).toBe(false);
  });
});
