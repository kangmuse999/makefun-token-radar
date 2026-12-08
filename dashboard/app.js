// Token Radar dashboard: static, no network. Reads window.RADAR from ../data.js (written by main.ts
// from the same board as board.json) and renders the ranked board, filters, sorting, a per-protocol
// detail sheet with the model breakdown and farm plan, and the live-token peers used for pricing.
(function () {
  'use strict';
  var D = window.RADAR; if (!D) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', tab: 'pre', sort: 'rank', dir: 1, selected: null, minLike: 0 };
  var hash = new URLSearchParams(location.hash.replace(/^#/, ''));
  if (hash.get('q')) state.q = hash.get('q');
  if (hash.get('category')) state.category = hash.get('category');
  if (hash.get('p')) state.selected = hash.get('p');
  if (hash.get('tab')) state.tab = hash.get('tab');
  if (hash.get('min')) state.minLike = +hash.get('min') || 0;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function usd(n) {
    if (n == null || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function pct(n) { return n == null ? 'n/a' : (n > 0 ? '+' : '') + n.toFixed(1) + '%'; }
  function age(d) { return d == null ? 'unknown' : d >= 365 ? (d / 365).toFixed(1) + 'y' : d + 'd'; }
  function categories() {
    var seen = {};
    D.rows.forEach(function (r) { if (r.category) seen[r.category] = (seen[r.category] || 0) + 1; });
    return Object.keys(seen).sort(function (a, b) { return seen[b] - seen[a]; });
  }
  function visible() {
    var q = state.q.toLowerCase();
    var rows = D.rows.filter(function (r) {
      return (state.category === 'all' || r.category === state.category)
        && r.launch_likelihood >= state.minLike
        && (!q || (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase().indexOf(q) >= 0);
    });
    var key = { rank: 'rank', implied: 'implied_value_usd', tvl: 'tvl_usd', like: 'launch_likelihood', change: 'change_7d', age: 'age_days' }[state.sort];
    rows.sort(function (a, b) { return ((a[key] == null ? -1e18 : a[key]) - (b[key] == null ? -1e18 : b[key])) * state.dir || a.rank - b.rank; });
    return rows;
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.category !== 'all') p.set('category', state.category);
    if (state.selected) p.set('p', state.selected);
    if (state.tab !== 'pre') p.set('tab', state.tab);
    if (state.minLike) p.set('min', state.minLike);
    history.replaceState(null, '', p.toString() ? '#' + p.toString() : location.pathname);
  }
  function th(label, sort) {
    var arrow = state.sort === sort ? (state.dir === 1 ? ' ↑' : ' ↓') : '';
    return '<th><button data-sort="' + sort + '">' + label + arrow + '</button></th>';
  }
  function boardTable(rows) {
    var max = D.rows[0].implied_value_usd;
    var body = rows.map(function (r) {
      var w = Math.max(2, Math.round(100 * Math.log10(r.implied_value_usd + 1) / Math.log10(max + 1)));
      return '<tr data-slug="' + esc(r.slug) + '"' + (state.selected === r.slug ? ' class="sel"' : '') + '>'
        + '<td class="rank">' + r.rank + '</td>'
        + '<td class="name"><b>' + esc(r.name) + '</b>' + (r.watchlist ? '<span class="tag">watchlist</span>' : '')
        + '<div class="small">' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.slice(0, 3).join(', ')) + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</div></td>'
        + '<td class="num">' + usd(r.tvl_usd) + '</td>'
        + '<td class="num ' + ((r.change_7d || 0) >= 0 ? 'pos' : 'neg') + '">' + pct(r.change_7d) + '</td>'
        + '<td class="num">' + age(r.age_days) + '</td>'
        + '<td class="num">' + r.model.peer_multiple.toFixed(2) + '× <span class="small">(' + r.model.peer_count + ' peers)</span></td>'
        + '<td><span class="gauge"><span class="bar"><i style="width:' + r.launch_likelihood + '%"></i></span><span class="num">' + r.launch_likelihood + '</span></span></td>'
        + '<td class="num"><b>' + usd(r.implied_value_usd) + '</b> <span class="bar"><i style="width:' + w + '%"></i></span></td>'
        + '<td>' + (r.risk_flags.length ? '<span class="flag">⚠ ' + r.risk_flags.length + '</span>' : '<span class="small">—</span>') + '</td></tr>';
    }).join('');
    return '<div class="panel"><div class="table-wrap"><table><thead><tr>'
      + th('#', 'rank') + '<th>Protocol</th>' + th('TVL', 'tvl') + th('7d', 'change') + th('Age', 'age')
      + '<th>Peer multiple</th>' + th('Launch likelihood', 'like') + th('Implied value', 'implied') + '<th>Risk</th>'
      + '</tr></thead><tbody>' + (body || '<tr><td colspan="9">No protocol matches this filter.</td></tr>') + '</tbody></table></div></div>';
  }
  function liveTable() {
    var body = D.live.map(function (r, i) {
      return '<tr><td class="rank">' + (i + 1) + '</td><td class="name"><b>' + esc(r.name) + '</b><div class="small">' + esc(r.category || '') + '</div></td>'
        + '<td class="num">' + usd(r.tvl_usd) + '</td><td class="num">' + usd(r.mcap_usd) + '</td>'
        + '<td class="num">' + (r.multiple == null ? 'n/a' : r.multiple.toFixed(2) + '×') + '</td>'
        + '<td class="num ' + ((r.change_7d || 0) >= 0 ? 'pos' : 'neg') + '">' + pct(r.change_7d) + '</td></tr>';
    }).join('');
    return '<div class="panel"><div class="table-wrap"><table><thead><tr><th>#</th><th>Live-token protocol</th><th>TVL</th><th>Market cap</th><th>mcap/TVL</th><th>7d</th></tr></thead><tbody>'
      + body + '</tbody></table></div></div>'
      + '<p class="small" style="margin-top:10px">These already trade, so they are never ranked. They are the market evidence the peer multiples are priced from.</p>';
  }
  function modelCard() {
    var mults = D.category_multiples.slice(0, 8).map(function (c) {
      return '<div class="mult-row"><span>' + esc(c.category) + ' <span class="small">(' + c.peers + ' peers)</span></span>'
        + '<span class="bar"><i style="width:' + Math.min(100, c.used * 120) + '%"></i></span><span class="num">' + c.used.toFixed(2) + '×</span></div>';
    }).join('');
    return '<div class="grid"><section class="card"><h2>How the value is priced</h2>'
      + '<div class="formula">implied = TVL × peer multiple × growth × maturity × likelihood factor</div>'
      + '<ul><li><b>Peer multiple:</b> median market-cap/TVL of token-bearing protocols in the same category (' + D.peer_count + ' peers in this snapshot), log-shrunk toward the global median ' + D.global_median_multiple.toFixed(2) + '× when a category has few peers, capped at 0.85×.</li>'
      + '<li><b>Growth:</b> 7-day TVL change, clamped to −60%..+120%, weighted 0.35. <b>Maturity:</b> 0.65 rising to 1.0 over three years pre-token.</li>'
      + '<li><b>Launch likelihood (0–100):</b> age sweet spot, TVL scale, momentum, chain count and category base rate. Implied value is probability-weighted by 0.55 + 0.45 × likelihood.</li>'
      + '<li>Every row shows its multiple, peer count and risk flags. Click a row for the full breakdown and farm plan.</li></ul></section>'
      + '<section class="card"><h2>Category multiples used</h2><div class="mult">' + mults + '</div>'
      + '<p style="margin-top:12px">Thin categories are pulled toward the global median, so a single rich peer cannot price a whole category.</p></section></div>'
      + '<div class="caveat">Honest limits: “records no token” is DefiLlama’s record, not proof none exists. TVL can be mercenary, points may never convert, and a launch can still be worth zero. This board is a farming shortlist, not financial advice.</div>';
  }
  function detail(r) {
    if (!r) return '';
    var steps = r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    var flags = r.risk_flags.length ? r.risk_flags.map(function (f) { return '<span>⚠ ' + esc(f) + '</span>'; }).join('') : '<span>No flags from this snapshot</span>';
    return '<div class="drawer" id="drawer"><aside class="sheet"><button class="close" id="close">Close ✕</button>'
      + '<div class="small">Rank #' + r.rank + (r.watchlist ? ' · watchlist' : ' · early radar') + ' · records no token</div>'
      + '<h2>' + esc(r.name) + '</h2><p class="small">' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.join(', ')) + '</p>'
      + '<div class="kv"><div><span>Implied value</span><b>' + usd(r.implied_value_usd) + '</b></div>'
      + '<div><span>Launch likelihood</span><b>' + r.launch_likelihood + ' / 100</b></div>'
      + '<div><span>TVL</span><b>' + usd(r.tvl_usd) + '</b></div>'
      + '<div><span>7-day change</span><b class="' + ((r.change_7d || 0) >= 0 ? 'pos' : 'neg') + '">' + pct(r.change_7d) + '</b></div>'
      + '<div><span>Age pre-token</span><b>' + age(r.age_days) + '</b></div>'
      + '<div><span>Peer multiple</span><b>' + r.model.peer_multiple.toFixed(2) + '×</b></div></div>'
      + '<h3>Model breakdown</h3><div class="formula">' + usd(r.tvl_usd) + ' TVL × ' + r.model.peer_multiple.toFixed(2) + '× peers ('
      + r.model.peer_count + ' in category, median ' + (r.model.category_median_multiple == null ? 'n/a' : r.model.category_median_multiple.toFixed(2) + '×')
      + ')\n× ' + r.model.growth_multiplier.toFixed(2) + ' growth × ' + r.model.maturity_multiplier.toFixed(2)
      + ' maturity × ' + r.model.likelihood_factor.toFixed(2) + ' likelihood\n= ' + usd(r.implied_value_usd) + ' implied</div>'
      + '<h3>Risk flags</h3><div class="flags">' + flags + '</div>'
      + '<h3>Farm plan</h3><ol class="steps">' + steps + '</ol>'
      + '<div class="caveat">Costs are estimates from the snapshot, not quotes. Verify the app URL from the protocol’s own site, use a fresh wallet, and never pay to claim.</div>'
      + '</aside></div>';
  }
  function render() {
    var rows = visible();
    var top = D.rows[0];
    var cats = categories().map(function (c) {
      return '<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');
    app.innerHTML = '<div class="shell"><header class="top"><div class="brand"><div class="ring"></div><div>'
      + '<h1>Token <em>Radar</em></h1><p class="sub">Pre-token protocols ranked by peer-priced implied launch value — every watchlist protocol covered, plus the early radar below the floor.</p></div></div>'
      + '<div class="meta"><span>Snapshot <b>' + esc(D.as_of) + '</b></span><span>Model <b>' + esc(D.model_version) + '</b></span><span>' + esc(D.source) + '</span></div></header>'
      + '<section class="stats">'
      + '<div class="stat"><b>' + D.board_size + '</b><span>protocols ranked (' + D.watchlist_size + ' watchlist + ' + D.early_size + ' early)</span></div>'
      + '<div class="stat"><b>' + usd(top.implied_value_usd) + '</b><span>top implied value — ' + esc(top.name) + '</span></div>'
      + '<div class="stat"><b>' + D.global_median_multiple.toFixed(2) + '×</b><span>global peer mcap/TVL median (' + D.peer_count + ' peers)</span></div>'
      + '<div class="stat"><b>' + usd(D.floor_usd) + '</b><span>watchlist TVL floor — a floor, never a ceiling</span></div></section>'
      + '<div class="controls"><div class="field"><label for="q">Search</label><input id="q" type="search" placeholder="Name, category, chain…" value="' + esc(state.q) + '"></div>'
      + '<div class="field"><label for="cat">Category</label><select id="cat"><option value="all">All categories</option>' + cats + '</select></div>'
      + '<div class="field"><label for="min">Min likelihood</label><select id="min">'
      + [0, 40, 55, 65].map(function (v) { return '<option value="' + v + '"' + (state.minLike === v ? ' selected' : '') + '>' + (v ? v + '+' : 'Any') + '</option>'; }).join('')
      + '</select></div>'
      + '<div class="tabs" role="group" aria-label="View"><button data-tab="pre" aria-pressed="' + (state.tab === 'pre') + '">Pre-token board</button>'
      + '<button data-tab="live" aria-pressed="' + (state.tab === 'live') + '">Live-token peers</button></div>'
      + '<span class="count">' + (state.tab === 'pre' ? rows.length + ' of ' + D.board_size + ' shown' : D.live_size + ' peers shown') + '</span></div>'
      + (state.tab === 'pre' ? boardTable(rows) + modelCard() : liveTable())
      + '</div>' + detail(D.rows.filter(function (r) { return r.slug === state.selected; })[0]);
    app.setAttribute('aria-busy', 'false');
    bind();
  }
  function bind() {
    var q = document.getElementById('q');
    q.addEventListener('input', function () { state.q = q.value; writeHash(); var pos = q.selectionStart; render(); var n = document.getElementById('q'); n.focus(); n.setSelectionRange(pos, pos); });
    document.getElementById('cat').addEventListener('change', function (e) { state.category = e.target.value; writeHash(); render(); });
    document.getElementById('min').addEventListener('change', function (e) { state.minLike = +e.target.value; writeHash(); render(); });
    app.querySelectorAll('[data-tab]').forEach(function (b) { b.addEventListener('click', function () { state.tab = b.dataset.tab; writeHash(); render(); }); });
    app.querySelectorAll('[data-sort]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (state.sort === b.dataset.sort) state.dir *= -1;
        else { state.sort = b.dataset.sort; state.dir = state.sort === 'rank' ? 1 : -1; }
        render();
      });
    });
    app.querySelectorAll('tr[data-slug]').forEach(function (tr) {
      tr.addEventListener('click', function () { state.selected = tr.dataset.slug; writeHash(); render(); });
    });
    var close = document.getElementById('close');
    if (close) close.addEventListener('click', function () { state.selected = null; writeHash(); render(); });
    var drawer = document.getElementById('drawer');
    if (drawer) drawer.addEventListener('click', function (e) { if (e.target === drawer) { state.selected = null; writeHash(); render(); } });
  }
  render();
})();
