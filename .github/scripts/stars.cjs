// Copyright (c) 2026 PolyScope contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Keep aggregate counts only. Replacing today's observation preserves decreases
// as well as increases without recording GitHub account names or IDs.
const fs = require('node:fs');
const csv = 'docs/stars.csv';
const count = Number(process.argv[2]);
const today = new Date().toISOString().slice(0, 10);
if (!Number.isSafeInteger(count) || count < 0) throw Error('Expected a nonnegative star count');
const rows = fs.existsSync(csv)
  ? fs
      .readFileSync(csv, 'utf8')
      .trim()
      .split('\n')
      .slice(1)
      .map((line) => {
        const [date, value] = line.split(',');
        if (new Date(date).toISOString().slice(0, 10) !== date || !/^\d+$/.test(value))
          throw Error('Invalid star history');
        return [date, Number(value)];
      })
  : [];
if (rows.at(-1)?.[0] === today) rows.pop();
if (!rows.length || rows.at(-1)[1] !== count) rows.push([today, count]);
fs.writeFileSync(csv, 'date,stars\n' + rows.map((row) => row.join(',')).join('\n') + '\n');

// Scale by elapsed UTC time, including the days between observations.
const first = rows[0][0],
  last = rows.at(-1)[0];
const span = Date.parse(last) - Date.parse(first);
const max = Math.max(1, ...rows.map((row) => row[1]));
const x = (date) =>
  span ? 48 + Math.round((704 * (Date.parse(date) - Date.parse(first))) / span) : 48;
const y = (n) => 146 - Math.round((86 * n) / max);
const points = rows.map(([date, n], i) => (i ? 'H' + x(date) + 'V' : 'M48 ') + y(n)).join(' ');
const fmt = (date) =>
  new Date(date).toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
const label = count.toLocaleString('en-US') + (count === 1 ? ' star' : ' stars');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 190" width="800" height="190" role="img" aria-labelledby="title">
  <title id="title">PolyScope · ${label} · History since ${first}</title>
  <style>
    text{font:13px system-ui,sans-serif;fill:#98adc9}
    .value{font-size:21px;font-weight:650;fill:#ecf4ff}
    .title{font-size:15px;font-weight:600;fill:#e0ebfc}
  </style>
  <defs><linearGradient id="area" x2="0" y2="1"><stop stop-color="#6398ff" stop-opacity=".42"/><stop offset="1" stop-color="#6398ff" stop-opacity=".03"/></linearGradient></defs>
  <rect width="800" height="190" rx="13" fill="#101a2b"/>
  <path fill="#ffc65c" d="m35 17 3.4 7.1 7.9 1.1-5.7 5.5 1.3 7.8-6.9-3.7-6.9 3.7 1.3-7.8-5.7-5.5 7.9-1.1Z"/>
  <text x="57" y="33" class="title">Star history</text>
  <text x="772" y="35" text-anchor="end" class="value">${label}</text>
  <path d="M48 60H752 M48 103H752 M48 146H752" stroke="#2d3e57" stroke-dasharray="4 4"/>
  <g text-anchor="end"><text x="39" y="65">${max}</text><text x="39" y="151">0</text></g>
  ${
    span
      ? `<path d="${points}V146H48Z" fill="url(#area)"/>
  <path d="${points}" fill="none" stroke="#6ca2ff" stroke-width="2.5"/>
  <text x="752" y="173" text-anchor="end">${fmt(last)}</text>`
      : '<text x="400" y="94" text-anchor="middle">Tracking started ' + fmt(first) + '</text>'
  }
  <circle cx="${x(last)}" cy="${y(count)}" r="5" stroke="#101a2b" stroke-width="2" fill="#79adff"/>
  <text x="48" y="173">${fmt(first)}</text>
</svg>\n`;
fs.writeFileSync('docs/star-history.svg', svg);
