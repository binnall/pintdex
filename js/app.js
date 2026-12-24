/* Pintdex: a read-only view of data/ratings.json.
 *
 * Part 1 is pure logic (validation, grouping, statistics) with no DOM access.
 * It is exported for Node so the data file can be checked from the command line.
 * Part 2 renders the views in the browser.
 */
(function () {
  'use strict';

  const CATEGORIES = [
    { key: 'appearance', label: 'Appearance' },
    { key: 'taste', label: 'Taste' },
    { key: 'drinkingExperience', label: 'Drinking experience' }
  ];
  const MIN_PINTS_FOR_CONSISTENCY = 3;
  const ROLLING_WINDOW = 5;

  /* ------------------------------------------------------------------ *
   * Part 1: logic
   * ------------------------------------------------------------------ */

  const isText = (v) => typeof v === 'string' && v.trim() !== '';
  const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
  const isScore = (v) => isNumber(v) && v >= 0 && v <= 10 && Number.isInteger(v * 2);

  function isDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const d = new Date(value + 'T00:00:00Z');
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
  }

  const hasCoordinates = (r) =>
    isNumber(r.latitude) && isNumber(r.longitude) &&
    Math.abs(r.latitude) <= 90 && Math.abs(r.longitude) <= 180;

  /** Case, accents, punctuation and spacing never split a group. */
  function normalise(text) {
    return String(text)
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/['’‘`]/g, '')
      .replace(/&/g, ' and ')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  }

  /** "The Crown" and "Crown" in the same place are the same pub. */
  function pubKey(rating) {
    const name = normalise(rating.pubName).replace(/^the (?=.)/, '');
    return (name + '--' + normalise(rating.location)).replace(/ /g, '-');
  }

  const mean = (values) =>
    values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;

  function standardDeviation(values) {
    if (!values.length) return null;
    const m = mean(values);
    return Math.sqrt(mean(values.map((v) => (v - m) ** 2)));
  }

  const overall = (r) => (r.appearance + r.taste + r.drinkingExperience) / 3;

  /** One decimal place, rounding halves up despite binary fractions. */
  const formatScore = (v) =>
    v === null ? '–' : (Math.round((v + 1e-9) * 10) / 10).toFixed(1);

  /**
   * Splits raw JSON into usable ratings and a list of problems.
   * A bad record is reported and skipped; it never breaks the rest.
   */
  function validate(data) {
    if (!Array.isArray(data)) {
      return { ratings: [], problems: ['The file must contain a JSON array of ratings.'] };
    }
    const ratings = [];
    const problems = [];
    const ids = new Set();

    data.forEach((raw, index) => {
      const where = 'Record ' + (index + 1);
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        problems.push(where + ': not a rating object. Skipped.');
        return;
      }
      const label = where + (isText(raw.pubName) ? ' (' + raw.pubName.trim() + ')' : '');
      const errors = [];
      if (!isText(raw.id)) errors.push('id is missing');
      else if (ids.has(raw.id)) errors.push('id "' + raw.id + '" is already used');
      if (!isText(raw.pubName)) errors.push('pubName is missing');
      if (!isText(raw.location)) errors.push('location is missing');
      if (!isDate(raw.date)) errors.push('date must be a real date as YYYY-MM-DD');
      CATEGORIES.forEach(({ key }) => {
        if (!isScore(raw[key])) errors.push(key + ' must be 0 to 10 in steps of 0.5');
      });
      if (errors.length) {
        problems.push(label + ': ' + errors.join('; ') + '. Skipped.');
        return;
      }
      ids.add(raw.id);

      // Optional fields: a bad value is dropped, the rating is kept.
      const given = (key) => raw[key] !== undefined && raw[key] !== null;
      const located = hasCoordinates(raw);
      const priced = isNumber(raw.price) && raw.price >= 0;
      if ((given('latitude') || given('longitude')) && !located) {
        problems.push(label + ': coordinates are not valid. Ignored.');
      }
      if (given('price') && !priced) problems.push(label + ': price is not valid. Ignored.');
      ['notes', 'photo'].forEach((key) => {
        if (given(key) && typeof raw[key] !== 'string') {
          problems.push(label + ': ' + key + ' must be text. Ignored.');
        }
      });

      ratings.push({
        id: raw.id,
        pubName: raw.pubName.trim(),
        location: raw.location.trim(),
        latitude: located ? raw.latitude : null,
        longitude: located ? raw.longitude : null,
        date: raw.date,
        appearance: raw.appearance,
        taste: raw.taste,
        drinkingExperience: raw.drinkingExperience,
        price: priced ? raw.price : null,
        notes: isText(raw.notes) ? raw.notes.trim() : null,
        photo: isText(raw.photo) ? raw.photo.trim() : null,
        order: index,
        overall: overall(raw),
        pubKey: pubKey(raw)
      });
    });
    return { ratings, problems };
  }

  const byNewest = (a, b) => b.date.localeCompare(a.date) || b.order - a.order;
  const byText = (a, b) => a.localeCompare(b, 'en-GB', { sensitivity: 'base' });

  /** Differences smaller than floating-point noise count as ties. */
  const compare = (a, b) => (Math.abs(a - b) < 1e-9 ? 0 : a - b);
  const byHighest = (a, b) => compare(b.overall, a.overall) || byNewest(a, b);

  function summarise(ratings) {
    const priced = ratings.filter((r) => r.price !== null);
    const averages = {};
    CATEGORIES.forEach(({ key }) => { averages[key] = mean(ratings.map((r) => r[key])); });
    return {
      count: ratings.length,
      average: mean(ratings.map((r) => r.overall)),
      averages,
      averagePrice: mean(priced.map((r) => r.price)),
      pricedCount: priced.length,
      best: ratings.slice().sort(byHighest)[0] || null
    };
  }

  function groupPubs(ratings) {
    const groups = new Map();
    ratings.forEach((r) => {
      if (!groups.has(r.pubKey)) groups.set(r.pubKey, []);
      groups.get(r.pubKey).push(r);
    });

    return Array.from(groups, ([key, list]) => {
      const newest = list.slice().sort(byNewest);
      const first = list[0]; // The earliest record sets the displayed name.
      const scores = list.map((r) => r.overall);
      const priced = list.filter((r) => r.price !== null && r.price > 0);
      const located = newest.find((r) => r.latitude !== null);
      return Object.assign(summarise(list), {
        key,
        name: first.pubName,
        location: first.location,
        ratings: newest,
        visits: new Set(list.map((r) => r.date)).size,
        highest: Math.max(...scores),
        lowest: Math.min(...scores),
        // Points per pound, using only the pints that have a price.
        value: priced.length
          ? mean(priced.map((r) => r.overall)) / mean(priced.map((r) => r.price))
          : null,
        deviation: list.length >= MIN_PINTS_FOR_CONSISTENCY ? standardDeviation(scores) : null,
        coordinates: located ? [located.latitude, located.longitude] : null
      });
    });
  }

  const byRating = (a, b) =>
    compare(b.average, a.average) || b.count - a.count || byText(a.name, b.name);

  /** Pubs without the figure being sorted on always go last. */
  const withMissingLast = (key, direction) => (a, b) => {
    if (a[key] === null || b[key] === null) {
      return (a[key] === null) - (b[key] === null) || byRating(a, b);
    }
    return direction * compare(a[key], b[key]) || byRating(a, b);
  };

  const PUB_SORTS = {
    rating: { label: 'Highest rated', compare: byRating },
    visits: {
      label: 'Most visited',
      compare: (a, b) => b.visits - a.visits || b.count - a.count || byRating(a, b)
    },
    value: { label: 'Best value', needs: 'value', compare: withMissingLast('value', -1) },
    consistency: {
      label: 'Most consistent', needs: 'deviation', compare: withMissingLast('deviation', 1)
    }
  };

  const PINT_SORTS = {
    newest: { label: 'Newest first', compare: byNewest },
    oldest: { label: 'Oldest first', compare: (a, b) => byNewest(b, a) },
    highest: { label: 'Highest rated', compare: byHighest },
    lowest: {
      label: 'Lowest rated',
      compare: (a, b) => compare(a.overall, b.overall) || byNewest(a, b)
    },
    cheapest: {
      label: 'Cheapest',
      compare: (a, b) =>
        (a.price === null) - (b.price === null) || (a.price - b.price) || byNewest(a, b)
    }
  };

  function listLocations(items) {
    const found = new Map();
    items.forEach(({ location }) => {
      const key = normalise(location);
      if (!found.has(key)) found.set(key, location);
    });
    return Array.from(found, ([key, label]) => ({ key, label }))
      .sort((a, b) => byText(a.label, b.label));
  }

  function rankPubs(pubs, { sort = 'rating', location = '' } = {}) {
    const rule = PUB_SORTS[sort];
    return pubs
      .filter((p) => !location || normalise(p.location) === location)
      .sort(rule.compare)
      .map((pub, i) => ({ pub, rank: rule.needs && pub[rule.needs] === null ? null : i + 1 }));
  }

  function filterPints(ratings, { search = '', location = '', minimum = 0, sort = 'newest' } = {}) {
    const words = normalise(search).split(' ').filter(Boolean);
    return ratings
      .filter((r) => {
        if (location && normalise(r.location) !== location) return false;
        // Compare the score as displayed, so a pint shown as 9.0 passes "9 and up".
        if (Number(formatScore(r.overall)) < minimum) return false;
        const text = normalise([r.pubName, r.location, r.notes || ''].join(' '));
        return words.every((w) => text.includes(w));
      })
      .sort(PINT_SORTS[sort].compare);
  }

  /** Average of the latest few pints, as it stood at the end of each day. */
  function rollingAverage(ratings) {
    const oldest = ratings.slice().sort(PINT_SORTS.oldest.compare);
    const days = new Map();
    oldest.forEach((r, i) => {
      const recent = oldest.slice(Math.max(0, i + 1 - ROLLING_WINDOW), i + 1);
      days.set(r.date, mean(recent.map((x) => x.overall)));
    });
    return Array.from(days, ([date, value]) => ({ date, value }));
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      validate, normalise, pubKey, overall, formatScore, summarise, groupPubs,
      rankPubs, filterPints, listLocations, rollingAverage, standardDeviation
    };
  }
  if (typeof document === 'undefined') return;

  /* ------------------------------------------------------------------ *
   * Part 2: views
   * ------------------------------------------------------------------ */

  const DATA_URL = 'data/ratings.json';
  const REFRESH_AFTER_MS = 60 * 1000;

  const main = document.getElementById('main');
  const state = {
    status: 'loading', // loading | ready | error
    error: '',
    source: null,
    ratings: [],
    pubs: [],
    problems: [],
    fetchedAt: 0,
    leaderboard: { sort: 'rating', location: '' },
    history: { search: '', location: '', minimum: 0, sort: 'newest' }
  };
  let cleanUp = []; // Undo functions for whatever the current view set up.

  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
  const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
  const money = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
  const formatPrice = (v) => (v === null ? '–' : money.format(v));
  const toTime = (date) => Date.parse(date + 'T00:00:00Z');
  const formatDate = (date, options) =>
    new Intl.DateTimeFormat('en-GB', Object.assign({ timeZone: 'UTC' },
      options || { day: 'numeric', month: 'short', year: 'numeric' })).format(toTime(date));
  const pubLink = (key) => '#/pub/' + encodeURIComponent(key);

  /** Photos may be files in this repository or https links, nothing else. */
  function safePhoto(src) {
    if (/^https:\/\//i.test(src)) return src;
    return /^[a-z][a-z0-9+.-]*:|^[\\/]{2}/i.test(src) ? null : src;
  }

  /* ---- Shared pieces ---- */

  let glassCount = 0;
  /** A pint glass filled to the given score out of 10. */
  function glass(score, className) {
    const id = 'glass-' + (++glassCount);
    const outline = 'M14 6h92c3 46 1 74-7 105-7 27-9 55-9 83H30c0-28-2-56-9-83C13 80 11 52 14 6z';
    const level = 194 - (score / 10) * 182;
    const pour = score > 0
      ? `<linearGradient id="${id}-stout">
           <stop offset="0.08" class="stout-edge"/><stop offset="0.35" class="stout"/>
           <stop offset="0.65" class="stout"/><stop offset="0.92" class="stout-edge"/>
         </linearGradient>
         <linearGradient id="${id}-surge" x2="0" y2="1">
           <stop offset="0" class="surge"/><stop offset="1" class="surge" stop-opacity="0"/>
         </linearGradient>
         <g clip-path="url(#${id})"><g class="pour">
           <rect y="${level + 10}" width="120" height="200" fill="url(#${id}-stout)"/>
           <rect y="${level + 22}" width="120" height="64" fill="url(#${id}-surge)" class="settle"/>
           <path d="M0 ${level + 4}Q60 ${level - 5} 120 ${level + 4}V${level + 25}H0z" class="head"/>
         </g></g>`
      : '';
    return `<svg class="glass ${className || ''}" viewBox="9 3 102 194" aria-hidden="true">
      <clipPath id="${id}"><path d="${outline}"/></clipPath>
      ${pour}<path d="${outline}" class="outline"/></svg>`;
  }

  const bars = (scores, className) => `<dl class="bars ${className || ''}">${CATEGORIES.map(({ key, label }) => `
    <div><dt>${label}</dt><dd>${formatScore(scores[key])}</dd>
      <span class="bar" aria-hidden="true"><i style="width:${scores[key] * 10}%"></i></span>
    </div>`).join('')}</dl>`;

  const bigScore = (value, className) =>
    `<p class="score ${className || ''}">${formatScore(value)}<span class="sr"> out of 10</span></p>`;

  const pintCount = (n) => `<span class="count">${plural(n, 'pint')}</span>`;

  /** The filled glass, its score and the category averages behind it. */
  const hero = (summary, label, className) => `<section class="hero">
    ${glass(summary.average, className)}
    <div class="hero-score">${bigScore(summary.average, 'giant')}<p>${label}</p></div>
    <div class="hero-categories"><h2>Category averages</h2>${bars(summary.averages)}</div>
  </section>`;

  /** A row of figures: [label, value, optional note]. */
  const totals = (items) => `<dl class="totals">${items.map(([label, value, note]) => `
    <div><dt>${label}</dt><dd>${value}</dd>${note ? `<dd class="note">${note}</dd>` : ''}</div>`).join('')}</dl>`;

  function pintCard(r, { linked = true } = {}) {
    const photo = r.photo && safePhoto(r.photo);
    const title = linked ? `<a href="${esc(pubLink(r.pubKey))}">${esc(r.pubName)}</a>` : formatDate(r.date);
    const detail = linked ? `${esc(r.location)}<br>${formatDate(r.date)}` : '';
    const price = r.price === null ? '' : `<span class="price">${formatPrice(r.price)}</span>`;
    return `<li class="card pint">
      ${photo ? `<img class="photo" src="${esc(photo)}" alt="The pint at ${esc(r.pubName)}" loading="lazy">` : ''}
      <div class="pint-top">
        <div><h3>${title}</h3><p class="muted">${detail}${detail && price ? ' · ' : ''}${price}</p></div>
        ${bigScore(r.overall)}
      </div>
      ${r.notes ? `<p class="notes">${esc(r.notes)}</p>` : ''}
      ${bars(r, 'compact')}
    </li>`;
  }

  const emptyState = (title, text, action) => `<div class="empty">
    ${glass(0)}<h2>${title}</h2><p>${text}</p>${action || ''}</div>`;

  const noPints = (title, text) => emptyState(title, text,
    '<p class="example">“Add a pint at [pub], [town], today. Appearance 9, taste 8.5, drinking experience 9.”</p>');

  const options = (list, selected) => list.map(([value, label]) =>
    `<option value="${esc(value)}"${String(value) === String(selected) ? ' selected' : ''}>${esc(label)}</option>`
  ).join('');

  const select = (name, label, list, selected) =>
    `<label class="field"><span class="sr">${label}</span><select name="${name}">${options(list, selected)}</select></label>`;

  const locationOptions = (items) =>
    [['', 'All locations']].concat(listLocations(items).map((l) => [l.key, l.label]));

  const sortOptions = (sorts) => Object.entries(sorts).map(([k, s]) => [k, s.label]);

  /** Keeps the filters in place and redraws only the results as they change. */
  function bindFilters(filters, draw) {
    main.querySelector('.filters').addEventListener('input', (event) => {
      const { name, value } = event.target;
      filters[name] = name === 'minimum' ? Number(value) : value;
      draw();
    });
    draw();
  }

  /* ---- Trend chart ---- */

  const trendSection = (ratings) => `<section class="card trend">
    <div class="section-head"><h2>Rating trend</h2>
      ${ratings.length > 1 ? `<ul class="legend"><li class="key-dot">Each pint</li><li class="key-line">Average of last ${ROLLING_WINDOW}</li></ul>` : ''}
    </div>
    ${ratings.length > 1 ? '<div class="chart"></div>' : '<p class="muted">The trend starts with the second pint.</p>'}
  </section>`;

  function mountTrend(ratings) {
    const box = main.querySelector('.chart');
    if (!box) return;
    const pints = ratings.slice().sort(PINT_SORTS.oldest.compare);
    const line = rollingAverage(ratings);
    const height = 240;
    const pad = { top: 14, right: 14, bottom: 30, left: 30 };
    const start = toTime(pints[0].date);
    const span = toTime(pints[pints.length - 1].date) - start;
    const low = Math.max(0, Math.min(9, Math.floor(Math.min(...pints.map((p) => p.overall)) - 0.25)));
    const step = 10 - low > 5 ? 2 : 1;
    let points = [];
    let active = -1;

    function draw() {
      const width = box.clientWidth;
      if (!width) return;
      const x = (date) => pad.left + (span ? (toTime(date) - start) / span : 0.5) * (width - pad.left - pad.right);
      const y = (v) => pad.top + ((10 - v) / (10 - low)) * (height - pad.top - pad.bottom);

      let grid = '';
      for (let v = 10; v >= low; v -= step) {
        grid += `<line x1="${pad.left}" x2="${width - pad.right}" y1="${y(v)}" y2="${y(v)}"/>
          <text x="${pad.left - 10}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
      }
      const wanted = width < 500 ? 3 : 5;
      const days = span / 864e5;
      const style = days > 300 ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' };
      const ticks = Math.min(wanted, days + 1);
      for (let i = 0; i < ticks; i++) {
        const day = ticks > 1 ? Math.round((days * i) / (ticks - 1)) : 0;
        const date = new Date(start + day * 864e5).toISOString().slice(0, 10);
        const anchor = ticks === 1 ? 'middle' : i === 0 ? 'start' : i === ticks - 1 ? 'end' : 'middle';
        grid += `<text x="${x(date)}" y="${height - 6}" text-anchor="${anchor}">${formatDate(date, style)}</text>`;
      }

      points = pints.map((p) => ({ p, x: x(p.date), y: y(p.overall) }));
      const path = line.map((d, i) => (i ? 'L' : 'M') + x(d.date).toFixed(1) + ' ' + y(d.value).toFixed(1)).join('');
      box.innerHTML = `<svg width="${width}" height="${height}" tabindex="0" role="img"
          aria-label="Ratings from ${formatDate(pints[0].date)} to ${formatDate(pints[pints.length - 1].date)}. ${plural(pints.length, 'pint')}, latest rolling average ${formatScore(line[line.length - 1].value)} out of 10. Use the arrow keys to step through pints.">
          <g class="grid">${grid}</g>
          <g class="dots">${points.map((q) => `<circle cx="${q.x}" cy="${q.y}" r="4"/>`).join('')}</g>
          <path class="line" d="${path}"/>
          <circle class="marker" r="7" visibility="hidden"/>
        </svg><div class="tip" role="status" hidden></div>`;
      active = -1;
    }

    function show(index) {
      active = index;
      const tip = box.querySelector('.tip');
      const marker = box.querySelector('.marker');
      const q = points[index];
      if (!tip) return;
      tip.hidden = !q;
      marker.setAttribute('visibility', q ? 'visible' : 'hidden');
      if (!q) return;
      marker.setAttribute('cx', q.x);
      marker.setAttribute('cy', q.y);
      tip.innerHTML = `<strong>${formatScore(q.p.overall)}</strong> ${esc(q.p.pubName)}<br><span>${formatDate(q.p.date)}</span>`;
      const left = Math.max(0, Math.min(q.x - tip.offsetWidth / 2, box.clientWidth - tip.offsetWidth));
      const above = q.y - tip.offsetHeight - 14;
      tip.style.left = left + 'px';
      tip.style.top = (above >= 0 ? above : q.y + 14) + 'px';
    }

    box.addEventListener('pointermove', (event) => {
      const rect = box.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      let nearest = -1;
      let best = Infinity;
      points.forEach((q, i) => {
        // Horizontal distance dominates, so any height on the chart finds a pint.
        const distance = (q.x - px) ** 2 + ((q.y - py) ** 2) / 4;
        if (distance < best) { best = distance; nearest = i; }
      });
      if (nearest !== active) show(nearest);
    });
    box.addEventListener('pointerleave', () => show(-1));
    box.addEventListener('focusout', () => show(-1));
    box.addEventListener('keydown', (event) => {
      const move = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!move) return;
      event.preventDefault();
      const from = active < 0 ? (move > 0 ? -1 : points.length) : active;
      show(Math.max(0, Math.min(points.length - 1, from + move)));
    });

    const observer = new ResizeObserver(draw);
    observer.observe(box);
    cleanUp.push(() => observer.disconnect());
  }

  /* ---- Dashboard ---- */

  function dashboardView() {
    if (!state.ratings.length) {
      main.innerHTML = `<h1 class="tagline">Every pint. Every pub. Every score.</h1>${noPints('Your first pint goes here',
        'Pintdex is ready and waiting. Tell Claude about a pint and it will show up here. For example:')}`;
      return;
    }
    const all = summarise(state.ratings);
    const topThree = rankPubs(state.pubs).slice(0, 3);
    const recent = state.ratings.slice().sort(byNewest).slice(0, 3);
    const best = all.best;
    const priceNote = all.pricedCount === all.count ? ''
      : all.pricedCount ? `from ${plural(all.pricedCount, 'priced pint')}` : 'no prices yet';

    main.innerHTML = `
      <h1 class="tagline">Every pint. Every pub. Every score.</h1>
      ${hero(all, 'Overall average', 'settling')}
      ${totals([
        [all.count === 1 ? 'Pint rated' : 'Pints rated', all.count],
        [state.pubs.length === 1 ? 'Pub visited' : 'Pubs visited', state.pubs.length],
        ['Average price', formatPrice(all.averagePrice), priceNote]
      ])}

      <div class="pair">
        <a class="card best" href="${esc(pubLink(best.pubKey))}">
          <h2>Highest-rated pint</h2>
          <div class="best-pint">
            ${glass(best.overall)}
            <div>${bigScore(best.overall)}
              <p class="name">${esc(best.pubName)}</p>
              <p class="muted">${esc(best.location)}<br>${formatDate(best.date)}</p></div>
          </div>
          ${best.notes ? `<p class="notes">${esc(best.notes)}</p>` : ''}
        </a>
        <section class="card">
          <div class="section-head"><h2>Top three pubs</h2><a href="#/leaderboard">Leaderboard</a></div>
          <ol class="podium">${topThree.map(({ pub, rank }) => `
            <li><a href="${esc(pubLink(pub.key))}">
              <span class="rank">${rank}</span>
              <span><span class="name">${esc(pub.name)}</span><span class="muted">${esc(pub.location)} · ${pintCount(pub.count)}</span>${rank === 1 ? '<span class="top">Highest-rated pub</span>' : ''}</span>
              ${bigScore(pub.average)}</a></li>`).join('')}</ol>
        </section>
      </div>

      ${trendSection(state.ratings)}

      <section>
        <div class="section-head"><h2>Recent ratings</h2><a href="#/history">All pints</a></div>
        <ul class="pints">${recent.map((r) => pintCard(r)).join('')}</ul>
      </section>`;
    mountTrend(state.ratings);
  }

  /* ---- Leaderboard ---- */

  const SORT_NOTES = {
    rating: '',
    visits: 'Pints on the same day count as one visit.',
    value: 'Rating points per pound, from pints with a recorded price.',
    consistency: `Smallest spread between scores. Needs at least ${MIN_PINTS_FOR_CONSISTENCY} pints.`
  };

  function sortFigure(pub, sort) {
    if (sort === 'visits') return plural(pub.visits, 'visit');
    if (sort === 'value') {
      return pub.value === null ? 'No price recorded' : pub.value.toFixed(2) + ' points per £';
    }
    if (sort === 'consistency') {
      return pub.deviation === null ? 'Not enough pints' : 'Varies by ±' + pub.deviation.toFixed(2);
    }
    return '';
  }

  function leaderboardView() {
    const filters = state.leaderboard;
    if (!state.pubs.length) {
      main.innerHTML = `<h1>Leaderboard</h1>${noPints('No pubs to rank yet', 'Pubs are ranked as soon as a pint is rated. Tell Claude, for example:')}`;
      return;
    }
    main.innerHTML = `<h1>Leaderboard</h1>
      <div class="filters">
        ${select('sort', 'Sort by', sortOptions(PUB_SORTS), filters.sort)}
        ${select('location', 'Location', locationOptions(state.pubs), filters.location)}
      </div>
      <p class="result-note" role="status"></p>
      <ol class="board card"></ol>`;

    bindFilters(filters, () => {
      const ranked = rankPubs(state.pubs, filters);
      main.querySelector('.result-note').textContent =
        [plural(ranked.length, 'pub') + '.', SORT_NOTES[filters.sort]].join(' ').trim();
      main.querySelector('.board').innerHTML = ranked.map(({ pub, rank }) => {
        const figure = sortFigure(pub, filters.sort);
        return `<li><a class="row${rank === null ? ' unranked' : ''}" href="${esc(pubLink(pub.key))}">
          <span class="rank">${rank === null ? '<span aria-hidden="true">–</span><span class="sr">Unranked</span>' : rank}</span>
          <div class="who"><h2 class="name">${esc(pub.name)}</h2>
            <p class="muted">${esc(pub.location)} · ${pintCount(pub.count)}</p>
            ${figure ? `<p class="figure">${figure}</p>` : ''}</div>
          ${bars(pub.averages, 'compact')}
          ${bigScore(pub.average)}</a></li>`;
      }).join('');
    });
  }

  /* ---- History ---- */

  function historyView() {
    const filters = state.history;
    if (!state.ratings.length) {
      main.innerHTML = `<h1>Pint history</h1>${noPints('No pints yet', 'Every pint you rate is kept here. Tell Claude, for example:')}`;
      return;
    }
    main.innerHTML = `<h1>Pint history</h1>
      <div class="filters">
        <label class="field search"><span class="sr">Search</span>
          <input type="search" name="search" placeholder="Search pubs, places or notes" value="${esc(filters.search)}" autocomplete="off"></label>
        ${select('location', 'Location', locationOptions(state.ratings), filters.location)}
        ${select('minimum', 'Rating', [[0, 'Any rating'], [9, '9 and up'], [8, '8 and up'], [7, '7 and up'], [5, '5 and up']], filters.minimum)}
        ${select('sort', 'Sort by', sortOptions(PINT_SORTS), filters.sort)}
        <div class="found"><p class="result-note" role="status"></p>
          <button type="button" class="text-button" data-action="clear" hidden>Clear filters</button></div>
      </div>
      <div class="results"></div>`;

    bindFilters(filters, () => {
      const found = filterPints(state.ratings, filters);
      main.querySelector('.result-note').textContent = found.length === state.ratings.length
        ? plural(found.length, 'pint')
        : `${found.length} of ${plural(state.ratings.length, 'pint')}`;
      // With no matches the empty state has its own button.
      main.querySelector('.found button').hidden =
        !found.length || !(filters.search || filters.location || filters.minimum);
      main.querySelector('.results').innerHTML = found.length
        ? `<ul class="pints">${found.map((r) => pintCard(r)).join('')}</ul>`
        : emptyState('No pints match', 'Try a different search or a wider filter.',
          '<button type="button" class="button" data-action="clear">Clear filters</button>');
    });
  }

  /* ---- Pub profile ---- */

  function pubView(key) {
    const pub = state.pubs.find((p) => p.key === key);
    if (!pub) {
      main.innerHTML = `<h1 class="sr">Pub not found</h1>${emptyState('That pub isn’t in the journal',
        'It may have been renamed or removed.', '<a class="button" href="#/leaderboard">See all pubs</a>')}`;
      return;
    }
    document.title = pub.name + ' · Pintdex';
    main.innerHTML = `
      <a class="back" href="#/leaderboard"><svg viewBox="0 0 18 18" aria-hidden="true"><path d="M15 9H3M8 4L3 9l5 5"/></svg>All pubs</a>
      <header class="profile"><h1>${esc(pub.name)}</h1><p class="muted">${esc(pub.location)}</p></header>
      ${hero(pub, pub.count === 1 ? 'From one pint' : `Average of ${plural(pub.count, 'pint')}`)}
      ${totals([
        [pub.visits === 1 ? 'Visit' : 'Visits', pub.visits],
        ['Highest', formatScore(pub.highest)],
        ['Lowest', formatScore(pub.lowest)],
        ['Average price', formatPrice(pub.averagePrice)]
      ])}
      ${trendSection(pub.ratings)}
      <section><div class="section-head"><h2>Rating history</h2></div>
        <ul class="pints">${pub.ratings.map((r) => pintCard(r, { linked: false })).join('')}</ul></section>`;
    mountTrend(pub.ratings);
  }

  /* ---- Map ---- */

  function mapView() {
    const placed = state.pubs.filter((p) => p.coordinates);
    const unplaced = state.pubs.filter((p) => !p.coordinates).sort(byRating);
    if (!state.pubs.length) {
      main.innerHTML = `<h1>Map</h1>${noPints('Nowhere to pin yet', 'Pubs with coordinates appear on the map. Tell Claude, for example:')}`;
      return;
    }
    const pubRows = (pubs) => `<ul>${pubs.map((p) => `<li><a href="${esc(pubLink(p.key))}">
      <span><span class="name">${esc(p.name)}</span><span class="muted">${esc(p.location)}</span></span>
      ${bigScore(p.average)}</a></li>`).join('')}</ul>`;
    const listed = placed.length ? `<section class="places">
        <h2>On the map</h2>${pubRows(placed.slice().sort(byRating))}</section>` : '';
    const missing = unplaced.length ? `<section class="places">
        <h2>Not on the map</h2>
        <p class="muted">${unplaced.length === 1 ? 'This pub has' : 'These pubs have'} no coordinates yet. Ask Claude to look them up.</p>
        ${pubRows(unplaced)}
      </section>` : '';
    main.innerHTML = `<h1>Map</h1>${placed.length
      ? '<div class="map" role="region" aria-label="Map of visited pubs"></div>'
      : emptyState('No pins yet', 'None of your pubs have coordinates yet. Ask Claude to look them up.')}${listed}${missing}`;
    if (!placed.length) return;

    const box = main.querySelector('.map');
    if (typeof L === 'undefined') {
      box.outerHTML = '<p class="notice">The map couldn’t load. Check your connection and refresh.</p>';
      return;
    }
    const map = L.map(box, { scrollWheelZoom: false, zoomControl: false });
    L.control.zoom({ position: 'bottomleft' }).addTo(map);
    cleanUp.push(() => map.remove());
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);
    // Wheel zoom waits for a click so the map never traps page scrolling.
    map.on('focus click', () => map.scrollWheelZoom.enable());
    map.on('blur', () => map.scrollWheelZoom.disable());

    // Markers have no element until the map has a view. The padding leaves room for their labels.
    const fit = (pubs, maxZoom) => map.fitBounds(L.latLngBounds(pubs.map((p) => p.coordinates)),
      { padding: [Math.min(110, box.clientWidth * 0.3), 64], maxZoom });
    fit(placed, 15);

    const layer = L.layerGroup().addTo(map);

    function addPin(coordinates, html, label, zIndexOffset, open) {
      const marker = L.marker(coordinates, {
        riseOnHover: true,
        zIndexOffset,
        icon: L.divIcon({ className: 'pin', iconSize: null, html })
      }).addTo(layer).on('click', open);
      const element = marker.getElement();
      element.setAttribute('role', 'link');
      element.setAttribute('aria-label', label);
      element.addEventListener('keydown', (event) => { if (event.key === 'Enter') open(); });
      return element.firstElementChild;
    }

    /** Pubs too close to tell apart share a pin, and a label that would cover another is shortened. */
    function drawPins() {
      layer.clearLayers();
      const groups = [];
      placed.slice().sort(byRating).forEach((pub) => {
        const at = map.latLngToLayerPoint(pub.coordinates);
        const near = groups.find((g) => Math.abs(g.at.x - at.x) < 52 && Math.abs(g.at.y - at.y) < 44);
        if (near) near.pubs.push(pub);
        else groups.push({ at, pubs: [pub] });
      });

      const pins = groups.map(({ at, pubs }) => {
        const [pub] = pubs;
        if (pubs.length > 1) {
          const element = addPin(pub.coordinates, `<div class="cluster">${pubs.length} pubs</div>`,
            `${pubs.length} pubs close together: ${pubs.map((p) => p.name).join(', ')}. Zoom in.`, 2000,
            () => {
              if (map.getZoom() < map.getMaxZoom()) fit(pubs, map.getMaxZoom());
              else main.querySelector('.places').scrollIntoView();
            });
          return { at, element };
        }
        const element = addPin(pub.coordinates,
          `<div><b>${formatScore(pub.average)}</b><span>${esc(pub.name)}</span></div>`,
          `${pub.name}, average ${formatScore(pub.average)} out of 10. Open profile.`,
          Math.round(pub.average * 100), () => { location.hash = pubLink(pub.key); });
        return { at, element };
      });

      const overlaps = (a, b) => Math.abs(a.at.x - b.at.x) < (a.element.offsetWidth + b.element.offsetWidth) / 2 + 4 &&
        Math.abs(a.at.y - b.at.y) < 44;
      // Lowest rated first, so the better pub keeps its name.
      pins.slice().reverse().forEach((pin) => {
        if (pins.some((other) => other !== pin && overlaps(pin, other))) pin.element.classList.add('short');
      });
    }
    map.on('zoomend', drawPins);
    drawPins();
  }

  /* ---- Routing ---- */

  const VIEWS = {
    dashboard: { title: 'Pintdex', render: dashboardView },
    leaderboard: { title: 'Leaderboard · Pintdex', render: leaderboardView },
    history: { title: 'Pint history · Pintdex', render: historyView },
    map: { title: 'Map · Pintdex', render: mapView },
    pub: { title: 'Pub · Pintdex', render: pubView, nav: 'leaderboard' }
  };
  const scrollPositions = {};
  let current = { name: null, hash: '' };

  function parseRoute() {
    const [name, ...rest] = location.hash.replace(/^#\/?/, '').split('/');
    if (!Object.prototype.hasOwnProperty.call(VIEWS, name)) return { name: 'dashboard' };
    let param = rest.join('/');
    try { param = decodeURIComponent(param); } catch (e) { /* Leave a malformed link as it is. */ }
    return { name, param };
  }

  function problemNotice() {
    const n = state.problems.length;
    if (!n) return '';
    return `<details class="notice"><summary>${plural(n, 'problem')} found in the ratings file</summary>
      <ul>${state.problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></details>`;
  }

  function render() {
    cleanUp.forEach((fn) => fn());
    cleanUp = [];
    const route = parseRoute();
    const view = VIEWS[route.name];
    document.title = view.title;
    document.querySelectorAll('[data-nav]').forEach((a) => {
      if (a.dataset.nav === (view.nav || route.name)) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    if (state.status === 'loading') return;
    if (state.status === 'error') {
      main.innerHTML = `<h1 class="sr">Ratings unavailable</h1>${emptyState('The ratings didn’t load', esc(state.error),
        '<button type="button" class="button" data-action="retry">Try again</button>')}`;
      return;
    }
    // Forget a location filter whose last rating has been removed or renamed.
    [state.leaderboard, state.history].forEach((f) => {
      if (f.location && !listLocations(state.ratings).some((l) => l.key === f.location)) f.location = '';
    });
    view.render(route.param);
    main.insertAdjacentHTML('afterbegin', problemNotice());
  }

  function navigate() {
    if (location.hash === '#main') { // Skip link, not a route.
      history.replaceState(null, '', current.hash || '#/');
      main.focus();
      return;
    }
    scrollPositions[current.hash] = window.scrollY;
    const leavingProfile = current.name === 'pub';
    current = { name: parseRoute().name, hash: location.hash };
    render();
    main.classList.remove('enter');
    void main.offsetWidth; // Restart the entrance animation.
    main.classList.add('enter');
    main.focus({ preventScroll: true });
    // Coming back from a profile returns to the same place in the list.
    const back = leavingProfile && current.name !== 'pub';
    window.scrollTo(0, (back && scrollPositions[current.hash]) || 0);
  }

  /* ---- Data ---- */

  async function load() {
    state.fetchedAt = Date.now();
    try {
      let response;
      try {
        // The unique query gets past the GitHub Pages CDN as well as the browser cache.
        response = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: 'no-store' });
      } catch (e) {
        throw new Error('Check your connection and try again.');
      }
      if (!response.ok) throw new Error(`data/ratings.json could not be read (error ${response.status}).`);
      const text = await response.text();
      if (state.status === 'ready' && text === state.source) return;
      let data;
      try {
        data = JSON.parse(text);
      } catch (e) {
        throw new Error('data/ratings.json is not valid JSON. Ask Claude to check and repair the file.');
      }
      if (!Array.isArray(data)) {
        throw new Error('data/ratings.json should contain a list of ratings. Ask Claude to check the file.');
      }
      const { ratings, problems } = validate(data);
      Object.assign(state, { status: 'ready', source: text, ratings, problems, pubs: groupPubs(ratings) });
    } catch (error) {
      if (state.status === 'ready') return; // Keep showing what already loaded.
      state.status = 'error';
      state.error = error.message;
    }
    render();
  }

  main.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    if (button.dataset.action === 'retry') load();
    if (button.dataset.action === 'clear') {
      Object.assign(state.history, { search: '', location: '', minimum: 0, sort: state.history.sort });
      render();
      main.focus({ preventScroll: true }); // Focusing the search box would open a phone's keyboard.
    }
  });
  // A photo that fails to load is removed rather than left broken.
  main.addEventListener('error', (event) => {
    if (event.target.classList && event.target.classList.contains('photo')) event.target.remove();
  }, true);
  window.addEventListener('hashchange', navigate);
  // An installed app can stay open for days, so check again when it comes back.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - state.fetchedAt > REFRESH_AFTER_MS) load();
  });

  history.scrollRestoration = 'manual';
  current = { name: parseRoute().name, hash: location.hash };
  render();
  load();
})();
