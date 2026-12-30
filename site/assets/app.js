/* Growth & Revenue dashboard.

   Preview build: reads the JSON produced by tools/import_sheets.py. There is
   no sign-in and no server yet - rows added through Paste live in
   localStorage only, and are drawn with a green edge so they are never
   mistaken for imported data. */

'use strict';

// ---------------------------------------------------------------- reference

// Who does what comes from the database: the contractors, who looks after
// each one, and the people on the team (Manage edits all three). Contractors
// are a filter, never a page of their own, and only tracked ones appear.
var OWNERS = {};          // person name -> { codes: [contractors they look after] }
var SALES_CODES = [];     // tracked contractor codes, e.g. AB, HFC, KPK, MAP
var CONTRACTORS = {};     // code -> { name, full, tracked, manager }

// Monthly targets per contractor, taken from the TARGET column of the old
// Weekly Overview sheets. They disagree with the KPI document (25 calls and
// 7 closes a month) and predate the new roles, so treat them as placeholders
// until the team confirms new ones.
var TARGETS = { outreach: 400, responded: 50, warm: 150, calls: 15, closed: 2 };

var CCOLOR = { AB: 'var(--orange)', HFC: 'var(--blue)', KPK: 'var(--green)', MAP: 'var(--violet)' };
var EXTRA_COLORS = ['var(--amber)', 'var(--red)', 'var(--slate)', 'var(--orange-light)'];
// A contractor added later gets the next colour in turn, always the same one.
function ccolor(code) {
  if (CCOLOR[code]) return CCOLOR[code];
  var i = SALES_CODES.filter(function (c) { return !CCOLOR[c]; }).indexOf(code);
  return EXTRA_COLORS[(i < 0 ? 0 : i) % EXTRA_COLORS.length];
}

// Names of the active people in a role, for page captions.
function namesOf(role) {
  return (S.people || []).filter(function (p) { return p.active && p.role === role; })
    .map(function (p) { return p.display_name; }).join(' & ');
}

var RESPONDED = ['Replied', 'Warm Lead', 'Scheduled DC', 'Closed'];
var WARM = ['Warm Lead', 'Scheduled DC', 'Closed'];
var CALLS = ['Scheduled DC', 'Closed'];
var FOLLOWS = ['1st Follow Up', '2nd Follow Up', '3rd Follow Up'];
var LIVE = ['Pending', 'Replied', 'Warm Lead', 'Scheduled DC'].concat(FOLLOWS);

var SCOLOR = {
  'Sent': 'var(--slate)', 'Pending': 'var(--amber)', 'Replied': 'var(--blue)',
  'Warm Lead': 'var(--violet)', 'Scheduled DC': 'var(--orange)',
  'Closed': 'var(--green)', 'Lost': 'var(--red)', 'No Response': 'var(--slate)',
  'Nurture': 'var(--amber)', '1st Follow Up': 'var(--blue)',
  '2nd Follow Up': 'var(--blue)', '3rd Follow Up': 'var(--blue)',
  'Unspecified': 'var(--empty-ink)'
};

var MONTH_LABEL = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// A handful of rows carry obviously mistyped dates (a lone row in Dec 2025,
// one in Apr, one in May). Charting them stretches the axis across a year of
// emptiness and makes six real months unreadable, so months holding fewer
// than this many rows are treated as stray and kept off the charts and the
// month picker. They are still imported, still counted in totals, and called
// out on the Data page - hidden from the axis is not the same as discarded.
var STRAY_LIMIT = 20;

// ---------------------------------------------------------------- state

var S = {
  sum: null, quality: null, logs: {}, local: [], smm: [], leads: null,
  c: 'ALL', m: 'ALL', page: 'overview', logLimit: 200
};

// The contractors this person may see: all four for admin and MGP, only their
// own for a sales person (the database enforces the same thing).
function visibleCodes() {
  if (can('seeAll')) return SALES_CODES;
  var mine = S.user && OWNERS[S.user.name];
  return mine ? mine.codes.slice() : [];
}

// The contractor picker also holds the two sales people, so a value is either
// 'ALL', a person ('P:Apple') or a contractor code.
function codes() {
  if (S.c === 'ALL') return visibleCodes();
  if (S.c.indexOf('P:') === 0) return OWNERS[S.c.slice(2)].codes;
  return [S.c];
}
function scopeLabel() {
  if (S.c === 'ALL') return can('seeAll') ? 'All four contractors' : 'Your contractors: ' + visibleCodes().join(' + ');
  if (S.c.indexOf('P:') === 0) {
    var p = S.c.slice(2);
    return p + ' · ' + OWNERS[p].codes.join(' + ');
  }
  return S.c + ' · ' + CONTRACTORS[S.c].manager;
}

function $(id) { return document.getElementById(id); }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
  });
}
function n0(v) { return (v || 0).toLocaleString('en-US'); }
function pct(a, b) { return b ? (a / b * 100) : 0; }
function pct1(a, b) { return b ? (a / b * 100).toFixed(1) + '%' : '—'; }
function monthLabel(m) {
  var p = m.split('-');
  return MONTH_LABEL[+p[1]] + ' ’' + p[0].slice(2);
}

// ---------------------------------------------------------------- filtering

function facts() {
  var out = [], f = S.sum.facts, i, r, set = codes();
  for (i = 0; i < f.length; i++) {
    r = f[i];
    if (set.indexOf(r.c) < 0) continue;
    if (S.m !== 'ALL' && r.m !== S.m) continue;
    out.push(r);
  }
  return out;
}

function tally(rows, key) {
  var map = {}, i;
  for (i = 0; i < rows.length; i++) map[rows[i][key]] = (map[rows[i][key]] || 0) + rows[i].n;
  return map;
}

function sumOf(map, keys) {
  var t = 0, i;
  for (i = 0; i < keys.length; i++) t += map[keys[i]] || 0;
  return t;
}

function totals(rows) {
  var byS = tally(rows, 's'), total = 0, i;
  for (i = 0; i < rows.length; i++) total += rows[i].n;
  return {
    outreach: total,
    responded: sumOf(byS, RESPONDED),
    warm: sumOf(byS, WARM),
    calls: sumOf(byS, CALLS),
    closed: byS['Closed'] || 0,
    lost: byS['Lost'] || 0,
    follows: sumOf(byS, FOLLOWS),
    byStatus: byS
  };
}

function monthTotals() {
  var map = {}, i;
  for (i = 0; i < S.sum.facts.length; i++) {
    map[S.sum.facts[i].m] = (map[S.sum.facts[i].m] || 0) + S.sum.facts[i].n;
  }
  return map;
}

function monthsInData() {
  var t = monthTotals();
  return Object.keys(t).filter(function (m) { return t[m] >= STRAY_LIMIT; }).sort();
}

function strayMonths() {
  var t = monthTotals();
  return Object.keys(t).filter(function (m) { return t[m] < STRAY_LIMIT; }).sort()
    .map(function (m) { return { m: m, n: t[m] }; });
}

// ---------------------------------------------------------------- charts

// opts: min (axis floor, default 0), round (axis rounding, default 100),
// dots (default true), tips (hover text per point, defaults to labels).
// A null value leaves a gap rather than being drawn as zero.
function lineChart(series, labels, opts) {
  opts = opts || {};
  var W = opts.w || 640, H = opts.h || 210, padL = 42, padR = 12, padT = 12, padB = 26;
  var floor = opts.min || 0, round = opts.round || 100, dots = opts.dots !== false;
  var tips = opts.tips || labels;
  var max = floor + 1, i, j;
  for (i = 0; i < series.length; i++)
    for (j = 0; j < series[i].values.length; j++)
      if (series[i].values[j] != null && series[i].values[j] > max) max = series[i].values[j];
  max = Math.ceil(max / round) * round || round;
  if (max <= floor) max = floor + round;

  var iw = W - padL - padR, ih = H - padT - padB;
  var stepX = labels.length > 1 ? iw / (labels.length - 1) : 0;
  var X = function (k) { return padL + k * stepX; };
  var Y = function (v) { return padT + ih - ((v - floor) / (max - floor)) * ih; };

  var svg = '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(opts.label || 'Trend chart') + '">';
  for (i = 0; i <= 4; i++) {
    var gy = padT + ih - (ih / 4) * i;
    svg += '<line class="gl" x1="' + padL + '" y1="' + gy + '" x2="' + (W - padR) + '" y2="' + gy + '"/>';
    svg += '<text class="ax" x="' + (padL - 7) + '" y="' + (gy + 3.5) + '" text-anchor="end">' + n0(Math.round(floor + (max - floor) / 4 * i)) + '</text>';
  }
  for (i = 0; i < labels.length; i++)
    if (labels[i]) svg += '<text class="ax" x="' + X(i) + '" y="' + (H - 8) + '" text-anchor="middle">' + esc(labels[i]) + '</text>';
  for (i = 0; i < series.length; i++) {
    var d = '', s = series[i], pen = false;
    for (j = 0; j < s.values.length; j++) {
      if (s.values[j] == null) { pen = false; continue; }
      d += (pen ? 'L' : 'M') + X(j).toFixed(1) + ' ' + Y(s.values[j]).toFixed(1);
      pen = true;
    }
    svg += '<path class="ln" d="' + d + '" stroke="' + s.color + '"' + (s.dash ? ' stroke-dasharray="5 4"' : '') + '/>';
    if (dots) {
      for (j = 0; j < s.values.length; j++) {
        if (s.values[j] == null) continue;
        svg += '<circle class="dot" cx="' + X(j) + '" cy="' + Y(s.values[j]) + '" r="3.2" fill="' + s.color + '"><title>' +
          esc(s.name + ' · ' + tips[j] + ': ' + n0(s.values[j])) + '</title></circle>';
      }
    }
  }
  svg += '</svg>';

  var key = '<div class="chartkey">';
  for (i = 0; i < series.length; i++)
    key += '<span><i style="background:' + series[i].color + '"></i>' + esc(series[i].name) + '</span>';
  return svg + key + '</div>';
}

function metricRows(items, opts) {
  opts = opts || {};
  var max = 0, i, html = '';
  for (i = 0; i < items.length; i++) if (items[i].value > max) max = items[i].value;
  if (opts.max) max = opts.max;
  for (i = 0; i < items.length; i++) {
    var it = items[i], w = max ? (it.value / max * 100) : 0;
    html += '<div class="mrow"><span class="lab">' + esc(it.label) + '</span>' +
      '<span class="trk"><i style="width:' + w.toFixed(1) + '%;background:' + (it.color || 'var(--orange)') + '"></i></span>' +
      '<span class="num"><b>' + n0(it.value) + '</b>' + (it.note ? ' ' + esc(it.note) : '') + '</span></div>';
  }
  return html;
}

function donut(items) {
  var total = 0, i;
  for (i = 0; i < items.length; i++) total += items[i].value;
  if (!total) return '<div class="empty">Nothing to show</div>';
  var r = 54, c = 2 * Math.PI * r, off = 0;
  var svg = '<svg viewBox="0 0 140 140" style="width:140px;height:140px;flex-shrink:0" role="img" aria-label="Status split">' +
    '<g transform="translate(70,70) rotate(-90)">';
  for (i = 0; i < items.length; i++) {
    var len = items[i].value / total * c;
    svg += '<circle r="' + r + '" fill="none" stroke="' + items[i].color + '" stroke-width="20" ' +
      'stroke-dasharray="' + len.toFixed(2) + ' ' + (c - len).toFixed(2) + '" stroke-dashoffset="' + (-off).toFixed(2) + '"><title>' +
      esc(items[i].label + ': ' + n0(items[i].value)) + '</title></circle>';
    off += len;
  }
  svg += '</g></svg>';
  var leg = '<div class="legend">';
  for (i = 0; i < items.length; i++)
    leg += '<div><i style="background:' + items[i].color + '"></i>' + esc(items[i].label) +
      '<b>' + n0(items[i].value) + '</b></div>';
  return '<div class="donut">' + svg + leg + '</div></div>';
}

function gradeClass(p) { return p >= 100 ? 'ok' : p >= 60 ? 'warn' : 'bad'; }

function kpi(label, value, sub, color) {
  return '<div class="kpi" style="--k:' + (color || 'var(--orange)') + '">' +
    '<div class="lbl">' + esc(label) + '</div>' +
    '<div class="val">' + value + '</div>' +
    '<div class="sub">' + esc(sub || '') + '</div></div>';
}

// ---------------------------------------------------------------- shared helpers

var LEAD_KEYS = ['n', 'pitched', 'pitches', 'replied', 'warm', 'calls', 'closed'];

function leadFacts(ignoreMonth) {
  var wk = ignoreMonth ? null : pickedWeek();
  return S.sum.lfacts.filter(function (r) {
    return ignoreMonth || S.m === 'ALL' || (r.m === S.m && (!wk || r.w === wk));
  });
}

function leadTotals(rows) {
  var t = {}, i, j;
  for (j = 0; j < LEAD_KEYS.length; j++) t[LEAD_KEYS[j]] = 0;
  for (i = 0; i < rows.length; i++)
    for (j = 0; j < LEAD_KEYS.length; j++) t[LEAD_KEYS[j]] += rows[i][LEAD_KEYS[j]] || 0;
  return t;
}

// Closed clients split by whether the pitch can be traced back to a lead the
// lead-gen tracker recorded. Referrals and pre-June clients cannot.
function closedSplit(rows) {
  var traced = 0, untraced = 0, i;
  for (i = 0; i < rows.length; i++) {
    if (rows[i].s !== 'Closed') continue;
    if (rows[i].t) traced += rows[i].n; else untraced += rows[i].n;
  }
  return { traced: traced, untraced: untraced };
}

function leadDays(raw) {
  var out = {}, i, d, src = raw ? S.sum.lead_logged : S.sum.lead_daily, wk = pickedWeek();
  for (i = 0; i < src.length; i++) {
    d = src[i];
    if (S.m !== 'ALL' && d.d.slice(0, 7) !== S.m) continue;
    if (wk && socialWeekOf(d.d).w !== wk) continue;
    out[d.d] = d.n;
  }
  return out;
}

function line(label, value) {
  return '<div class="tline"><span>' + esc(label) + '</span><b>' + value + '</b></div>';
}

function teamCard(name, role, lines, note) {
  return '<div class="tgcard"><h3>' + esc(name) + '<span class="who">' + esc(role) + '</span></h3>' +
    lines.map(function (l) { return line(l[0], l[1]); }).join('') +
    (note ? '<p class="note" style="margin-top:9px">' + note + '</p>' : '') + '</div>';
}

// ---------------------------------------------------------------- overview

function renderOverview() {
  var rows = facts(), t = totals(rows), lt = leadTotals(leadFacts());
  var cl = closedSplit(rows);
  var staff = can('seeAll');
  var solid = monthsInData();
  var span = S.m === 'ALL'
    ? (solid.length ? monthLabel(solid[0]) + ' – ' + monthLabel(solid[solid.length - 1]) : '—')
    : monthLabel(S.m);
  $('ovHello').textContent = 'Hello, ' + S.user.name;
  $('ovSub').textContent = greeting() + ' · ' + scopeLabel() + ' · ' + span + ' · ' + n0(t.outreach) + ' pitches' +
    (staff ? ' · ' + n0(lt.n) + ' leads sourced (leads are not split by contractor)' : '');

  var perLead = lt.pitched ? (lt.pitches / lt.pitched).toFixed(1) : null;
  $('ovKpis').innerHTML = (staff
    ? kpi('Leads sourced', n0(lt.n), (namesOf('leadgen') || 'Lead gen') + ' · ' + pct1(lt.pitched, lt.n) + ' reached sales') +
      kpi('Pitches', n0(t.outreach), perLead && S.c === 'ALL' ? perLead + ' per lead pitched' : 'lead × contractor', 'var(--slate)')
    : kpi('Pitches', n0(t.outreach), 'across ' + codes().join(' + '), 'var(--slate)') +
      kpi('Lost', n0(t.lost), pct1(t.lost, t.outreach) + ' of pitches', 'var(--red)')) +
    kpi('Responded', n0(t.responded), pct1(t.responded, t.outreach) + ' of pitches', 'var(--blue)') +
    kpi('Warm leads', n0(t.warm), pct1(t.warm, t.outreach) + ' of pitches', 'var(--violet)') +
    kpi('Discovery calls', n0(t.calls), pct1(t.calls, t.warm) + ' of warm', 'var(--amber)') +
    kpi('Closed', n0(t.closed), staff ? cl.traced + ' from lead gen · ' + cl.untraced + ' not traced' : pct1(t.closed, t.outreach) + ' of pitches', 'var(--green)');

  var months = solid.filter(function (m) { return S.m === 'ALL' || m === S.m; });
  var labels = months.map(monthLabel);
  var series = codes().map(function (code) {
    return {
      name: code + ' pitches', color: ccolor(code),
      values: months.map(function (m) {
        var n = 0, i;
        for (i = 0; i < S.sum.facts.length; i++) {
          var f = S.sum.facts[i];
          if (f.m === m && f.c === code) n += f.n;
        }
        return n;
      })
    };
  });
  if (staff) series.push({
    name: 'Leads sourced', color: 'var(--ink-2)', dash: true,
    values: months.map(function (m) {
      var n = 0;
      S.sum.lfacts.forEach(function (r) { if (r.m === m) n += r.n; });
      return n;
    })
  });
  $('ovTrend').innerHTML = months.length ? lineChart(series, labels, { w: 1100, h: 250, label: staff ? 'Pitches and leads by month' : 'Pitches by month' }) : '<div class="empty">No data</div>';
  $('ovTrendNote').textContent = months.length + ' months';

  $('ovFunnel').innerHTML = '<div class="fcols' + (staff ? ' two' : '') + '"><div>' +
    '<div class="subhead">Pitches <span class="note">every lead × contractor message</span></div>' +
    metricRows([
      { label: 'Pitched', value: t.outreach, color: 'var(--slate)' },
      { label: 'Responded', value: t.responded, color: 'var(--blue)', note: pct1(t.responded, t.outreach) },
      { label: 'Warm lead', value: t.warm, color: 'var(--violet)', note: pct1(t.warm, t.outreach) },
      { label: 'Discovery call', value: t.calls, color: 'var(--orange)', note: pct1(t.calls, t.outreach) },
      { label: 'Closed', value: t.closed, color: 'var(--green)', note: pct1(t.closed, t.outreach) }
    ], { max: t.outreach }) + '</div>' +
    (staff ? '<div><div class="subhead">Leads <span class="note">each lead counted once, by its best result</span></div>' +
    metricRows([
      { label: 'Sourced', value: lt.n, color: 'var(--slate)' },
      { label: 'Pitched', value: lt.pitched, color: 'var(--slate)', note: pct1(lt.pitched, lt.n) },
      { label: 'Responded', value: lt.replied, color: 'var(--blue)', note: pct1(lt.replied, lt.n) },
      { label: 'Warm lead', value: lt.warm, color: 'var(--violet)', note: pct1(lt.warm, lt.n) },
      { label: 'Discovery call', value: lt.calls, color: 'var(--orange)', note: pct1(lt.calls, lt.n) },
      { label: 'Closed', value: lt.closed, color: 'var(--green)', note: pct1(lt.closed, lt.n) }
    ], { max: lt.n }) + '</div>' : '') + '</div>' +
    (staff ? '<p class="note" style="margin-top:10px">Leads are grouped by the month they were sourced, pitches by the month they were sent, so a month filter can make the two columns look unrelated.</p>' : '');

  $('ovTeamCard').style.display = staff ? '' : 'none';
  if (staff) $('ovTeam').innerHTML = teamCards();

  var statusItems = Object.keys(t.byStatus).sort(function (a, b) { return t.byStatus[b] - t.byStatus[a]; })
    .map(function (k) { return { label: k, value: t.byStatus[k], color: SCOLOR[k] || 'var(--slate)' }; });
  $('ovStatus').innerHTML = donut(statusItems);

  // Volume per day actually worked - the rate view raw monthly totals hide.
  var byMonth = {}, days = {};
  for (var i = 0; i < S.sum.daily.length; i++) {
    var d = S.sum.daily[i];
    if (codes().indexOf(d.c) < 0) continue;
    var m = d.d.slice(0, 7);
    if (S.m !== 'ALL' && m !== S.m) continue;
    if (solid.indexOf(m) < 0) continue;
    byMonth[m] = (byMonth[m] || 0) + d.n;
    (days[m] = days[m] || {})[d.d] = 1;
  }
  var rateItems = Object.keys(byMonth).sort().map(function (m2) {
    var dayCount = Object.keys(days[m2]).length;
    return {
      label: monthLabel(m2), value: Math.round(byMonth[m2] / dayCount),
      color: 'var(--orange)', note: 'over ' + dayCount + 'd'
    };
  });
  $('ovRate').innerHTML = rateItems.length
    ? metricRows(rateItems) + '<p class="note" style="margin-top:12px">Dated rows only, divided by the days actually worked. A month that looks like a collapse in raw volume is often flat once you divide by days.</p>'
    : '<div class="empty">No dated rows in this selection</div>';
}

function teamCards() {
  var lt = leadTotals(leadFacts()), ld = leadDays(), dayN = Object.keys(ld).length, leadSum = 0, k;
  for (k in ld) leadSum += ld[k];

  function personFacts(set) {
    return S.sum.facts.filter(function (f) {
      return set.indexOf(f.c) >= 0 && (S.m === 'ALL' || f.m === S.m);
    });
  }
  function salesCard(name) {
    var o = OWNERS[name], t = totals(personFacts(o.codes)), cl = closedSplit(personFacts(o.codes));
    return teamCard(name, 'Sales · ' + o.codes.join(' + '), [
      ['Pitches', n0(t.outreach)],
      ['Reply rate', pct1(t.responded, t.outreach)],
      ['Discovery calls', n0(t.calls)],
      ['Closed', n0(t.closed) + (t.closed ? ' <span class="note">(' + cl.traced + ' from lead gen)</span>' : '')]
    ]);
  }

  var all = totals(personFacts(SALES_CODES));
  var sm = socialSummary();
  var noeLines = sm.platforms.map(function (p) {
    return [p.name + ' followers', p.latest == null ? '—' : n0(p.latest) +
      (p.change ? ' <span class="note">(' + (p.change > 0 ? '+' : '') + p.change + ')</span>' : '')];
  });
  noeLines.push(['Reach logged', n0(sm.reach)]);

  function active(role) {
    return (S.people || []).filter(function (p) { return p.active && p.role === role; });
  }
  var html = '';
  active('leadgen').forEach(function (p) {
    html += teamCard(p.display_name, 'Lead generation', [
      ['Leads sourced', n0(lt.n)],
      ['Per active day', dayN ? n0(Math.round(leadSum / dayN)) : '—'],
      ['Reached sales', pct1(lt.pitched, lt.n)],
      ['Produced a reply', pct1(lt.replied, lt.pitched) + ' <span class="note">of pitched</span>']
    ]);
  });
  Object.keys(OWNERS).sort().forEach(function (name) {
    if (OWNERS[name].codes.length) html += salesCard(name);
  });
  active('mgp').forEach(function (p) {
    html += teamCard(p.display_name, 'Leader · supervises sales', [
      ['Team pitches', n0(all.outreach)],
      ['Team replies', pct1(all.responded, all.outreach)],
      ['Team closes', n0(all.closed)]
    ], 'Pitches she handles herself carry her name in the Pitch Log\'s Handler column.');
  });
  active('smm').forEach(function (p) {
    html += teamCard(p.display_name, 'Brand & social media', noeLines, sm.note);
  });
  return html;
}

// ---------------------------------------------------------------- lead gen

function renderLeadGen() {
  fillSocialWeeks();
  drawUnderTicks();
  // Apple and Luzee come here to pick leads: the list, not Rey's charts.
  var listOnly = S.role === 'sales';
  $('lgStats').style.display = listOnly ? 'none' : '';
  $('lgViewOpen').hidden = !canAssign();
  if (listOnly) {
    if (!S.lgViewSet) { $('lgView').value = 'open'; S.lgViewSet = true; }
    $('lgSub').textContent = 'Rey’s leads. Assign the ones you will pitch to your contractors; they go into the Pitch Log as Pending.';
    renderLeadTable();
    return;
  }
  var rows = leadFacts(), t = leadTotals(rows), ld = leadDays();
  var dayKeys = Object.keys(ld), dayN = dayKeys.length, sum = 0, i;
  for (i = 0; i < dayKeys.length; i++) sum += ld[dayKeys[i]];
  var lwk = pickedWeek();
  var span = S.m === 'ALL' ? 'All months' : lwk ? weekName(S.m, lwk) + ' (' + weekSpan(S.m, lwk) + ')' : monthLabel(S.m);
  $('lgSub').textContent = span + ' · ' + n0(t.n) + ' leads sourced by ' + (namesOf('leadgen') || 'lead generation') + ' · ' +
    'sourced ' + (S.sum.meta.leads_first || '—') + ' to ' + (S.sum.meta.leads_last || '—');

  $('lgKpis').innerHTML =
    kpi('Leads sourced', n0(t.n), n0(dayN) + ' active days') +
    kpi('Per active day', dayN ? n0(Math.round(sum / dayN)) : '—', 'dated leads only', 'var(--slate)') +
    kpi('Reached sales', pct1(t.pitched, t.n), n0(t.pitched) + ' pitched at least once', 'var(--blue)') +
    kpi('Produced a reply', pct1(t.replied, t.pitched), n0(t.replied) + ' of ' + n0(t.pitched) + ' pitched', 'var(--violet)') +
    kpi('Warm or better', n0(t.warm), pct1(t.warm, t.pitched) + ' of pitched', 'var(--amber)') +
    kpi('Closed from leads', n0(t.closed), pct1(t.closed, t.pitched) + ' of pitched', 'var(--green)');

  // Leads per month, with the per-day rate beside it.
  var perMonth = {}, daysIn = {};
  S.sum.lfacts.forEach(function (r) { perMonth[r.m] = (perMonth[r.m] || 0) + r.n; });
  S.sum.lead_daily.forEach(function (d) { var m = d.d.slice(0, 7); daysIn[m] = (daysIn[m] || 0) + 1; });
  $('lgMonths').innerHTML = metricRows(Object.keys(perMonth).sort().map(function (m) {
    return {
      label: monthLabel(m), value: perMonth[m], color: m === S.m ? 'var(--orange)' : 'var(--slate)',
      note: daysIn[m] ? '≈ ' + Math.round(perMonth[m] / daysIn[m]) + '/day' : ''
    };
  }));

  // How big is a day? If most days land on the same total, it is a quota
  // being filled, not a count of what was found.
  var logged = leadDays(true), size = {}, total = 0;
  Object.keys(logged).forEach(function (d) { size[logged[d]] = (size[logged[d]] || 0) + 1; total++; });
  var top = Object.keys(size).sort(function (a, b) { return size[b] - size[a]; }).slice(0, 6);
  var topShare = top.slice(0, 2).reduce(function (a, k) { return a + size[k]; }, 0);
  $('lgCadence').innerHTML = top.length
    ? metricRows(top.map(function (k) { return { label: k + ' rows', value: size[k], note: 'days', color: 'var(--orange)' }; })) +
      '<p class="note" style="margin-top:12px">' + (top.length > 1 && topShare / total > 0.5
        ? 'On <b>' + pct1(topShare, total) + '</b> of active days the total is exactly ' + top[0] + (top[1] ? ' or ' + top[1] : '') +
          '. That looks like a daily quota being met rather than a count of what was found. Worth confirming whether it is a target or a cap — if it is a cap, volume tells us nothing about effort. Counted as rows typed, before duplicate links were removed.'
        : 'Daily totals vary, which is what a count of leads actually found would look like. Counted as rows typed, before duplicate links were removed.') + '</p>'
    : '<div class="empty">No dated leads in this selection</div>';

  // Where do good leads come from?
  var plats = {};
  rows.forEach(function (r) {
    var e = plats[r.p] = plats[r.p] || { n: 0, pitched: 0, replied: 0, warm: 0, calls: 0, closed: 0 };
    ['n', 'pitched', 'replied', 'warm', 'calls', 'closed'].forEach(function (k) { e[k] += r[k] || 0; });
  });
  var names = Object.keys(plats).sort(function (a, b) { return plats[b].n - plats[a].n; });
  var html = '<thead><tr><th>Lead platform</th><th class="num">Leads</th><th class="num">Pitched</th>' +
    '<th class="num">Replied</th><th class="num">Reply rate</th><th class="num">Warm</th><th class="num">Calls</th>' +
    '<th class="num">Closed</th></tr></thead><tbody>';
  var best = null, closer = null, totalClosed = 0, silent = [];
  names.forEach(function (nm) {
    var e = plats[nm], rr = pct(e.replied, e.pitched);
    totalClosed += e.closed;
    if (e.pitched >= 200 && (!best || rr > best.rr)) best = { name: nm, rr: rr, closed: e.closed };
    if (!closer || e.closed > closer.closed) closer = { name: nm, rr: rr, closed: e.closed };
    if (e.pitched >= 100 && e.replied === 0) silent.push(nm + ' (' + n0(e.pitched) + ' pitched)');
    html += '<tr><td class="tight"><b>' + esc(nm) + '</b></td><td class="num">' + n0(e.n) + '</td>' +
      '<td class="num">' + n0(e.pitched) + '</td><td class="num">' + n0(e.replied) + '</td>' +
      '<td class="num ' + (rr >= 8 ? 'ok' : rr >= 3 ? 'warn' : '') + '">' + rr.toFixed(1) + '%</td>' +
      '<td class="num">' + n0(e.warm) + '</td><td class="num">' + n0(e.calls) + '</td>' +
      '<td class="num">' + n0(e.closed) + '</td></tr>';
  });
  $('lgPlat').innerHTML = names.length ? html + '</tbody>' : '<tbody><tr><td class="empty">No leads in this selection</td></tr></tbody>';
  var note = '';
  if (best) note += 'Best reply rate at meaningful volume: <b>' + esc(best.name) + '</b> at ' + best.rr.toFixed(1) + '%. ';
  if (closer && closer.closed > 0 && totalClosed) {
    note += '<b>' + esc(closer.name) + '</b> produced <b>' + n0(closer.closed) + '</b> of the ' + n0(totalClosed) +
      ' closed leads at a ' + closer.rr.toFixed(1) + '% reply rate' +
      (best && best.name !== closer.name ? ', where ' + esc(best.name) + ' closed ' + n0(best.closed) : '') +
      '. Replies are not the goal — read the Closed column first. ';
  }
  if (silent.length) note += 'No replies at all from: <b>' + esc(silent.join(', ')) + '</b> — sourcing there is effort with no return so far.';
  $('lgPlatNote').innerHTML = note;

  // Each lead goes to how many contractors?
  var fan = S.sum.lead_fan, fanTotal = 0, fanItems = [];
  Object.keys(fan).forEach(function (k) { fanTotal += fan[k]; });
  Object.keys(fan).sort(function (a, b) { return b - a; }).forEach(function (k) {
    fanItems.push({
      label: k === '0' ? 'Never pitched' : k + (k === '1' ? ' contractor' : ' contractors'),
      value: fan[k], color: k === '0' ? 'var(--red)' : 'var(--blue)', note: pct1(fan[k], fanTotal)
    });
  });
  $('lgFan').innerHTML = metricRows(fanItems) +
    '<p class="note" style="margin-top:12px">Averaging <b>' + (t.pitched ? (t.pitches / t.pitched).toFixed(1) : '—') +
    '</b> pitches per lead pitched. Most leads go to all four contractors, so one lead sourced is roughly four messages sent. Whether that is deliberate — and who decides which contractors get which lead — is still to be confirmed.</p>';

  // Completeness of the tracker itself.
  var q = S.quality.leads, n = q.imported || 1;
  $('lgQuality').innerHTML = metricRows([
    { label: 'Job link', value: Math.round(pct(q.with_link, n)), color: 'var(--green)', note: '%' },
    { label: 'Company', value: Math.round(pct(q.with_company, n)), color: 'var(--blue)', note: '%' },
    { label: 'Compensation', value: Math.round(pct(q.with_compensation, n)), color: 'var(--blue)', note: '%' },
    { label: 'Email', value: Math.round(pct(q.with_email, n)), color: 'var(--amber)', note: '%' }
  ], { max: 100 }) +
    '<p class="note" style="margin-top:12px">' + n0(q.duplicates_removed) + ' duplicate job links were collapsed to one lead on import, ' +
    n0(q.undated) + ' leads had no date and were placed on the first of their month, and <b>' + n0(q.never_pitched) +
    '</b> leads have never been pitched. The job link is what ties a lead to the Sales logs, which is why it matters most.</p>';

  renderLeadTable();
}

// ---- the lead list, 150 at a time
// The database filters and pages the leads (migration 0016), so the site never
// holds all of them. S.lq is what is loaded for the current filters:
//   { key, rows, total, loaded, loading, error }

var LEAD_PAGE = 150;

function leadFilters() {
  var view = $('lgView').value || 'all', wk = pickedWeek(), wr = wk ? weekRange(S.m, wk) : null;
  return {
    view: view, q: ($('lgQ').value || '').trim(), month: S.m === 'ALL' ? null : S.m,
    from: wr ? wr.from : null, to: wr ? wr.to : null,
    under: (S.lgUnder || []).length ? S.lgUnder.slice().sort() : null,
    codes: view === 'open' ? visibleCodes() : null, sort: leadSort(view)
  };
}

// Oldest or newest first, per list. "Open for my contractors" starts oldest
// first (the leads that have waited longest), every other list newest first;
// a pick in the Sort box is remembered in this browser, for that list.
function leadSort(view) {
  var picked = recall('gr-lead-sort', {}) || {};
  return picked[view] === 'old' || picked[view] === 'new' ? picked[view] : (view === 'open' ? 'old' : 'new');
}
function leadKey() { return JSON.stringify(leadFilters()); }

// contractors in the usual order (AB, HFC, KPK, MAP), any others after
function prepLead(l) {
  var order = function (a, b) {
    var i = SALES_CODES.indexOf(a), j = SALES_CODES.indexOf(b);
    return (i < 0 ? 99 : i) - (j < 0 ? 99 : j) || (a < b ? -1 : 1);
  };
  l.pc.sort(order); l.xc.sort(order);
  return l;
}

// First page for new filters (more = false), or the next 150.
function loadLeadPage(more) {
  var key = leadKey(), f = leadFilters();
  if (!more || !S.lq || S.lq.key !== key) { S.lq = { key: key, rows: [], total: 0, loaded: false }; S.leadSel = {}; }
  var lq = S.lq, seq = S.lqSeq = (S.lqSeq || 0) + 1;
  lq.loading = true; lq.error = null;
  if (lq.loaded) drawLeadTable();
  f.offset = lq.rows.length; f.limit = LEAD_PAGE;
  dbLeadPage(f).then(function (res) {
    if (seq !== S.lqSeq || S.lq !== lq) return;           // filters changed meanwhile
    lq.rows = lq.rows.concat(res.rows.map(prepLead));
    lq.total = Math.max(res.total, lq.rows.length);
    lq.loaded = true; lq.loading = false;
  }).catch(function (e) {
    if (seq !== S.lqSeq || S.lq !== lq) return;
    lq.loaded = true; lq.loading = false; lq.error = e.message || String(e);
  }).then(function () { if (S.page === 'leadgen' && S.lq === lq) drawLeadTable(); });
}

// Fetch given leads again after a change and put each back where it was;
// one that is gone (deleted) leaves the list.
async function refreshLeads(ids) {
  S.lqUse = null;
  if (S.page === 'leadgen') leadUsage();
  if (!S.lq || !ids.length) return;
  var lq = S.lq, res;
  try { res = await dbLeadPage({ view: 'all', ids: ids, limit: ids.length }); } catch (e) { return; }
  var fresh = {};
  res.rows.forEach(function (l) { fresh[l.id] = prepLead(l); });
  lq.rows = lq.rows.filter(function (l) {
    if (ids.indexOf(l.id) >= 0 && !fresh[l.id]) { lq.total--; delete (S.leadSel || {})[l.id]; return false; }
    return true;
  }).map(function (l) { return fresh[l.id] || l; });
  if (S.page === 'leadgen' && S.lq === lq) drawLeadTable();
}

// A lead added (or brought back): show it at the top, or at its old place,
// if it matches the filters in use.
async function insertLead(id, at) {
  S.lqUse = null;
  if (S.page === 'leadgen') leadUsage();
  if (!S.lq) return;
  var lq = S.lq, f = leadFilters(), res;
  f.ids = [id]; f.limit = 1;
  try { res = await dbLeadPage(f); } catch (e) { return; }
  if (!res.rows.length || lq.rows.some(function (l) { return l.id === id; })) return;
  lq.rows.splice(Math.min(at || 0, lq.rows.length), 0, prepLead(res.rows[0]));
  lq.total++;
  if (S.page === 'leadgen' && S.lq === lq) drawLeadTable();
}

// "Pitched under" tick boxes: only leads pitched (or assigned) under any of
// the contractors ticked. None ticked: no filter.
function drawUnderTicks() {
  var box = $('lgUnder'), have = (S.lgUnder || []).join(',');
  if (box.dataset.codes === SALES_CODES.join(',') + '|' + have) return;
  box.dataset.codes = SALES_CODES.join(',') + '|' + have;
  box.innerHTML = '<span class="lbl">Pitched under</span>' + SALES_CODES.map(function (c) {
    return '<label class="tick"><input type="checkbox" value="' + esc(c) + '"' + ((S.lgUnder || []).indexOf(c) >= 0 ? ' checked' : '') + '> ' + esc(c) + '</label>';
  }).join('');
  box.querySelectorAll('input').forEach(function (b) {
    b.onchange = function () {
      S.lgUnder = [].slice.call(box.querySelectorAll('input:checked')).map(function (x) { return x.value; });
      box.dataset.codes = SALES_CODES.join(',') + '|' + S.lgUnder.join(',');
      renderLeadTable();
    };
  });
}

function renderLeadTable() {
  leadUsage();
  $('lgSort').value = leadSort($('lgView').value || 'all');
  if (!S.lq || S.lq.key !== leadKey()) {
    $('lgTable').innerHTML = '<tbody><tr><td class="loadnote">Loading leads…</td></tr></tbody>';
    $('lgCount').textContent = '';
    $('lgMore').style.display = 'none';
    loadLeadPage(false);
    return;
  }
  drawLeadTable();
}

// "2026-12-21" -> "12-21-26": short enough to sit on one line with "2 days ago".
function shortDay(d) { return d ? d.slice(5, 7) + '-' + d.slice(8, 10) + '-' + d.slice(2, 4) : '—'; }

// The best thing that has come of a lead so far. Shown in the Edit and
// Assign boxes rather than as a column, so the table stays narrow.
function bestLine(l) {
  return '<div class="lbest">Best result so far: ' + (l.bo ? '<span class="chip" style="color:' + (SCOLOR[l.bo] || 'var(--muted)') +
    '"><i></i>' + esc(l.bo) + '</span>' : '<span class="note">not pitched yet</span>') + '</div>';
}

function drawLeadTable() {
  var lq = S.lq;
  if (!lq.loaded) return;
  if (!S.leadSel) S.leadSel = {};
  var view = $('lgView').value;
  var assign = canAssign(), edit = can('editLeads'), dels = !edit && canDeleteLead();
  // The database's order, as the Sort box asks (see leadSort).
  var shown = lq.rows;
  S.shownLeads = shown;
  $('lgCount').textContent = n0(lq.total) + (lq.total === 1 ? ' lead' : ' leads') +
    (shown.length < lq.total ? ' · showing ' + n0(shown.length) : '');
  var allTicked = shown.length && shown.every(function (l) { return S.leadSel[l.id]; });
  var html = '<thead><tr>' + (assign ? '<th class="tight"><input type="checkbox" id="lgAll" aria-label="Tick all shown"' + (allTicked ? ' checked' : '') + '></th>' : '') +
    '<th>Sourced</th><th>Company</th><th>Role</th><th>Platform</th><th>Compensation</th>' +
    '<th>Pitched under</th><th></th></tr></thead><tbody>';
  shown.forEach(function (l, i) {
    html += '<tr' + (S.leadSel[l.id] ? ' class="sel"' : '') + '>' +
      (assign ? '<td class="tight"><input type="checkbox" data-li="' + i + '"' + (S.leadSel[l.id] ? ' checked' : '') + ' aria-label="Tick lead"></td>' : '') +
      '<td class="tight lday">' + shortDay(l.d) + ' <span' + (!l.inf && daysAgo(l.d) === 0 ? ' class="today"' : '') + '>· ' + (l.inf ? 'inferred' : agoText(l.d)) + '</span></td>' +
      '<td class="lco">' + (l.co ? esc(l.co) : '<span class="note">—</span>') + '</td>' +
      '<td>' + (l.l ? '<a class="lnk" href="' + esc(l.l) + '" target="_blank" rel="noopener" title="' + esc(l.r || '') + '"><span class="trunc">' + esc(l.r || 'link') + '</span></a>'
        : '<span class="trunc" title="' + esc(l.r || '') + '">' + esc(l.r || '—') + '</span>') +
        noteLink(l, i) + '</td>' +
      '<td class="tight">' + esc(l.p || '—') + '</td>' +
      '<td class="tight">' + (l.cp ? '<span class="trunc cp" title="' + esc(l.cp) + '">' + esc(l.cp) + '</span>' : '<span class="note">—</span>') + '</td>' +
      '<td class="tight pu">' + pitchedUnder(l) + '</td>' +
      '<td class="tight lact"><button class="btn sm xbtn" data-lv="' + i + '" title="View lead and notes" aria-label="View lead and notes">' + EYE + '</button>' +
        (edit ? ' <button class="btn sm" data-le="' + i + '">Edit</button>' : '') +
        (canDeleteLead() ? ' <button class="btn sm danger xbtn" data-ld="' + i + '" title="Delete lead" aria-label="Delete lead"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' : '') +
        '</td></tr>';
  });
  $('lgTable').classList.toggle('edits', edit);
  $('lgTable').classList.toggle('dels', dels);
  $('lgTable').innerHTML = shown.length ? html + '</tbody>'
    : '<tbody><tr><td class="empty">' + (lq.error ? 'Could not load the leads: ' + esc(lq.error)
      : view === 'open' ? 'Nothing open for your contractors here. Every lead has been assigned or passed on.' : 'No leads match') + '</td></tr></tbody>';
  var t = $('lgTable');
  t.querySelectorAll('button[data-le]').forEach(function (b) { b.onclick = function () { openLead(S.shownLeads[+this.dataset.le]); }; });
  t.querySelectorAll('button[data-ld]').forEach(function (b) { b.onclick = function () { deleteLead(S.shownLeads[+this.dataset.ld]); }; });
  t.querySelectorAll('[data-lv]').forEach(function (b) { b.onclick = function () { openView(S.shownLeads[+this.dataset.lv]); }; });
  t.querySelectorAll('button[data-rx]').forEach(function (b) { b.onclick = function () { reopenLead(leadById(this.dataset.lid), this.dataset.rx); }; });
  t.querySelectorAll('input[data-li]').forEach(function (b) {
    b.onchange = function () {
      var l = S.shownLeads[+this.dataset.li];
      if (this.checked) S.leadSel[l.id] = 1; else delete S.leadSel[l.id];
      this.closest('tr').classList.toggle('sel', this.checked);
      leadBar();
    };
  });
  if ($('lgAll')) $('lgAll').onchange = function () {
    var on = this.checked;
    S.shownLeads.forEach(function (l) { if (on) S.leadSel[l.id] = 1; else delete S.leadSel[l.id]; });
    drawLeadTable();
  };
  leadBar();
  var left = lq.total - shown.length;
  $('lgMore').style.display = left > 0 ? '' : 'none';
  $('lgMore').disabled = !!lq.loading;
  $('lgMore').textContent = lq.loading ? 'Loading…' : left > LEAD_PAGE ? 'Load ' + LEAD_PAGE + ' more' : 'Load the last ' + n0(left);
}

// How far each lead in the month picked has been used: pitched or passed on
// for none, some or all of the contractors. The goal is that every lead is used.
// Counted by the database (gr_lead_usage), for the month picked.
function leadUsage() {
  var wk = pickedWeek(), wr = wk ? weekRange(S.m, wk) : null, key = S.m + (wk ? '#' + wk : '');
  if (!S.lqUse || S.lqUse.key !== key) {
    var mine = S.lqUse = { key: key, data: null };
    dbLeadUsage(S.m === 'ALL' ? null : S.m, wr).then(function (u) {
      mine.data = u;
      if (S.lqUse === mine && S.page === 'leadgen') leadUsage();
    }).catch(function (e) { if (window.console) console.error(e); });
  }
  newToday();
  var u = S.lqUse.data;
  if (!u) { if (!$('lgUse').innerHTML) $('lgUse').innerHTML = '<div class="loadnote">Counting…</div>'; return; }
  $('lgUse').innerHTML =
    kpi('Not used yet', n0(u.waiting), u.oldest ? 'oldest sourced ' + u.oldest + ', ' + agoText(u.oldest) : 'none waiting', 'var(--red)') +
    kpi('Partly used', n0(u.partly), pct1(u.partly, u.leads) + ' of leads · some contractors still open', 'var(--amber)') +
    kpi('Fully used', n0(u.fully), pct1(u.fully, u.leads) + ' of leads · all ' + u.contractors + ' contractors pitched or passed', 'var(--green)');
}

// ---- new today: how many leads Rey sourced today (and yesterday), so the
// team reviews the newest first. Read again whenever the usage counts are
// (a lead added, assigned or deleted), and when the day changes.

function localISO(back) {
  var d = new Date(); d.setDate(d.getDate() - (back || 0));
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function countDays(rows, day) { return rows.filter(function (l) { return l.d === day; }).length; }

function newToday() {
  var today = localISO(0), sales = S.role === 'sales';
  if (!S.lqNew || S.lqNew.use !== S.lqUse || S.lqNew.day !== today) {
    var mine = S.lqNew = { use: S.lqUse, day: today, data: null };
    // Newest first, so today's and yesterday's leads are the first rows; 300
    // is several days of Rey's work.
    var jobs = [dbLeadPage({ view: 'all', sort: 'new', limit: 300 })];
    if (sales) jobs.push(dbLeadPage({ view: 'open', codes: visibleCodes(), sort: 'new', limit: 300 }));
    Promise.all(jobs).then(function (res) {
      var all = res[0].rows;
      mine.data = { today: countDays(all, today), yesterday: countDays(all, localISO(1)),
        open: sales ? countDays(res[1].rows, today) : null };
      if (S.lqNew === mine && S.page === 'leadgen') drawNewToday();
    }).catch(function (e) { if (window.console) console.error(e); });
  }
  drawNewToday();
}

function drawNewToday() {
  var box = $('lgNew'), n = S.lqNew && S.lqNew.data;
  if (!n) { box.hidden = true; return; }
  var plural = function (k) { return n0(k) + (k === 1 ? ' lead' : ' leads'); };
  box.hidden = false;
  box.innerHTML = '<i class="dot"></i>' +
    (n.today ? '<b>New today: ' + plural(n.today) + '</b>' : '<b>No new leads yet today</b>') +
    (n.open != null && n.today ? ' · ' + n0(n.open) + ' still open for your contractors' : '') +
    ' · yesterday ' + n0(n.yesterday) +
    (n.today || n.yesterday ? ' <button class="linkbtn" id="lgNewShow" type="button">Show newest first</button>' : '');
  if ($('lgNewShow')) $('lgNewShow').onclick = function () {
    var view = S.role === 'sales' ? 'open' : 'all';
    var picked = recall('gr-lead-sort', {}) || {};
    picked[view] = 'new';
    store('gr-lead-sort', picked);
    $('lgView').value = view; $('lgQ').value = '';
    renderLeadTable();
  };
}

// ---------------------------------------------------------------- assigning leads

// Rey's leads are never used up by one person. Apple assigning a lead to HFC
// shows on it for everyone ("Pitched under: HFC (pending)") and leaves it open
// for AB, KPK and MAP. Each lead's st maps a contractor code to
//   { k:'p', n, pd, d, h, b }  in the Pitch Log (pitches, how many still Pending, ...)
//   { k:'x', id, d, h, why }   marked not a fit
// and a contractor missing from st is still open.

function canAssign() { return S.role === 'sales' || can('seeAll'); }
// Rey, MGP and the admin edit and delete leads; Apple and Luzee may delete
// one (a bad company, a role that is gone) but not edit it.
function canDeleteLead() { return can('editLeads') || S.role === 'sales'; }
function leadOpenFor(l, list) { return list.filter(function (c) { return !l.st[c]; }); }
// Whole calendar days between a date and today, on this computer's calendar.
// Counting hours and rounding made a lead from this morning read "1 day ago"
// by the afternoon.
function daysAgo(iso) {
  var now = new Date(), today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  var p = String(iso).split('-'), then = Date.UTC(+p[0], +p[1] - 1, +p[2]);
  return Math.max(0, Math.round((today - then) / 864e5));
}
function agoText(iso) { var n = daysAgo(iso); return n === 0 ? 'today' : n === 1 ? '1 day ago' : n + ' days ago'; }

// The Pitched under cell: who has it, which are still Pending, who passed.
function pitchedUnder(l) {
  var html = l.pc.map(function (c) {
    var s = l.st[c], pend = s.pd && s.pd === s.n;
    var who = s.h ? nameOf(s.h) : '';
    return '<span title="' + esc(c + ': ' + (pend ? 'assigned, not sent yet' : n0(s.n - (s.pd || 0)) + (s.n - (s.pd || 0) === 1 ? ' pitch' : ' pitches')) +
      (who ? ' · ' + who : '') + ' · since ' + s.d) + '">' + esc(c) + (pend ? ' <em class="pend">(pending)</em>' : '') + '</span>';
  }).join(', ');
  if (!l.pc.length && !l.xc.length) html = '<span class="bad">not yet</span>';
  if (l.xc.length) {
    html += '<span class="sub">not a fit: ' + l.xc.map(function (c) {
      var s = l.st[c], tip = c + ': not a fit' + (s.h ? ', marked by ' + nameOf(s.h) : '') + ' on ' + s.d + (s.why ? ' · ' + s.why : '');
      return canReopen(c)
        ? '<button type="button" class="linkbtn" data-rx="' + c + '" data-lid="' + l.id + '" title="' + esc(tip + ' · click to reopen') + '">' + c + '</button>'
        : '<span title="' + esc(tip) + '">' + c + '</span>';
    }).join(', ') + '</span>';
  }
  return html;
}
function canReopen(c) { return can('seeAll') || (S.role === 'sales' && visibleCodes().indexOf(c) >= 0); }

function leadById(id) {
  id = +id;
  return ((S.lq && S.lq.rows) || []).filter(function (l) { return l.id === id; })[0] || null;
}

// The bar above the table while leads are ticked.
function leadBar() {
  var n = Object.keys(S.leadSel || {}).length;
  $('lgBar').classList.toggle('on', n > 0);
  $('lgSel').textContent = n + (n === 1 ? ' lead ticked' : ' leads ticked');
}

// ---- the lead view: everything about one lead, and the team's notes on it

var EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';

// In the Role cell: a link to the notes rather than the notes themselves,
// which can be long. Rey's note counts as one.
function noteLink(l, i) {
  var n = (l.nt ? 1 : 0) + (l.nn || 0);
  return n ? '<button type="button" class="linkbtn lnotes" data-lv="' + i + '">' + (n === 1 ? 'View note' : 'View notes (' + n + ')') + '</button>' : '';
}

// Who can add notes: everyone who works the leads (the database checks too).
function canNote() { return ['admin', 'mgp', 'leadgen', 'sales'].indexOf(S.role) >= 0; }

function noteWhen(iso) {
  var d = new Date(iso), mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
  return d.getDate() + ' ' + mon + (d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : '') + ', ' +
    d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

function openView(lead) {
  S.viewing = { lead: lead, notes: null, err: null, editing: null };
  $('vwAdd').value = ''; $('vwMsg').textContent = '';
  $('vwAddBox').hidden = !canNote();
  $('vwAssign').hidden = !canAssign();
  $('vwEdit').hidden = !can('editLeads');
  drawView();
  $('viewModal').classList.add('on');
  loadViewNotes();
}
function closeView() { $('viewModal').classList.remove('on'); S.viewing = null; }

async function loadViewNotes() {
  var v = S.viewing;
  try { v.notes = await dbLeadNotes(v.lead.id); v.err = null; } catch (e) { v.err = e.message || String(e); }
  if (S.viewing === v) drawView();
}

function viewStatus(l, c) {
  var s = l.st[c];
  if (!s) return '<span class="note">open</span>';
  if (s.k === 'x') return '<span class="bad">not a fit</span>' + (s.why ? ': ' + esc(s.why) : '') + '<span class="sub">marked' + (s.h ? ' by ' + esc(nameOf(s.h)) : '') + ' on ' + esc(s.d) + '</span>';
  var sent = s.n - (s.pd || 0);
  return (sent ? n0(sent) + (sent === 1 ? ' pitch' : ' pitches') + (s.pd ? ' + ' + s.pd + ' pending' : '') : '<em class="pend">assigned, pending</em>') +
    '<span class="sub">' + (s.h ? esc(nameOf(s.h)) + ' · ' : '') + 'since ' + esc(s.d) + '</span>';
}

function drawView() {
  var v = S.viewing;
  if (!v) return;
  var l = v.lead, me = S.user && S.user.id, admin = S.role === 'admin';
  $('vwTitle').textContent = l.co || 'Lead';
  var html = '<div class="vhead">' +
    (l.l ? '<a class="lnk" href="' + esc(l.l) + '" target="_blank" rel="noopener"><b>' + esc(l.r || 'Open the job post') + '</b></a>' : '<b>' + esc(l.r || 'No role') + '</b>') +
    '<span class="sub">' + [esc(l.p || '—'), l.cp ? esc(l.cp) : null, 'sourced ' + esc(l.d) + (l.inf ? ' (inferred)' : ' · ' + agoText(l.d))]
      .filter(Boolean).join(' · ') + '</span>' +
    (l.n || l.e ? '<span class="sub">Contact: ' + esc([l.n, l.e].filter(Boolean).join(' · ')) + '</span>' : '') + '</div>';
  var codes = SALES_CODES.length ? SALES_CODES : Object.keys(l.st);
  html += '<div class="vgrid">' + codes.map(function (c) { return '<div><b>' + esc(c) + '</b><div>' + viewStatus(l, c) + '</div></div>'; }).join('') + '</div>';
  html += bestLine(l);
  if (l.nt) html += '<div class="asnote"><b>Note from lead generation</b><p>' + esc(l.nt) + '</p></div>';
  html += '<h4 class="vnh4">Team notes</h4>';
  if (v.err) html += '<p class="note">Could not load the notes: ' + esc(v.err) + '</p>';
  else if (!v.notes) html += '<p class="note">Loading notes…</p>';
  else if (!v.notes.length) html += '<p class="note">No team notes yet.</p>';
  else html += v.notes.map(function (n) {
    var mine = n.author === me, acts = '';
    if (mine && v.editing !== n.id) acts += '<button type="button" class="linkbtn" data-ne="' + n.id + '">Edit</button>';
    if ((mine || admin) && v.editing !== n.id) acts += '<button type="button" class="linkbtn" data-nr="' + n.id + '">Remove</button>';
    return '<div class="vnote"><div class="vnmeta"><span><b>' + esc(mine ? 'You' : nameOf(n.author)) + '</b> added a note · ' + noteWhen(n.created_at) +
      (n.edited_at ? ' <span class="note">(edited)</span>' : '') + '</span><span class="vnacts">' + acts + '</span></div>' +
      (v.editing === n.id
        ? '<textarea class="f" id="vwEditBox" maxlength="1000" rows="3">' + esc(n.body) + '</textarea>' +
          '<div class="vnacts" style="margin-top:6px"><button type="button" class="btn sm primary" data-ns="' + n.id + '">Save</button><button type="button" class="btn sm" data-nc="1">Cancel</button></div>'
        : '<p>' + esc(n.body) + '</p>') + '</div>';
  }).join('');
  var body = $('vwBody');
  body.innerHTML = html;
  body.querySelectorAll('[data-ne]').forEach(function (b) { b.onclick = function () { v.editing = +this.dataset.ne; drawView(); var t = $('vwEditBox'); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } }; });
  body.querySelectorAll('[data-nc]').forEach(function (b) { b.onclick = function () { v.editing = null; drawView(); }; });
  body.querySelectorAll('[data-ns]').forEach(function (b) { b.onclick = function () { saveNoteEdit(+this.dataset.ns, this); }; });
  body.querySelectorAll('[data-nr]').forEach(function (b) { b.onclick = function () { removeNote(+this.dataset.nr); }; });
}

async function addNote() {
  var v = S.viewing, text = $('vwAdd').value.trim();
  if (!v) return;
  if (!text) { $('vwMsg').textContent = 'Write the note first.'; return; }
  $('vwAddBtn').disabled = true; $('vwMsg').textContent = '';
  try {
    var n = await dbAddLeadNote(v.lead.id, text);
    if (v.notes) v.notes.push(n);
    $('vwAdd').value = '';
    if (S.viewing === v) drawView();
    refreshLeads([v.lead.id]);
  } catch (e) { $('vwMsg').textContent = 'Could not add the note: ' + (e.message || e); }
  $('vwAddBtn').disabled = false;
}

async function saveNoteEdit(id, btn) {
  var v = S.viewing, text = ($('vwEditBox').value || '').trim();
  if (!text) { $('vwMsg').textContent = 'A note cannot be empty. Use Remove instead.'; return; }
  btn.disabled = true;
  try {
    var n = await dbChangeLeadNote(id, { body: text });
    v.notes = v.notes.map(function (x) { return x.id === id ? n : x; });
    v.editing = null; $('vwMsg').textContent = '';
  } catch (e) { $('vwMsg').textContent = 'Could not save: ' + (e.message || e); btn.disabled = false; return; }
  if (S.viewing === v) drawView();
}

async function removeNote(id) {
  var v = S.viewing;
  try { await dbChangeLeadNote(id, { deleted_at: new Date().toISOString() }); }
  catch (e) { $('vwMsg').textContent = 'Could not remove: ' + (e.message || e); return; }
  v.notes = v.notes.filter(function (x) { return x.id !== id; });
  if (S.viewing === v) drawView();
  refreshLeads([v.lead.id]);
  toast('Note removed.', 'Undo', async function () {
    try { await dbChangeLeadNote(id, { deleted_at: null }); } catch (e) { toast('Could not undo: ' + (e.message || e)); return; }
    if (S.viewing === v) loadViewNotes();
    refreshLeads([v.lead.id]);
    toast('Note put back.');
  });
}

// ---- the Assign dialog, for one lead or every ticked one

function openAssign(list) {
  S.assigning = list;
  var mine = visibleCodes(), one = list.length === 1 ? list[0] : null;
  $('asTitle').textContent = one ? 'Assign lead' : 'Assign ' + list.length + ' leads';
  $('asWhat').innerHTML = one
    ? '<b>' + esc(one.co || 'No company') + '</b> · ' + esc(one.r || 'no role') + '<span class="sub">' + esc(one.p || '—') + ' · sourced ' + esc(one.d) + '</span>' + bestLine(one)
    : list.length + ' leads. A contractor that already has a lead (assigned, pitched or not a fit) is left out for that lead.';
  var noted = list.filter(function (l) { return l.nt; });
  if (noted.length) $('asWhat').innerHTML += '<div class="asnote"><b>' + (one ? 'Note from lead generation' : noted.length === 1 ? '1 of these has a note' : noted.length + ' of these have a note') + '</b>' +
    noted.map(function (l) { return '<p>' + (one ? '' : '<i>' + esc(l.co || 'No company') + ':</i> ') + esc(l.nt) + '</p>'; }).join('') + '</div>';
  $('asCodes').innerHTML = mine.map(function (c) {
    var s = one && one.st[c], taken = '';
    if (s && s.k === 'p') taken = (s.pd === s.n ? 'assigned' : 'pitched') + (s.h ? ' by ' + nameOf(s.h) : '') + ', ' + s.d;
    if (s && s.k === 'x') taken = 'not a fit' + (s.why ? ': ' + s.why : '');
    return '<label class="qtick' + (taken ? ' taken' : '') + '"><input type="checkbox" value="' + c + '"' + (taken ? ' disabled' : '') + '> ' + c +
      (taken ? '<small>' + esc(taken) + '</small>' : '') + '</label>';
  }).join('') || '<span class="note">You have no contractors to assign to.</span>';
  $('asWhy').value = ''; $('asMsg').textContent = '';
  $('asSave').disabled = $('asSent').disabled = $('asSkip').disabled = false;
  $('assignModal').classList.add('on');
  var first = $('asCodes').querySelector('input:not([disabled])');
  if (first) first.focus();
}
function closeAssign() { $('assignModal').classList.remove('on'); S.assigning = null; }

function assignPairs() {
  var codesPicked = Array.prototype.filter.call($('asCodes').querySelectorAll('input'), function (b) { return b.checked; })
    .map(function (b) { return b.value; });
  var pairs = [], left = 0;
  (S.assigning || []).forEach(function (l) {
    codesPicked.forEach(function (c) { if (l.st[c]) left++; else pairs.push([l, c]); });
  });
  return { codes: codesPicked, pairs: pairs, left: left };
}
function leftOutNote(n) { return n ? ' Left out ' + n + ' that already had that contractor.' : ''; }

// status: 'Pending' (assigned, not sent yet) or 'Sent' (already went out today).
async function saveAssign(status) {
  var w = assignPairs();
  if (!w.codes.length) { $('asMsg').textContent = 'Tick at least one contractor.'; return; }
  if (!w.pairs.length) { $('asMsg').textContent = 'Nothing to assign: those contractors already have these leads.'; return; }
  var today = new Date().toISOString().slice(0, 10);
  var rows = w.pairs.map(function (pr) {
    var l = pr[0];
    return {
      lead_id: l.id, contractor_code: pr[1], pitched_on: today, status: status, source: 'manual',
      platform: l.p || null, company: l.co || null, role_title: l.r || null, link: l.l || null,
      contact_name: l.n || null, email: l.e || null, handled_by: defaultHandler(pr[1]) || null
    };
  });
  $('asSave').disabled = $('asSent').disabled = $('asSkip').disabled = true;
  var ids;
  try { ids = await dbInsertPitchesReturning(rows); }
  catch (e) { $('asSave').disabled = $('asSent').disabled = $('asSkip').disabled = false; $('asMsg').textContent = 'Could not assign: ' + (e.message || e); return; }
  closeAssign();
  S.leadSel = {};
  var leadIds = uniqIds(w.pairs);
  afterLeadChange(false, leadIds);
  toast((status === 'Sent' ? 'Assigned as Sent. ' + rows.length + (rows.length === 1 ? ' pitch is' : ' pitches are') + ' in the Pitch Log as sent today.'
    : 'Assigned. ' + rows.length + (rows.length === 1 ? ' Pending pitch is' : ' Pending pitches are') + ' now in the Pitch Log.') + leftOutNote(w.left), 'Undo', async function () {
    try { await dbUndoPitches(ids); } catch (e) { toast('Could not undo: ' + (e.message || e)); return; }
    afterLeadChange(false, leadIds);
    toast('Undone.');
  });
}

async function saveSkip() {
  var w = assignPairs();
  if (!w.codes.length) { $('asMsg').textContent = 'Tick the contractors this lead is not a fit for.'; return; }
  if (!w.pairs.length) { $('asMsg').textContent = 'Nothing to mark: those contractors already have these leads.'; return; }
  var why = $('asWhy').value.trim() || null, ids;
  $('asSave').disabled = $('asSent').disabled = $('asSkip').disabled = true;
  try { ids = await dbSkipLeads(w.pairs.map(function (pr) { return { lead_id: pr[0].id, contractor_code: pr[1], reason: why }; })); }
  catch (e) { $('asSave').disabled = $('asSent').disabled = $('asSkip').disabled = false; $('asMsg').textContent = 'Could not mark it: ' + (e.message || e); return; }
  closeAssign();
  S.leadSel = {};
  var leadIds = uniqIds(w.pairs);
  afterLeadChange(true, leadIds);
  toast('Marked ' + ids.length + ' as not a fit.' + leftOutNote(w.left), 'Undo', async function () {
    try { await dbUnskipLeads(ids); } catch (e) { toast('Could not undo: ' + (e.message || e)); return; }
    afterLeadChange(true, leadIds);
  });
}

async function reopenLead(l, code) {
  var s = l && l.st[code];
  if (!s || s.k !== 'x') return;
  if (!window.confirm('Reopen this lead for ' + code + '?\n\n' + (l.co || 'No company') + ' · ' + (l.r || 'no role') +
    '\n\nIt was marked not a fit' + (s.why ? ' (' + s.why + ')' : '') + '. It will show as open again.')) return;
  try { await dbUnskipLeads([s.id]); } catch (e) { toast('Could not reopen it: ' + (e.message || e)); return; }
  afterLeadChange(true, [l.id]);
  toast('Reopened for ' + code + '.');
}

// Leads changed: fetch just those again; if pitches changed, the figures and lists too.
function afterLeadChange(marksOnly, ids) {
  refreshLeads(ids || []);
  if (marksOnly) return;
  invalidatePitches();
  refreshSummary();
}
function uniqIds(pairs) {
  var seen = {};
  pairs.forEach(function (pr) { seen[pr[0].id] = 1; });
  return Object.keys(seen).map(Number);
}

// ---------------------------------------------------------------- social

var PLATFORM_COLOR = { Facebook: 'var(--blue)', Instagram: 'var(--violet)', LinkedIn: 'var(--orange)' };
var SOCIAL_PLATFORMS = ['Facebook', 'Instagram', 'LinkedIn'];

function median(list) {
  var a = list.slice().sort(function (x, y) { return x - y; }), m = a.length >> 1;
  return a.length ? (a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2) : null;
}

// A follower count that sits far from its neighbours on both sides is a typo
// (LinkedIn "1,284" for a page with 137 followers), not growth. Flag it so the
// chart can leave it out instead of letting one cell flatten six months.
function markSuspect(rows) {
  SOCIAL_PLATFORMS.forEach(function (p) {
    var mine = rows.filter(function (r) { return r.p === p && r.f != null; });
    mine.forEach(function (r, i) {
      var near = [], j;
      for (j = Math.max(0, i - 5); j <= Math.min(mine.length - 1, i + 5); j++)
        if (j !== i) near.push(mine[j].f);
      var med = median(near);
      if (med && Math.abs(r.f - med) / med > 0.25) r.bad = 1;
    });
  });
}

// On the Social and Lead Gen pages a week of the month can be picked as well
// (S.sw: 'ALL' or 1-5). Other pages (the Overview) use the month.
var WEEK_PAGES = { social: 1, leadgen: 1 };
function pickedWeek() { return WEEK_PAGES[S.page] && S.m !== 'ALL' && S.sw && S.sw !== 'ALL' ? +S.sw : null; }
function socialWeek() { return pickedWeek(); }
// The first and last day of week w of month m, as 2026-12-08 / 2026-12-14.
function weekRange(m, w) {
  var pad = function (n) { return String(n).padStart(2, '0'); };
  var from = (w - 1) * 7 + 1, to = w === 5 ? daysIn(m) : Math.min(w * 7, daysIn(m));
  return { from: m + '-' + pad(from), to: m + '-' + pad(to) };
}
function inSocialScope(d) {
  if (S.m === 'ALL') return true;
  if (d.slice(0, 7) !== S.m) return false;
  var w = socialWeek();
  return !w || socialWeekOf(d).w === w;
}
function smmScope() { return S.smm.filter(function (r) { return inSocialScope(r.d); }); }

// The Week box: All weeks, then Week 1 (1-7) ... Week 5, for the month picked.
function fillSocialWeeks() {
  var box = $('selSW');
  box.hidden = !WEEK_PAGES[S.page];
  if (S.m === 'ALL') {
    box.innerHTML = '<option value="ALL">All weeks</option>'; box.disabled = true; box.title = 'Pick a month first';
    S.sw = 'ALL'; return;
  }
  var opts = '<option value="ALL">All weeks</option>';
  for (var w = 1; w <= weeksIn(S.m); w++) opts += '<option value="' + w + '">Week ' + w + ' · ' + esc(weekSpan(S.m, w)) + '</option>';
  box.innerHTML = opts; box.disabled = false; box.title = 'Week of the month';
  box.value = String(S.sw || 'ALL');
  if (!box.value) { box.value = 'ALL'; S.sw = 'ALL'; }
}

// Chart labels: months across all months; inside a month, the day.
function dayLabels(days) {
  if (S.m === 'ALL') return days.map(function (d, i) {
    return (i === 0 || d.slice(0, 7) !== days[i - 1].slice(0, 7)) ? MONTH_LABEL[+d.slice(5, 7)] : '';
  });
  var every = days.length > 16 ? 5 : days.length > 8 ? 2 : 1;
  return days.map(function (d, i) { return i % every === 0 ? String(+d.slice(8, 10)) : ''; });
}

// Views over time, for one platform or several added together. Across all
// months a day is too jumpy to read, so each point is a week's total there;
// inside a month or week, each point is a day. Days with nothing logged are
// left out (not drawn as zero); the total needs every platform logged that day.
function viewPoints(platforms) {
  var rows = smmScope().filter(function (r) { return platforms.indexOf(r.p) >= 0; });
  var byDay = {};
  rows.forEach(function (r) {
    if (r.cv == null) return;
    (byDay[r.d] = byDay[r.d] || { n: 0, v: 0 }).n++;
    byDay[r.d].v += r.cv;
  });
  var days = Object.keys(byDay).filter(function (d) { return byDay[d].n === platforms.length; }).sort();
  if (S.m !== 'ALL') return { values: days.map(function (d) { return byDay[d].v; }), labels: dayLabels(days), tips: days };
  var weeks = {}, order = [];
  days.forEach(function (d) {
    var k = socialWeekOf(d), key = k.m + '|' + k.w;
    if (!(key in weeks)) { weeks[key] = 0; order.push(key); }
    weeks[key] += byDay[d].v;
  });
  return {
    values: order.map(function (k) { return weeks[k]; }),
    labels: order.map(function (k, i) { return i === 0 || k.slice(0, 7) !== order[i - 1].slice(0, 7) ? MONTH_LABEL[+k.slice(5, 7)] : ''; }),
    tips: order.map(function (k) { var p = k.split('|'); return 'Week ' + p[1] + ' of ' + monthLabel(p[0]); })
  };
}
function viewChart(title, platforms, color) {
  var pts = viewPoints(platforms);
  if (!pts.values.length) return '<div class="card"><h2>' + title + '</h2><div class="empty">No views logged</div></div>';
  var hi = Math.max.apply(null, pts.values);
  var mag = Math.pow(10, Math.max(0, Math.floor(Math.log10(hi || 1)) - 1)), step = Math.max(10, Math.ceil(hi / 4 / mag) * mag);
  var each = S.m === 'ALL' ? 'a week' : 'a day';
  return '<div class="card"><h2>' + title + ' <span class="n">' + n0(pts.values[0]) + ' → ' + n0(pts.values[pts.values.length - 1]) + ' · ' + each + '</span></h2>' +
    lineChart([{ name: title, color: color, values: pts.values }], pts.labels,
      { min: 0, round: step, dots: pts.values.length < 40, tips: pts.tips, label: title }) + '</div>';
}

function sumField(rows, key) {
  var t = 0, i;
  for (i = 0; i < rows.length; i++) t += rows[i][key] || 0;
  return t;
}

// A column that is blank on every logged day is "not recorded", not zero.
function sumOrDash(rows, key) {
  for (var i = 0; i < rows.length; i++) if (rows[i][key] != null) return n0(sumField(rows, key));
  return '<span class="note">—</span>';
}

function engagement(r) { return (r.lk || 0) + (r.cm || 0) + (r.sh || 0) + (r.sv || 0); }

function lastGood(rows) {
  for (var i = rows.length - 1; i >= 0; i--) if (rows[i].f != null && !rows[i].bad) return rows[i];
  return null;
}

function socialSummary() {
  var scope = smmScope(), reach = sumField(scope, 'rc');
  var platforms = SOCIAL_PLATFORMS.map(function (p) {
    var inScope = scope.filter(function (r) { return r.p === p; });
    var all = S.smm.filter(function (r) { return r.p === p; });
    var end = lastGood(inScope);
    var latest = end ? end.f : null, change = null;
    if (end) {
      var before = lastGood(all.filter(function (r) { return r.d < inScope[0].d; }));
      var start = before || all.filter(function (r) { return r.f != null && !r.bad; })[0];
      if (start && start.d !== end.d) change = end.f - start.f;
    }
    return { name: p, latest: latest, change: change };
  });
  var lastDay = S.smm.length ? S.smm[S.smm.length - 1].d : null;
  return {
    platforms: platforms, reach: reach,
    note: S.smm.length ? 'From the Daily Log, logged through ' + lastDay + '. Counts are as logged — see Social for what looks wrong.' : ''
  };
}

// Views are the "Content views" Noe logs each day. Facebook and Instagram
// only: LinkedIn's are rarely logged, so they are left out of the total.
function viewKpis(rows) {
  var on = function (p) { return rows.filter(function (r) { return r.p === p; }); };
  var fb = on('Facebook'), ig = on('Instagram');
  var logged = function (list) { return list.some(function (r) { return r.cv != null; }); };
  var val = function (list) { return logged(list) ? n0(sumField(list, 'cv')) : '—'; };
  return [
    kpi('Facebook views', val(fb), logged(fb) ? 'content views, as logged' : 'not logged', PLATFORM_COLOR.Facebook),
    kpi('Instagram views', val(ig), logged(ig) ? 'content views, as logged' : 'not logged', PLATFORM_COLOR.Instagram),
    kpi('Total views', logged(fb) || logged(ig) ? n0(sumField(fb, 'cv') + sumField(ig, 'cv')) : '—', 'Facebook + Instagram', 'var(--green)')
  ];
}

// Weeks are the Weekly page's: days 1-7 are Week 1, 8-14 Week 2, ... 29 to
// the month's end Week 5.
function socialWeekOf(iso) { return { m: iso.slice(0, 7), w: Math.min(Math.floor((+iso.slice(8, 10) - 1) / 7) + 1, 5) }; }

function renderSocial() {
  var scope = smmScope(), sm = socialSummary();
  fillSocialWeeks();
  var wk = socialWeek();
  var span = S.m === 'ALL' ? 'All months' : wk ? weekName(S.m, wk) + ' (' + weekSpan(S.m, wk) + ')' : monthLabel(S.m);
  var first = S.smm.length ? S.smm[0].d : '—', last = S.smm.length ? S.smm[S.smm.length - 1].d : '—';
  $('smSub').textContent = span + ' · ' + (namesOf('smm') || 'Social') + ' · Daily Log, ' + first + ' to ' + last;

  var kpis = sm.platforms.map(function (p) {
    return kpi(p.name + ' followers', p.latest == null ? '—' : n0(p.latest),
      p.change == null ? 'no change measurable' : (p.change > 0 ? '+' : '') + p.change + ' in period', PLATFORM_COLOR[p.name]);
  });
  kpis.push(kpi('Reach', n0(sm.reach), 'as logged · see notes', 'var(--green)'));
  kpis.push(kpi('Engagements', n0(scope.reduce(function (a, r) { return a + engagement(r); }, 0)), 'likes + comments + reposts + saves', 'var(--amber)'));
  kpis.push(kpi('Profile visits', n0(sumField(scope, 'pv')), 'all platforms', 'var(--slate)'));
  kpis = kpis.concat(viewKpis(scope));
  $('smKpis').innerHTML = kpis.join('');

  // Follower trend: one small chart per platform, because Facebook is ~1,300
  // and Instagram ~200 and a shared axis would flatten the smaller two.
  var html = '', suspects = [];
  SOCIAL_PLATFORMS.forEach(function (p) {
    var mine = S.smm.filter(function (r) { return r.p === p && inSocialScope(r.d); });
    var good = mine.filter(function (r) { return r.f != null && !r.bad; });
    mine.forEach(function (r) { if (r.bad) suspects.push(p + ' ' + r.d + ': ' + n0(r.f)); });
    if (!good.length) { html += '<div class="card"><h2>' + p + '</h2><div class="empty">No follower counts</div></div>'; return; }
    var lo = Math.min.apply(null, good.map(function (r) { return r.f; }));
    var hi = Math.max.apply(null, good.map(function (r) { return r.f; }));
    var step = Math.max(2, Math.ceil((hi - lo) / 4 / 2) * 2);
    var floor = Math.max(0, Math.floor((lo - step / 2) / step) * step);
    var labels = dayLabels(good.map(function (r) { return r.d; }));
    var tips = good.map(function (r) { return r.d; });
    html += '<div class="card"><h2>' + p + ' followers <span class="n">' + n0(good[0].f) + ' → ' + n0(good[good.length - 1].f) + '</span></h2>' +
      lineChart([{ name: p, color: PLATFORM_COLOR[p], values: good.map(function (r) { return r.f; }) }], labels,
        { min: floor, round: step, dots: good.length < 40, tips: tips, label: p + ' followers' }) + '</div>';
  });
  $('smTrend').innerHTML = html;
  $('smViews').innerHTML = viewChart('Facebook views', ['Facebook'], PLATFORM_COLOR.Facebook) +
    viewChart('Instagram views', ['Instagram'], PLATFORM_COLOR.Instagram) +
    viewChart('Total views', ['Facebook', 'Instagram'], 'var(--green)');
  $('smSuspect').innerHTML = suspects.length
    ? 'Left off the charts because they sit far from the days either side, which looks like a typing error: <b>' + esc(suspects.join(' · ')) + '</b>.'
    : 'Every follower count sits within a normal range of its neighbours.';

  // Month by platform table.
  var months = {};
  S.smm.forEach(function (r) { months[r.d.slice(0, 7)] = 1; });
  var th = '<thead><tr><th>Month</th><th>Platform</th><th class="num">Followers end</th><th class="num">Net change</th>' +
    '<th class="num">Reach</th><th class="num">Impressions</th><th class="num">Engagements</th><th class="num">Profile visits</th>' +
    '<th class="num">Link clicks</th><th class="num">Days logged</th></tr></thead><tbody>';
  var any = false, prevEnd = {};
  Object.keys(months).sort().forEach(function (m) {
    SOCIAL_PLATFORMS.forEach(function (p) {
      var rows = S.smm.filter(function (r) { return r.p === p && r.d.slice(0, 7) === m; });
      if (!rows.length) return;
      var end = lastGood(rows), change = end && prevEnd[p] != null ? end.f - prevEnd[p] : null;
      if (end) prevEnd[p] = end.f;
      if (S.m !== 'ALL' && m !== S.m) return;
      var wk = socialWeek(), label = monthLabel(m);
      if (wk) {   // the week only, its change against the last count before it
        rows = rows.filter(function (r) { return socialWeekOf(r.d).w === wk; });
        if (!rows.length) return;
        var from = rows[0].d, before = lastGood(S.smm.filter(function (r) { return r.p === p && r.d < from; }));
        end = lastGood(rows); change = end && before ? end.f - before.f : null;
        label = 'Week ' + wk + ' · ' + weekSpan(m, wk);
      }
      any = true;
      th += '<tr><td class="tight">' + label + '</td><td class="tight"><b>' + p + '</b></td>' +
        '<td class="num">' + (end ? n0(end.f) : '—') + '</td>' +
        '<td class="num ' + (change > 0 ? 'ok' : change < 0 ? 'bad' : '') + '">' + (change == null ? '—' : (change > 0 ? '+' : '') + change) + '</td>' +
        '<td class="num">' + sumOrDash(rows, 'rc') + '</td><td class="num">' + sumOrDash(rows, 'im') + '</td>' +
        '<td class="num">' + n0(rows.reduce(function (a, r) { return a + engagement(r); }, 0)) + '</td>' +
        '<td class="num">' + sumOrDash(rows, 'pv') + '</td><td class="num">' + sumOrDash(rows, 'lc') + '</td>' +
        '<td class="num">' + rows.length + '</td></tr>';
    });
  });
  $('smTable').innerHTML = any ? th + '</tbody>' : '<tbody><tr><td class="empty">No social data for this ' + (socialWeek() ? 'week' : 'month') + '</td></tr></tbody>';
  renderSocialLog(scope);

  // What can and cannot be trusted.
  var q = S.quality.social, total = S.smm.length || 1;
  var blankReach = S.smm.filter(function (r) { return r.rc == null; }).length;
  var fb = S.smm.filter(function (r) { return r.p === 'Facebook'; });
  var fbBlank = fb.filter(function (r) { return r.rc == null; }).length;
  var logged = S.smm.reduce(function (a, r) { return a + (r.nf || 0); }, 0);
  var netChange = SOCIAL_PLATFORMS.reduce(function (a, p) {
    var rows = S.smm.filter(function (r) { return r.p === p && r.f != null && !r.bad; });
    return a + (rows.length ? rows[rows.length - 1].f - rows[0].f : 0);
  }, 0);
  $('smTrust').innerHTML =
    '<p><b>Reach is blank on ' + pct1(blankReach, total) + ' of days</b> overall (Facebook ' + pct1(fbBlank, fb.length) +
    '). Totals above therefore undercount, and a month with fewer logged days looks worse than it was.</p>' +
    '<p><b>Growth is derived from the follower count itself.</b> The “New followers” column adds up to ' + n0(logged) +
    ' over the period against a net change in the counts of ' + (netChange > 0 ? '+' : '') + n0(netChange) +
    ', which is plausible if some people unfollowed, so it is shown for reference only.</p>' +
    '<p>Column names changed mid-year (<i>Impressions</i> became <i>Impressions / Interactions</i>, <i>Likes</i> became <i>Likes / Reactions</i>), so numbers from before and after May are not strictly comparable.</p>' +
    '<p>' + (q.placeholder_rows_skipped ? n0(q.placeholder_rows_skipped) + ' pre-filled rows with a date but no platform were skipped on import. ' : '') + 'There is no column for <b>posts published</b>, so a posts-per-week target cannot be measured until one is added.</p>' +
    '<p>The old <b>Monthly Overview</b> tab reports <b>Followers (End)</b> of 27,010 for Facebook, 4,103 for Instagram and 3,536 for LinkedIn in the August workbook. Those are the daily counts <b>added together</b> (about 21 days × 1,290), not the last day’s count, and the tab is labelled July while sitting in the August file. The Daily Log is treated as the source of truth here.</p>';
}

// ---------------------------------------------------------------- performance

function renderPerformance() {
  var months = monthsInData();
  var month = S.m === 'ALL' ? months[months.length - 1] : S.m;
  if (!month) { $('perfTargets').innerHTML = '<div class="empty">No data</div>'; return; }
  $('perfMonthNote').textContent = monthLabel(month) + (S.m === 'ALL' ? ' (latest)' : '');

  var codeList = codes();
  var html = '<div class="tgrid">', i;
  var agg = { outreach: 0, responded: 0, warm: 0, calls: 0, closed: 0 };

  for (i = 0; i < codeList.length; i++) {
    var code = codeList[i];
    var rows = S.sum.facts.filter(function (f) { return f.m === month && f.c === code; });
    var t = totals(rows);
    agg.outreach += t.outreach; agg.responded += t.responded; agg.warm += t.warm;
    agg.calls += t.calls; agg.closed += t.closed;

    var lines = [
      ['Pitches', t.outreach, TARGETS.outreach],
      ['Responded', t.responded, TARGETS.responded],
      ['Warm leads', t.warm, TARGETS.warm],
      ['Discovery calls', t.calls, TARGETS.calls],
      ['Closed', t.closed, TARGETS.closed]
    ];
    html += '<div class="tgcard"><h3>' + esc(code) + '<span class="who">' + esc(CONTRACTORS[code].manager) + '</span></h3>';
    for (var j = 0; j < lines.length; j++) {
      var p = pct(lines[j][1], lines[j][2]), g = gradeClass(p);
      html += '<div class="mrow"><span class="lab">' + lines[j][0] + '</span>' +
        '<span class="trk"><i class="' + g + '" style="width:' + Math.min(p, 100).toFixed(1) + '%"></i></span>' +
        '<span class="num"><b>' + n0(lines[j][1]) + '</b> / ' + n0(lines[j][2]) +
        ' <span class="' + g + '">' + p.toFixed(0) + '%</span></span></div>';
    }
    html += '</div>';
  }
  $('perfTargets').innerHTML = html + '</div>';

  var tgt = codeList.length;
  $('perfKpis').innerHTML =
    kpi('Pitches', n0(agg.outreach), 'target ' + n0(TARGETS.outreach * tgt)) +
    kpi('Responded', n0(agg.responded), 'target ' + n0(TARGETS.responded * tgt), 'var(--blue)') +
    kpi('Discovery calls', n0(agg.calls), 'target ' + n0(TARGETS.calls * tgt), 'var(--amber)') +
    kpi('Closed', n0(agg.closed), 'target ' + n0(TARGETS.closed * tgt), 'var(--green)');
}

// ---------------------------------------------------------------- weekly

// Weeks are weeks of the month, as the old Weekly Overview sheets and the
// pitch form count them: days 1-7 are Week 1, 8-14 Week 2, 15-21 Week 3,
// 22-28 Week 4 and 29 to the month's end Week 5. Each pitch counts in the
// week it was sent, at its status today.
var MONTH_NAMES_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

// The old workbook's platform targets add up to the monthly ones (140 + 200 +
// 60 = 400 pitches), so they are monthly, per contractor. Placeholders.
var PLAT_TARGETS = {
  OLJ:      { outreach: 140, responded: 20, calls: 10, closed: 2 },
  LinkedIn: { outreach: 200, responded: 20, calls: 10, closed: 2 },
  External: { outreach: 60,  responded: 10, calls: 5,  closed: 2 }
};
function platGroup(p) { return p === 'OLJ' || p === 'LinkedIn' ? p : 'External'; }

function daysIn(m) { var p = m.split('-'); return new Date(+p[0], +p[1], 0).getDate(); }
function weeksIn(m) { return daysIn(m) > 28 ? 5 : 4; }
function weekSpan(m, w) {
  var from = (w - 1) * 7 + 1, to = w === 5 ? daysIn(m) : Math.min(w * 7, daysIn(m));
  return from + '–' + to + ' ' + MONTH_LABEL[+m.slice(5, 7)];
}
function weekName(m, w) { return 'Week ' + w + ' of ' + MONTH_NAMES_LONG[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4); }
function weekShort(k) { return 'W' + k.w + ' ' + MONTH_LABEL[+k.m.slice(5, 7)]; }

function wfacts() { return S.sum.wfacts || []; }

// Every week with pitches in the visible contractors, oldest first. Stray
// months (a few mistyped dates) stay out, as they do on the month picker.
function weekList() {
  var solid = monthsInData(), set = codes(), seen = {}, out = [];
  wfacts().forEach(function (f) {
    if (set.indexOf(f.c) < 0 || solid.indexOf(f.m) < 0) return;
    var k = f.m + '#' + f.w;
    if (!seen[k]) { seen[k] = 1; out.push({ m: f.m, w: f.w }); }
  });
  return out.sort(function (a, b) { return a.m < b.m ? -1 : a.m > b.m ? 1 : a.w - b.w; });
}

function todayWeek() {
  var d = new Date(), m = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  return { m: m, w: Math.min(Math.floor((d.getDate() - 1) / 7) + 1, 5) };
}

// Totals for one week (or a whole month when w is null), optionally for one platform group.
function weekTotals(m, w, plat) {
  var set = codes();
  var rows = wfacts().filter(function (f) {
    return f.m === m && (w == null || f.w === w) && set.indexOf(f.c) >= 0 && (!plat || platGroup(f.p) === plat);
  });
  var t = totals(rows);
  t.sent = t.byStatus['Sent'] || 0;
  // Pending is assigned, not sent: never in the counts above, reported apart.
  t.pending = plat ? 0 : (S.sum.pending || []).reduce(function (a, x) {
    return a + (x.m === m && (w == null || x.w === w) && set.indexOf(x.c) >= 0 ? x.n : 0);
  }, 0);
  t.noresp = t.byStatus['No Response'] || 0;
  return t;
}

function fillWeekPicker() {
  var list = weekList(), sel = $('selW'), now = todayWeek(), i;
  var has = function (k) { return list.some(function (x) { return x.m === k.m && x.w === k.w; }); };
  // Open on this week when anything has been logged in it, otherwise on the
  // latest week that has pitches.
  if (!S.wk || !has(S.wk)) S.wk = has(now) ? now : list[list.length - 1] || null;
  var html = '';
  for (i = 0; i < list.length; i++) {
    var k = list[i];
    html += '<option value="' + k.m + '#' + k.w + '"' + (S.wk && k.m === S.wk.m && k.w === S.wk.w ? ' selected' : '') + '>' +
      'Week ' + k.w + ' · ' + MONTH_LABEL[+k.m.slice(5, 7)] + ' ’' + k.m.slice(2, 4) + ' (' + weekSpan(k.m, k.w) + ')</option>';
  }
  sel.innerHTML = html;
  return list;
}

function stepWeek(dir) {
  var sel = $('selW'), i = sel.selectedIndex + dir;
  if (i < 0 || i >= sel.options.length) return;
  sel.selectedIndex = i;
  sel.onchange();
}

function delta(now, before, label, isRate) {
  if (before == null) return 'first week on record';
  var d = isRate ? (now - before) : now - before;
  if (isRate) {
    var pp = Math.round(d * 10) / 10;
    return (pp > 0 ? '▲ ' : pp < 0 ? '▼ ' : '± ') + Math.abs(pp).toFixed(1) + ' pts vs ' + label;
  }
  return (d > 0 ? '▲ ' : d < 0 ? '▼ ' : '± ') + n0(Math.abs(d)) + ' vs ' + label;
}

function renderWeekly() {
  var list = fillWeekPicker();
  if (!S.wk) {
    $('wkSub').textContent = scopeLabel() + ' · no pitches yet';
    ['wkKpis', 'wkTrend'].forEach(function (id) { $(id).innerHTML = '<div class="empty">No data</div>'; });
    $('wkTable').innerHTML = $('wkPlat').innerHTML = '';
    return;
  }
  var m = S.wk.m, w = S.wk.w, idx = -1, i;
  for (i = 0; i < list.length; i++) if (list[i].m === m && list[i].w === w) idx = i;
  var prevK = idx > 0 ? list[idx - 1] : null;
  var t = weekTotals(m, w), p = prevK ? weekTotals(prevK.m, prevK.w) : null;
  var pl = prevK ? weekShort(prevK) : '';
  $('wkSub').textContent = weekName(m, w) + ' · ' + weekSpan(m, w) + ' · ' + scopeLabel();
  $('wPrev').disabled = idx <= 0;
  $('wNext').disabled = idx < 0 || idx >= list.length - 1;

  var rr = pct(t.responded, t.outreach), cr = pct(t.closed, t.outreach);
  $('wkKpis').innerHTML =
    kpi('Total outreach', n0(t.outreach), p ? delta(t.outreach, p.outreach, pl) : delta(0, null), 'var(--slate)') +
    kpi('Responded', n0(t.responded), p ? delta(t.responded, p.responded, pl) : delta(0, null), 'var(--blue)') +
    kpi('Followed up', n0(t.follows), p ? delta(t.follows, p.follows, pl) : delta(0, null), 'var(--blue)') +
    kpi('Warm leads', n0(t.warm), p ? delta(t.warm, p.warm, pl) : delta(0, null), 'var(--violet)') +
    kpi('Discovery calls', n0(t.calls), p ? delta(t.calls, p.calls, pl) : delta(0, null), 'var(--amber)') +
    kpi('Closed', n0(t.closed), p ? delta(t.closed, p.closed, pl) : delta(0, null), 'var(--green)') +
    kpi('Lost', n0(t.lost), p ? delta(t.lost, p.lost, pl) : delta(0, null), 'var(--red)') +
    kpi('Response rate', pct1(t.responded, t.outreach), p ? delta(rr, pct(p.responded, p.outreach), pl, true) : delta(0, null), 'var(--blue)') +
    kpi('Close rate', pct1(t.closed, t.outreach), p ? delta(cr, pct(p.closed, p.outreach), pl, true) : delta(0, null), 'var(--green)');

  // ---- breakdown: one column per week of the month, then the month against target
  var nW = weeksIn(m), weeks = [], mt = weekTotals(m, null), tgt = codes().length;
  for (i = 1; i <= nW; i++) weeks.push(weekTotals(m, i));
  $('wkMonthNote').textContent = MONTH_NAMES_LONG[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4);
  var ROWS = [
    ['Total outreach', 'outreach', TARGETS.outreach], ['Responded', 'responded', TARGETS.responded],
    ['Followed up', 'follows'], ['New prospects (still Sent)', 'sent'], ['Warm leads', 'warm', TARGETS.warm],
    ['Discovery calls', 'calls', TARGETS.calls], ['Closed', 'closed', TARGETS.closed], ['Lost', 'lost'],
    ['Pending (assigned, not sent)', 'pending'], ['No response', 'noresp']
  ];
  var head = '<thead><tr><th>Metric</th>';
  for (i = 1; i <= nW; i++) head += '<th class="num' + (i === w ? ' cur' : '') + '">Week ' + i + '<span class="wspan">' + weekSpan(m, i) + '</span></th>';
  head += '<th class="num">Month</th><th class="num">Target</th><th class="num">% of target</th></tr></thead><tbody>';
  var body = '';
  ROWS.forEach(function (r) {
    body += '<tr><td>' + r[0] + '</td>';
    for (var j = 0; j < nW; j++) body += '<td class="num' + (j + 1 === w ? ' cur' : '') + '">' + n0(weeks[j][r[1]]) + '</td>';
    body += '<td class="num"><b>' + n0(mt[r[1]]) + '</b></td>';
    if (r[2]) {
      var goal = r[2] * tgt, pc = pct(mt[r[1]], goal);
      body += '<td class="num">' + n0(goal) + '</td><td class="num"><span class="' + gradeClass(pc) + '">' + pc.toFixed(0) + '%</span></td>';
    } else body += '<td class="num muted">—</td><td class="num muted">—</td>';
    body += '</tr>';
  });
  [['Response rate', 'responded'], ['Close rate', 'closed']].forEach(function (r) {
    body += '<tr class="rate"><td>' + r[0] + '</td>';
    for (var j = 0; j < nW; j++) body += '<td class="num' + (j + 1 === w ? ' cur' : '') + '">' + pct1(weeks[j][r[1]], weeks[j].outreach) + '</td>';
    body += '<td class="num"><b>' + pct1(mt[r[1]], mt.outreach) + '</b></td><td class="num muted">—</td><td class="num muted">—</td></tr>';
  });
  $('wkTable').innerHTML = head + body + '</tbody>';

  // ---- platforms: OLJ, LinkedIn, External, each week and the month against target
  var ph = '<thead><tr><th>Platform</th><th>Metric</th>';
  for (i = 1; i <= nW; i++) ph += '<th class="num' + (i === w ? ' cur' : '') + '">Week ' + i + '</th>';
  ph += '<th class="num">Month</th><th class="num">Target</th><th class="num">Difference</th></tr></thead><tbody>';
  ['OLJ', 'LinkedIn', 'External'].forEach(function (g) {
    var pw = [], pm = weekTotals(m, null, g), T = PLAT_TARGETS[g];
    for (var j = 1; j <= nW; j++) pw.push(weekTotals(m, j, g));
    var lines = [
      ['Pitches', function (x) { return n0(x.outreach); }, 'outreach'],
      ['Responses', function (x) { return n0(x.responded); }, 'responded'],
      ['Response rate', function (x) { return pct1(x.responded, x.outreach); }],
      ['Discovery calls', function (x) { return n0(x.calls); }, 'calls'],
      ['Closed', function (x) { return n0(x.closed); }, 'closed'],
      ['Success rate', function (x) { return pct1(x.closed, x.outreach); }]
    ];
    lines.forEach(function (ln, li) {
      ph += '<tr' + (li === 0 ? ' class="grp"' : '') + '>' +
        (li === 0 ? '<td rowspan="' + lines.length + '" class="plat">' + g + '</td>' : '') + '<td>' + ln[0] + '</td>';
      for (var j = 0; j < nW; j++) ph += '<td class="num' + (j + 1 === w ? ' cur' : '') + '">' + ln[1](pw[j]) + '</td>';
      ph += '<td class="num"><b>' + ln[1](pm) + '</b></td>';
      if (ln[2]) {
        var goal = T[ln[2]] * tgt, diff = pm[ln[2]] - goal;
        ph += '<td class="num">' + n0(goal) + '</td><td class="num"><span class="' + (diff >= 0 ? 'ok' : 'bad') + '">' +
          (diff > 0 ? '+' : diff < 0 ? '−' : '') + n0(Math.abs(diff)) + '</span></td>';
      } else ph += '<td class="num muted">—</td><td class="num muted">—</td>';
      ph += '</tr>';
    });
  });
  $('wkPlat').innerHTML = ph + '</tbody>';

  // ---- trend: the twelve weeks up to the one picked
  var last = list.slice(Math.max(0, idx - 11), idx + 1);
  var tw = last.map(function (k) { return weekTotals(k.m, k.w); });
  $('wkTrend').innerHTML = last.length ? lineChart([
    { name: 'Pitches', color: 'var(--slate)', values: tw.map(function (x) { return x.outreach; }) },
    { name: 'Responded', color: 'var(--blue)', values: tw.map(function (x) { return x.responded; }) },
    { name: 'Discovery calls', color: 'var(--amber)', values: tw.map(function (x) { return x.calls; }) }
  ], last.map(weekShort), { label: 'Pitches and responses by week', tips: last.map(function (k) { return weekName(k.m, k.w); }) })
    : '<div class="empty">No data</div>';
}

// ---------------------------------------------------------------- analytics

function renderAnalytics() {
  var rows = facts(), i;

  var plats = {};
  for (i = 0; i < rows.length; i++) {
    var r = rows[i], p = r.p || 'Unspecified';
    var e = plats[p] = plats[p] || { outreach: 0, responded: 0, warm: 0, calls: 0, closed: 0 };
    e.outreach += r.n;
    if (RESPONDED.indexOf(r.s) >= 0) e.responded += r.n;
    if (WARM.indexOf(r.s) >= 0) e.warm += r.n;
    if (CALLS.indexOf(r.s) >= 0) e.calls += r.n;
    if (r.s === 'Closed') e.closed += r.n;
  }
  var names = Object.keys(plats).sort(function (a, b) { return plats[b].outreach - plats[a].outreach; });
  var html = '<thead><tr><th>Platform</th><th class="num">Pitches</th><th class="num">Responded</th>' +
    '<th class="num">Reply rate</th><th class="num">Warm</th><th class="num">Calls</th>' +
    '<th class="num">Closed</th><th class="num">Close rate</th></tr></thead><tbody>';
  var best = null, closer = null, totalClosed = 0;
  for (i = 0; i < names.length; i++) {
    var e2 = plats[names[i]], rr = pct(e2.responded, e2.outreach);
    totalClosed += e2.closed;
    if (e2.outreach >= 500 && (!best || rr > best.rr)) best = { name: names[i], rr: rr, closed: e2.closed };
    if (!closer || e2.closed > closer.closed) closer = { name: names[i], closed: e2.closed, rr: rr };
    html += '<tr><td class="tight"><b>' + esc(names[i]) + '</b></td>' +
      '<td class="num">' + n0(e2.outreach) + '</td>' +
      '<td class="num">' + n0(e2.responded) + '</td>' +
      '<td class="num ' + (rr >= 8 ? 'ok' : rr >= 3 ? 'warn' : '') + '">' + rr.toFixed(1) + '%</td>' +
      '<td class="num">' + n0(e2.warm) + '</td>' +
      '<td class="num">' + n0(e2.calls) + '</td>' +
      '<td class="num">' + n0(e2.closed) + '</td>' +
      '<td class="num">' + pct1(e2.closed, e2.outreach) + '</td></tr>';
  }
  $('anPlat').innerHTML = html + '</tbody>';

  // Reply rate and closes rarely point at the same platform, and closes are
  // what the business is paid for - so say both rather than letting the
  // prettier number stand alone.
  var note = '';
  if (best) note += 'Highest reply rate at meaningful volume: <b>' + esc(best.name) + '</b> at ' + best.rr.toFixed(1) + '%.';
  if (closer && closer.closed > 0) {
    note += (note ? ' ' : '') + 'But <b>' + esc(closer.name) + '</b> produced <b>' + n0(closer.closed) +
      '</b> of the ' + n0(totalClosed) + ' closed clients on a ' + closer.rr.toFixed(1) + '% reply rate';
    if (best && best.name !== closer.name) note += ', while ' + esc(best.name) + ' closed ' + n0(best.closed);
    note += '. Replies are not the goal — read this table down the Closed column first.';
  }
  $('anPlatNote').innerHTML = note;

  var byC = {};
  for (i = 0; i < rows.length; i++) {
    var rc = rows[i];
    var c = byC[rc.c] = byC[rc.c] || { outreach: 0, responded: 0, closed: 0 };
    c.outreach += rc.n;
    if (RESPONDED.indexOf(rc.s) >= 0) c.responded += rc.n;
    if (rc.s === 'Closed') c.closed += rc.n;
  }
  var cItems = Object.keys(byC).sort().map(function (code) {
    return {
      label: code, value: byC[code].outreach, color: ccolor(code),
      note: pct1(byC[code].responded, byC[code].outreach) + ' reply'
    };
  });
  $('anContractors').innerHTML = cItems.length
    ? metricRows(cItems) + '<p class="note" style="margin-top:12px">Volume is the bar; reply rate is the number beside it. The two rarely agree, which is the point.</p>'
    : '<div class="empty">No data</div>';

  var byS = tally(rows, 's');
  var fItems = FOLLOWS.map(function (f) {
    return { label: f.replace(' Follow Up', ''), value: byS[f] || 0, color: 'var(--blue)' };
  });
  var anomaly = (byS['3rd Follow Up'] || 0) > (byS['2nd Follow Up'] || 0);
  $('anFollow').innerHTML = metricRows(fItems) +
    '<p class="note" style="margin-top:12px">' +
    (anomaly
      ? 'Third follow-ups outnumber seconds, which is not possible if every prospect passes through both. Status is being <b>overwritten</b> rather than appended, so the history is lost. Logging status changes as events fixes this.'
      : 'Counts fall as you would expect across the follow-up sequence.') + '</p>';

  var roles = S.sum.roles.filter(function (r2) { return r2.n >= 20; });
  roles.sort(function (a, b) { return pct(b.rep, b.n) - pct(a.rep, a.n); });
  var rh = '<thead><tr><th>Role title</th><th class="num">Touches</th><th class="num">Responded</th><th class="num">Reply rate</th><th class="num">Closed</th></tr></thead><tbody>';
  for (i = 0; i < Math.min(roles.length, 40); i++) {
    var rr2 = pct(roles[i].rep, roles[i].n);
    rh += '<tr><td><span class="trunc">' + esc(roles[i].r) + '</span></td>' +
      '<td class="num">' + n0(roles[i].n) + '</td>' +
      '<td class="num">' + n0(roles[i].rep) + '</td>' +
      '<td class="num ' + (rr2 >= 8 ? 'ok' : rr2 >= 3 ? 'warn' : '') + '">' + rr2.toFixed(1) + '%</td>' +
      '<td class="num">' + n0(roles[i].won) + '</td></tr>';
  }
  $('anRoles').innerHTML = roles.length ? rh + '</tbody>'
    : '<tbody><tr><td class="empty">Not enough role data in this selection</td></tr></tbody>';
}

// ---------------------------------------------------------------- log





function logFilters() {
  var q = ($('logQ').value || '').trim(), day = logDay();
  if (!day && ISO_DAY.test(q) && realDay(q)) { day = q; q = ''; }   // a date typed into the search
  return {
    codes: codes(), month: day ? 'ALL' : S.m, day: day, status: $('logS').value || 'ALL', platform: $('logP').value || 'ALL',
    handler: showHandler() ? ($('logH').value || 'ALL') : 'ALL', q: q
  };
}

// The Date box: one day, typed as 2026-11-24 (or picked). Half-typed or not a
// real date counts as no date; a full one that does not exist turns the box red.
var ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
function realDay(s) { var d = new Date(s + 'T00:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === s; }
function logDay() {
  var v = ($('logD').value || '').trim();
  return ISO_DAY.test(v) && realDay(v) ? v : null;
}
function longDay(iso) {
  return +iso.slice(8, 10) + ' ' + MONTH_LABEL[+iso.slice(5, 7)] + ' ' + iso.slice(0, 4);
}
function onLogDate() {
  var v = ($('logD').value || '').trim(), bad = v && !logDay();
  $('logD').classList.toggle('bad', !!(bad && v.length >= 10));
  $('logDClear').hidden = !v;
  renderLog();   // half-typed or not a real date: the list without a date
}

// Forget what was fetched, so the next view asks the database again.
function invalidatePitches() { S.logPage = null; S.live = null; }

async function loadLogPage(more) {
  var f = logFilters(), key = JSON.stringify(f), seq = (S.logSeq = (S.logSeq || 0) + 1);
  if (!more || !S.logPage || S.logPage.key !== key) {
    more = false;
    S.logPage = { key: key, rows: [], count: 0, loading: true };
    S.logSel = {}; logBar();
    $('logTable').innerHTML = '<tbody><tr><td class="loadnote">Loading the pitch log…</td></tr></tbody>';
    $('logCount').textContent = 'Loading…';
    $('logMore').style.display = 'none';
  } else {
    $('logMore').disabled = true;
  }
  try {
    var res = await dbPitchPage(f, more ? S.logPage.rows.length : 0, 200);
    if (seq !== S.logSeq) return;                 // a newer request has taken over
    S.logPage.rows = more ? S.logPage.rows.concat(res.rows) : res.rows;
    S.logPage.count = res.count;
    S.logPage.loading = false;
  } catch (e) {
    if (seq !== S.logSeq) return;
    S.logPage = null;
    $('logTable').innerHTML = '<tbody><tr><td class="empty">Could not load the pitch log: ' + esc(e.message || e) + '</td></tr></tbody>';
    $('logCount').textContent = '—';
    return;
  } finally {
    $('logMore').disabled = false;
  }
  if (S.page === 'log') drawLog();
}

function renderLog() {
  $('logH').hidden = !showHandler();
  var key = JSON.stringify(logFilters());
  if (!S.logPage || S.logPage.key !== key) { loadLogPage(false); return; }
  if (!S.logPage.loading) drawLog();
}

// Who handled each pitch matters to MGP and the admin; a sales person sees
// only their own contractors, so for them the column and filter are noise.
function showHandler() { return can('seeAll'); }

function drawLog() {
  var page = S.logPage, shown = page.rows, hand = showHandler(), tick = can('edit');
  if (!S.logSel) S.logSel = {};
  var f = JSON.parse(page.key);
  $('logCount').textContent = (f.day ? 'Pitches on ' + longDay(f.day) + ' · ' : '') + n0(page.count) + ' rows';
  var allTicked = shown.length && shown.every(function (r) { return S.logSel[r.id]; });
  var html = '<thead><tr>' + (tick ? '<th class="tight"><input type="checkbox" id="logAll" aria-label="Tick all shown"' + (allTicked ? ' checked' : '') + '></th>' : '') +
    '<th>Date</th><th>Contractor</th>' + (hand ? '<th>Handler</th>' : '') + '<th>Company</th><th>Role</th>' +
    '<th>Platform</th><th>Status</th><th>Lead</th><th>Contact</th>' + (can('edit') ? '<th></th>' : '') + '</tr></thead><tbody>';
  S.shownRows = shown;
  for (var i = 0; i < shown.length; i++) {
    var r = shown[i];
    html += '<tr' + (S.logSel[r.id] ? ' class="sel"' : '') + '>' +
      (tick ? '<td class="tight"><input type="checkbox" data-pi="' + i + '"' + (S.logSel[r.id] ? ' checked' : '') + ' aria-label="Tick pitch"></td>' : '') +
      '<td class="tight">' + esc(r.d) + (r.inf ? '<span class="sub">inferred</span>' : '') + '</td>' +
      '<td class="tight"><span class="chip">' + esc(r.c) + '</span></td>' +
      (hand ? '<td class="lhd">' + (r.hn ? esc(r.hn) : '<span class="note" title="The old sheets did not record who handled each pitch">not recorded</span>') + '</td>' : '') +
      '<td>' + (r.co ? esc(r.co) : '<span class="note">—</span>') + '</td>' +
      '<td>' + (r.l ? '<a class="lnk" href="' + esc(r.l) + '" target="_blank" rel="noopener"><span class="trunc">' + esc(r.r || 'link') + '</span></a>'
        : '<span class="trunc">' + esc(r.r || '—') + '</span>') + '</td>' +
      '<td class="tight">' + esc(r.p || '—') + '</td>' +
      '<td class="tight"><span class="chip" style="color:' + (SCOLOR[r.s] || 'var(--muted)') + '"><i></i>' + esc(r.s || 'Unspecified') + '</span></td>' +
      '<td class="tight">' + (r.li != null ? '<span class="chip">from lead gen</span>' : '<span class="note">untraced</span>') + '</td>' +
      '<td class="lct">' + (r.e ? esc(r.e).replace('@', '@<wbr>') : '<span class="note">—</span>') + '</td>' +
      (can('edit') ? '<td class="tight"><button class="btn sm" data-i="' + i + '">Edit</button> <button class="btn sm danger" data-del="' + i + '">Delete</button>' +
        (r.ed ? '<span class="sub">edited by ' + esc(r.ed.by) + '</span>' : '') + '</td>' : '') + '</tr>';
  }
  $('logTable').classList.toggle('hand', hand);
  $('logTable').innerHTML = shown.length ? html + '</tbody>'
    : '<tbody><tr><td class="empty">Nothing matches those filters</td></tr></tbody>';
  var eb = $('logTable').querySelectorAll('button[data-i]');
  for (var q = 0; q < eb.length; q++) eb[q].onclick = function () { openPitch(S.shownRows[+this.dataset.i]); };
  var db = $('logTable').querySelectorAll('button[data-del]');
  for (var w = 0; w < db.length; w++) db[w].onclick = function () { deletePitch(S.shownRows[+this.dataset.del]); };
  $('logTable').querySelectorAll('input[data-pi]').forEach(function (b) {
    b.onchange = function () {
      var r = S.shownRows[+this.dataset.pi];
      if (this.checked) S.logSel[r.id] = r; else delete S.logSel[r.id];
      this.closest('tr').classList.toggle('sel', this.checked);
      logBar();
    };
  });
  if ($('logAll')) $('logAll').onchange = function () {
    var on = this.checked;
    S.shownRows.forEach(function (r) { if (on) S.logSel[r.id] = r; else delete S.logSel[r.id]; });
    drawLog();
  };
  logBar();
  var hidden = page.count - shown.length;
  $('logMore').style.display = hidden > 0 ? '' : 'none';
  $('logMore').textContent = 'Show more (' + n0(hidden) + ' more)';
}

// The filter choices are fixed lists now: the rows are no longer all in the
// browser to read them from.
function fillLogFilters() {
  function fill(sel, options, label) {
    var cur = sel.value || 'ALL';
    sel.innerHTML = '<option value="ALL">' + label + '</option>' + options.map(function (o) {
      return '<option value="' + esc(o[0]) + '">' + esc(o[1]) + '</option>';
    }).join('');
    sel.value = cur;
    if (!sel.value) sel.value = 'ALL';
  }
  fill($('logS'), STATUS_CHOICES.map(function (st) { return [st, st === 'Unspecified' ? 'No status' : st]; }), 'All statuses');
  fill($('logP'), PITCH_PLATFORMS.map(function (p) { return [p, p]; }).concat([['Unspecified', 'No platform']]), 'All platforms');
  var people = (S.people || []).filter(function (p) { return p.role === 'sales' || p.role === 'mgp'; });
  fill($('logH'), [['NONE', 'Not recorded']].concat(people.map(function (p) { return [p.id, p.display_name]; })), 'All handlers');
}

// ---------------------------------------------------------------- pipeline

function daysSince(iso) {
  return Math.floor((Date.now() - new Date(iso + 'T00:00:00').getTime()) / 86400000);
}

function renderPipeline() {
  var key = codes().join(',');
  if (!S.live || S.live.key !== key) {
    $('pipeTable').innerHTML = '<tbody><tr><td class="loadnote">Loading…</td></tr></tbody>';
    var seq = (S.liveSeq = (S.liveSeq || 0) + 1);
    dbLivePitches(codes(), LIVE).then(function (rows) {
      if (seq !== S.liveSeq) return;
      S.live = { key: key, rows: rows };
      if (S.page === 'pipeline') renderPipeline();
    }).catch(function (e) {
      $('pipeTable').innerHTML = '<tbody><tr><td class="empty">Could not load the pipeline: ' + esc(e.message || e) + '</td></tr></tbody>';
    });
    return;
  }
  var rows = S.live.rows.filter(function (r) { return S.m === 'ALL' || r.d.slice(0, 7) === S.m; });
  var stages = {}, buckets = { '0–7': 0, '8–14': 0, '15–30': 0, '31–60': 0, '60+': 0 }, due = [];
  var today = new Date().toISOString().slice(0, 10);

  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    stages[r.s] = (stages[r.s] || 0) + 1;
    var age = daysSince(r.d);
    buckets[age <= 7 ? '0–7' : age <= 14 ? '8–14' : age <= 30 ? '15–30' : age <= 60 ? '31–60' : '60+']++;
    // A row with an inferred date was stamped to the first of its month, so
    // its age is manufactured. Those rows can still be chased on an explicit
    // follow-up date, but must not be called stale on a date nobody recorded.
    var overdue = r.fu && r.fu <= today;
    if (overdue || (age > 14 && !r.inf)) due.push({ row: r, age: age, guess: !!r.inf });
  }
  due.sort(function (a, b) { return b.age - a.age; });

  var warm = rows.filter(function (r) { return WARM.indexOf(r.s) >= 0; }).length;
  $('pipeKpis').innerHTML =
    kpi('Live prospects', n0(rows.length), 'not closed or lost') +
    kpi('Warm or better', n0(warm), 'warm, call or closed', 'var(--violet)') +
    kpi('Needs action', n0(due.length), 'overdue or stale', 'var(--amber)') +
    kpi('Over 60 days', n0(buckets['60+']), 'untouched', 'var(--red)');

  $('pipeStages').innerHTML = Object.keys(stages).length ? metricRows(
    Object.keys(stages).sort(function (a, b) { return stages[b] - stages[a]; }).map(function (k) {
      return { label: k, value: stages[k], color: SCOLOR[k] || 'var(--slate)' };
    })) : '<div class="empty">No live prospects</div>';

  var guessed = rows.filter(function (r) { return r.inf; }).length;
  $('pipeAge').innerHTML = metricRows(Object.keys(buckets).map(function (k) {
    return {
      label: k + ' days', value: buckets[k],
      color: k === '60+' ? 'var(--red)' : k === '31–60' ? 'var(--amber)' : 'var(--green)'
    };
  })) + (guessed
    ? '<p class="note" style="margin-top:12px"><b>' + n0(guessed) + '</b> of these rows had no date in the sheet and were stamped to the first of their month, so their age is a guess. They are excluded from the action list below unless they carry an explicit follow-up date.</p>'
    : '');

  $('pipeActNote').textContent = n0(due.length) + ' prospects';
  var html = '<thead><tr><th>Last touch</th><th class="num">Age</th><th>Contractor</th><th>Company</th><th>Role</th><th>Status</th></tr></thead><tbody>';
  for (i = 0; i < Math.min(due.length, 100); i++) {
    var d = due[i], rr = d.row;
    html += '<tr><td class="tight">' + esc(rr.d) + (d.guess ? '<span class="sub">inferred</span>' : '') + '</td>' +
      '<td class="num ' + (d.guess ? '' : d.age > 60 ? 'bad' : d.age > 30 ? 'warn' : '') + '">' +
      (d.guess ? '—' : d.age + 'd') + '</td>' +
      '<td class="tight"><span class="chip">' + esc(rr.c) + '</span></td>' +
      '<td>' + (rr.co ? esc(rr.co) : '<span class="note">—</span>') + '</td>' +
      '<td><span class="trunc">' + esc(rr.r || '—') + '</span></td>' +
      '<td class="tight"><span class="chip" style="color:' + (SCOLOR[rr.s] || 'var(--muted)') + '"><i></i>' + esc(rr.s) + '</span></td></tr>';
  }
  $('pipeTable').innerHTML = due.length ? html + '</tbody>'
    : '<tbody><tr><td class="empty">Nothing overdue</td></tr></tbody>';
}

// ---------------------------------------------------------------- data page

function renderData() {
  var q = S.quality, m = S.sum.meta, lk = q.link;
  $('qKpis').innerHTML =
    kpi('Pitches imported', n0(q.rows_imported), 'across ' + m.workbooks + ' workbooks') +
    kpi('Leads imported', n0(q.leads.imported), n0(q.leads.duplicates_removed) + ' duplicate links collapsed', 'var(--slate)') +
    kpi('Pitches traced to a lead', pct1(lk.pitches_traced_to_a_lead, lk.pitches_total), n0(lk.pitches_traced_to_a_lead) + ' of ' + n0(lk.pitches_total), 'var(--blue)') +
    kpi('Closed traced to a lead', lk.closed_traced + ' of ' + lk.closed_total, 'the rest are referrals or untraced', 'var(--green)') +
    kpi('Inferred dates', n0(q.rows_with_inferred_date), 'stamped to their month', 'var(--amber)') +
    kpi('Missing status', n0(q.missing_status), 'no status recorded', 'var(--red)');

  $('qConnect').innerHTML =
    '<p>The Sales logs are not independent of Lead Gen. Each Sales row is one lead pitched under one contractor, and the job-post link ties it back to the lead Rey sourced. <b>' +
    pct1(lk.pitches_traced_to_a_lead, lk.pitches_total) + '</b> of pitches match a lead this way.</p>' +
    '<p>That is why the same lead appears under up to four contractors, and why the Overview counts leads and pitches separately: sourcing 1,000 leads is not 1,000 messages, it is closer to 3,600.</p>' +
    '<p>Only <b>' + lk.closed_traced + ' of ' + lk.closed_total + '</b> closed clients trace to a sourced lead. The rest are logged without a link, mostly referrals or work from before June, so credit for them cannot be given to lead generation from the data we have.</p>';

  var lines = [
    ['Pitches imported', n0(q.rows_imported)],
    ['Date range', (m.first || '—') + ' to ' + (m.last || '—')],
    ['Duplicates removed', n0(q.duplicates_removed)],
    ['Rows with an inferred date', n0(q.rows_with_inferred_date)],
    ['Rows dropped (no date at all)', n0(q.rows_dropped_no_date)],
    ['Missing company', n0(q.missing_company)],
    ['Missing email', n0(q.missing_email)],
    ['Missing status', n0(q.missing_status)]
  ];
  var html = '<div class="tablewrap"><table class="kv"><tbody>';
  for (var i = 0; i < lines.length; i++)
    html += '<tr><td>' + esc(lines[i][0]) + '</td><td class="num"><b>' + lines[i][1] + '</b></td></tr>';
  html += '</tbody></table></div>';

  var odd = Object.keys(q.unrecognised_platforms || {}).concat(Object.keys(q.unrecognised_statuses || {}));
  html += '<p class="note" style="margin-top:12px">' + (odd.length
    ? 'Values that did not match the canonical lists: <b>' + esc(odd.join(', ')) + '</b>.'
    : 'Every platform and status value mapped to a canonical value. Variants such as <code>Sents</code>, <code>BossJobs</code> and <code>GlassdoorGlassdoor</code> were folded in on import.') + '</p>';

  var stray = strayMonths();
  if (stray.length) {
    html += '<p class="note" style="margin-top:9px">Months holding fewer than ' + STRAY_LIMIT +
      ' rows are treated as mistyped dates and kept off the charts and the month picker: <b>' +
      esc(stray.map(function (s) { return monthLabel(s.m) + ' (' + s.n + ')'; }).join(', ')) +
      '</b>. They are still imported and still counted in the totals above — worth correcting at source.</p>';
  }
  $('qTable').innerHTML = html;

  $('qExplain').innerHTML =
    '<p>In AB’s November workbook the Outreach Log holds <b>838</b> rows. <b>662</b> carry a date; only <b>650</b> carry a week label. ' +
    'Monthly Overview counted the dated rows, the weekly sheets summed the labelled ones, so the same month reported 662 and 650 on different tabs.</p>' +
    '<p>Twelve rows had a date but no week label and vanished from every weekly view. A further 176 had neither and appeared in no report at all — real work, invisible.</p>' +
    '<p>Here the week is <b>derived from the date</b> rather than typed, so a row cannot belong to a month without also belonging to a week. Every figure on this site is a query over the one table, which is why the pages cannot disagree with each other the way the tabs did.</p>';
}

// ---------------------------------------------------------------- paste



// The add/edit pitch form: one field per column of the old Outreach Log.
var PITCH_PLATFORMS = ['OLJ', 'LinkedIn', 'Indeed', 'Glassdoor', 'External', 'BossJob', 'AI Lead', 'Referral', 'Other'];
var MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Same rule as the import and the dashboard: days 1-7 are week 1, and so on, with
// days 29-31 folded into week 5.
function weekLabel(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return '';
  var day = +iso.slice(8, 10);
  return 'Week ' + Math.min(Math.floor((day - 1) / 7) + 1, 5) + ' of ' + MONTH_NAMES[+iso.slice(5, 7) - 1];
}

function setupPitchForm() {
  $('btnPaste').onclick = function () { openPitch(null); };
  $('pmX').onclick = $('pmCancel').onclick = closePitch;
  $('pmD').oninput = $('pmD').onchange = function () { $('pmW').value = weekLabel(this.value); };
  $('pmSave').onclick = function () { savePitch(false); };
  $('pmAnother').onclick = function () { savePitch(true); };
  $('pmForm').onsubmit = function (ev) { ev.preventDefault(); savePitch(false); };
}

function closePitch() { $('pitchModal').classList.remove('on'); }

// ---------------------------------------------------------------- roles

// What each signed-in role may do in the browser. The database enforces the
// same rules whatever this table says, so a hand-edited page gains nothing:
// the buttons simply fail.
var ROLES = {
  admin:   { id: 'admin', label: 'Administrator', edit: true, editLeads: true, editSocial: true, manage: true, evaluate: false, seeAll: true },
  mgp:     { id: 'mgp', label: 'Leader · supervisor', edit: true, editLeads: true, editSocial: true, manage: true, evaluate: true, seeAll: true },
  // A sales person works only their own contractors: the pitch pages, nothing else.
  sales:   { id: 'sales', label: 'Sales', edit: true, seeAll: false,
             pages: ['overview', 'weekly', 'performance', 'analytics', 'pipeline', 'leadgen', 'log'] },
  // Rey sources leads: his page, with his leads editable.
  leadgen: { id: 'leadgen', label: 'Lead generation', editLeads: true, seeAll: false, pages: ['leadgen'] },
  // Noe runs the social channels: the social page and its daily log.
  smm:     { id: 'smm', label: 'Brand & social media', editSocial: true, seeAll: false, pages: ['social'] }
};

function homePage() {
  var r = ROLES[S.role];
  return r && r.pages ? r.pages[0] : 'overview';
}

function pageAllowed(id) {
  var r = ROLES[S.role];
  return !r || !r.pages || r.pages.indexOf(id) >= 0;
}

function can(action) { return !!(ROLES[S.role] && ROLES[S.role][action]); }

// Only display choices (theme, sidebar, lead sort) are remembered in the browser; data is not.
function store(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* private mode */ }
}
function recall(key, fallback) {
  try {
    var raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) { return fallback; }
}

// ---------------------------------------------------------------- navigation

var ICONS = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M8 15h3"/>',
  trend: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  share: '<path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1z"/><path d="M16 9a4 4 0 0 1 0 6"/>',
  bars: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  funnel: '<path d="M3 4h18l-7 8v6l-4 2v-8z"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  db: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  check: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4h6v3H9z"/><path d="m9 14 2 2 4-4"/>',
  sliders: '<path d="M4 6h8M18 6h2M4 12h2M12 12h8M4 18h10M20 18h0"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>'
};

var NAV = [
  { sec: 'Dashboards', items: [['overview', 'Overview', 'grid'], ['weekly', 'Weekly', 'cal'], ['leadgen', 'Lead Gen', 'search'],
    ['performance', 'Sales', 'trend'], ['social', 'Social', 'share']] },
  { sec: 'Analysis', items: [['analytics', 'Analytics', 'bars'], ['pipeline', 'Pipeline', 'funnel']] },
  { sec: 'Records', items: [['log', 'Pitch Log', 'list'], ['data', 'Data', 'db']] },
  { sec: 'Team', items: [['evals', 'Evaluations', 'check'], ['manage', 'Manage', 'sliders']] }
];

function buildNav() {
  var html = '';
  NAV.forEach(function (group) {
    if (!group.items.some(function (it) { return pageAllowed(it[0]); })) return;
    html += '<div class="sec">' + group.sec + '</div>';
    group.items.filter(function (it) { return pageAllowed(it[0]); }).forEach(function (it) {
      html += '<button data-p="' + it[0] + '" title="' + it[1] + '"' + (S.page === it[0] ? ' class="on"' : '') + '>' +
        '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICONS[it[2]] + '</svg><span>' + it[1] + '</span></button>';
    });
  });
  $('tabs').innerHTML = html;
  var btns = $('tabs').querySelectorAll('button');
  for (var i = 0; i < btns.length; i++) {
    btns[i].onclick = function () {
      S.logLimit = 200;
      show(this.dataset.p);
      closeMenu();
    };
  }
}

function closeMenu() { $('side').classList.remove('open'); $('scrim').classList.remove('on'); }

// The sidebar folds into an icon rail (labels under the icons, like Canva)
// with the arrow on its edge, and opens again the same way. Each person's
// choice is remembered in their own browser. Phones keep the slide-out menu.
function setSideMini(mini, keep) {
  document.querySelector('.shell').classList.toggle('mini', mini);
  var t = $('sideTog');
  t.setAttribute('aria-expanded', mini ? 'false' : 'true');
  t.setAttribute('aria-label', mini ? 'Expand menu' : 'Collapse menu');
  t.title = mini ? 'Expand menu' : 'Collapse menu';
  closeAcct();
  if (keep) store('gr-side-mini', mini);
  // charts and wide tables settle into the new width once the slide ends
  setTimeout(function () { window.dispatchEvent(new Event('resize')); }, 260);
}

// In the rail the account links sit behind the round initial.
function closeAcct() { $('side').classList.remove('acctopen'); }
function toggleAcct() {
  if (!document.querySelector('.shell').classList.contains('mini')) return;
  var side = $('side');
  if (side.classList.contains('acctopen')) { closeAcct(); return; }
  var r = $('ucard').getBoundingClientRect();
  side.querySelector('.acct').style.top = Math.round(r.top) + 'px';
  side.classList.add('acctopen');
}

function stepMonth(dir) {
  var sel = $('selM'), i = sel.selectedIndex + dir;
  if (i < 0 || i >= sel.options.length) return;
  sel.selectedIndex = i;
  sel.onchange();
}

function setupShell() {
  buildNav();
  function paintTheme() {
    var t = document.documentElement.dataset.theme;
    if (!t) t = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    $('thLight').classList.toggle('on', t === 'light');
    $('thDark').classList.toggle('on', t === 'dark');
  }
  function pick(t) {
    document.documentElement.dataset.theme = t;
    store('gr-theme', t);
    paintTheme();
  }
  var theme = recall('gr-theme', null);
  if (theme) document.documentElement.dataset.theme = theme;
  $('thLight').onclick = function () { pick('light'); };
  $('thDark').onclick = function () { pick('dark'); };
  paintTheme();

  $('sideTog').onclick = function () {
    setSideMini(!document.querySelector('.shell').classList.contains('mini'), true);
  };
  setSideMini(!!recall('gr-side-mini', false), false);
  $('ucard').onclick = function (e) { e.stopPropagation(); toggleAcct(); };
  document.addEventListener('click', function (e) {
    if ($('side').classList.contains('acctopen') && !e.target.closest('.acct')) closeAcct();
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeAcct(); });
  $('btnMenu').onclick = function () { $('side').classList.add('open'); $('scrim').classList.add('on'); };
  $('scrim').onclick = closeMenu;
  $('mPrev').onclick = function () { stepMonth(-1); };
  $('mNext').onclick = function () { stepMonth(1); };
}

function greeting() {
  var d = new Date(), days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return days[d.getDay()] + ', ' + d.getDate() + ' ' + ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'][d.getMonth()] + ' ' + d.getFullYear();
}

// ---------------------------------------------------------------- sign-in

function showView(view, message) {
  document.body.classList.toggle('in', view === 'app');
  $('authwrap').dataset.view = view;
  if (message != null) $('authMsg').textContent = message;
}

function emptyQuality() {
  return {
    generated: null, rows_imported: 0, rows_with_inferred_date: 0, rows_dropped_no_date: 0,
    duplicates_removed: 0, unrecognised_platforms: {}, unrecognised_statuses: {}, missing_company: 0,
    missing_email: 0, missing_status: 0,
    leads: { imported: 0, duplicates_removed: 0, undated: 0, with_email: 0, with_company: 0, with_link: 0,
      with_compensation: 0, never_pitched: 0, unrecognised_platforms: {} },
    link: { pitches_traced_to_a_lead: 0, pitches_total: 0, closed_total: 0, closed_traced: 0 },
    social: { rows: 0, placeholder_rows_skipped: 0, blank_followers: 0, blank_reach: 0, new_followers_all_zero: true }
  };
}

async function start() {
  if (!window.supabase || !window.GR_CONFIG) {
    showView('blocked', 'The sign-in library did not load. Check your connection and reload the page.');
    return;
  }
  initClient();
  var current = await sb.auth.getSession();
  if (current.data && current.data.session) await enter(current.data.session.user);
  else showView('login');
}

async function enter(user) {
  showView('gate', 'Loading your dashboard…');
  try {
    var prof = await ok(await sb.from('gr_profiles').select('id,display_name,role,active').eq('id', user.id).maybeSingle());
    if (!prof || !prof.active) {
      showView('blocked', 'This account is not set up for the dashboard yet. Ask the admin to add you.');
      return;
    }
    if (!ROLES[prof.role]) {
      showView('blocked', 'Hi ' + prof.display_name + '. Your own dashboard is not ready yet. Nothing is wrong with your account; it will open here when it is built.');
      return;
    }
    S.user = { id: user.id, email: user.email, name: prof.display_name, role: prof.role };
    S.role = prof.role;
    await loadAll();
    if (S.role === 'sales' && !visibleCodes().length) {
      showView('blocked', 'No contractors are assigned to you yet. Ask the admin to assign them.');
      return;
    }
    buildNav();
    afterLoad();
    show(homePage());
    showView('app');
  } catch (e) {
    showView('blocked', 'Could not load the dashboard: ' + (e.message || e));
  }
}

// Fill in the contractors, who looks after each one, and the people grouped
// under them, from what the database says today.
function applyContractors(rows, ownerMap) {
  SALES_CODES = rows.filter(function (r) { return r.tracked; }).map(function (r) { return r.code; });
  CONTRACTORS = {};
  rows.forEach(function (r) {
    CONTRACTORS[r.code] = { name: r.code, full: r.name, tracked: r.tracked, manager: ownerMap[r.code] || '' };
  });
  OWNERS = {};
  (S.people || []).forEach(function (p) {
    if (p.active && p.role === 'sales') OWNERS[p.display_name] = { role: 'Sales', codes: [] };
  });
  SALES_CODES.forEach(function (c) {
    var owner = ownerMap[c];
    if (!owner) return;
    (OWNERS[owner] = OWNERS[owner] || { role: 'Sales', codes: [] }).codes.push(c);
  });
}

var EVAL_EXTRA = {
  sales: { key: 'followup', label: 'Follow-up discipline', hint: 'Chases replies and warm leads on time' },
  leadgen: { key: 'leadquality', label: 'Lead quality', hint: 'Leads that fit and get replies, not just volume' },
  smm: { key: 'consistency', label: 'Content consistency', hint: 'Posts and logs the insights on schedule' }
};
var KIND_LABEL = { sales: 'Sales', leadgen: 'Lead generation', smm: 'Brand & social media' };

// The people MGP reviews: everyone active in a sales, lead-gen or social role.
function buildPeople() {
  var order = { sales: 1, leadgen: 2, smm: 3 };
  PEOPLE = (S.people || []).filter(function (p) { return p.active && EVAL_EXTRA[p.role]; })
    .sort(function (a, b) { return order[a.role] - order[b.role] || (a.display_name < b.display_name ? -1 : 1); })
    .map(function (p) { return { id: p.id, name: p.display_name, kind: p.role, role: KIND_LABEL[p.role], extra: EVAL_EXTRA[p.role] }; });
}

function emptySummary() {
  return {
    meta: { generated: '', rows: 0, contractors: {}, first: null, last: null, workbooks: 0, leads: 0,
      leads_first: null, leads_last: null, social_rows: 0 },
    facts: [], daily: [], weekly: [], wfacts: [], pending: [], lfacts: [], lead_daily: [], lead_logged: [], lead_fan: {}, roles: [],
    platform_rollup: [], funnel_order: [], dead_statuses: [], follow_up_statuses: []
  };
}

async function loadAll() {
  var staff = can('seeAll'), role = S.role;
  S.people = await dbPeople();
  NAMES = {};
  S.people.forEach(function (p) { NAMES[p.id] = p.display_name; });
  var me = S.people.filter(function (p) { return S.user && p.id === S.user.id; })[0];
  if (me) S.user.name = me.display_name;          // follows a rename
  buildPeople();
  // Each role loads only what its pages use; the database would refuse the rest anyway.
  var res = await Promise.all([dbOwners(), dbTargets(),
    role === 'smm' ? Promise.resolve(emptySummary()) : dbSummary(),
    staff || role === 'leadgen' ? dbQuality() : Promise.resolve(null),
    staff || role === 'smm' ? dbSocial() : Promise.resolve([]),
    staff ? dbEvals() : Promise.resolve({}), dbContractors()]);
  applyContractors(res[6], res[0]);
  Object.keys(res[1]).forEach(function (k) { TARGETS[k] = res[1][k]; });
  S.sum = res[2]; S.quality = res[3] || emptyQuality(); S.smmBase = res[4]; S.evals = res[5];
  invalidatePitches(); S.lq = null; S.lqUse = null; S.c = 'ALL'; S.m = 'ALL'; S.page = homePage();
  mergeSocial();
}

// Months the month picker offers, from whatever this person's pages show.
function availableMonths() {
  if (S.role === 'leadgen') {
    var lm = {};
    S.sum.lfacts.forEach(function (r) { lm[r.m] = 1; });
    return Object.keys(lm).sort();
  }
  if (S.role === 'smm') {
    var sm = {};
    S.smm.forEach(function (r) { sm[r.d.slice(0, 7)] = 1; });
    return Object.keys(sm).sort();
  }
  return monthsInData();
}

function afterLoad() {
  $('genAt').textContent = S.quality.generated ? S.quality.generated.replace('T', ' ') : 'never: nothing has been loaded into the database yet';
  if (S.role === 'sales') $('preview').textContent = 'You are looking at your own contractors (' + visibleCodes().join(' + ') + '). Changes you make here are saved and record who made them.';
  if (S.role === 'leadgen') $('preview').textContent = 'Your leads and how they did once sales pitched them. Leads you add, edit or delete are saved for everyone and record that you did it.';
  if (S.role === 'smm') $('preview').textContent = 'The social numbers you log. Days you add, edit or delete are saved for everyone and record that you did it.';
  $('uAv').textContent = S.user.name.charAt(0);
  $('uName').textContent = S.user.name;
  $('uRole').textContent = ROLES[S.role].label;
  $('acctMail').textContent = S.user.email;

  fillLogFilters();
  $('selM').innerHTML = '<option value="ALL">All months</option>' +
    availableMonths().map(function (m) { return '<option value="' + m + '">' + monthLabel(m) + '</option>'; }).join('');
  fillContractorSelect();
}

async function refreshSummary() {
  if (S.role !== 'smm') S.sum = await dbSummary();
  render();
}

async function signOut() {
  try { await sb.auth.signOut(); } catch (e) { /* the page reloads either way */ }
  window.location.reload();
}

// ---------------------------------------------------------------- manage



function renderManage() {
  var labels = [['outreach', 'Pitches'], ['responded', 'Responded'], ['warm', 'Warm leads'], ['calls', 'Discovery calls'], ['closed', 'Closed']];
  var ro = !can('manage');
  $('mgTargets').innerHTML = labels.map(function (l) {
    return '<label class="fld"><span>' + l[1] + '</span><input class="f" type="number" min="0" data-t="' + l[0] + '" value="' + TARGETS[l[0]] + '"' + (ro ? ' disabled' : '') + '></label>';
  }).join('');
  var inputs = $('mgTargets').querySelectorAll('input');
  for (var i = 0; i < inputs.length; i++) {
    inputs[i].onchange = async function () {
      var v = Number(this.value), key = this.dataset.t;
      if (isNaN(v) || v < 0) { this.value = TARGETS[key]; return; }
      try {
        await dbSaveTarget(key, v);
        TARGETS[key] = v;
        $('mgMsg').textContent = 'Target saved. Every page uses it straight away.';
      } catch (e) { this.value = TARGETS[key]; $('mgMsg').textContent = 'Could not save: ' + (e.message || e); }
    };
  }
  renderContractorTable();
  renderTeamTable();
  renderDeleted();
}

// People who can look after a contractor: everyone active who pitches.
function ownerChoices() {
  return (S.people || []).filter(function (p) { return p.active && (p.role === 'sales' || p.role === 'mgp'); });
}

function renderContractorTable() {
  var codes = Object.keys(CONTRACTORS).sort(function (a, b) {
    return (CONTRACTORS[b].tracked - CONTRACTORS[a].tracked) || (a < b ? -1 : 1);
  });
  var people = ownerChoices();
  var html = '<thead><tr><th>Code</th><th>Full name</th><th>Looked after by</th><th>Status</th><th></th></tr></thead><tbody>';
  codes.forEach(function (c) {
    var k = CONTRACTORS[c], owner = k.manager;
    var options = (owner ? '' : '<option value="">Choose…</option>') + people.map(function (p) {
      return '<option' + (p.display_name === owner ? ' selected' : '') + '>' + esc(p.display_name) + '</option>';
    }).join('') + (owner && !people.some(function (p) { return p.display_name === owner; }) ? '<option selected>' + esc(owner) + '</option>' : '');
    html += '<tr><td class="tight"><b>' + esc(c) + '</b></td>' +
      '<td>' + (k.full && k.full !== c ? esc(k.full) : '<span class="note">—</span>') + '</td>' +
      '<td>' + (k.tracked ? '<select class="f" data-owner="' + esc(c) + '">' + options + '</select>' : '<span class="note">not tracked here</span>') + '</td>' +
      '<td class="tight">' + (k.tracked ? '<span class="chip st-done"><i></i>Tracked</span>' : '<span class="chip st-new"><i></i>Not tracked</span>') + '</td>' +
      '<td class="tight"><button class="btn sm" data-editc="' + esc(c) + '">Edit</button></td></tr>';
  });
  $('mgContractors').innerHTML = html + '</tbody>';
  var sels = $('mgContractors').querySelectorAll('select[data-owner]');
  for (var j = 0; j < sels.length; j++) {
    sels[j].onchange = async function () {
      var code = this.dataset.owner, person = this.value;
      if (!person) return;
      try { await dbSetOwner(code, person); }
      catch (e) { $('mgMsg').textContent = 'Could not change it: ' + (e.message || e); renderContractorTable(); return; }
      await reloadKeepingPage(code + ' is now looked after by ' + person + '. Sales figures regroup straight away.');
    };
  }
  var eds = $('mgContractors').querySelectorAll('button[data-editc]');
  for (var e = 0; e < eds.length; e++) eds[e].onclick = function () { editContractor(this.dataset.editc); };
}

var STATUS_LABEL = { active: '<span class="chip st-done"><i></i>Active</span>', left: '<span class="chip st-new"><i></i>Left</span>',
  waiting: '<span class="chip st-prog"><i></i>Waiting for login</span>' };

// Leaders and admins are changed by the admin only; nobody marks themselves as left.
function mayChange(member) {
  if (S.role === 'admin') return true;
  return member.role !== 'admin' && member.role !== 'mgp';
}

function renderTeamTable() {
  $('mgTeam').innerHTML = '<tbody><tr><td class="loadnote">Loading the team…</td></tr></tbody>';
  dbTeam().then(function (team) {
    var order = { active: 1, waiting: 2, left: 3 };
    team.sort(function (a, b) { return order[a.status] - order[b.status] || (a.name < b.name ? -1 : 1); });
    S.team = team;
    var html = '<thead><tr><th>Name</th><th>Role</th><th>Email</th><th>Status</th><th></th></tr></thead><tbody>';
    team.forEach(function (m, i) {
      var self = S.user && m.id === S.user.id, acts = '';
      if (m.status === 'waiting') {
        if (mayChange(m)) acts = '<button class="btn sm danger" data-uninvite="' + i + '">Remove</button>';
      } else {
        if (self || mayChange(m)) acts += '<button class="btn sm" data-rename="' + i + '">Rename</button> ';
        if (S.role === 'admin') acts += '<button class="btn sm" data-email="' + i + '">Change email</button> ';
        if (!self && mayChange(m)) acts += m.active ? '<button class="btn sm danger" data-left="' + i + '">Mark as left</button>'
          : '<button class="btn sm" data-back="' + i + '">Bring back</button>';
      }
      var owns = m.role === 'sales' && m.active && OWNERS[m.name] ? OWNERS[m.name].codes : [];
      html += '<tr><td class="tight"><b>' + esc(m.name) + '</b>' + (self ? ' <span class="note">(you)</span>' : '') +
        (owns.length ? '<span class="sub">looks after ' + esc(owns.join(', ')) + '</span>' : '') + '</td>' +
        '<td class="tight">' + esc(ROLE_NAMES[m.role] || m.role) + '</td>' +
        '<td>' + esc(m.email || '') + '</td><td class="tight">' + (STATUS_LABEL[m.status] || esc(m.status)) + '</td>' +
        '<td class="tight">' + acts + '</td></tr>';
    });
    $('mgTeam').innerHTML = html + '</tbody>';
    function bind(attr, fn) {
      var bs = $('mgTeam').querySelectorAll('button[data-' + attr + ']');
      for (var k = 0; k < bs.length; k++) bs[k].onclick = function () { fn(S.team[+this.getAttribute('data-' + attr)]); };
    }
    bind('rename', renameMember);
    bind('email', changeEmail);
    bind('left', function (m) { setMemberActive(m, false); });
    bind('back', function (m) { setMemberActive(m, true); });
    bind('uninvite', removeInvite);
  }).catch(function (e) { $('mgTeam').innerHTML = '<tbody><tr><td class="empty">Could not load the team: ' + esc(e.message || e) + '</td></tr></tbody>'; });
}

// One small dialog for every Manage form.
function openMm(title, fields, hint, saveLabel, onSave) {
  $('mmTitle').textContent = title;
  $('mmBody').innerHTML = fields;
  $('mmHint').innerHTML = hint || '';
  $('mmMsg').textContent = '';
  $('mmSave').textContent = saveLabel;
  $('mmSave').disabled = false;
  S.mmSave = onSave;
  $('mgModal').classList.add('on');
  var first = $('mmBody').querySelector('input,select');
  if (first) first.focus();
}

async function submitMm() {
  if (!S.mmSave) return;
  $('mmSave').disabled = true;
  try {
    var done = await S.mmSave();
    if (done === false) { $('mmSave').disabled = false; return; }   // the form showed its own problem
    $('mgModal').classList.remove('on');
  } catch (e) {
    $('mmMsg').textContent = e.message || String(e);
    $('mmSave').disabled = false;
  }
}

async function reloadKeepingPage(message) {
  var page = S.page;
  await loadAll();
  buildNav();
  afterLoad();
  show(page);
  if (message) $('mgMsg').textContent = message;
}

function ownerSelect(id, current) {
  return '<select class="f" id="' + id + '"><option value="">Decide later</option>' + ownerChoices().map(function (p) {
    return '<option' + (p.display_name === current ? ' selected' : '') + '>' + esc(p.display_name) + '</option>';
  }).join('') + '</select>';
}

function addContractor() {
  openMm('Add a contractor',
    '<label class="fld"><span>Code *</span><input class="f" id="mcCode" maxlength="6" placeholder="e.g. JDL" style="text-transform:uppercase"></label>' +
    '<label class="fld"><span>Full name</span><input class="f" id="mcName" placeholder="Optional"></label>' +
    '<label class="fld"><span>Looked after by</span>' + ownerSelect('mcOwner', '') + '</label>',
    'The code is what appears in the filters, the pitch form and the Pitch Log: 2 to 6 capital letters or digits.',
    'Add contractor', async function () {
      var code = $('mcCode').value.trim().toUpperCase(), name = $('mcName').value.trim(), owner = $('mcOwner').value;
      if (!/^[A-Z0-9]{2,6}$/.test(code)) { $('mmMsg').textContent = 'Use 2 to 6 capital letters or digits for the code.'; return false; }
      await dbAddContractor(code, name);
      if (owner) await dbSetOwner(code, owner);
      await reloadKeepingPage(code + ' added' + (owner ? ', looked after by ' + owner : '. Choose who looks after it below') + '.');
    });
}

function editContractor(code) {
  var k = CONTRACTORS[code];
  openMm('Edit ' + code,
    '<label class="fld wide"><span>Full name</span><input class="f" id="mcName" value="' + esc(k.full && k.full !== code ? k.full : '') + '"></label>' +
    '<label class="fld wide checkfld"><input type="checkbox" id="mcTracked"' + (k.tracked ? ' checked' : '') + '> <span>Track this contractor on the site</span></label>',
    'A contractor that is not tracked disappears from the pickers, filters and totals. Its pitches stay in the database and come back if you track it again.',
    'Save', async function () {
      await dbUpdateContractor(code, { name: $('mcName').value.trim() || code, tracked: $('mcTracked').checked });
      await reloadKeepingPage(code + ' saved.');
    });
}

function roleOptions() {
  var roles = [['sales', 'Sales'], ['leadgen', 'Lead generation'], ['smm', 'Brand & social media']];
  if (S.role === 'admin') roles.push(['mgp', 'Leader'], ['admin', 'Administrator']);
  return roles.map(function (r) { return '<option value="' + r[0] + '">' + r[1] + '</option>'; }).join('');
}

function addMember() {
  openMm('Add a team member',
    '<label class="fld"><span>Name *</span><input class="f" id="mmName" placeholder="As it should appear on the site"></label>' +
    '<label class="fld"><span>Email *</span><input class="f" type="email" id="mmEmail" placeholder="The address they will sign in with"></label>' +
    '<label class="fld"><span>Role *</span><select class="f" id="mmRole">' + roleOptions() + '</select></label>',
    'This puts them on the sign-in list. Next, create their login in Supabase: <b>Authentication → Users → Add user → Create new user</b>, with the same email and <b>Auto Confirm User</b> ticked. They appear here as Active as soon as it exists.',
    'Add to the team', async function () {
      var name = $('mmName').value.trim(), email = $('mmEmail').value.trim(), role = $('mmRole').value;
      if (!name) { $('mmMsg').textContent = 'Give their name.'; return false; }
      if (!email || !$('mmEmail').checkValidity()) { $('mmMsg').textContent = 'An email is required: the address they will sign in with.'; return false; }
      var state = await dbAddMember(email, name, role);
      await reloadKeepingPage(state === 'ready'
        ? name + ' added. Their login already exists, so they can sign in now.'
        : name + ' added. Now create their login in Supabase (Authentication → Users → Add user) with ' + email.toLowerCase() + ' and Auto Confirm User ticked.');
    });
}

function renameMember(m) {
  openMm('Rename ' + m.name,
    '<label class="fld wide"><span>New name *</span><input class="f" id="mmName" value="' + esc(m.name) + '"></label>',
    'The new name shows everywhere at once, including on work already credited to them. If a new person is replacing someone, add the new person instead, move the contractors to them, and mark the old one as left, so past work keeps the old name.',
    'Rename', async function () {
      var name = $('mmName').value.trim();
      if (!name) { $('mmMsg').textContent = 'Give a name.'; return false; }
      await dbRenameMember(m.id, name);
      await reloadKeepingPage(m.name + ' is now ' + name + '.');
    });
}

// Admin only: moves a login to a new address. Same account, so contractors,
// credit and past work stay with the person; the password stays too.
function changeEmail(m) {
  var self = S.user && m.id === S.user.id;
  openMm('Change ' + m.name + '\u2019s email',
    '<label class="fld wide"><span>Now</span><input class="f" value="' + esc(m.email || '') + '" disabled></label>' +
    '<label class="fld wide"><span>New email *</span><input class="f" type="email" id="mmEmail" placeholder="The address they will sign in with"></label>',
    'They sign in with the new address from now on, with the same password, and the old address stops working. ' +
    'Their contractors and all their past work stay with them.' +
    (self ? '' : ' Anyone signed in on this account is signed out. If someone else might know the password, ask ' + esc(m.name) + ' to use <b>Change password</b> after signing in.'),
    'Change email', async function () {
      var email = $('mmEmail').value.trim();
      if (!email || !$('mmEmail').checkValidity()) { $('mmMsg').textContent = 'Give the new email.'; return false; }
      await dbChangeEmail(m.id, email);
      await reloadKeepingPage(m.name + ' now signs in with ' + email.toLowerCase() + '.');
    });
}

async function setMemberActive(m, active) {
  var owns = OWNERS[m.name] ? OWNERS[m.name].codes : [];
  var question = active ? 'Bring ' + m.name + ' back? They will be able to sign in again.'
    : 'Mark ' + m.name + ' as left?\n\nThey will no longer be able to sign in. Work already credited to them keeps their name.' +
      (owns.length ? '\n\nThey still look after ' + owns.join(', ') + ': move those to someone else under Contractors.' : '');
  if (!window.confirm(question)) return;
  try { await dbSetMemberActive(m.id, active); }
  catch (e) { $('mgMsg').textContent = 'Could not change it: ' + (e.message || e); return; }
  await reloadKeepingPage(m.name + (active ? ' is back on the team.' : ' is marked as left.'));
}

async function removeInvite(m) {
  if (!window.confirm('Remove ' + m.name + ' (' + m.email + ') from the sign-in list? They have no login yet.')) return;
  try { await dbRemoveInvite(m.email); }
  catch (e) { $('mgMsg').textContent = 'Could not remove them: ' + (e.message || e); return; }
  await reloadKeepingPage(m.name + ' removed.');
}

var ROLE_NAMES = { admin: 'Administrator', mgp: 'Leader', sales: 'Sales', leadgen: 'Lead generation', smm: 'Brand & social' };

function fillContractorSelect() {
  // every tracked contractor, including one added today that has no pitches yet
  var cur = S.c, present = SALES_CODES.slice().sort();
  var staff = can('seeAll');
  if (!staff) present = present.filter(function (c) { return visibleCodes().indexOf(c) >= 0; });
  $('selC').innerHTML = '<option value="ALL">' + (staff ? 'All contractors' : 'All my contractors') + '</option>' +
    (staff ? Object.keys(OWNERS).map(function (p) {
      return '<option value="P:' + p + '">' + p + ' · ' + (OWNERS[p].codes.join(' + ') || 'none') + '</option>';
    }).join('') : '') +
    present.map(function (c) {
      return '<option value="' + c + '">' + c + (staff ? ' · ' + (CONTRACTORS[c] ? CONTRACTORS[c].manager : '?') : '') + '</option>';
    }).join('');
  $('selC').value = cur;
  if (!$('selC').value) { S.c = 'ALL'; $('selC').value = 'ALL'; }
  render();
}

// ---------------------------------------------------------------- social

function mergeSocial() {
  S.smm = S.smmBase;
  S.smm.forEach(function (r) { delete r.bad; });
  markSuspect(S.smm);
}

var STATUS_CHOICES = ['Sent', 'Pending', 'Replied', 'Warm Lead', 'Scheduled DC', '1st Follow Up',
  '2nd Follow Up', '3rd Follow Up', 'Nurture', 'Closed', 'Lost', 'No Response', 'Unspecified'];

// ---- change the status of every ticked pitch at once

function logBar() {
  var n = Object.keys(S.logSel || {}).length;
  $('logBar').classList.toggle('on', n > 0);
  $('logSelN').textContent = n + (n === 1 ? ' pitch ticked' : ' pitches ticked');
}

function bulkRows() { return Object.keys(S.logSel || {}).map(function (k) { return S.logSel[k]; }); }

function openBulk() {
  var rows = bulkRows();
  if (!rows.length) return;
  $('bkTitle').textContent = 'Change the status of ' + rows.length + (rows.length === 1 ? ' pitch' : ' pitches');
  $('bkS').innerHTML = '<option value="">Pick a status…</option>' + STATUS_CHOICES.map(function (s) { return '<option>' + esc(s) + '</option>'; }).join('');
  $('bkMsg').textContent = '';
  bulkHint();
  $('bkApply').disabled = false;
  $('bulkModal').classList.add('on');
  $('bkS').focus();
}
function closeBulk() { $('bulkModal').classList.remove('on'); }

// What Apply will do, said before it is clicked.
function bulkHint() {
  var to = $('bkS').value, rows = bulkRows();
  if (!to) { $('bkHint').textContent = ''; return; }
  var target = to === 'Unspecified' ? null : to;
  var same = rows.filter(function (r) { return (r.s || null) === target; }).length;
  var dated = rows.filter(function (r) { return r.s === 'Pending' && target !== 'Pending'; }).length;
  $('bkHint').textContent = [
    dated ? dated + (dated === 1 ? ' is Pending, so its date moves' : ' are Pending, so their dates move') + ' to today, the day they went out.' : '',
    same ? same + (same === 1 ? ' already has' : ' already have') + ' that status and stay as they are.' : '',
    rows.length - dated - same > 0 ? 'The others keep their dates.' : ''
  ].filter(Boolean).join(' ');
}

async function applyBulk() {
  var to = $('bkS').value;
  if (!to) { $('bkMsg').textContent = 'Pick a status first.'; return; }
  var target = to === 'Unspecified' ? null : to, today = new Date().toISOString().slice(0, 10);
  var rows = bulkRows().filter(function (r) { return (r.s || null) !== target; });
  if (!rows.length) { $('bkMsg').textContent = 'Those pitches already have that status.'; return; }
  var dated = rows.filter(function (r) { return r.s === 'Pending' && target !== 'Pending'; });
  var kept = rows.filter(function (r) { return dated.indexOf(r) < 0; });
  // for Undo: each pitch's old status and date
  var before = rows.map(function (r) { return { id: r.id, s: r.s || null, d: r.d, inf: !!r.inf }; });
  $('bkApply').disabled = true;
  try {
    if (dated.length) await dbUpdatePitches(dated.map(function (r) { return r.id; }), { status: target, pitched_on: today, date_inferred: false });
    if (kept.length) await dbUpdatePitches(kept.map(function (r) { return r.id; }), { status: target });
  } catch (e) {
    $('bkApply').disabled = false;
    $('bkMsg').textContent = 'Could not change them: ' + (e.message || e);
    await refreshLogRows(rows.map(function (r) { return r.id; }));   // some may have changed before the error
    return;
  }
  closeBulk();
  S.logSel = {};
  await afterBulk(rows.map(function (r) { return r.id; }));
  toast('Changed ' + rows.length + (rows.length === 1 ? ' pitch' : ' pitches') + ' to ' + (target || 'Unspecified') + '.', 'Undo', async function () {
    try {
      // one update per old status and date
      var groups = {};
      before.forEach(function (b) { var k = JSON.stringify([b.s, b.d, b.inf]); (groups[k] = groups[k] || []).push(b.id); });
      for (var k in groups) {
        var g = JSON.parse(k);
        await dbUpdatePitches(groups[k], { status: g[0], pitched_on: g[1], date_inferred: g[2] });
      }
    } catch (e) { toast('Could not undo: ' + (e.message || e)); return; }
    await afterBulk(before.map(function (b) { return b.id; }));
    toast('Undone.');
  });
}

// Put the changed pitches back in the list where they were, freshly read.
async function refreshLogRows(ids) {
  if (!S.logPage) return;
  var page = S.logPage, fresh;
  try { fresh = await dbPitchesByIds(ids); } catch (e) { S.logPage = null; if (S.page === 'log') renderLog(); return; }
  var by = {};
  fresh.forEach(function (r) { by[r.id] = r; });
  page.rows = page.rows.map(function (r) { return by[r.id] || r; });
  if (S.page === 'log' && S.logPage === page) drawLog();
}
async function afterBulk(ids) {
  S.live = null; S.lq = null; S.lqUse = null;     // the pipeline and the lead queue read statuses too
  await refreshLogRows(ids);
  refreshSummary();
}

// ---- edit one pitch

function openPitch(row) {
  S.editing = row || null;
  var choices = visibleCodes();
  var fallback = codes().length === 1 ? codes()[0] : choices[0];
  $('pmTitle').textContent = row ? 'Edit pitch · ' + row.c : 'Add a pitch';
  $('pmC').innerHTML = choices.map(function (c) {
    return '<option value="' + c + '"' + ((row ? row.c : fallback) === c ? ' selected' : '') + '>' + c + '</option>';
  }).join('');
  // Anyone who pitches can be named, so whoever covers for an absent colleague
  // logs the work under their own name. A person who has left stays selectable
  // only on the rows already credited to them.
  var people = handlerChoices(row ? row.h : null);
  var pick = row ? (row.h || '') : defaultHandler($('pmC').value);
  $('pmH').innerHTML = '<option value="">Not recorded</option>' + people.map(function (p) {
    return '<option value="' + p.id + '"' + (pick === p.id ? ' selected' : '') + '>' + esc(p.display_name) + (p.active ? '' : ' (left)') + '</option>';
  }).join('');
  S.handlerTouched = !!row;
  $('pmH').onchange = function () { S.handlerTouched = true; };
  $('pmC').onchange = function () { if (!S.handlerTouched) $('pmH').value = defaultHandler(this.value); };
  var plat = row ? row.p : '';
  $('pmP').innerHTML = '<option value="">Choose…</option>' + PITCH_PLATFORMS.map(function (p) {
    return '<option' + (plat === p ? ' selected' : '') + '>' + p + '</option>';
  }).join('') + (plat && PITCH_PLATFORMS.indexOf(plat) < 0 ? '<option selected>' + esc(plat) + '</option>' : '');
  var status = row ? (row.s || 'Unspecified') : 'Sent';
  $('pmS').innerHTML = STATUS_CHOICES.map(function (st) {
    return '<option value="' + st + '"' + (status === st ? ' selected' : '') + '>' + (st === 'Unspecified' ? 'No status' : st) + '</option>';
  }).join('');
  $('pmD').value = row ? row.d : new Date().toISOString().slice(0, 10);
  $('pmW').value = weekLabel($('pmD').value);
  $('pmN').value = row ? row.n || '' : '';
  $('pmE').value = row ? row.e || '' : '';
  $('pmCo').value = row ? row.co || '' : '';
  $('pmR').value = row ? row.r || '' : '';
  $('pmL').value = row ? row.l || '' : '';
  $('pmFu').value = row ? row.fu || '' : '';
  $('pmNt').value = row ? row.nt || '' : '';
  $('pmAnother').style.display = row ? 'none' : '';
  $('pmMsg').textContent = row && row.ed ? 'Last changed by ' + row.ed.by + ' on ' + row.ed.at + '.' : '';
  $('pmHist').textContent = '';
  // A Pending pitch is an assigned lead not sent yet. Moving it on means it
  // went out, so its date becomes today: it counts in the week it was sent.
  $('pmWarn').textContent = '';
  S.pmWasPending = !!(row && row.s === 'Pending');
  $('pmS').onchange = function () {
    if (!S.pmWasPending) return;
    var today = new Date().toISOString().slice(0, 10);
    if (this.value !== 'Pending' && $('pmD').value !== today) {
      S.pmOldDate = S.pmOldDate || $('pmD').value;
      $('pmD').value = today; $('pmW').value = weekLabel(today);
      $('pmWarn').textContent = 'Date set to today (' + today + '), the day it went out. It was assigned on ' + S.pmOldDate + '. Change the date if it was sent another day.';
    } else if (this.value === 'Pending' && S.pmOldDate) {
      $('pmD').value = S.pmOldDate; $('pmW').value = weekLabel(S.pmOldDate); $('pmWarn').textContent = ''; S.pmOldDate = null;
    }
  };
  S.pmOldDate = null;
  markBad([]);
  $('pitchModal').classList.add('on');
  (row ? $('pmS') : $('pmN')).focus();
  if (row) {
    dbPitchHistory(row.id).then(function (lines) {
      if (S.editing === row && lines.length) $('pmHist').innerHTML = '<b>Status history</b><br>' + lines.map(esc).join('<br>');
    }).catch(function () { /* history is a courtesy; the edit still works */ });
  }
}

function handlerChoices(current) {
  return (S.people || []).filter(function (p) {
    return (p.role === 'sales' || p.role === 'mgp') && (p.active || p.id === current);
  });
}

// A sales person adding a pitch is usually its handler; otherwise suggest
// whoever looks after the contractor. Either can be changed.
function defaultHandler(code) {
  if (S.role === 'sales' && S.user) return S.user.id;
  var owner = CONTRACTORS[code] && CONTRACTORS[code].manager;
  var match = handlerChoices(null).filter(function (p) { return p.display_name === owner; })[0];
  return match ? match.id : '';
}

function markBad(ids) {
  ['pmCf', 'pmDf', 'pmEf', 'pmCof', 'pmRf', 'pmLf'].forEach(function (id) { $(id).classList.toggle('bad', ids.indexOf(id) >= 0); });
}

async function savePitch(another) {
  var row = S.editing, bad = [], problems = [];
  var link = $('pmL').value.trim();
  if (link && !/^https?:\/\//i.test(link)) link = 'https://' + link;   // people paste links without the scheme
  var f = {
    contractor_code: $('pmC').value, pitched_on: $('pmD').value,
    contact_name: $('pmN').value.trim() || null, email: $('pmE').value.trim() || null,
    company: $('pmCo').value.trim() || null, platform: $('pmP').value || null,
    role_title: $('pmR').value.trim() || null, link: link || null,
    status: $('pmS').value === 'Unspecified' ? null : $('pmS').value,
    notes: $('pmNt').value.trim() || null, follow_up_on: $('pmFu').value || null,
    handled_by: $('pmH').value || null
  };
  if (!f.contractor_code) { bad.push('pmCf'); problems.push('pick a contractor'); }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.pitched_on)) { bad.push('pmDf'); problems.push('pick a date'); }
  if (f.email && !$('pmE').checkValidity()) { bad.push('pmEf'); problems.push('the email does not look right'); }
  if (!f.company && !f.role_title && !f.link) { bad.push('pmCof', 'pmRf', 'pmLf'); problems.push('give a company, a role or a link'); }
  markBad(bad);
  if (problems.length) { $('pmMsg').textContent = 'Almost: ' + problems.join(', ') + '.'; return; }

  $('pmSave').disabled = $('pmAnother').disabled = true;
  try {
    if (row) {
      if (f.pitched_on !== row.d) f.date_inferred = false;
      await dbUpdatePitch(row.id, f);
    } else {
      f.source = 'manual';
      await dbInsertPitches([f]);
    }
  } catch (e) {
    $('pmSave').disabled = $('pmAnother').disabled = false;
    $('pmMsg').textContent = 'Could not save: ' + (e.message || e);
    return;
  }
  $('pmSave').disabled = $('pmAnother').disabled = false;
  S.live = null;
  S.lq = null; S.lqUse = null;                    // a pitch can use up a lead
  if (row && S.logPage) {
    // an edit: fetch just that row again and put it back where it was
    var fresh = await dbPitchById(row.id).catch(function () { return null; });
    var at = S.logPage.rows.indexOf(row);
    if (fresh && at >= 0) S.logPage.rows[at] = fresh; else S.logPage = null;
  } else {
    S.logPage = null;                             // a new pitch: reload the first page
  }
  if (another) {
    // keep what usually repeats (contractor, date, platform, status), clear the rest
    ['pmN', 'pmE', 'pmCo', 'pmR', 'pmL', 'pmFu', 'pmNt'].forEach(function (id) { $(id).value = ''; });
    $('pmMsg').textContent = 'Saved. Add the next one.';
    $('pmN').focus();
  } else {
    closePitch();
    toast(row ? 'Pitch updated.' : 'Pitch added.');
  }
  await refreshSummary();
}

// ---- delete a pitch (hidden, never destroyed)

var toastTimer = null;
function toast(message, actionLabel, action) {
  var box = $('toast');
  box.innerHTML = '<span>' + esc(message) + '</span>' + (actionLabel ? '<button id="toastAct">' + esc(actionLabel) + '</button>' : '');
  box.classList.add('on');
  if (actionLabel) $('toastAct').onclick = function () { box.classList.remove('on'); action(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { box.classList.remove('on'); }, 9000);
}

async function deletePitch(row) {
  var what = (row.co || 'No company') + ' · ' + (row.r || 'no role') + ' · ' + row.c + ' · ' + row.d;
  if (!window.confirm('Delete this pitch?\n\n' + what + '\n\nIt disappears from every figure and list. MGP or Admin can restore it from Manage.')) return;
  try { await dbSetDeleted(row.id, true); }
  catch (e) { toast('Could not delete it: ' + (e.message || e)); return; }
  if (S.logPage && S.logPage.rows.indexOf(row) >= 0) {
    S.logPage.rows.splice(S.logPage.rows.indexOf(row), 1);
    S.logPage.count--;
  }
  S.live = null;
  await refreshSummary();
  toast('Pitch deleted.', 'Undo', async function () {
    try { await dbSetDeleted(row.id, false); } catch (e) { toast('Could not undo: ' + (e.message || e)); return; }
    invalidatePitches();
    await refreshSummary();
  });
}

function renderDeleted() {
  if (!can('manage')) return;
  dbDeletedItems().then(function (items) {
    S.deletedItems = items;
    $('mgDeleted').innerHTML = items.length ? items.map(function (r, i) {
      return '<div class="tline"><span>' + esc(r.text) +
        ' <span class="note">deleted by ' + esc(nameOf(r.by)) + ' on ' + esc((r.at || '').slice(0, 10)) + '</span></span>' +
        '<button class="btn sm" data-restore="' + i + '">Restore</button></div>';
    }).join('') : '<p class="note">Nothing has been deleted.</p>';
    var bs = $('mgDeleted').querySelectorAll('button[data-restore]');
    for (var i = 0; i < bs.length; i++) {
      bs[i].onclick = async function () {
        var item = S.deletedItems[+this.dataset.restore];
        try { await dbRestore(item); }
        catch (e) { $('mgMsg').textContent = 'Could not restore it: ' + (e.message || e); return; }
        invalidatePitches(); S.lq = null; S.lqUse = null;
        if (item.kind === 'social') { S.smmBase = await dbSocial(); mergeSocial(); }
        $('mgMsg').textContent = 'Restored. It is back in every figure.';
        await refreshSummary();
      };
    }
  }).catch(function (e) { $('mgDeleted').textContent = 'Could not load: ' + (e.message || e); });
}

// ---- log a social day

var DAY_FIELDS = [['followers', 'Followers'], ['impressions', 'Impressions'], ['reach', 'Reach'], ['profile_visits', 'Profile visits'],
  ['likes', 'Likes / reactions'], ['comments', 'Comments'], ['shares', 'Reposts'], ['saves', 'Saves'], ['link_clicks', 'Link clicks'],
  ['content_views', 'Content views']];

var DAY_SHORT = { followers: 'f', impressions: 'im', reach: 'rc', profile_visits: 'pv', likes: 'lk', comments: 'cm',
  shares: 'sh', saves: 'sv', link_clicks: 'lc', content_views: 'cv' };

function openDay(row) {
  $('dayFields').innerHTML = DAY_FIELDS.map(function (f) {
    var v = row ? row[DAY_SHORT[f[0]]] : null;
    return '<label class="fld"><span>' + f[1] + '</span><input class="f" type="number" min="0" id="dm_' + f[0] + '"' +
      (v != null ? ' value="' + v + '"' : '') + ' placeholder="blank = leave as is"></label>';
  }).join('');
  $('dayDate').value = row ? row.d : new Date().toISOString().slice(0, 10);
  $('dayPlat').innerHTML = SOCIAL_PLATFORMS.map(function (p) { return '<option' + (row && row.p === p ? ' selected' : '') + '>' + p + '</option>'; }).join('');
  $('dayMsg').textContent = row ? 'Editing ' + row.p + ' for ' + row.d + '. Change the numbers you need; blanks are left as they are.'
    : 'Fill only what you have. Blanks are left as they are, never saved as zero. Logging a day that already exists updates it.';
  $('dayModal').classList.add('on');
}

async function saveDay() {
  var d = $('dayDate').value, fields = {}, any = false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { $('dayMsg').textContent = 'Pick a date first.'; return; }
  DAY_FIELDS.forEach(function (f) {
    var v = $('dm_' + f[0]).value;
    if (v !== '') { fields[f[0]] = Number(v); any = true; }
  });
  if (!any) { $('dayMsg').textContent = 'Enter at least one number.'; return; }
  $('daySave').disabled = true;
  try {
    await dbSaveSocial(d, $('dayPlat').value, fields);
    S.smmBase = await dbSocial();
  } catch (e) {
    $('daySave').disabled = false;
    $('dayMsg').textContent = 'Could not save: ' + (e.message || e);
    return;
  }
  $('daySave').disabled = false;
  $('dayModal').classList.remove('on');
  mergeSocial();
  await refreshSummary();
}

// ---- leads (Rey, and staff)

var LEAD_PLATFORMS = ['OLJ', 'LinkedIn', 'Indeed', 'Glassdoor', 'External', 'BossJob', 'Referral', 'Other'];

// How much room is left in the notes box, shown once it gets close.
function notesLeft() {
  var left = 1000 - $('lmNotes').value.length;
  $('lmNotesLeft').textContent = left < 150 ? '· ' + left + ' characters left' : '';
}

function openLead(lead) {
  S.editLead = lead || null;
  $('lmTitle').textContent = lead ? 'Edit lead' : 'Add a lead';
  $('lmBest').innerHTML = lead ? bestLine(lead) : '';
  $('lmBest').style.display = lead ? '' : 'none';
  $('lmPlat').innerHTML = LEAD_PLATFORMS.map(function (p) {
    return '<option' + (lead && lead.p === p ? ' selected' : '') + '>' + p + '</option>';
  }).join('') + (lead && lead.p && LEAD_PLATFORMS.indexOf(lead.p) < 0 ? '<option selected>' + esc(lead.p) + '</option>' : '');
  $('lmDate').value = lead ? lead.d : new Date().toISOString().slice(0, 10);
  $('lmCo').value = lead ? lead.co || '' : '';
  $('lmRole').value = lead ? lead.r || '' : '';
  $('lmLink').value = lead ? lead.l || '' : '';
  $('lmComp').value = lead ? lead.cp || '' : '';
  $('lmName').value = lead ? lead.n || '' : '';
  $('lmEmail').value = lead ? lead.e || '' : '';
  $('lmNotes').value = lead ? lead.nt || '' : '';
  notesLeft();
  $('lmMsg').textContent = lead && lead.np ? 'Pitched under ' + lead.nc + ' contractor(s). Changing the job link can unlink those pitches.' : '';
  $('leadModal').classList.add('on');
  $('lmCo').focus();
}

async function saveLead() {
  var f = {
    d: $('lmDate').value, p: $('lmPlat').value, co: $('lmCo').value.trim() || null, r: $('lmRole').value.trim() || null,
    l: $('lmLink').value.trim() || null, cp: $('lmComp').value.trim() || null, n: $('lmName').value.trim() || null,
    e: $('lmEmail').value.trim() || null, nt: $('lmNotes').value.trim() || null
  };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.d)) { $('lmMsg').textContent = 'Pick the date you sourced it.'; return; }
  if (!f.co && !f.r && !f.l) { $('lmMsg').textContent = 'Give at least a company, a role or a job link.'; return; }
  if (!f.l) { $('lmMsg').textContent = 'Saving without a job link: this lead cannot be matched to the pitches made from it.'; }
  $('lmSave').disabled = true;
  var id, editing = S.editLead;
  try { id = await dbSaveLead(editing ? editing.id : null, f); }
  catch (e) { $('lmSave').disabled = false; $('lmMsg').textContent = 'Could not save: ' + (e.message || e); return; }
  $('lmSave').disabled = false;
  $('leadModal').classList.remove('on');
  toast(editing ? 'Lead updated.' : 'Lead added.');
  if (editing) refreshLeads([editing.id]); else insertLead(id, 0);
  await refreshSummary();
}

async function deleteLead(lead) {
  var what = (lead.co || 'No company') + ' · ' + (lead.r || 'no role') + ' · sourced ' + lead.d;
  if (!window.confirm('Delete this lead for everyone?\n\n' + what + '\n\nIt disappears from the lead list and figures for every contractor, not only yours. ' +
    'Pitches already made from it stay in the Pitch Log. MGP or Admin can restore it from Manage.')) return;
  try { await dbSetLeadDeleted(lead.id, true); }
  catch (e) { toast('Could not delete it: ' + (e.message || e)); return; }
  var at = S.lq ? S.lq.rows.indexOf(lead) : 0;
  refreshLeads([lead.id]);
  await refreshSummary();
  toast('Lead deleted.', 'Undo', async function () {
    try { await dbSetLeadDeleted(lead.id, false); } catch (e) { toast('Could not undo: ' + (e.message || e)); return; }
    insertLead(lead.id, at);
    await refreshSummary();
  });
}

// ---- the social daily log (Noe, and staff)

function renderSocialLog(scope) {
  var edit = can('editSocial');
  var rows = scope.slice().sort(function (a, b) { return a.d < b.d ? 1 : a.d > b.d ? -1 : a.p < b.p ? -1 : 1; }).slice(0, 93);
  S.shownDays = rows;
  $('smLogNote').textContent = scope.length > rows.length ? 'latest ' + rows.length + ' of ' + scope.length + ' rows' : rows.length + ' rows';
  var cell = function (v) { return v == null ? '<span class="note">—</span>' : n0(v); };
  var html = '<thead><tr><th>Date</th><th>Platform</th><th class="num">Followers</th><th class="num">Reach</th><th class="num">Impressions</th>' +
    '<th class="num">Engagements</th><th class="num">Profile visits</th><th class="num">Link clicks</th>' + (edit ? '<th></th>' : '') + '</tr></thead><tbody>';
  rows.forEach(function (r, i) {
    html += '<tr><td class="tight">' + esc(r.d) + '</td><td class="tight">' + esc(r.p) + '</td>' +
      '<td class="num' + (r.bad ? ' warn' : '') + '"' + (r.bad ? ' title="Far from the days either side: probably mistyped"' : '') + '>' + cell(r.f) + '</td>' +
      '<td class="num">' + cell(r.rc) + '</td><td class="num">' + cell(r.im) + '</td><td class="num">' + n0(engagement(r)) + '</td>' +
      '<td class="num">' + cell(r.pv) + '</td><td class="num">' + cell(r.lc) + '</td>' +
      (edit ? '<td class="tight"><button class="btn sm" data-de="' + i + '">Edit</button> <button class="btn sm danger" data-dd="' + i + '">Delete</button></td>' : '') + '</tr>';
  });
  $('smLog').innerHTML = rows.length ? html + '</tbody>' : '<tbody><tr><td class="empty">Nothing logged for this month</td></tr></tbody>';
  var be = $('smLog').querySelectorAll('button[data-de]');
  for (var a = 0; a < be.length; a++) be[a].onclick = function () { openDay(S.shownDays[+this.dataset.de]); };
  var bd = $('smLog').querySelectorAll('button[data-dd]');
  for (var b = 0; b < bd.length; b++) bd[b].onclick = function () { deleteDay(S.shownDays[+this.dataset.dd]); };
}

async function deleteDay(row) {
  if (!window.confirm('Delete ' + row.p + ' for ' + row.d + '?\n\nIt disappears from the social figures. MGP or Admin can restore it from Manage.')) return;
  try { await dbSetSocialDeleted(row.id, true); S.smmBase = await dbSocial(); }
  catch (e) { toast('Could not delete it: ' + (e.message || e)); return; }
  mergeSocial();
  await refreshSummary();
  toast('Day deleted.', 'Undo', async function () {
    try { await dbSetSocialDeleted(row.id, false); S.smmBase = await dbSocial(); }
    catch (e) { toast('Could not undo: ' + (e.message || e)); return; }
    mergeSocial();
    await refreshSummary();
  });
}

// ---------------------------------------------------------------- evaluations
//
// MGP reviews each person she supervises once a month. A record is keyed by
// month + person + direction, so the later "team reviews MGP" form needs no
// new table: only dir changes from 'down' to 'up'.

var PEOPLE = [];   // built from the team by buildPeople()

var CRITERIA = [
  { key: 'results', label: 'Results against targets', hint: 'What the numbers show for the month' },
  { key: 'quality', label: 'Quality of work', hint: 'Accurate, complete and needs little rework' },
  { key: 'reliability', label: 'Reliability', hint: 'Does what was agreed, when it was agreed' },
  { key: 'communication', label: 'Communication and teamwork', hint: 'Keeps people informed, covers for teammates' },
  { key: 'initiative', label: 'Initiative and improvement', hint: 'Spots problems and fixes them unprompted' }
];

var SCALE = ['Needs improvement', 'Below expectations', 'Meets expectations', 'Exceeds expectations', 'Outstanding'];

function evKey(month, name, dir) { return month + '|' + name + '|' + (dir || 'down'); }
function criteriaFor(person) { return CRITERIA.concat([person.extra]); }

function evAverage(rec) {
  if (!rec) return null;
  var vals = Object.keys(rec.ratings || {}).map(function (k) { return rec.ratings[k]; }).filter(function (v) { return v > 0; });
  return vals.length ? vals.reduce(function (a, b) { return a + b; }, 0) / vals.length : null;
}

function evMonths() {
  var set = {}, thisMonth = new Date().toISOString().slice(0, 7);
  monthsInData().forEach(function (m) { set[m] = 1; });
  set[thisMonth] = 1;
  Object.keys(S.evals).forEach(function (k) { set[k.split('|')[0]] = 1; });
  return Object.keys(set).sort();
}

// What the data says about this person in this month. Shown beside the
// ratings so the review starts from evidence, not from memory.
function snapshot(person, m) {
  var rows, t, tgt;
  if (person.kind === 'leadgen') {
    var lt = leadTotals(S.sum.lfacts.filter(function (r) { return r.m === m; }));
    var days = S.sum.lead_daily.filter(function (d) { return d.d.slice(0, 7) === m; });
    return [['Leads sourced', n0(lt.n)], ['Active days', n0(days.length)],
      ['Replied (of pitched)', pct1(lt.replied, lt.pitched)], ['Closed leads', n0(lt.closed)]];
  }
  if (person.kind === 'sales') {
    var set = OWNERS[person.name] ? OWNERS[person.name].codes : [];
    rows = S.sum.facts.filter(function (f) { return f.m === m && set.indexOf(f.c) >= 0; });
    t = totals(rows); tgt = set.length;
    return [['Pitches', n0(t.outreach) + ' of ' + n0(TARGETS.outreach * tgt)],
      ['Reply rate', pct1(t.responded, t.outreach)],
      ['Discovery calls', n0(t.calls) + ' of ' + n0(TARGETS.calls * tgt)],
      ['Closed', n0(t.closed) + ' of ' + n0(TARGETS.closed * tgt)]];
  }
  var mine = S.smm.filter(function (r) { return r.d.slice(0, 7) === m; });
  var dates = {};
  mine.forEach(function (r) { dates[r.d] = 1; });
  var lines = [['Days logged', n0(Object.keys(dates).length)], ['Reach logged', n0(sumField(mine, 'rc'))],
    ['Engagements', n0(mine.reduce(function (a, r) { return a + engagement(r); }, 0))]];
  var change = 0, seen = false;
  SOCIAL_PLATFORMS.forEach(function (p) {
    var all = S.smm.filter(function (r) { return r.p === p && r.f != null && !r.bad; });
    var inM = all.filter(function (r) { return r.d.slice(0, 7) === m; });
    if (!inM.length) return;
    var before = all.filter(function (r) { return r.d < inM[0].d; });
    var start = before.length ? before[before.length - 1].f : inM[0].f;
    change += inM[inM.length - 1].f - start; seen = true;
  });
  lines.push(['Net new followers', seen ? (change > 0 ? '+' : '') + change : '—']);
  return lines;
}

function ratingClass(v) { return v >= 4 ? 'ok' : v >= 3 ? '' : 'bad'; }

function renderEvals() {
  var months = evMonths();
  if (!S.evMonth || months.indexOf(S.evMonth) < 0) S.evMonth = months[months.length - 1];
  $('evMonth').innerHTML = months.map(function (m) { return '<option value="' + m + '"' + (m === S.evMonth ? ' selected' : '') + '>' + monthLabel(m) + '</option>'; }).join('');
  var m = S.evMonth, current = m === new Date().toISOString().slice(0, 7);
  var author = can('evaluate');
  $('evSub').textContent = (author ? 'Your monthly review of each person you supervise.' : 'Read-only: only MGP writes evaluations.') +
    ' Visible to MGP and Admin only.';

  var recs = PEOPLE.map(function (p) { return S.evals[evKey(m, p.name)]; });
  var submitted = recs.filter(function (r) { return r && r.status === 'submitted'; });
  var drafts = recs.filter(function (r) { return r && r.status === 'draft'; });
  var avgs = submitted.map(evAverage).filter(function (v) { return v != null; });
  $('evKpis').innerHTML =
    kpi('To review', n0(PEOPLE.length - submitted.length), 'of ' + PEOPLE.length + ' people', 'var(--amber)') +
    kpi('Submitted', n0(submitted.length), monthLabel(m) + (current ? ' · month in progress' : ''), 'var(--green)') +
    kpi('In draft', n0(drafts.length), 'saved, not submitted', 'var(--blue)') +
    kpi('Team average', avgs.length ? (avgs.reduce(function (a, b) { return a + b; }, 0) / avgs.length).toFixed(1) + ' / 5' : '—', 'submitted reviews only', 'var(--violet)');

  $('evCards').innerHTML = PEOPLE.map(function (p, i) {
    var rec = recs[i], avg = evAverage(rec), state = rec ? rec.status : 'none';
    var chip = !p.id ? '<span class="chip st-block"><i></i>No account yet</span>'
      : state === 'submitted' ? '<span class="chip st-done"><i></i>Submitted</span>'
      : state === 'draft' ? '<span class="chip st-prog"><i></i>Draft</span>'
      : '<span class="chip st-new"><i></i>Not started</span>';
    var btn = !p.id ? '' : author ? (state === 'submitted' ? 'View' : state === 'draft' ? 'Continue' : 'Evaluate') : (rec ? 'View' : '');
    return '<div class="tgcard evcard"><h3><span class="av sm">' + p.name.charAt(0) + '</span>' + esc(p.name) +
      '<span class="who">' + esc(p.role) + '</span></h3>' +
      snapshot(p, m).map(function (l) { return line(l[0], l[1]); }).join('') +
      '<div class="evfoot">' + chip + (avg != null ? '<b class="' + ratingClass(avg) + '">' + avg.toFixed(1) + ' / 5</b>' : '') +
      (btn ? '<button class="btn sm' + (author && state !== 'submitted' ? ' primary' : '') + '" data-ev="' + i + '">' + btn + '</button>' : '') + '</div></div>';
  }).join('');
  var bs = $('evCards').querySelectorAll('button[data-ev]');
  for (var i = 0; i < bs.length; i++) bs[i].onclick = function () { openEval(PEOPLE[+this.dataset.ev], S.evMonth); };

  var hist = '<thead><tr><th>Person</th>' + months.map(function (mm) { return '<th class="num">' + monthLabel(mm) + '</th>'; }).join('') + '</tr></thead><tbody>';
  PEOPLE.forEach(function (p) {
    hist += '<tr><td class="tight"><b>' + esc(p.name) + '</b><span class="sub">' + esc(p.role) + '</span></td>' +
      months.map(function (mm) {
        var rec = S.evals[evKey(mm, p.name)], avg = evAverage(rec);
        if (!rec) return '<td class="num"><span class="note">—</span></td>';
        return '<td class="num ' + ratingClass(avg || 0) + '">' + (avg != null ? avg.toFixed(1) : '—') +
          (rec.status === 'draft' ? '<span class="sub">draft</span>' : '') + '</td>';
      }).join('') + '</tr>';
  });
  $('evHistory').innerHTML = hist + '</tbody>';
}

function openEval(person, month) {
  var rec = S.evals[evKey(month, person.name)];
  S.evDraft = rec ? JSON.parse(JSON.stringify(rec)) : { month: month, subject: person.name, subjectId: person.id, dir: 'down', evaluator: S.user.name, ratings: {}, text: {}, status: 'draft' };
  S.evPerson = person;
  paintEval();
  $('evModal').classList.add('on');
}

function paintEval() {
  var d = S.evDraft, p = S.evPerson;
  var locked = !can('evaluate') || d.status === 'submitted';
  $('evTitle').textContent = p.name + ' · ' + monthLabel(d.month);
  var html = '<div class="evsnap"><div class="subhead">What the numbers say <span class="note">' + monthLabel(d.month) + '</span></div><div class="evlines">' +
    snapshot(p, d.month).map(function (l) { return line(l[0], l[1]); }).join('') + '</div></div>';
  criteriaFor(p).forEach(function (c) {
    var val = d.ratings[c.key] || 0;
    html += '<div class="rrow"><div class="rl"><b>' + esc(c.label) + '</b><span class="note">' + esc(c.hint) + '</span></div>' +
      '<div class="rbtns" data-k="' + c.key + '">';
    for (var v = 1; v <= 5; v++)
      html += '<button type="button" class="rb' + (val === v ? ' on' : '') + '" data-v="' + v + '" title="' + SCALE[v - 1] + '"' + (locked ? ' disabled' : '') + '>' + v + '</button>';
    html += '</div><span class="rtxt">' + (val ? SCALE[val - 1] : '') + '</span></div>';
  });
  [['strengths', 'What went well'], ['improve', 'What to improve'], ['goals', 'Goals for next month']].forEach(function (f) {
    html += '<label class="fld wide"><span>' + f[1] + '</span><textarea class="evtext" data-t="' + f[0] + '" rows="3"' + (locked ? ' disabled' : '') + '>' + esc(d.text[f[0]] || '') + '</textarea></label>';
  });
  $('evBody').innerHTML = html;

  var avg = evAverage(d);
  $('evAvg').innerHTML = avg != null ? 'Overall <b class="' + ratingClass(avg) + '">' + avg.toFixed(1) + ' / 5</b>' : '';
  $('evDraft').style.display = locked ? 'none' : '';
  $('evSubmit').style.display = locked ? 'none' : '';
  $('evReopen').style.display = can('evaluate') && d.status === 'submitted' ? '' : 'none';
  $('evMsg').textContent = d.status === 'submitted' ? 'Submitted' + (d.at ? ' on ' + d.at : '') + ' by ' + (d.evaluator || 'MGP') + '.'
    : !can('evaluate') ? 'Admin can read evaluations but only MGP writes them.' : (d.at ? 'Draft saved ' + d.at + '.' : '');

  var rb = $('evBody').querySelectorAll('.rb');
  for (var i = 0; i < rb.length; i++) {
    rb[i].onclick = function () {
      S.evDraft.ratings[this.parentNode.dataset.k] = +this.dataset.v;
      paintEval();
    };
  }
  var tx = $('evBody').querySelectorAll('.evtext');
  for (var j = 0; j < tx.length; j++) tx[j].oninput = function () { S.evDraft.text[this.dataset.t] = this.value; };
}

async function persistEval(status) {
  var d = S.evDraft, p = S.evPerson;
  var saved = JSON.parse(JSON.stringify(d));
  saved.status = status; saved.evaluator = S.user.name;
  await dbSaveEval(saved, p.id, S.user.id);
  saved.at = new Date().toISOString().slice(0, 16).replace('T', ' ');
  S.evals[evKey(saved.month, saved.subject, saved.dir)] = saved;
  S.evDraft = saved;
}

async function saveEval(status) {
  var d = S.evDraft, p = S.evPerson;
  if (status === 'submitted') {
    var missing = criteriaFor(p).filter(function (c) { return !d.ratings[c.key]; });
    if (missing.length) { $('evMsg').textContent = 'Rate every criterion before submitting — missing: ' + missing.map(function (c) { return c.label; }).join(', ') + '.'; return; }
  }
  try { await persistEval(status); }
  catch (e) { $('evMsg').textContent = 'Could not save: ' + (e.message || e); return; }
  $('evModal').classList.remove('on');
  renderEvals();
}

async function reopenEval() {
  try { await persistEval('draft'); }
  catch (e) { $('evMsg').textContent = 'Could not reopen: ' + (e.message || e); return; }
  paintEval();
  renderEvals();
}

function exportEvals() {
  var cols = ['month', 'subject', 'evaluator', 'status', 'overall'].concat(CRITERIA.map(function (c) { return c.key; }), ['followup', 'leadquality', 'consistency', 'strengths', 'improve', 'goals', 'saved']);
  var lines = [cols.join(',')];
  Object.keys(S.evals).sort().forEach(function (k) {
    var r = S.evals[k], avg = evAverage(r);
    var vals = [r.month, r.subject, r.evaluator, r.status, avg != null ? avg.toFixed(2) : ''].concat(
      CRITERIA.map(function (c) { return r.ratings[c.key] || ''; }),
      ['followup', 'leadquality', 'consistency'].map(function (x) { return r.ratings[x] || ''; }),
      [r.text.strengths || '', r.text.improve || '', r.text.goals || '', r.at || '']);
    lines.push(vals.map(function (v) { return '"' + String(v).replace(/"/g, '""') + '"'; }).join(','));
  });
  var blob = new Blob([lines.join('\n')], { type: 'text/csv' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'evaluations.csv';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
}

// ---------------------------------------------------------------- wiring

async function changePassword() {
  var a = $('pwNew').value, b = $('pwNew2').value;
  if (a.length < 10) { $('pwMsg').textContent = 'Use at least 10 characters.'; return; }
  if (a !== b) { $('pwMsg').textContent = 'The two passwords do not match.'; return; }
  $('pwSave').disabled = true;
  var r = await sb.auth.updateUser({ password: a });
  $('pwSave').disabled = false;
  if (r.error) { $('pwMsg').textContent = 'Could not change it: ' + r.error.message; return; }
  $('pwNew').value = ''; $('pwNew2').value = '';
  $('pwModal').classList.remove('on');
  $('mgMsg').textContent = 'Password changed.';
}

function setupAdmin() {
  $('dayX').onclick = $('dayCancel').onclick = function () { $('dayModal').classList.remove('on'); };
  $('daySave').onclick = saveDay;
  $('btnDay').onclick = function () { openDay(null); };
  $('btnLead').onclick = function () { openLead(null); };
  $('lmX').onclick = $('lmCancel').onclick = function () { $('leadModal').classList.remove('on'); };
  $('lmSave').onclick = saveLead;
  $('mgAddC').onclick = addContractor;
  $('mgAddM').onclick = addMember;
  $('mmX').onclick = $('mmCancel').onclick = function () { $('mgModal').classList.remove('on'); };
  $('mmSave').onclick = submitMm;
  $('mmForm').onsubmit = function (ev) { ev.preventDefault(); submitMm(); };
  $('evX').onclick = $('evClose').onclick = function () { $('evModal').classList.remove('on'); };
  $('evDraft').onclick = function () { saveEval('draft'); };
  $('evSubmit').onclick = function () { saveEval('submitted'); };
  $('evReopen').onclick = reopenEval;
  $('evMonth').onchange = function () { S.evMonth = this.value; renderEvals(); };
  $('evExport').onclick = exportEvals;

  $('btnOut').onclick = signOut;
  $('liOut').onclick = signOut;
  $('btnPw').onclick = function () { $('pwMsg').textContent = ''; $('pwModal').classList.add('on'); $('pwNew').focus(); };
  $('pwX').onclick = $('pwCancel').onclick = function () { $('pwModal').classList.remove('on'); };
  $('pwSave').onclick = changePassword;

  $('loginForm').onsubmit = async function (ev) {
    ev.preventDefault();
    $('liErr').textContent = '';
    $('liBtn').disabled = true;
    var r = await sb.auth.signInWithPassword({ email: $('liEmail').value.trim(), password: $('liPass').value });
    $('liBtn').disabled = false;
    if (r.error) { $('liErr').textContent = 'That email and password do not match.'; return; }
    $('liPass').value = '';
    await enter(r.data.user);
  };
}

// ---------------------------------------------------------------- shell

// Pages that are about pitches follow the contractor picker; Lead Gen and
// Social are not split by contractor, so the picker would do nothing there.
var USES_CONTRACTOR = { overview: 1, weekly: 1, performance: 1, analytics: 1, log: 1, pipeline: 1 };

function show(page) {
  if (!pageAllowed(page)) page = homePage();
  S.page = page;
  $('selC').style.visibility = USES_CONTRACTOR[page] ? '' : 'hidden';
  $('filters').style.display = (page === 'evals' || page === 'manage') ? 'none' : '';
  // The Weekly page has its own week picker in place of the month one.
  $('filters').querySelector('.mnav').style.visibility = page === 'weekly' ? 'hidden' : '';
  $('selSW').hidden = !WEEK_PAGES[page];
  var tabs = document.querySelectorAll('#tabs button'), i;
  for (i = 0; i < tabs.length; i++) tabs[i].classList.toggle('on', tabs[i].dataset.p === page);
  var panels = document.querySelectorAll('.panel');
  for (i = 0; i < panels.length; i++) panels[i].classList.toggle('on', panels[i].id === 'p-' + page);
  render();
}

function render() {
  if (!S.sum) return;
  $('btnPaste').style.display = can('edit') ? '' : 'none';
  $('btnDay').style.display = can('editSocial') ? '' : 'none';
  $('btnLead').style.display = can('editLeads') ? '' : 'none';
  if (S.page === 'overview') renderOverview();
  else if (S.page === 'weekly') renderWeekly();
  else if (S.page === 'leadgen') renderLeadGen();
  else if (S.page === 'social') renderSocial();
  else if (S.page === 'performance') renderPerformance();
  else if (S.page === 'analytics') renderAnalytics();
  else if (S.page === 'evals') renderEvals();
  else if (S.page === 'manage') renderManage();
  else if (S.page === 'log') renderLog();
  else if (S.page === 'pipeline') renderPipeline();
  else if (S.page === 'data') renderData();
}

function boot() {
  setupShell();
  setupAdmin();

  $('selC').onchange = function () { S.c = this.value; S.logLimit = 200; fillLogFilters(); render(); };
  $('selM').onchange = function () { S.m = this.value; S.sw = 'ALL'; S.logLimit = 200; render(); };
  $('selSW').onchange = function () { S.sw = this.value; render(); };
  $('selW').onchange = function () { var v = this.value.split('#'); S.wk = { m: v[0], w: +v[1] }; renderWeekly(); };
  $('wPrev').onclick = function () { stepWeek(-1); };
  $('wNext').onclick = function () { stepWeek(1); };
  $('logQ').oninput = function () { clearTimeout(S.searchTimer); S.searchTimer = setTimeout(renderLog, 300); };
  $('logD').oninput = function () { clearTimeout(S.dayTimer); S.dayTimer = setTimeout(onLogDate, 250); };
  $('logDPick').onclick = function () {
    var cal = $('logDCal');
    cal.value = logDay() || '';
    if (cal.showPicker) { try { cal.showPicker(); return; } catch (e) { /* fall through */ } }
    cal.focus(); cal.click();
  };
  $('logDCal').onchange = function () { $('logD').value = this.value; onLogDate(); };
  $('logDClear').onclick = function () { $('logD').value = ''; onLogDate(); $('logD').focus(); };
  $('logS').onchange = function () { S.logLimit = 200; renderLog(); };
  $('logP').onchange = function () { S.logLimit = 200; renderLog(); };
  $('logH').onchange = function () { S.logLimit = 200; renderLog(); };
  $('logMore').onclick = function () { loadLogPage(true); };
  $('logStatus').onclick = openBulk;
  $('logClear').onclick = function () { S.logSel = {}; drawLog(); };
  $('bkX').onclick = $('bkCancel').onclick = closeBulk;
  $('bkS').onchange = bulkHint;
  $('bkApply').onclick = applyBulk;
  $('lgView').onchange = function () { renderLeadTable(); };
  $('lgSort').onchange = function () {
    var picked = recall('gr-lead-sort', {}) || {};
    picked[$('lgView').value || 'all'] = this.value;
    store('gr-lead-sort', picked);
    renderLeadTable();
  };
  $('lgAssign').onclick = function () {
    var list = Object.keys(S.leadSel || {}).map(leadById).filter(Boolean);
    if (list.length) openAssign(list);
  };
  $('lgClear').onclick = function () { S.leadSel = {}; renderLeadTable(); };
  $('asX').onclick = $('asCancel').onclick = closeAssign;
  $('asSave').onclick = function () { saveAssign('Pending'); };
  $('asSent').onclick = function () { saveAssign('Sent'); };
  $('vwX').onclick = $('vwClose').onclick = closeView;
  $('vwAddBtn').onclick = addNote;
  $('vwAssign').onclick = function () { var l = S.viewing.lead; closeView(); openAssign([l]); };
  $('vwEdit').onclick = function () { var l = S.viewing.lead; closeView(); openLead(l); };
  $('asSkip').onclick = saveSkip;
  // search once typing pauses, not on every key
  $('lmNotes').oninput = notesLeft;
  $('lgQ').oninput = function () { clearTimeout(S.lgTimer); S.lgTimer = setTimeout(renderLeadTable, 300); };
  $('lgMore').onclick = function () { loadLeadPage(true); };
  setupPitchForm();

  start();
}

boot();
