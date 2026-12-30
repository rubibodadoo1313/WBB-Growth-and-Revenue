/* A stand-in for supabase-js, for testing the pages without a login or a
   network. Development only: it is not part of the published site.

   It reads the JSON the importer wrote to data-local/ and answers the handful
   of calls data.js makes, keeping changes in memory. Choose who is signed in
   with the URL hash, e.g.  index.html#as=admin  (mgp by default; also apple,
   dansh, rey, noe, none for an account with no profile, signedout for the sign-in form) and add
   &empty to simulate a database nothing has been loaded into yet. */

(function () {
  var hash = new URLSearchParams(location.hash.slice(1));
  var who = hash.get('as') || 'mgp';
  var empty = hash.has('empty');

  var PEOPLE = [
    { id: 'u-admin', display_name: 'Admin', role: 'admin', active: true },
    { id: 'u-mgp', display_name: 'MGP', role: 'mgp', active: true },
    { id: 'u-apple', display_name: 'Apple', role: 'sales', active: true },
    { id: 'u-dansh', display_name: 'Temporary Dansh', role: 'sales', active: true },
    { id: 'u-rey', display_name: 'Rey', role: 'leadgen', active: true },
    { id: 'u-noe', display_name: 'Noe', role: 'smm', active: true }
  ];
  var ME = { admin: 'u-admin', mgp: 'u-mgp', apple: 'u-apple', dansh: 'u-dansh', rey: 'u-rey', noe: 'u-noe', none: 'u-stranger', signedout: null }[who];
  var ROLE = ({ 'u-admin': 'admin', 'u-mgp': 'mgp', 'u-apple': 'sales', 'u-dansh': 'sales', 'u-rey': 'leadgen', 'u-noe': 'smm' })[ME];
  var STAFF = ROLE === 'admin' || ROLE === 'mgp';
  var MINE = { 'u-apple': ['HFC', 'MAP'], 'u-dansh': ['AB', 'KPK'] }[ME] || null;   // a sales person sees only these

  var SOCIAL_COLS = { f: 'followers', nf: 'new_followers', im: 'impressions', rc: 'reach', pv: 'profile_visits',
    lk: 'likes', cm: 'comments', sh: 'shares', sv: 'saves', lc: 'link_clicks', cv: 'content_views', st: 'stories_views' };

  var db = null, nextId = 1000000;

  function getJson(name) {
    return fetch('data/' + name).then(function (r) { return r.json(); });
  }

  function load() {
    if (db) return Promise.resolve(db);
    var codes = ['AB', 'HFC', 'KPK', 'MAP'];
    return Promise.all([getJson('summary.json'), getJson('quality.json'), getJson('smm.json')]).then(function (r) {
      var out = {
        gr_profiles: PEOPLE.slice(), gr_targets: [], invites: [],
        gr_contractors: [['AB', 1], ['DCA', 0], ['HFC', 1], ['KPK', 1], ['MAP', 1], ['PNL', 0]].map(function (c) { return { code: c[0], name: c[0], tracked: !!c[1] }; }),
        gr_assignments: [['HFC', 'u-apple'], ['MAP', 'u-apple'], ['AB', 'u-dansh'], ['KPK', 'u-dansh']].map(function (a) { return { contractor_code: a[0], person_id: a[1], kind: 'owner', starts_on: '2026-06-01', ends_on: null }; }), gr_pitch_events: [], gr_evaluations: [],
        gr_pitches: [], gr_social_daily: [], gr_leads: [], gr_import_stats: [], gr_lead_skips: [], gr_lead_comments: []
      };
      out.summary = r[0];
      if (!empty) {
        out.gr_import_stats.push({ key: 'quality', value: r[1] });
        r[2].forEach(function (x) {
          var row = { id: nextId++, day: x.d, platform: x.p, deleted_at: null };
          Object.keys(SOCIAL_COLS).forEach(function (k) { row[SOCIAL_COLS[k]] = x[k]; });
          out.gr_social_daily.push(row);
        });
        // Made-up leads and pitches: the aggregates above are real, the rows are not,
        // so no prospect's details ever sit in the published folder.
        var statuses = ['Sent', 'Sent', 'Replied', 'Warm Lead', '1st Follow Up', 'Closed', 'Lost', null];
        var plats = ['OLJ', 'LinkedIn', 'Indeed', 'External', 'Glassdoor'];
        for (var i = 0; i < 60; i++) {
          var day = '2026-11-' + String(1 + (i % 24)).padStart(2, '0');
          out.gr_leads.push({ id: i + 1, sourced_on: day, date_inferred: false, platform: plats[i % 5], company: 'Example Co ' + i,
            role_title: 'Role ' + (i % 7), link: 'https://example.test/job/' + i, link_key: 'example.test/job/' + i,
            compensation: i % 3 ? null : '$20 per hour', contact_name: null, email: null, deleted_at: null,
            notes: i % 9 === 0 ? 'Client wants someone on US hours; only pitch contractors with Shopify experience.' : null });
          codes.forEach(function (c, ci) {
            out.gr_pitches.push({ id: nextId++, contractor_code: c, pitched_on: day, date_inferred: false, platform: plats[i % 5],
              status: statuses[(i + ci) % 8], company: 'Example Co ' + i, role_title: 'Role ' + (i % 7), email: null, contact_name: null,
              link: 'https://example.test/job/' + i, notes: null, follow_up_on: null, lead_id: i % 9 ? i + 1 : null, updated_by: null, updated_at: null, deleted_at: null });
          });
        }
        // December: a queue in every state - untouched, partly used, fully
        // used, and passed on for a contractor.
        var owner = { HFC: 'u-apple', MAP: 'u-apple', AB: 'u-dansh', KPK: 'u-dansh' };
        var cover = [[], ['HFC'], ['HFC', 'AB'], ['HFC', 'MAP', 'AB', 'KPK'], ['MAP']];
        for (var k = 0; k < 30; k++) {
          var id = 500 + k, dd = '2026-12-' + String(1 + (k % 14)).padStart(2, '0');
          out.gr_leads.push({ id: id, sourced_on: dd, date_inferred: false, platform: plats[k % 5], company: 'December Co ' + k,
            role_title: ['Bookkeeper', 'Virtual Assistant', 'Graphic Designer', 'Customer Support', 'Data Entry'][k % 5],
            link: 'https://example.test/dec/' + k, link_key: 'example.test/dec/' + k,
            compensation: k % 2 ? '$8 per hour' : null, contact_name: null, email: null, deleted_at: null });
          cover[k % 5].forEach(function (c) {
            out.gr_pitches.push({ id: nextId++, contractor_code: c, pitched_on: dd, date_inferred: false, platform: plats[k % 5],
              status: k % 5 === 1 ? 'Pending' : 'Sent', company: 'December Co ' + k, role_title: 'Role', email: null, contact_name: null,
              link: 'https://example.test/dec/' + k, notes: null, follow_up_on: null, lead_id: id, handled_by: owner[c],
              updated_by: null, updated_at: null, deleted_at: null });
          });
          if (k % 5 === 4) out.gr_lead_skips.push({ id: nextId++, lead_id: id, contractor_code: 'KPK', reason: 'Needs a US accountant',
            skipped_by: 'u-dansh', skipped_at: '2026-12-10T09:00:00Z' });
        }
      } else {
        out.summary = {
          meta: { generated: '', rows: 0, contractors: {}, first: null, last: null, workbooks: 0, leads: 0, leads_first: null, leads_last: null, social_rows: 0 },
          facts: [], daily: [], weekly: [], lfacts: [], lead_daily: [], lead_logged: [], lead_fan: {}, roles: [],
          platform_rollup: [], funnel_order: [], dead_statuses: [], follow_up_statuses: []
        };
      }
      db = out;
      return db;
    });
  }

  function Query(table) {
    this.table = table; this.filters = []; this.orders = []; this.op = 'select'; this.payload = null;
    this.from_ = 0; this.to_ = 1e9; this.lim = null; this.single = false; this.conflict = null; this.wantRows = false;
  }
  var P = Query.prototype;
  P.select = function (cols, o) { if (this.op !== 'select') this.wantRows = true; if (o && o.count) this.wantCount = true; return this; };
  P.in = function (c, vs) { this.filters.push(function (r) { return vs.indexOf(r[c]) >= 0; }); return this; };
  P.gte = function (c, v) { this.filters.push(function (r) { return r[c] >= v; }); return this; };
  P.lt = function (c, v) { this.filters.push(function (r) { return r[c] < v; }); return this; };
  // just enough of PostgREST's or=(col.ilike."*text*",...) for the pitch-log search
  P.or = function (expr) {
    var parts = expr.split(',').map(function (x) { var m = x.match(/^(\w+)\.ilike\."?\*(.*)\*"?$/); return m && [m[1], m[2].toLowerCase()]; }).filter(Boolean);
    this.filters.push(function (r) { return parts.some(function (pt) { return String(r[pt[0]] || '').toLowerCase().indexOf(pt[1]) >= 0; }); });
    return this;
  };
  P.eq = function (c, v) { this.filters.push(function (r) { return r[c] === v; }); return this; };
  P.is = function (c, v) { this.filters.push(function (r) { return (r[c] == null) === (v === null); }); return this; };
  P.order = function (c, o) { this.orders.push([c, !(o && o.ascending === false)]); return this; };
  P.range = function (a, b) { this.from_ = a; this.to_ = b; return this; };
  P.not = function (c, op, v) { this.filters.push(function (r) { return (r[c] == null) !== (v === null); }); return this; };
  P.limit = function (n) { this.lim = n; return this; };
  P.maybeSingle = function () { this.single = true; return this; };
  P.delete = function () { this.op = 'delete'; return this; };
  P.update = function (p) { this.op = 'update'; this.payload = p; return this; };
  P.insert = function (p) { this.op = 'insert'; this.payload = p; return this; };
  P.upsert = function (p, o) { this.op = 'upsert'; this.payload = p; this.conflict = o && o.onConflict; return this; };
  P.then = function (resolve, reject) { return this.run().then(resolve, reject); };
  P.run = function () {
    var q = this;
    return load().then(function (d) {
      if (q.rpcName === 'gr_dashboard_summary') return summaryFor(d);
      if (q.rpcName === 'gr_lead_page' || q.rpcName === 'gr_lead_usage') {
        if (!(STAFF || ROLE === 'sales' || ROLE === 'leadgen')) return { data: null, error: { code: '42501', message: 'not allowed' } };
        return { data: q.rpcName === 'gr_lead_page' ? leadPage(d, q.rpcArgs) : [leadUsage(d, q.rpcArgs)], error: null };
      }
      if (q.rpcName === 'gr_set_lead_deleted') {   // migration 0020
        if (!(STAFF || ROLE === 'sales' || ROLE === 'leadgen')) return { data: null, error: { code: '42501', message: 'not allowed to delete leads' } };
        var lead = (d.gr_leads || []).filter(function (l) { return l.id === q.rpcArgs.p_id; })[0];
        if (!lead) return { data: false, error: null };
        if (q.rpcArgs.p_deleted) {
          if (lead.deleted_at) return { data: false, error: null };
          lead.deleted_at = new Date().toISOString(); lead.deleted_by = ME;
        } else {
          if (!lead.deleted_at || (ROLE === 'sales' && lead.deleted_by !== ME)) return { data: false, error: null };
          lead.deleted_at = null; lead.deleted_by = null;
        }
        return { data: true, error: null };
      }
      if (q.rpcName && q.rpcName !== 'gr_lead_rows' && q.rpcName !== 'gr_lead_queue') return teamRpc(d, q.rpcName, q.rpcArgs);
      var rows = q.rpcName === 'gr_lead_rows' ? leadRows(d) : q.rpcName === 'gr_lead_queue' ? leadQueue(d, q.rpcArgs) : (d[q.table] || []), hit;
      if (q.op === 'insert') {
        var made = [];
        var clash = null;
        [].concat(q.payload).forEach(function (p) {
          var row = Object.assign({ id: nextId++, updated_by: ME, updated_at: new Date().toISOString(), deleted_at: null }, p);
          if (q.table === 'gr_lead_skips') {
            row = Object.assign({ id: row.id, skipped_by: ME, skipped_at: new Date().toISOString() }, p);
            if (!STAFF && !(MINE && MINE.indexOf(row.contractor_code) >= 0)) { clash = { code: '42501' }; return; }
            if (rows.some(function (r) { return r.lead_id === row.lead_id && r.contractor_code === row.contractor_code; })) { clash = { code: '23505' }; return; }
          }
          if (q.table === 'gr_lead_comments') {
            row = { id: row.id, lead_id: p.lead_id, body: p.body, author: ME, created_at: new Date().toISOString(), edited_at: null, deleted_at: null, deleted_by: null };
            if (!(STAFF || ROLE === 'sales' || ROLE === 'leadgen')) { clash = { code: '42501' }; return; }
          }
          if (q.table === 'gr_leads') {
            row.link_key = row.link ? row.link.trim().toLowerCase().replace(/https?:\/\/(www\.)?/g, '').replace(/\/+$/, '') : null;
            if (row.link_key && rows.some(function (r) { return r.link_key === row.link_key; })) { clash = row; return; }
          }
          rows.push(row); made.push(row);
        });
        if (clash) return { data: null, error: { code: clash.code || '23505', message: clash.code === '42501' ? 'new row violates row-level security policy' : 'duplicate key value violates unique constraint' } };
        return { data: q.wantRows ? made.map(function (r) { return q.table === 'gr_lead_comments' ? Object.assign({}, r) : { id: r.id }; }) : null, error: null };
      }
      if (q.op === 'upsert') {
        var keys = (q.conflict || 'id').split(',');
        var p = q.payload;
        hit = rows.filter(function (r) { return keys.every(function (k) { return r[k] === p[k]; }); })[0];
        if (hit) Object.assign(hit, p); else rows.push(Object.assign({ id: nextId++ }, p));
        return { data: null, error: null };
      }
      hit = rows.filter(function (r) {
        if (q.table === 'gr_pitches' && MINE && MINE.indexOf(r.contractor_code) < 0) return false;   // the database's own rule
        if (q.table === 'gr_lead_comments') {
          if (!(STAFF || ROLE === 'sales' || ROLE === 'leadgen')) return false;
          if (r.deleted_at && r.author !== ME && ROLE !== 'admin') return false;
          if (q.op === 'update' && r.author !== ME && ROLE !== 'admin') return false;
        }
        return q.filters.every(function (f) { return f(r); });
      });
      if (q.op === 'delete') {
        if (q.table === 'gr_lead_skips' && !STAFF) hit = hit.filter(function (r) { return MINE && MINE.indexOf(r.contractor_code) >= 0; });
        d[q.table] = rows.filter(function (r) { return hit.indexOf(r) < 0; });
        return { data: q.wantRows ? hit.map(function (r) { return { id: r.id }; }) : null, error: null };
      }
      if (q.op === 'update' && q.table === 'gr_lead_comments') {
        var bad = null;
        hit.forEach(function (r) {
          var p = q.payload;
          if ('body' in p && p.body !== r.body && r.author !== ME) bad = 'only the writer can change a note';
          if ('deleted_at' in p && p.deleted_at === null && r.deleted_by !== ME && ROLE !== 'admin') bad = 'only whoever removed this note can put it back';
        });
        if (bad) return { data: null, error: { code: '42501', message: bad } };
        hit.forEach(function (r) {
          var p = q.payload;
          if ('body' in p && p.body !== r.body) { r.body = p.body; r.edited_at = new Date().toISOString(); }
          if ('deleted_at' in p) { r.deleted_at = p.deleted_at ? new Date().toISOString() : null; r.deleted_by = p.deleted_at ? ME : null; }
        });
        return { data: q.wantRows ? hit.map(function (r) { return Object.assign({}, r); }) : null, error: null };
      }
      if (q.op === 'update') {
        hit.forEach(function (r) {
          Object.keys(q.payload).forEach(function (k) {
            if (k === 'status' && q.payload[k] !== r.status) {
              d.gr_pitch_events.push({ pitch_id: r.id, from_status: r.status, to_status: q.payload[k], by_user: ME, at: new Date().toISOString() });
            }
          });
          Object.assign(r, q.payload, { updated_by: ME, updated_at: new Date().toISOString() });
        });
        return { data: q.wantRows ? hit.map(function (r) { return { id: r.id }; }) : null, error: null };
      }
      q.orders.slice().reverse().forEach(function (o) {
        hit = hit.slice().sort(function (a, b) {
          var x = a[o[0]], y = b[o[0]];
          return (x < y ? -1 : x > y ? 1 : 0) * (o[1] ? 1 : -1);
        });
      });
      var total = hit.length;
      hit = hit.slice(q.from_, q.to_ + 1);
      if (q.lim != null) hit = hit.slice(0, q.lim);
      return { data: q.single ? (hit[0] || null) : hit, error: null, count: q.wantCount ? total : null };
    });
  };

  // What the database's gr_lead_rows() returns: staff and lead generation only.
  function leadRows(d) {
    if (!(STAFF || ROLE === 'leadgen')) return [];
    var rank = { 'Closed': 6, 'Scheduled DC': 5, 'Warm Lead': 4, 'Replied': 3 };
    var name = { 6: 'Closed', 5: 'Scheduled DC', 4: 'Warm Lead', 3: 'Replied', 1: 'Pitched' };
    return d.gr_leads.filter(function (l) { return l.deleted_at == null; }).map(function (l) {
      var ps = d.gr_pitches.filter(function (p) { return p.lead_id === l.id && p.deleted_at == null; });
      var best = ps.reduce(function (a, p) { return Math.max(a, rank[p.status] || 1); }, 0);
      var cs = {}; ps.forEach(function (p) { cs[p.contractor_code] = 1; });
      var used = {}; Object.keys(cs).forEach(function (c) { used[c] = 1; });
      d.gr_lead_skips.forEach(function (s) { if (s.lead_id === l.id) used[s.contractor_code] = 1; });
      return { id: l.id, d: l.sourced_on, inf: l.date_inferred, p: l.platform, co: l.company, r: l.role_title, l: l.link,
        cp: l.compensation, n: l.contact_name, e: l.email, np: ps.length, nc: Object.keys(cs).length, bo: ps.length ? name[best] : null,
        nu: ['AB', 'HFC', 'KPK', 'MAP'].filter(function (c) { return used[c]; }).length };
    });
  }

  // gr_lead_page and gr_lead_usage (migration 0016), worked out from leadQueue.
  var TRACKED = ['AB', 'HFC', 'KPK', 'MAP'];
  function leadMatches(l, a) {
    var q = (a.p_q || '').trim().toLowerCase();
    if (a.p_ids && a.p_ids.indexOf(l.id) < 0) return false;
    if (a.p_month && l.d.slice(0, 7) !== a.p_month) return false;
    if (a.p_from && l.d < a.p_from) return false;
    if (a.p_to && l.d > a.p_to) return false;
    if (a.p_under && a.p_under.length && !a.p_under.some(function (c) { return l.st[c] && l.st[c].k === 'p'; })) return false;
    if (q && ((l.co || '') + ' ' + (l.r || '') + ' ' + (l.p || '') + ' ' + (l.nt || '')).toLowerCase().indexOf(q) < 0 &&
        !db.gr_lead_comments.some(function (c) { return c.lead_id === l.id && !c.deleted_at && c.body.toLowerCase().indexOf(q) >= 0; })) return false;
    var codes = Object.keys(l.st), nu = TRACKED.filter(function (c) { return l.st[c]; }).length;
    var best = Math.max.apply(null, [0].concat(codes.map(function (c) { var x = l.st[c]; return x.k === 'p' && x.pd < x.n ? x.b : 0; })));
    switch (a.p_view || 'all') {
      case 'open': return (a.p_codes || TRACKED).some(function (c) { return !l.st[c]; });
      case 'unpitched': return nu === 0;
      case 'partly': return nu > 0 && nu < TRACKED.length;
      case 'replied': return best >= 3;
      case 'closed': return best === 6;
      default: return true;
    }
  }
  function leadPage(d, a) {
    var all = leadQueue(d, {}).filter(function (l) { return leadMatches(l, a); });
    all.sort(function (x, y) { return x.d < y.d ? -1 : x.d > y.d ? 1 : x.id - y.id; });
    var up = a.p_sort === 'old' ? true : a.p_sort === 'new' ? false : (a.p_view || 'all') === 'open';
    if (!up) all.reverse();
    var off = a.p_offset || 0, lim = a.p_limit || 150;
    return all.slice(off, off + lim).map(function (l) { return Object.assign({ total: all.length }, l); });
  }
  function leadUsage(d, a) {
    var u = { leads: 0, waiting: 0, partly: 0, fully: 0, oldest: null, contractors: TRACKED.length };
    leadQueue(d, {}).forEach(function (l) {
      if (a.p_month && l.d.slice(0, 7) !== a.p_month) return;
      if ((a.p_from && l.d < a.p_from) || (a.p_to && l.d > a.p_to)) return;
      var nu = TRACKED.filter(function (c) { return l.st[c]; }).length;
      u.leads++;
      if (!nu) { u.waiting++; if (!u.oldest || l.d < u.oldest) u.oldest = l.d; } else if (nu >= TRACKED.length) u.fully++; else u.partly++;
    });
    return u;
  }

  // What gr_lead_queue() returns: every lead with its per-contractor state.
  function leadQueue(d, a) {
    if (!(STAFF || ROLE === 'sales' || ROLE === 'leadgen')) return [];
    var since = a && a.p_since;
    return d.gr_leads.filter(function (l) { return l.deleted_at == null && (!since || l.sourced_on >= since); }).map(function (l) {
      var st = {};
      d.gr_pitches.forEach(function (p) {
        if (p.lead_id !== l.id || p.deleted_at != null) return;
        var e = st[p.contractor_code];
        var rank = p.status === 'Pending' ? 0 : ({ 'Closed': 6, 'Scheduled DC': 5, 'Warm Lead': 4, 'Replied': 3 }[p.status] || 1);
        var pd = p.status === 'Pending' ? 1 : 0;
        if (!e) st[p.contractor_code] = { k: 'p', n: 1, pd: pd, d: p.pitched_on, h: p.handled_by || null, b: rank };
        else { e.n++; e.pd += pd; if (p.pitched_on < e.d) e.d = p.pitched_on; e.h = e.h || p.handled_by || null; e.b = Math.max(e.b, rank); }
      });
      d.gr_lead_skips.forEach(function (s) {
        if (s.lead_id === l.id && !st[s.contractor_code]) st[s.contractor_code] = { k: 'x', id: s.id, d: s.skipped_at.slice(0, 10), h: s.skipped_by, why: s.reason };
      });
      return { id: l.id, d: l.sourced_on, inf: l.date_inferred, p: l.platform, co: l.company, r: l.role_title, l: l.link,
        cp: l.compensation, n: l.contact_name, e: l.email, nt: l.notes || null,
        nn: d.gr_lead_comments.filter(function (c) { return c.lead_id === l.id && !c.deleted_at; }).length, st: st };
    });
  }

  // The Manage functions, with the same permission rules as the database.
  function teamRpc(d, name, a) {
    var err = function (m) { return { data: null, error: { message: m } }; };
    if (!STAFF) return name === 'gr_team' ? { data: [], error: null } : err('Only the admin or the team leader can change the team.');
    var guard = function (role) { return (role === 'admin' || role === 'mgp') && ROLE !== 'admin'; };
    if (name === 'gr_team') {
      var rows = d.gr_profiles.map(function (p) { return { id: p.id, name: p.display_name, role: p.role, active: p.active, email: p.email || p.display_name.toLowerCase().replace(/ /g, '.') + '@example.test', status: p.active ? 'active' : 'left' }; });
      d.invites.forEach(function (i) { rows.push({ id: null, name: i.name, role: i.role, active: true, email: i.email, status: 'waiting' }); });
      return { data: rows, error: null };
    }
    if (name === 'gr_add_member') {
      if (guard(a.p_role)) return err('Only the admin can add or change a Leader or an Admin.');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a.p_email || '')) return err('That email does not look right.');
      if (d.gr_profiles.some(function (p) { return p.active && p.display_name.toLowerCase() === a.p_name.toLowerCase(); })) return err('Someone on the team already has the name ' + a.p_name + '.');
      d.invites.push({ email: a.p_email.toLowerCase(), name: a.p_name, role: a.p_role });
      return { data: 'waiting', error: null };
    }
    var target = d.gr_profiles.filter(function (p) { return p.id === a.p_id; })[0];
    if (name === 'gr_rename_member') {
      if (target.id !== ME && guard(target.role)) return err('Only the admin can add or change a Leader or an Admin.');
      target.display_name = a.p_name; return { data: null, error: null };
    }
    if (name === 'gr_change_email') {
      if (ROLE !== 'admin') return err('Only the admin can change a sign-in email.');
      var e = (a.p_email || '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return err('That email does not look right.');
      var taken = d.gr_profiles.some(function (p) { return (p.email || p.display_name.toLowerCase().replace(/ /g, '.') + '@example.test') === e; });
      if (taken) return err('That email already has its own login.');
      target.email = e; return { data: null, error: null };
    }
    if (name === 'gr_set_member_active') {
      if (guard(target.role)) return err('Only the admin can add or change a Leader or an Admin.');
      if (target.id === ME) return err('You cannot mark yourself as left.');
      target.active = a.p_active; return { data: null, error: null };
    }
    if (name === 'gr_remove_invite') { d.invites = d.invites.filter(function (i) { return i.email !== a.p_email; }); return { data: null, error: null }; }
    return err('unknown rpc ' + name);
  }

  function summaryFor(d) {
    if (!(STAFF || ROLE === 'sales' || ROLE === 'leadgen')) return { data: null, error: { code: '42501', message: 'not allowed' } };
    if (ROLE === 'leadgen') {
      var ls = JSON.parse(JSON.stringify(d.summary));
      ls.facts = []; ls.daily = []; ls.weekly = []; ls.wfacts = []; ls.pending = []; ls.roles = []; ls.meta.rows = 0; ls.meta.contractors = {};
      return { data: ls, error: null };
    }
    return summarySales(d);
  }

  var client = {
    from: function (t) { return new Query(t); },
    rpc: function (name, args) { var q = new Query(null); q.rpcName = name; q.rpcArgs = args || {}; return q; },
    auth: null
  };

  function summarySales(d) {
    {
      {
        {
          if (!MINE) return { data: d.summary, error: null };
          var sum = JSON.parse(JSON.stringify(d.summary)), keep = function (x) { return MINE.indexOf(x.c) >= 0; };
          sum.facts = sum.facts.filter(keep); sum.daily = sum.daily.filter(keep); sum.weekly = sum.weekly.filter(keep);
          sum.wfacts = (sum.wfacts || []).filter(keep);
          sum.pending = (sum.pending || []).filter(keep);
          var live = d.gr_pitches.filter(function (r) { return MINE.indexOf(r.contractor_code) >= 0 && r.deleted_at == null; }).length;
          sum.meta.contractors = {}; MINE.forEach(function (c) { sum.meta.contractors[c] = sum.facts.filter(function (f) { return f.c === c; }).reduce(function (a, f) { return a + f.n; }, 0); });
          sum.meta.rows = live || sum.facts.reduce(function (a, f) { return a + f.n; }, 0);
          sum.lfacts = []; sum.lead_daily = []; sum.lead_fan = {}; sum.lead_logged = []; sum.meta.leads = 0;
          return { data: sum, error: null };
        }
      }
    }
  }

  client.auth = {
      getSession: function () {
        return Promise.resolve({ data: { session: ME ? { user: { id: ME, email: who + '@example.test' } } : null } });
      },
      signInWithPassword: function (c) {
        if (c.password !== 'right') return Promise.resolve({ data: null, error: { message: 'Invalid login credentials' } });
        ME = 'u-mgp';
        return Promise.resolve({ data: { user: { id: ME, email: c.email } }, error: null });
      },
      signOut: function () { return Promise.resolve({ error: null }); },
      updateUser: function () { return Promise.resolve({ error: null }); }
  };

  // profile lookup for the signed-in user; an account with no profile gets none
  var realFrom = client.from;
  client.from = function (t) {
    var q = realFrom(t);
    return q;
  };

  window.supabase = { createClient: function () { return client; } };
  window.__mockDb = function () { return load(); };
})();
