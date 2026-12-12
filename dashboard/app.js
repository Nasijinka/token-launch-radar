// Token Launch Radar dashboard. Static and offline: every figure comes from
// ../data.js, which main.ts writes from the same board as board.json, so the
// page and the ranked board cannot disagree.
(function () {
  var DATA = window.RADAR;
  var rows = DATA.rows;
  var state = { q: '', cat: 'all', list: 'all', mintvl: 0, sort: 'rank', selected: rows[0].slug };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function usd(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + n;
  }
  function pct(n) { return n === null ? '—' : (n >= 0 ? '+' : '') + n.toFixed(1) + '%'; }

  // Header statistics: universe -> board, with what was set aside and why.
  $('stats').innerHTML = [
    [DATA.board_size, 'pre-token ranked'],
    [DATA.watchlist_size + ' / ' + DATA.watchlist_size, 'watchlist covered'],
    [DATA.live_size, 'already tokened'],
    [DATA.excluded_size, 'wrapped / bridge / CEX out'],
    [DATA.global_multiple.toFixed(2) + 'x', 'global mcap/TVL'],
  ].map(function (s) {
    return '<div class="stat"><b>' + esc(s[0]) + '</b><span>' + esc(s[1]) + '</span></div>';
  }).join('');

  var cats = Array.from(new Set(rows.map(function (r) { return r.category; }))).sort();
  $('cat').innerHTML = '<option value="all">All categories</option>' + cats.map(function (c) {
    return '<option>' + esc(c) + '</option>';
  }).join('');

  function visible() {
    var q = state.q.toLowerCase();
    var out = rows.filter(function (r) {
      if (state.cat !== 'all' && r.category !== state.cat) return false;
      if (state.list === 'watchlist' && !r.watchlist) return false;
      if (state.list === 'early' && r.watchlist) return false;
      if (r.tvl_usd < state.mintvl) return false;
      if (q && (r.name + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var key = { rank: function (r) { return r.rank; }, tvl: function (r) { return -r.tvl_usd; },
      prob: function (r) { return -r.launch_probability; },
      change: function (r) { return -(r.change_7d === null ? -999 : r.change_7d); } }[state.sort];
    return out.sort(function (a, b) { return key(a) - key(b) || a.rank - b.rank; });
  }

  function renderBoard() {
    var list = visible();
    var maxValue = rows[0].implied_value_usd;
    $('count').textContent = list.length + ' of ' + rows.length + ' shown';
    $('empty').hidden = list.length > 0;
    $('rows').innerHTML = list.slice(0, 60).map(function (r) {
      var cls = r.change_7d === null ? 'flat' : r.change_7d >= 0 ? 'up' : 'down';
      return '<tr data-slug="' + esc(r.slug) + '"' + (r.slug === state.selected ? ' class="selected"' : '') + '>' +
        '<td class="rank">' + r.rank + '</td>' +
        '<td><span class="name">' + esc(r.name) + '</span>' +
          (r.watchlist ? '<span class="badge">watchlist</span>' : '') +
          '<div class="sub">' + esc(r.chains.slice(0, 3).join(' · ')) +
          (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</div></td>' +
        '<td>' + esc(r.category) + '</td>' +
        '<td class="num">' + usd(r.tvl_usd) + '</td>' +
        '<td class="num ' + cls + '">' + pct(r.change_7d) + '</td>' +
        '<td class="num">' + Math.round(r.launch_probability * 100) + '%</td>' +
        '<td class="num"><span class="value">' + usd(r.implied_value_usd) + '</span>' +
          '<div class="bar"><i style="width:' + Math.max(2, 100 * r.implied_value_usd / maxValue) + '%"></i></div></td>' +
        '<td aria-hidden="true">›</td></tr>';
    }).join('');
    Array.prototype.forEach.call($('rows').querySelectorAll('tr'), function (tr) {
      tr.addEventListener('click', function () { select(tr.getAttribute('data-slug')); });
    });
  }

  function renderDetail() {
    var r = rows.find(function (x) { return x.slug === state.selected; }) || rows[0];
    $('detail').innerHTML =
      '<div class="sub">Rank #' + r.rank + ' · ' + esc(r.category) + (r.watchlist ? ' · watchlist' : ' · early, below the $50M floor') + '</div>' +
      '<h2>' + esc(r.name) + '</h2>' +
      '<p class="why">' + esc(r.why) + '</p>' +
      '<div class="kv">' +
        '<span>Implied value</span><b>' + usd(r.implied_value_usd) + '</b>' +
        '<span>Value band</span><b>' + usd(r.band_low_usd) + ' – ' + usd(r.band_high_usd) + '</b>' +
        '<span>TVL</span><b>' + usd(r.tvl_usd) + '</b>' +
        '<span>7-day TVL change</span><b>' + pct(r.change_7d) + '</b>' +
        '<span>Category multiple</span><b>' + r.multiple.toFixed(2) + 'x (' + r.comparables + ' comparables)</b>' +
        '<span>Launch probability</span><b>' + Math.round(r.launch_probability * 100) + '%</b>' +
        '<span>Momentum / breadth</span><b>' + r.momentum_factor.toFixed(2) + 'x / ' + r.breadth_factor.toFixed(2) + 'x</b>' +
        '<span>Tracked since</span><b>' + esc(r.listed_at || 'not reported') +
          (r.age_days === null ? '' : ' (' + r.age_days + ' days)') + '</b>' +
        '<span>Chains</span><b>' + esc(r.chains.join(', ')) + '</b>' +
      '</div>' +
      (r.flags.length ? '<div class="flags">' + r.flags.map(function (f) {
        return '<span class="flag">' + esc(f) + '</span>'; }).join('') + '</div>' : '') +
      '<h3>How to farm it</h3><ol>' +
        r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') +
      '</ol>';
  }

  function select(slug) { state.selected = slug; renderBoard(); renderDetail(); }
  function render() { renderBoard(); renderDetail(); }

  $('q').addEventListener('input', function (e) { state.q = e.target.value; renderBoard(); });
  $('cat').addEventListener('change', function (e) { state.cat = e.target.value; renderBoard(); });
  $('list').addEventListener('change', function (e) { state.list = e.target.value; renderBoard(); });
  $('mintvl').addEventListener('change', function (e) { state.mintvl = Number(e.target.value); renderBoard(); });
  $('sort').addEventListener('change', function (e) { state.sort = e.target.value; renderBoard(); });

  $('live-note').textContent = DATA.live_size + ' protocols in the snapshot already record a token; ' +
    'they are the comparables behind the category multiples, not farm targets. Largest by market cap:';
  $('live-chips').innerHTML = DATA.live_examples.map(function (p) {
    return '<span class="chip"><b>' + esc(p.name) + '</b> <span>' + esc(p.symbol || '') +
      ' · mcap ' + usd(p.mcap_usd) + ' · TVL ' + usd(p.tvl_usd) + '</span></span>';
  }).join('');

  // Deep links used for the three screenshots: #detail=<slug>, #cat=<category>.
  var hash = new URLSearchParams(location.hash.slice(1));
  if (hash.get('cat')) { state.cat = hash.get('cat'); $('cat').value = state.cat; }
  if (hash.get('list')) { state.list = hash.get('list'); $('list').value = state.list; }
  if (hash.get('detail')) state.selected = hash.get('detail');
  render();
})();
