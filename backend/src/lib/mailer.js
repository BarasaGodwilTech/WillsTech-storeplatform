// mailer.js — sends email through any SMTP service (Gmail, Zoho, Brevo, Resend SMTP, your host's mail server...).
// Set these in backend/.env (see .env.example):
//   SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, MAIL_FROM
const nodemailer = require('nodemailer');

let transport = null;

function isConfigured() {
  return !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function getTransport() {
  if (transport) return transport;
  const port = parseInt(process.env.SMTP_PORT, 10) || 465;
  const secure = process.env.SMTP_SECURE ? /^(1|true|yes)$/i.test(process.env.SMTP_SECURE) : port === 465;
  transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
  });
  return transport;
}

async function sendMail({ to, subject, text, html }) {
  if (!isConfigured()) throw new Error('Email sending is not configured (SMTP_* settings are missing)');
  const from = process.env.MAIL_FROM || `Will's Tech Store <${process.env.SMTP_USER}>`;
  return getTransport().sendMail({ from, to, subject, text, html });
}

module.exports = { isConfigured, sendMail };
