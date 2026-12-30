/* Everything that talks to the database lives here, so the pages in app.js
   never see a query. Every function either returns the shape the pages already
   used (the old JSON files) or throws; none of them swallow an error. */

'use strict';

var sb = null;

function initClient() {
  sb = window.supabase.createClient(GR_CONFIG.url, GR_CONFIG.key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
  });
}

async function ok(result) {
  if (result.error) throw result.error;
  return result.data;
}

// The API returns at most 1,000 rows a call, so big tables come in pages.
async function fetchAll(makeQuery) {
  var out = [], from = 0, step = 1000, page;
  for (;;) {
    page = await ok(await makeQuery().range(from, from + step - 1));
    out = out.concat(page);
    if (page.length < step) return out;
    from += step;
  }
}

var NAMES = {};
function nameOf(id) { return (id && NAMES[id]) || 'someone'; }

// ---- people, assignments, targets

async function dbPeople() {
  return ok(await sb.from('gr_profiles').select('id,display_name,role,active').order('display_name'));
}

// Who currently looks after each contractor, as { AB: 'Temporary Dansh', ... }.
async function dbOwners() {
  var rows = await ok(await sb.from('gr_assignments')
    .select('contractor_code,person_id,kind,starts_on,ends_on').eq('kind', 'owner').order('starts_on'));
  var today = new Date().toISOString().slice(0, 10), out = {};
  rows.forEach(function (r) {
    if (r.starts_on <= today && (!r.ends_on || r.ends_on >= today)) out[r.contractor_code] = nameOf(r.person_id);
  });
  return out;
}

async function dbTargets() {
  var rows = await ok(await sb.from('gr_targets').select('metric,value,starts_on').order('starts_on'));
  var today = new Date().toISOString().slice(0, 10), out = {};
  rows.forEach(function (r) { if (r.starts_on <= today) out[r.metric] = r.value; });
  return out;
}

// ---- dashboard figures

async function dbSummary() { return ok(await sb.rpc('gr_dashboard_summary')); }

async function dbQuality() {
  var row = await ok(await sb.from('gr_import_stats').select('value').eq('key', 'quality').maybeSingle());
  return row ? row.value : null;
}

// ---- pitches

var PITCH_COLS = 'id,contractor_code,pitched_on,date_inferred,platform,status,company,role_title,email,' +
  'contact_name,link,notes,follow_up_on,lead_id,handled_by,updated_by,updated_at';

function mapPitch(x) {
  return {
    id: x.id, c: x.contractor_code, d: x.pitched_on, inf: x.date_inferred ? 1 : 0, p: x.platform,
    s: x.status, co: x.company, r: x.role_title, e: x.email, n: x.contact_name, l: x.link,
    nt: x.notes, fu: x.follow_up_on, li: x.lead_id,
    h: x.handled_by || null, hn: x.handled_by ? nameOf(x.handled_by) : null,   // who handled it; null on imported rows
    ed: x.updated_by ? { by: nameOf(x.updated_by), at: (x.updated_at || '').slice(0, 16).replace('T', ' ') } : null
  };
}

async function dbPitches(code) {
  var rows = await fetchAll(function () {
    return sb.from('gr_pitches').select(PITCH_COLS).eq('contractor_code', code).is('deleted_at', null)
      .order('pitched_on', { ascending: false }).order('id', { ascending: false });
  });
  return rows.map(mapPitch);
}

function nextMonth(m) {
  var y = +m.slice(0, 4), mo = +m.slice(5, 7) + 1;
  if (mo === 13) { y++; mo = 1; }
  return y + '-' + (mo < 10 ? '0' : '') + mo + '-01';
}

// One page of the pitch log, filtered and sorted by the database, plus how many
// rows match in total. Only what is on screen crosses the network.
// A pasted link is matched on its core: no https://, www., tracking after a
// "?" or "#", or trailing slash, so the same post copied twice still matches.
function linkCore(s) {
  s = String(s).trim();
  if (!/^(https?:\/\/|www\.)\S+$/i.test(s)) return s;
  return s.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
}

async function dbPitchPage(f, offset, limit) {
  var q = sb.from('gr_pitches').select(PITCH_COLS, { count: 'exact' })
    .in('contractor_code', f.codes).is('deleted_at', null);
  if (f.day) q = q.eq('pitched_on', f.day);
  else if (f.month !== 'ALL') q = q.gte('pitched_on', f.month + '-01').lt('pitched_on', nextMonth(f.month));
  if (f.status === 'Unspecified') q = q.is('status', null); else if (f.status !== 'ALL') q = q.eq('status', f.status);
  if (f.platform === 'Unspecified') q = q.is('platform', null); else if (f.platform !== 'ALL') q = q.eq('platform', f.platform);
  if (f.handler === 'NONE') q = q.is('handled_by', null); else if (f.handler !== 'ALL') q = q.eq('handled_by', f.handler);
  var term = linkCore(f.q || '').replace(/["\\,()*%]/g, ' ').replace(/\s+/g, ' ').trim();
  if (term) {
    q = q.or(['company', 'role_title', 'email', 'contact_name', 'link'].map(function (c) {
      return c + '.ilike."*' + term + '*"';
    }).join(','));
  }
  var res = await q.order('pitched_on', { ascending: false }).order('id', { ascending: false }).range(offset, offset + limit - 1);
  if (res.error) throw res.error;
  return { rows: res.data.map(mapPitch), count: res.count || 0 };
}

async function dbPitchById(id) {
  var row = await ok(await sb.from('gr_pitches').select(PITCH_COLS).eq('id', id).maybeSingle());
  return row ? mapPitch(row) : null;
}

// The pipeline needs only open prospects, and only the columns it shows.
async function dbLivePitches(codeList, statuses) {
  var rows = await fetchAll(function () {
    return sb.from('gr_pitches').select('id,contractor_code,pitched_on,date_inferred,status,company,role_title,follow_up_on')
      .in('contractor_code', codeList).is('deleted_at', null).in('status', statuses)
      .order('pitched_on', { ascending: false }).order('id', { ascending: false });
  });
  return rows.map(mapPitch);
}

async function dbPitchHistory(id) {
  var rows = await ok(await sb.from('gr_pitch_events').select('from_status,to_status,by_user,at')
    .eq('pitch_id', id).order('at', { ascending: false }).limit(6));
  return rows.map(function (e) {
    return (e.from_status || 'no status') + ' → ' + (e.to_status || 'no status') + ' · ' + nameOf(e.by_user) +
      ' · ' + (e.at || '').slice(0, 16).replace('T', ' ');
  });
}

async function dbUpdatePitch(id, fields) {
  var rows = await ok(await sb.from('gr_pitches').update(fields).eq('id', id).select('id'));
  if (!rows.length) throw new Error('The database did not accept that change. You may not be allowed to edit this pitch.');
}

// Several pitches at once; returns the ids the database changed.
async function dbUpdatePitches(ids, fields) {
  var rows = await ok(await sb.from('gr_pitches').update(fields).in('id', ids).select('id'));
  if (rows.length < ids.length) throw new Error((ids.length - rows.length) + ' of them could not be changed. You may not be allowed to edit those pitches.');
  return rows.map(function (r) { return r.id; });
}
async function dbPitchesByIds(ids) {
  return (await ok(await sb.from('gr_pitches').select(PITCH_COLS).in('id', ids))).map(mapPitch);
}

async function dbInsertPitches(rows) {
  await ok(await sb.from('gr_pitches').insert(rows));
}

// ---- leads

// Every lead, with which contractors pitched it (pc) or passed on it (xc), how
// many pitches it got (np) and its best result (bo). Built from the queue's
// per-contractor state, so Lead Gen and the Lead queue always agree.
var LEAD_BEST = { 6: 'Closed', 5: 'Scheduled DC', 4: 'Warm Lead', 3: 'Replied', 1: 'Pitched' };
// One page of leads for the list's filters, with how many match in all.
// o: { view, q, month, from, to, under, codes, ids, offset, limit, sort }. The database filters,
// sorts ('old' / 'new') and works out each lead's per-contractor state; see
// migrations 0016 and 0018.
async function dbLeadPage(o) {
  var rows = await ok(await sb.rpc('gr_lead_page', {
    p_view: o.view || 'all', p_q: o.q || null, p_month: o.month || null, p_codes: o.codes || null,
    p_ids: o.ids || null, p_offset: o.offset || 0, p_limit: o.limit || 150, p_sort: o.sort || null,
    p_from: o.from || null, p_to: o.to || null, p_under: o.under || null
  }));
  return { rows: rows.map(shapeLead), total: rows.length ? +rows[0].total : 0 };
}

function shapeLead(r) {
  var st = r.st || {}, np = 0, best = 0;
  r.pc = []; r.xc = [];
  Object.keys(st).forEach(function (c) {
    var s = st[c];
    // Pending pitches are assigned, not sent: the lead is taken, not yet pitched.
    if (s.k === 'p') { np += s.n - (s.pd || 0); best = Math.max(best, s.b); r.pc.push(c); } else r.xc.push(c);
  });
  r.np = np; r.nc = r.pc.length; r.bo = np ? LEAD_BEST[best] : null;
  return r;
}

// The Lead usage card: leads not used yet, partly and fully, for a month or all.
async function dbLeadUsage(month, week) {
  var rows = await ok(await sb.rpc('gr_lead_usage', { p_month: month || null, p_from: week ? week.from : null, p_to: week ? week.to : null }));
  return rows[0] || { leads: 0, waiting: 0, partly: 0, fully: 0, oldest: null, contractors: 0 };
}

var LEAD_COLS = { d: 'sourced_on', p: 'platform', co: 'company', r: 'role_title', l: 'link',
  cp: 'compensation', n: 'contact_name', e: 'email', nt: 'notes' };

// Add (no id) or change a lead. The database works out the link key, stamps who
// did it, and refuses a job link that is already a lead.
async function dbSaveLead(id, fields) {
  var row = {};
  Object.keys(LEAD_COLS).forEach(function (k) { if (k in fields) row[LEAD_COLS[k]] = fields[k]; });
  var res;
  if (id) {
    res = await sb.from('gr_leads').update(row).eq('id', id).select('id');
  } else {
    row.source = 'manual';
    res = await sb.from('gr_leads').insert(row).select('id');
  }
  if (res.error) {
    if (res.error.code === '23505') throw new Error('That job link is already a lead. Search for it in the list instead of adding it again.');
    throw res.error;
  }
  if (!res.data || !res.data.length) throw new Error('The database did not accept that change. You may not be allowed to edit leads.');
  return res.data[0].id;
}

// Through gr_set_lead_deleted, which sales may use too: they delete a lead
// and undo their own delete, but cannot edit leads.
async function dbSetLeadDeleted(id, deleted) {
  var done = await ok(await sb.rpc('gr_set_lead_deleted', { p_id: id, p_deleted: !!deleted }));
  if (!done) throw new Error(deleted ? 'It may already be deleted.' : 'Only whoever deleted it, MGP or Admin can bring it back.');
}

// ---- assigning leads

// New pitches, returning their ids so the batch can be undone.
async function dbInsertPitchesReturning(rows) {
  var res = await ok(await sb.from('gr_pitches').insert(rows).select('id'));
  return (res || []).map(function (r) { return r.id; });
}

async function dbUndoPitches(ids) {
  await ok(await sb.from('gr_pitches').update({ deleted_at: new Date().toISOString() }).in('id', ids).select('id'));
}

// ---- team notes on a lead (migration 0019)
// Anyone who works the leads adds notes under their own name. Only the writer
// changes the text; the writer or the admin removes one (soft delete); only
// whoever removed it, or the admin, puts it back. The database enforces it.
var NOTE_COLS = 'id,lead_id,body,author,created_at,edited_at';
function noteError(e) {
  if (e && e.code === '42501') return new Error(/only|writer|removed/.test(e.message || '') ? e.message.charAt(0).toUpperCase() + e.message.slice(1) + '.' : 'You are not allowed to do that.');
  return e;
}
async function dbLeadNotes(leadId) {
  return ok(await sb.from('gr_lead_comments').select(NOTE_COLS).eq('lead_id', leadId).is('deleted_at', null).order('created_at'));
}
async function dbAddLeadNote(leadId, body) {
  var res = await sb.from('gr_lead_comments').insert({ lead_id: leadId, body: body }).select(NOTE_COLS);
  if (res.error) throw noteError(res.error);
  return res.data[0];
}
async function dbChangeLeadNote(id, change) {
  var res = await sb.from('gr_lead_comments').update(change).eq('id', id).select(NOTE_COLS);
  if (res.error) throw noteError(res.error);
  if (!res.data || !res.data.length) throw new Error('The database did not accept that change.');
  return res.data[0];
}

// Not a fit for a contractor: rows of { lead_id, contractor_code, reason }.
async function dbSkipLeads(rows) {
  var res = await sb.from('gr_lead_skips').insert(rows).select('id');
  if (res.error) {
    if (res.error.code === '42501') throw new Error('You can only mark leads for your own contractors.');
    throw res.error;
  }
  return (res.data || []).map(function (r) { return r.id; });
}

async function dbUnskipLeads(ids) {
  var rows = await ok(await sb.from('gr_lead_skips').delete().in('id', ids).select('id'));
  if (!rows.length) throw new Error('The database did not accept that change. You can only reopen leads for your own contractors.');
}

// ---- social

var SOCIAL_MAP = { followers: 'f', new_followers: 'nf', impressions: 'im', reach: 'rc', profile_visits: 'pv',
  likes: 'lk', comments: 'cm', shares: 'sh', saves: 'sv', link_clicks: 'lc', content_views: 'cv', stories_views: 'st' };

async function dbSocial() {
  var rows = await fetchAll(function () {
    return sb.from('gr_social_daily').select('*').is('deleted_at', null).order('day').order('platform');
  });
  return rows.map(function (x) {
    var out = { id: x.id, d: x.day, p: x.platform };
    Object.keys(SOCIAL_MAP).forEach(function (col) { out[SOCIAL_MAP[col]] = x[col] == null ? null : Number(x[col]); });
    return out;
  });
}

async function dbSaveSocial(day, platform, fields) {
  var row = { day: day, platform: platform, deleted_at: null };
  Object.keys(fields).forEach(function (col) { row[col] = fields[col]; });
  await ok(await sb.from('gr_social_daily').upsert(row, { onConflict: 'day,platform' }));
}

// ---- targets and owners

async function dbSaveTarget(metric, value) {
  var first = new Date().toISOString().slice(0, 8) + '01';
  await ok(await sb.from('gr_targets').upsert({ metric: metric, value: value, starts_on: first }, { onConflict: 'metric,starts_on' }));
}

// Move a contractor to another person: close the old assignment, open a new
// one, so who looked after it last month is still on record.
async function dbSetOwner(code, personName) {
  var person = (S.people || []).filter(function (p) { return p.display_name.toLowerCase() === personName.toLowerCase(); })[0];
  if (!person) throw new Error(personName + ' has no account yet, so the contractor cannot be assigned to them.');
  var today = new Date().toISOString().slice(0, 10);
  var open = await ok(await sb.from('gr_assignments').select('id,person_id,starts_on')
    .eq('contractor_code', code).eq('kind', 'owner').is('ends_on', null));
  if (open.some(function (a) { return a.person_id === person.id; })) return;
  for (var i = 0; i < open.length; i++) {
    var end = open[i].starts_on >= today ? open[i].starts_on : today;
    await ok(await sb.from('gr_assignments').update({ ends_on: end }).eq('id', open[i].id));
  }
  await ok(await sb.from('gr_assignments').insert({ contractor_code: code, person_id: person.id, kind: 'owner', starts_on: today }));
}

// ---- evaluations

async function dbEvals() {
  var rows = await ok(await sb.from('gr_evaluations').select('*'));
  var out = {};
  rows.forEach(function (r) {
    var month = r.month.slice(0, 7), subject = nameOf(r.subject_id);
    out[month + '|' + subject + '|' + r.direction] = {
      id: r.id, month: month, subject: subject, subjectId: r.subject_id, dir: r.direction,
      evaluator: nameOf(r.evaluator_id), ratings: r.ratings || {}, text: r.comments || {},
      status: r.status, at: (r.updated_at || '').slice(0, 16).replace('T', ' ')
    };
  });
  return out;
}

async function dbSaveEval(rec, subjectId, evaluatorId) {
  await ok(await sb.from('gr_evaluations').upsert({
    month: rec.month + '-01', subject_id: subjectId, evaluator_id: evaluatorId, direction: rec.dir || 'down',
    ratings: rec.ratings, comments: rec.text, status: rec.status,
    submitted_at: rec.status === 'submitted' ? new Date().toISOString() : null
  }, { onConflict: 'month,subject_id,evaluator_id,direction' }));
}

// Deleting hides a pitch from every figure; it can be restored. Who deleted it
// is stamped by the database, not sent from here.
async function dbSetDeleted(id, deleted) {
  await dbUpdatePitch(id, { deleted_at: deleted ? new Date().toISOString() : null });
}

async function dbDeletedPitches() {
  return ok(await sb.from('gr_pitches')
    .select('id,contractor_code,pitched_on,company,role_title,status,deleted_at,deleted_by')
    .not('deleted_at', 'is', null).order('deleted_at', { ascending: false }).limit(30));
}

async function dbSetSocialDeleted(id, deleted) {
  var rows = await ok(await sb.from('gr_social_daily').update({ deleted_at: deleted ? new Date().toISOString() : null }).eq('id', id).select('id'));
  if (!rows.length) throw new Error('The database did not accept that change.');
}

// Everything deleted recently, newest first, for Manage to restore.
async function dbDeletedItems() {
  var res = await Promise.all([
    dbDeletedPitches(),
    ok(await sb.from('gr_leads').select('id,sourced_on,company,role_title,deleted_at,deleted_by')
      .not('deleted_at', 'is', null).order('deleted_at', { ascending: false }).limit(30)),
    ok(await sb.from('gr_social_daily').select('id,day,platform,deleted_at,deleted_by')
      .not('deleted_at', 'is', null).order('deleted_at', { ascending: false }).limit(30))
  ]);
  var out = [];
  res[0].forEach(function (r) { out.push({ kind: 'pitch', id: r.id, at: r.deleted_at, by: r.deleted_by,
    text: (r.company || 'No company') + ' · ' + (r.role_title || 'no role') + ' · ' + r.contractor_code }); });
  res[1].forEach(function (r) { out.push({ kind: 'lead', id: r.id, at: r.deleted_at, by: r.deleted_by,
    text: 'Lead: ' + (r.company || 'No company') + ' · ' + (r.role_title || 'no role') + ' · sourced ' + r.sourced_on }); });
  res[2].forEach(function (r) { out.push({ kind: 'social', id: r.id, at: r.deleted_at, by: r.deleted_by,
    text: 'Social day: ' + r.platform + ' · ' + r.day }); });
  return out.sort(function (a, b) { return a.at < b.at ? 1 : -1; }).slice(0, 40);
}

async function dbRestore(item) {
  if (item.kind === 'pitch') return dbSetDeleted(item.id, false);
  if (item.kind === 'lead') return dbSetLeadDeleted(item.id, false);
  return dbSetSocialDeleted(item.id, false);
}

// ---- contractors and the team (Manage)

async function dbContractors() {
  return ok(await sb.from('gr_contractors').select('code,name,tracked').order('code'));
}

async function dbAddContractor(code, name) {
  var res = await sb.from('gr_contractors').insert({ code: code, name: name || code, tracked: true }).select('code');
  if (res.error) {
    if (res.error.code === '23505') throw new Error('There is already a contractor with the code ' + code + '.');
    if (res.error.code === '23514') throw new Error('Use 2 to 6 capital letters or digits for the code.');
    throw res.error;
  }
  if (!res.data || !res.data.length) throw new Error('The database did not accept it. Only the admin or the team leader can add contractors.');
}

async function dbUpdateContractor(code, fields) {
  var rows = await ok(await sb.from('gr_contractors').update(fields).eq('code', code).select('code'));
  if (!rows.length) throw new Error('The database did not accept that change.');
}

// Everyone with a login plus people added who have no login yet (staff only).
async function dbTeam() { return ok(await sb.rpc('gr_team')); }
async function dbAddMember(email, name, role) { return ok(await sb.rpc('gr_add_member', { p_email: email, p_name: name, p_role: role })); }
async function dbRenameMember(id, name) { await ok(await sb.rpc('gr_rename_member', { p_id: id, p_name: name })); }
async function dbSetMemberActive(id, active) { await ok(await sb.rpc('gr_set_member_active', { p_id: id, p_active: active })); }
async function dbChangeEmail(id, email) { await ok(await sb.rpc('gr_change_email', { p_id: id, p_email: email })); }
async function dbRemoveInvite(email) { await ok(await sb.rpc('gr_remove_invite', { p_email: email })); }
