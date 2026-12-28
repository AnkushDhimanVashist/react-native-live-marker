/* The bus is driven by the library itself: vehicle-track.js is src/VehicleTrack.ts, built by `npm run docs`. */
(() => {
  const $ = (id) => document.getElementById(id);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // --- Map. Two map units are one metre.
  const curve = Array.from({ length: 9 }, (_, i) => {
    const t = i / 8;
    return [420 * (1 - t) ** 2 + 180 * (2 * t * (1 - t) + t * t), 700 * ((1 - t) ** 2 + 2 * t * (1 - t)) + 520 * t * t];
  });
  const ROUTE = [[180, 200], [560, 200], [720, 360], [720, 700], ...curve, [180, 200]];
  const line = (points) => 'M' + points.map((p) => p.join(' ')).join('L');
  const minor = ['M-900 280H1800', 'M-900 440H1800', 'M-900 610H1800', 'M300-900V1800', 'M640-900V1800', 'M820-900V1800', 'M60-900V1800'];
  const major = ['M-900 200H1800', 'M-900 360H1800', 'M-900 520H1800', 'M420 700H1800', 'M180-900V520', 'M420-900V1800', 'M560-900V1800', 'M720-900V1800', 'M-540-900 1800 1440', line(curve)];
  const paths = (list, name) => list.map((d) => `<path class="${name}" d="${d}"/>`).join('');
  $('roads').innerHTML =
    paths(minor, 'minor casing') + paths(minor, 'minor road') + paths(major, 'casing') + paths(major, 'road') +
    '<text class="street" x="735" y="205">Station Road</text><text class="street" x="440" y="525">Market Street</text><text class="street" x="205" y="365">School Lane</text>';
  $('route').setAttribute('d', `${line(ROUTE)}Z`);

  const DEGREE = 111195;
  const LAT = 41.88;
  const LNG_DEGREE = DEGREE * Math.cos((LAT * Math.PI) / 180);
  const toCoord = ([x, y]) => ({ latitude: LAT - y / 2 / DEGREE, longitude: -87.63 + x / 2 / LNG_DEGREE });
  const toMap = (c) => [(c.longitude + 87.63) * LNG_DEGREE * 2, (LAT - c.latitude) * DEGREE * 2];

  const legs = ROUTE.slice(1).map((b, i) => ({ a: ROUTE[i], b, length: Math.hypot(b[0] - ROUTE[i][0], b[1] - ROUTE[i][1]) }));
  const lap = legs.reduce((sum, leg) => sum + leg.length, 0);
  function onRoute(distance) {
    let left = ((distance % lap) + lap) % lap;
    const leg = legs.find((l) => (left <= l.length ? true : ((left -= l.length), false))) ?? legs[0];
    const t = left / leg.length;
    return [leg.a[0] + (leg.b[0] - leg.a[0]) * t, leg.a[1] + (leg.b[1] - leg.a[1]) * t];
  }

  // --- Demo
  const SPEED = 14; // metres per second
  const track = new LiveTrack.VehicleTrack({ staleAfter: 10, offlineAfter: 20, maxSpeed: 25 });
  track.setRoute(ROUTE.map(toCoord));

  const start = Date.now();
  // Our own clock, so pausing the demo doesn't make the bus look late.
  let now = start;
  let gap = 4000;
  let nextUpdate = start;
  let signal = true;
  let paused = reducedMotion;
  let visible = true;
  let lastJump = null;

  const FAR_AWAY = [[110, 300], [800, 300], [800, 610], [110, 610]];
  const noise = () => (Math.random() - 0.5) * 22;
  const truth = (time) => onRoute(((time - start) / 1000) * SPEED * 2 + 120);

  function send(point, time) {
    const result = track.push({ ...toCoord(point), timestamp: time, speed: SPEED }, now);
    $('raw').setAttribute('transform', `translate(${point})`);
    $('raw').classList.toggle('ignored', !result.accepted);
    return result;
  }
  function sendReal() {
    const [x, y] = truth(now);
    send([x + noise(), y + noise()], now);
    nextUpdate = now + gap;
  }

  const NAMES = { live: 'Live', delayed: 'Delayed', offline: 'Offline' };
  let shownStatus = '';
  function draw() {
    const bus = track.sample(now);
    const status = track.status(now);
    const [x, y] = toMap(bus);
    $('bus').setAttribute('transform', `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${bus.heading.toFixed(1)})`);
    const age = Math.floor((now - track.lastFixAt) / 1000);
    const text = `updated ${age} s ago`;
    const label = $('status').lastElementChild;
    if (label.textContent !== text) label.textContent = text;
    if (status !== shownStatus) {
      shownStatus = status;
      $('bus').dataset.status = $('status').dataset.status = status;
      $('status').firstElementChild.textContent = NAMES[status];
      if (!signal) say(status === 'delayed' ? 'Ten seconds without an update, so it’s delayed.' : 'Twenty seconds without an update, so it’s offline.');
    }
  }

  let previous = null;
  function tick(time) {
    if (previous !== null) now += Math.min(time - previous, 100);
    previous = time;
    if (signal && now >= nextUpdate) sendReal();
    draw();
    frame = running() ? requestAnimationFrame(tick) : null;
  }
  let frame = null;
  const running = () => !paused && visible;
  function wake() {
    if (frame !== null || !running()) return;
    previous = null;
    frame = requestAnimationFrame(tick);
  }

  const say = (text) => { $('log').textContent = text; };

  $('signal').onclick = () => {
    signal = !signal;
    $('signal').textContent = signal ? 'Lose signal' : 'Restore signal';
    $('jump').disabled = $('old').disabled = !signal;
    if (signal) sendReal();
    say(signal ? 'Signal is back, so the bus catches up along the road.' : 'No more updates. Watch the status change.');
    draw();
  };
  $('jump').onclick = () => {
    const [x, y] = truth(now);
    // A different place each time: two jumps that agree would rightly be believed.
    const spot = FAR_AWAY
      .filter((c) => c !== lastJump)
      .sort((a, b) => Math.hypot(b[0] - x, b[1] - y) - Math.hypot(a[0] - x, a[1] - y))[0];
    lastJump = spot;
    const result = send(spot, now);
    const metres = Math.round(Math.hypot(spot[0] - x, spot[1] - y) / 2);
    say(result.accepted ? 'That one was close enough to be real.' : `Ignored a jump of ${metres} m. No bus moves that fast.`);
  };
  $('old').onclick = () => {
    const time = Math.min(now - 15000, track.lastFixAt - 3000);
    send(truth(time), time);
    say('Ignored a 15-second-old update. The bus doesn’t go backwards.');
  };
  $('pause').onclick = () => {
    paused = !paused;
    $('pause').textContent = paused ? 'Play' : 'Pause';
    wake();
  };
  $('gap').oninput = (event) => {
    gap = event.target.value * 1000;
    $('gap-value').textContent = `${event.target.value} s`;
    nextUpdate = Math.min(nextUpdate, now + gap);
  };

  if (paused) $('pause').textContent = 'Play';
  sendReal();
  draw();
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; wake(); }).observe($('map'));
  wake();

  // --- Videos
  const MOMENTS = [
    [1, 'A GPS jump is ignored'],
    [6, 'An old update is ignored'],
    [12, 'Dragging stops the camera'],
    [17, '“Follow bus” brings it back'],
    [29, 'No signal, so it’s delayed'],
    [37, 'Still nothing, so it’s offline'],
    [43, 'Signal returns and it catches up'],
  ];
  $('moments').innerHTML = MOMENTS.map(([at, text]) => `<li><button type="button" data-at="${at}"><span>0:${String(at).padStart(2, '0')}</span>${text}</button></li>`).join('');
  $('moments').onclick = (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const seek = () => { $('android').currentTime = Number(button.dataset.at); $('android').play(); };
    if ($('android').readyState > 0) return seek();
    $('android').addEventListener('loadedmetadata', seek, { once: true });
    $('android').load();
  };
  $('android').ontimeupdate = () => {
    const time = $('android').currentTime + 0.3;
    const buttons = [...$('moments').querySelectorAll('button')];
    const current = buttons.filter((b) => Number(b.dataset.at) <= time).pop();
    buttons.forEach((b) => (b === current ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')));
  };

  // --- Code
  const TOKENS = /(\/\/[^\n]*)|('[^'\n]*'|"[^"\n]*")|\b(import|from|export|function|const|return|new|type|npm install)\b/g;
  const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  document.querySelectorAll('pre code').forEach((block) => {
    const text = block.textContent;
    let html = '';
    let end = 0;
    for (const match of text.matchAll(TOKENS)) {
      html += escape(text.slice(end, match.index)) + `<span class="${match[1] ? 'c' : match[2] ? 's' : 'k'}">${escape(match[0])}</span>`;
      end = match.index + match[0].length;
    }
    block.innerHTML = html + escape(text.slice(end));
  });
  document.querySelectorAll('[data-copy]').forEach((button) => {
    button.onclick = async () => {
      try {
        await navigator.clipboard.writeText($(button.dataset.copy).textContent);
        button.textContent = 'Copied';
      } catch {
        getSelection().selectAllChildren($(button.dataset.copy));
        button.textContent = 'Selected';
      }
      setTimeout(() => { button.textContent = 'Copy'; }, 1800);
    };
  });

  const tabs = [...document.querySelectorAll('[role=tab]')];
  const select = (tab) => tabs.forEach((t) => {
    const on = t === tab;
    t.setAttribute('aria-selected', on);
    t.tabIndex = on ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = !on;
  });
  tabs.forEach((tab, i) => {
    tab.onclick = () => select(tab);
    tab.onkeydown = (event) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!step) return;
      const next = tabs[(i + step + tabs.length) % tabs.length];
      select(next);
      next.focus();
    };
  });
})();
