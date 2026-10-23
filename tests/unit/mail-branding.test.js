// Outgoing mail says "Pingo", sends from a "Pingo <address>" sender, and never
// quotes an expiry the server does not enforce.
const sent = [];
jest.mock('resend', () => ({
  Resend: class {
    constructor() {
      this.emails = {
        send: async (message) => {
          sent.push(message);
          return { data: { id: 'test-id' }, error: null };
        }
      };
    }
  }
}));

const { fromAddress } = require('../../src/utils/mailBrand');
const { sendVerificationEmail } = require('../../src/utils/verificationEmail');
const { sendPasswordResetOtpEmail } = require('../../src/utils/passwordReset');
const { sendAccountSetupEmail } = require('../../src/utils/accountSetup');

const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  sent.length = 0;
  process.env.RESEND_API_KEY = 're_test_key';
  delete process.env.RESEND_FROM;
});

afterAll(() => {
  process.env = ORIGINAL_ENV;
});

describe('fromAddress', () => {
  test('falls back to the Resend sandbox address under the Pingo display name', () => {
    expect(fromAddress()).toBe('Pingo <onboarding@resend.dev>');
  });

  test('wraps a bare RESEND_FROM address in the Pingo display name', () => {
    process.env.RESEND_FROM = 'noreply@pingo.app';
    expect(fromAddress()).toBe('Pingo <noreply@pingo.app>');
  });

  test('leaves a RESEND_FROM that already has a display name alone', () => {
    process.env.RESEND_FROM = 'Pingo Support <help@pingo.app>';
    expect(fromAddress()).toBe('Pingo Support <help@pingo.app>');
  });

  test('treats a blank RESEND_FROM as unset', () => {
    process.env.RESEND_FROM = '   ';
    expect(fromAddress()).toBe('Pingo <onboarding@resend.dev>');
  });
});

describe('mail content', () => {
  const mentionsOldBrand = (message) => /trackme/i.test(`${message.subject} ${message.html} ${message.from}`);

  test('verification email is Pingo-branded and states the expiry it was given', async () => {
    await sendVerificationEmail('rider@example.com', '123456', { expiresInMinutes: 10 });
    const [message] = sent;
    expect(message.from).toBe('Pingo <onboarding@resend.dev>');
    expect(message.subject).toBe('Verify your Pingo account');
    expect(message.html).toContain('valid for 10 minutes');
    expect(message.html).toContain('123456');
    expect(mentionsOldBrand(message)).toBe(false);
  });

  test('password-reset email is Pingo-branded', async () => {
    await sendPasswordResetOtpEmail('rider@example.com', '654321');
    const [message] = sent;
    expect(message.from).toBe('Pingo <onboarding@resend.dev>');
    expect(message.subject).toBe('Reset your Pingo password');
    expect(message.html).toContain('reset your Pingo password');
    expect(mentionsOldBrand(message)).toBe(false);
  });

  test('password-reset email quotes the expiry the caller passes, not a fixed 10 minutes', async () => {
    await sendPasswordResetOtpEmail('rider@example.com', '654321', { expiresInMinutes: 5 });
    expect(sent[0].html).toContain('valid for 5 minutes');
    expect(sent[0].html).not.toContain('valid for 10 minutes');
  });

  test.each([
    ['INVITE', 'Activate your Pingo manager account'],
    ['RESET', 'Reset your Pingo manager password']
  ])('manager %s email is Pingo-branded', async (purpose, subject) => {
    await sendAccountSetupEmail('manager@example.com', {
      link: 'https://admin.example.com/activate?token=abc',
      name: 'Sam',
      purpose
    });
    const [message] = sent;
    expect(message.from).toBe('Pingo <onboarding@resend.dev>');
    expect(message.subject).toBe(subject);
    expect(mentionsOldBrand(message)).toBe(false);
  });

  test('sends nothing, and reports false, when no email provider is configured', async () => {
    delete process.env.RESEND_API_KEY;
    await expect(sendVerificationEmail('rider@example.com', '123456')).resolves.toBe(false);
    await expect(sendPasswordResetOtpEmail('rider@example.com', '123456')).resolves.toBe(false);
    expect(sent).toHaveLength(0);
  });
});
