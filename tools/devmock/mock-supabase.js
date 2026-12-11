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
        gr_pitches: [], gr_social_daily: [], gr_leads: [], gr_import_stats: []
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
            compensation: i % 3 ? null : '$20 per hour', contact_name: null, email: null, deleted_at: null });
          codes.forEach(function (c, ci) {
            out.gr_pitches.push({ id: nextId++, contractor_code: c, pitched_on: day, date_inferred: false, platform: plats[i % 5],
              status: statuses[(i + ci) % 8], company: 'Example Co ' + i, role_title: 'Role ' + (i % 7), email: null, contact_name: null,
              link: 'https://example.test/job/' + i, notes: null, follow_up_on: null, lead_id: i % 9 ? i + 1 : null, updated_by: null, updated_at: null, deleted_at: null });
          });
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
  P.update = function (p) { this.op = 'update'; this.payload = p; return this; };
  P.insert = function (p) { this.op = 'insert'; this.payload = p; return this; };
  P.upsert = function (p, o) { this.op = 'upsert'; this.payload = p; this.conflict = o && o.onConflict; return this; };
  P.then = function (resolve, reject) { return this.run().then(resolve, reject); };
  P.run = function () {
    var q = this;
    return load().then(function (d) {
      if (q.rpcName === 'gr_dashboard_summary') return summaryFor(d);
      if (q.rpcName && q.rpcName !== 'gr_lead_rows') return teamRpc(d, q.rpcName, q.rpcArgs);
      var rows = q.rpcName === 'gr_lead_rows' ? leadRows(d) : (d[q.table] || []), hit;
      if (q.op === 'insert') {
        var made = [];
        var clash = null;
        [].concat(q.payload).forEach(function (p) {
          var row = Object.assign({ id: nextId++, updated_by: ME, updated_at: new Date().toISOString(), deleted_at: null }, p);
          if (q.table === 'gr_leads') {
            row.link_key = row.link ? row.link.trim().toLowerCase().replace(/https?:\/\/(www\.)?/g, '').replace(/\/+$/, '') : null;
            if (row.link_key && rows.some(function (r) { return r.link_key === row.link_key; })) { clash = row; return; }
          }
          rows.push(row); made.push(row);
        });
        if (clash) return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
        return { data: q.wantRows ? made.map(function (r) { return { id: r.id }; }) : null, error: null };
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
        return q.filters.every(function (f) { return f(r); });
      });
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
      return { id: l.id, d: l.sourced_on, inf: l.date_inferred, p: l.platform, co: l.company, r: l.role_title, l: l.link,
        cp: l.compensation, n: l.contact_name, e: l.email, np: ps.length, nc: Object.keys(cs).length, bo: ps.length ? name[best] : null };
    });
  }

  // The Manage functions, with the same permission rules as the database.
  function teamRpc(d, name, a) {
    var err = function (m) { return { data: null, error: { message: m } }; };
    if (!STAFF) return name === 'gr_team' ? { data: [], error: null } : err('Only the admin or the team leader can change the team.');
    var guard = function (role) { return (role === 'admin' || role === 'mgp') && ROLE !== 'admin'; };
    if (name === 'gr_team') {
      var rows = d.gr_profiles.map(function (p) { return { id: p.id, name: p.display_name, role: p.role, active: p.active, email: p.display_name.toLowerCase().replace(/ /g, '.') + '@example.test', status: p.active ? 'active' : 'left' }; });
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
      ls.facts = []; ls.daily = []; ls.weekly = []; ls.wfacts = []; ls.roles = []; ls.meta.rows = 0; ls.meta.contractors = {};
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
