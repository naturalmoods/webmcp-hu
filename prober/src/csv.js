'use strict';

function csvEsc(value) {
  if (value == null) return '';
  let text = String(value);
  // Az idézőjelezés nem tiltja le az Excel/LibreOffice képletértelmezését.
  if (typeof value === 'string' && (/^\s*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text))) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

module.exports = { csvEsc };
