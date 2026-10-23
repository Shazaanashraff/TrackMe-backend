const { Resend } = require('resend');
const { BRAND, fromAddress } = require('./mailBrand');

// Sign-up email-verification OTP delivery. Returns false (never throws on a provider
// error) when email isn't configured or the provider refuses, so the caller can fall
// back to the dev-OTP echo outside production.
const sendVerificationEmail = async (to, otp, { expiresInMinutes = 10 } = {}) => {
  if (!process.env.RESEND_API_KEY) return false;

  const resend = new Resend(process.env.RESEND_API_KEY);

  const { data, error } = await resend.emails.send({
    from: fromAddress(),
    to,
    subject: `Verify your ${BRAND} account`,
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <style>
          body { font-family: system-ui, -apple-system, sans-serif; line-height: 1.6; color: #333; }
          .container { max-width: 500px; margin: 0 auto; padding: 20px; }
          .header { margin-bottom: 30px; }
          .code-box { background: #f5f5f5; padding: 15px; border-left: 3px solid #333; margin: 20px 0; }
          .code { font-size: 24px; font-weight: bold; letter-spacing: 2px; font-family: monospace; }
          .footer { color: #666; font-size: 12px; margin-top: 30px; border-top: 1px solid #eee; padding-top: 20px; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <p>Welcome to ${BRAND}! Please verify your email address to finish setting up your account.</p>
          </div>

          <p>Use this code to verify your email (valid for ${expiresInMinutes} minutes):</p>

          <div class="code-box">
            <div class="code">${otp}</div>
          </div>

          <p><strong>Or copy and paste this code in the verification screen.</strong></p>

          <div class="footer">
            <p>Did not create a ${BRAND} account? You can safely ignore this email.</p>
            <p>${BRAND} © ${new Date().getFullYear()}</p>
          </div>
        </div>
      </body>
      </html>
    `
  });

  if (error) {
    console.error('[Resend] sendVerificationEmail error:', JSON.stringify(error));
    return false;
  }

  console.log('[Resend] sendVerificationEmail sent, id:', data?.id);
  return true;
};

module.exports = { sendVerificationEmail };
