import * as E from "./engine.js";
import * as DB from "./db.js";

const app = document.getElementById("app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const h = (html) => { app.innerHTML = html; };
const $ = (sel, root = app) => root.querySelector(sel);
const $$ = (sel, root = app) => [...root.querySelectorAll(sel)];
const tap = () => navigator.vibrate?.(12);
const skeleton = () => h(`<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>`);
let unsub = null;
const cleanup = () => { if (unsub) { unsub(); unsub = null; } };

let toastTimer;
function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
}

const livesHtml = (max, lost) =>
  `<span class="lives" aria-label="${max - lost} of ${max} lives left">${Array.from({ length: max }, (_, i) => `<span class="life${i >= max - lost ? " lost" : ""}"></span>`).join("")}</span>`;

// ---------------- router ----------------
async function route() {
  cleanup();
  const [, page = "", id] = (location.hash || "#/").split("/");
  document.body.classList.toggle("scoring", page === "live");
  const navKey = { "": "home", live: "home", match: "history" }[page] ?? page;
  $$("[data-nav]", document).forEach((a) => a.dataset.nav === navKey ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  window.scrollTo(0, 0);
  try {
    if (!page) return await home();
    if (page === "new") return await newMatch();
    if (page === "live") return live(id);
    if (page === "match") return await matchView(id);
    if (page === "history") return await history();
    if (page === "stats") return await stats();
    h(`<div class="empty">This page doesn't exist.<br><a class="btn" href="#/">Go to matches</a></div>`);
  } catch (e) {
    console.error(e);
    h(`<div class="empty"><b>Couldn't load data.</b><br>${esc(e.message)}<br><button class="btn" onclick="location.reload()">Try again</button></div>`);
  }
}
window.addEventListener("hashchange", route);
route();

// ---------------- shared bits ----------------
const fmtDate = (ts) => new Date(ts).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const scoreFor = (m, key) => m.scorecard.filter((i) => i.teamKey === key).sort((a, b) => a.inningNumber - b.inningNumber)
  .map((i) => `${i.score}/${i.wickets}`).join(" & ") || "–";
const isWinner = (m, name) => (m.winner || "").trim().toLowerCase() === (name || "").trim().toLowerCase();

function matchCard(m) {
  const a = isWinner(m, m.teamA) ? "won" : m.winner && m.winner !== "Draw" && m.winner !== "Tie" ? "lost" : "";
  const b = isWinner(m, m.teamB) ? "won" : m.winner && m.winner !== "Draw" && m.winner !== "Tie" ? "lost" : "";
  return `<a class="match" href="#/match/${m._id}">
    <div class="side ${a}" style="grid-column:1/-1"><span>${esc(m.teamA)}</span><span class="num">${scoreFor(m, "teamA")}</span></div>
    <div class="side ${b}" style="grid-column:1/-1"><span>${esc(m.teamB)}</span><span class="num">${scoreFor(m, "teamB")}</span></div>
    <div class="match-foot"><span class="res">${esc(m.result)}</span><span>${fmtDate(m.timestamp)}</span></div>
  </a>`;
}

// ---------------- home ----------------
async function home() {
  h(`<h1>Matches</h1>
     <div id="live"><div class="skeleton"></div></div>
     <h2>Recent results</h2>
     <div id="recent"><div class="skeleton"></div></div>
     <p style="text-align:center"><a class="btn btn-quiet" href="#/history">See all results</a></p>`);
  unsub = DB.watchLiveList((list) => {
    const el = document.getElementById("live");
    if (!el) return;
    const card = (m) => {
      const s = m.state, bat = s.battingTeamKey;
      return `<div class="match">
        <a href="#/live/${m.matchId}" style="grid-column:1/-1" class="stack">
          <div class="side ${bat === "teamA" ? "won" : "lost"}"><span>${esc(m.teamAName)}</span><span class="num">${esc(m.scoreA)}</span></div>
          <div class="side ${bat === "teamB" ? "won" : "lost"}"><span>${esc(m.teamBName)}</span><span class="num">${esc(m.scoreB)}</span></div>
        </a>
        <div class="match-foot">
          ${s.isMatchOver ? `<span class="res">${esc(s.result)}: not saved yet</span>` : `<span class="live-dot">Live, inning ${s.currentInning}</span>`}
          <span class="row" style="gap:4px">
            <span>${m.config.matchType === "test" ? "Test" : `${m.config.oversPerInning} overs`}</span>
            <button class="btn-quiet btn-danger" data-del="${m.matchId}" aria-label="Delete match ${esc(m.teamAName)} v ${esc(m.teamBName)}">Delete</button>
          </span>
        </div>
      </div>`;
    };
    const fresh = list.filter((m) => Date.now() - m.lastUpdated < 864e5), old = list.filter((m) => !fresh.includes(m));
    el.innerHTML = (fresh.length ? fresh.map(card).join("") : `<div class="empty">No match in progress.</div>`)
      + `<a class="btn btn-primary btn-block" style="margin-top:10px" href="#/new">Start a new match</a>`
      + (old.length ? `<details class="older"><summary>${E.plural(old.length, "unfinished match")} from earlier</summary><div class="stack">${old.map(card).join("")}</div></details>` : "");
    $$("[data-del]", el).forEach((b) => b.onclick = () => {
      if (b.dataset.armed) { DB.deleteLive(b.dataset.del).then(() => toast("Match deleted")); return; }
      b.dataset.armed = "1"; b.textContent = "Tap again to delete";
      setTimeout(() => { delete b.dataset.armed; b.textContent = "Delete"; }, 3000);
    });
  });
  const ms = (await DB.listMatches()).slice(0, 4);
  const r = document.getElementById("recent");
  if (r) r.innerHTML = ms.map(matchCard).join("") || `<div class="empty">Finished matches show up here.</div>`;
}

// ---------------- new match ----------------
function stepper(name, value, min, max, label) {
  return `<span class="stepper" data-stepper="${name}" data-min="${min}" data-max="${max}">
    <button type="button" data-d="-1" aria-label="Fewer ${label}">−</button><output>${value}</output><button type="button" data-d="1" aria-label="More ${label}">+</button></span>`;
}

async function newMatch() {
  const known = [...new Set((await DB.listInnings().catch(() => [])).map((i) => i.playerName))].sort();
  const st = { matchType: "limited", overs: 10, lives: 3, day: 60, session: 20, batFirst: "teamA",
    A: { name: "", count: 2, players: [] }, B: { name: "", count: 2, players: [] } };
  // Each team has its own number of players (e.g. 1 v 3 in gully cricket)
  const fit = (t) => {
    while (t.players.length < t.count) t.players.push({ name: "", lives: st.lives });
    t.players.length = t.count;
  };
  fit(st.A); fit(st.B);

  const teamCard = (k) => {
    const t = st[k];
    return `<div class="panel team-card">
      <label class="field"><span>Team name</span><input data-team="${k}" value="${esc(t.name)}" placeholder="${k === "A" ? "e.g. Sri Lanka" : "e.g. Australia"}" autocomplete="off"></label>
      <div class="row spread" style="margin-top:14px">
        <span class="field" style="margin:0"><span style="margin:0">Number of players</span></span>
        ${stepper(`count-${k}`, t.count, 1, 11, "players")}
      </div>
      <div class="player soft small" style="margin-top:10px"><span>Name</span><span style="width:100px;text-align:center">Lives</span></div>
      ${t.players.map((p, i) => `<div class="player">
        <input list="known" data-p="${k}${i}" value="${esc(p.name)}" placeholder="Player ${i + 1}" autocomplete="off" aria-label="Team ${k} player ${i + 1}">
        ${stepper(`life-${k}-${i}`, p.lives, 1, 10, "lives")}
      </div>`).join("")}
    </div>`;
  };

  const render = () => {
    const test = st.matchType === "test";
    h(`<h1>New match</h1>
    <datalist id="known">${known.map((n) => `<option value="${esc(n)}">`).join("")}</datalist>
    <form id="f" class="stack" novalidate>
      <div class="panel stack">
        <div class="row spread">
          <div class="seg" role="group" aria-label="Match type">
            <button type="button" data-type="limited" aria-pressed="${!test}">Limited overs</button>
            <button type="button" data-type="test" aria-pressed="${test}">Test</button>
          </div>
        </div>
        <div class="settings">
          ${test ? `<div class="field"><span>Overs per day</span>${stepper("day", st.day, 1, 200, "overs per day")}</div>
                    <div class="field"><span>Overs per session</span>${stepper("session", st.session, 1, 100, "overs per session")}</div>`
                 : `<div class="field"><span>Overs per inning</span>${stepper("overs", st.overs, 1, 100, "overs")}</div>`}
          <div class="field"><span>Lives per player</span>${stepper("lives", st.lives, 1, 10, "lives")}</div>
        </div>
      </div>
      <div class="grid2">${teamCard("A")}${teamCard("B")}</div>
      <div class="panel">
        <div class="field"><span>Who bats first?</span>
          <div class="seg" role="group" aria-label="Who bats first">
            <button type="button" data-bat="teamA" aria-pressed="${st.batFirst === "teamA"}">${esc(st.A.name || "Team A")}</button>
            <button type="button" data-bat="teamB" aria-pressed="${st.batFirst === "teamB"}">${esc(st.B.name || "Team B")}</button>
          </div>
        </div>
      </div>
      <p id="err" class="small" style="color:var(--red);margin:0"></p>
      <div class="form-foot"><button class="btn btn-primary btn-block" type="submit">Start match</button></div>
    </form>`);
    bind();
  };

  const bind = () => {
    $$("[data-type]").forEach((b) => b.onclick = () => { st.matchType = b.dataset.type; render(); });
    $$("[data-bat]").forEach((b) => b.onclick = () => { st.batFirst = b.dataset.bat; $$("[data-bat]").forEach((x) => x.setAttribute("aria-pressed", x === b)); });
    $$("[data-team]").forEach((i) => i.oninput = () => {
      st[i.dataset.team].name = i.value;
      $(`[data-bat="team${i.dataset.team}"]`).textContent = i.value || `Team ${i.dataset.team}`;
    });
    $$("[data-p]").forEach((i) => i.oninput = () => { st[i.dataset.p[0]].players[+i.dataset.p.slice(1)].name = i.value; });
    $$("[data-stepper]").forEach((s) => $$("button", s).forEach((b) => b.onclick = () => {
      const key = s.dataset.stepper, out = $("output", s);
      const v = Math.min(+s.dataset.max, Math.max(+s.dataset.min, +out.textContent + +b.dataset.d));
      out.textContent = v;
      if (key.startsWith("life-")) { const [, k, i] = key.split("-"); st[k].players[+i].lives = v; return; }
      if (key.startsWith("count-")) { const t = st[key.slice(6)]; t.count = v; fit(t); render(); return; }
      st[key] = v;
      if (key === "lives") { [...st.A.players, ...st.B.players].forEach((p) => (p.lives = v)); render(); }
    }));
    $("#f").onsubmit = async (ev) => {
      ev.preventDefault();
      const err = $("#err");
      const all = [...st.A.players, ...st.B.players];
      if (!st.A.name.trim() || !st.B.name.trim()) return (err.textContent = "Give both teams a name.");
      if (all.some((p) => !p.name.trim())) return (err.textContent = "Fill in every player's name.");
      for (const t of [st.A, st.B]) {
        const ids = t.players.map((p) => E.playerId(p.name));
        if (new Set(ids).size !== ids.length) return (err.textContent = `${t.name} has the same player twice.`);
      }
      const btn = $("button[type=submit]"); btn.disabled = true; btn.textContent = "Starting…";
      const test = st.matchType === "test";
      const m = E.createMatch({
        teamAName: st.A.name, teamBName: st.B.name, batFirst: st.batFirst,
        playersA: st.A.players, playersB: st.B.players,
        config: { matchType: st.matchType, oversPerInning: test ? null : st.overs, playersPerTeam: Math.max(st.A.count, st.B.count), defaultLives: st.lives,
          ballsPerOver: 6, oversPerDay: test ? st.day : 90, oversPerSession: test ? st.session : 30, swapEnds: false },
      });
      try { await DB.saveLive(m); location.hash = `#/live/${m.matchId}`; }
      catch (e) { btn.disabled = false; btn.textContent = "Start match"; err.textContent = `Couldn't start the match: ${e.message}`; }
    };
  };
  render();
}

// ---------------- live scoring ----------------
function live(id) {
  let cur = null, lastScore = null;
  const undo = [];
  let busy = false, mode = "keys", sync = "Saved";

  const save = async (m) => {
    sync = "Saving…"; paintSync();
    try { await DB.saveLive(m); sync = "Saved"; }
    catch (e) { sync = "Not saved, check your connection"; console.error(e); }
    paintSync();
  };
  const paintSync = () => { const el = $("#sync"); if (el) { el.textContent = sync; el.classList.toggle("err", sync.startsWith("Not")); } };

  const commit = async (next, msg) => {
    if (busy) return;
    busy = true; tap();
    undo.push(cur); if (undo.length > 60) undo.shift();
    cur = next; mode = "keys"; render();
    if (msg) toast(msg);
    try { await save(next); } finally { busy = false; }
  };

  skeleton();
  unsub = DB.watchLive(id, (m) => {
    if (!m) { h(`<div class="empty" style="margin-top:18px">This match isn't live any more.<br><a class="btn" href="#/">Back to matches</a></div>`); return; }
    if (!busy) { cur = m; render(); }
  });

  function dockHtml(m) {
    const s = m.state, T = m.teams[s.battingTeamKey], B = m.teams[s.bowlingTeamKey];
    const test = m.config.matchType === "test";
    if (s.isMatchOver) return `<div class="dock"><div class="dock-tools" style="margin:0">
        <button id="undo" ${undo.length ? "" : "disabled"}>Undo last ball</button>
        <button class="btn-primary" id="save">Finish and save</button></div></div>`;
    if (s.nextAction === "SELECT_BATSMAN") return `<div class="dock"><div class="dock-title">Who's batting for ${esc(T.name)}?</div>
      <div class="picks">${E.eligibleBatsmen(m).map((i) => { const p = T.players[i];
        return `<button class="pick" data-bat="${i}"><b>${esc(p.name)}</b>${livesHtml(p.maxLives, p.livesLost)}<span class="soft">${i === s.lastStriker ? `Just lost a life, ${p.maxLives - p.livesLost} left` : p.livesLost ? `${p.maxLives - p.livesLost} of ${p.maxLives} lives left` : "Not batted yet"}</span></button>`; }).join("")}</div>
      ${undo.length ? `<div class="dock-tools"><button id="undo">Undo last ball</button></div>` : ""}</div>`;
    if (s.nextAction === "SELECT_BOWLER") return `<div class="dock"><div class="dock-title">${s.pendingBowlerChange ? "Over finished. " : ""}Who's bowling for ${esc(B.name)}?</div>
      <div class="picks">${E.eligibleBowlers(m).map((i) => { const p = B.players[i];
        return `<button class="pick" data-bowl="${i}"><b>${esc(p.name)}</b><span class="soft">${p.oversBowled || "0.0"} ov, ${p.runsConceded} runs, ${p.wickets} wkt</span>${i === s.bowler && s.pendingBowlerChange ? `<span class="soft">Bowled last over</span>` : ""}</button>`; }).join("")}</div>
      ${undo.length ? `<div class="dock-tools"><button id="undo">Undo last ball</button></div>` : ""}</div>`;
    if (mode === "wide") return `<div class="dock"><div class="dock-title">Wide: runs taken as well?<button class="btn-quiet" data-mode="keys">Cancel</button></div>
      <div class="keys five">${[0, 1, 2, 3, 4].map((r) => `<button class="key kwd" data-wd="${r}">+${r}<small>${1 + r} total</small></button>`).join("")}</div></div>`;
    if (typeof mode === "object") {
      const c = { endinn: ["End this innings now?", "End innings"], declare: [`Declare ${T.name}'s innings at ${T.score}/${T.wickets}?`, "Declare"],
        draw: ["End the match as a draw?", "End as draw"] }[mode.confirm];
      return `<div class="dock"><div class="confirm"><p>${esc(c[0])}</p><div class="row"><button class="btn-primary" id="yes">${c[1]}</button><button data-mode="keys">Keep playing</button></div></div></div>`;
    }
    return `<div class="dock">
      <div class="keys">
        <button class="key" data-run="0">0<small>dot</small></button>
        <button class="key" data-run="1">1</button><button class="key" data-run="2">2</button><button class="key" data-run="3">3</button>
        <button class="key k4" data-run="4">4</button><button class="key k6" data-run="6">6</button>
        <button class="key kwd" data-mode="wide">Wide</button><button class="key kout" id="out">Out</button>
      </div>
      <div class="dock-tools">
        <button id="undo" ${undo.length ? "" : "disabled"}>Undo</button>
        ${test ? `<button data-confirm="declare">Declare</button>` : `<button data-confirm="endinn">End innings</button>`}
        <button data-confirm="draw" class="btn-danger">${test ? "Draw" : "Abandon"}</button>
      </div></div>`;
  }

  function render() {
    const m = cur, s = m.state, bpo = m.config.ballsPerOver;
    const T = m.teams[s.battingTeamKey], B = m.teams[s.bowlingTeamKey];
    const bat = T.players[s.striker], bowl = B.players[s.bowler];
    const tgt = E.target(m);
    const test = m.config.matchType === "test";
    const ballsLeft = !test && m.config.oversPerInning ? m.config.oversPerInning * bpo - T.balls : null;
    const last = s.recentBalls[0];
    const thisOver = last && last.inning === s.currentInning
      ? s.recentBalls.filter((b) => b.inning === last.inning && b.overNumber === last.overNumber).reverse() : [];
    const scoreKey = `${s.currentInning}-${T.score}-${T.wickets}`;
    const bump = lastScore !== null && lastScore !== scoreKey;
    lastScore = scoreKey;
    const need = tgt !== null ? tgt - T.score : null;
    const rrr = need !== null && ballsLeft ? ((need / ballsLeft) * bpo).toFixed(2) : null;

    h(`
    <section class="board" aria-live="polite">
      <div class="board-top"><span class="board-team">${esc(T.name)}</span>
        <span>${test ? `Day ${s.dayNumber}, session ${s.sessionNumber}` : `Inning ${s.currentInning}`}</span></div>
      <div class="board-main">
        <div class="score${bump ? " bump" : ""}">${T.score}<span class="wk">/${T.wickets}</span></div>
        <div class="overs"><b>${T.overs}</b>${m.config.oversPerInning ? `of ${m.config.oversPerInning} overs` : "overs"}</div>
      </div>
      <div class="board-top" style="margin-top:6px">
        <span>Run rate ${T.balls ? ((T.score / T.balls) * bpo).toFixed(2) : "0.00"}${T.extras ? `, extras ${T.extras}` : ""}</span>
        <span id="sync" class="sync">${sync}</span>
      </div>
      ${need !== null && !s.isMatchOver ? `<div class="chase">${need > 0 ? `Need ${E.plural(need, "run")}${ballsLeft !== null ? ` from ${E.plural(ballsLeft, "ball")}` : ""}${rrr ? `, required rate ${rrr}` : ""}` : "Target reached"}</div>` : ""}
      ${m.pastInnings.length ? `<div class="board-past">${m.pastInnings.map((i) => `<span>${esc(i.teamName)} <b>${i.score}/${i.wickets}</b> (${i.overs})</span>`).join("")}</div>` : ""}
    </section>

    ${s.isMatchOver ? `<div class="result-banner"><h2>${esc(s.result)}</h2><p class="soft" style="margin:0">Save to add it to the history and player stats.</p></div>` : `
    <div class="duel">
      <div class="who"><div class="who-role">Batting</div>
        ${bat ? `<div class="who-name">${esc(bat.name)}</div>
          <div class="who-fig">${bat.runs} <small>(${bat.ballsFaced})</small></div>
          <div class="who-extra">${livesHtml(bat.maxLives, bat.livesLost)} Life ${bat.livesLost + 1} of ${bat.maxLives}</div>
          ${bat.innings.length ? `<div class="who-extra">Earlier: ${bat.innings.map((l) => `${l.runs}(${l.balls})`).join(", ")}</div>` : ""}`
        : `<div class="who-name soft">Pick a batter</div>`}
      </div>
      <div class="who"><div class="who-role">Bowling</div>
        ${bowl ? `<div class="who-name">${esc(bowl.name)}</div>
          <div class="who-fig">${bowl.wickets}-${bowl.runsConceded} <small>(${bowl.oversBowled || "0.0"})</small></div>`
        : `<div class="who-name soft">Pick a bowler</div>`}
      </div>
    </div>
    <div class="over"><span class="over-label">This over</span>${thisOver.map(ballChip).join("") || `<span class="soft small">No balls yet</span>`}</div>`}

    ${dockHtml(m)}

    <h2>Scorecard</h2>
    <div class="stack">${[...m.pastInnings].reverse().map(inningsTable).join("") || `<div class="empty">Each innings appears here once it's over.</div>`}</div>`);

    $$("[data-bat]").forEach((b) => b.onclick = () => commit(E.selectBatsman(cur, +b.dataset.bat)));
    $$("[data-bowl]").forEach((b) => b.onclick = () => commit(E.selectBowler(cur, +b.dataset.bowl)));
    $$("[data-run]").forEach((b) => b.onclick = () => commit(E.recordBall(cur, { runs: +b.dataset.run })));
    $$("[data-wd]").forEach((b) => b.onclick = () => commit(E.recordBall(cur, { runs: +b.dataset.wd, extrasType: "WD" })));
    $$("[data-mode]").forEach((b) => b.onclick = () => { mode = b.dataset.mode; render(); });
    $$("[data-confirm]").forEach((b) => b.onclick = () => { mode = { confirm: b.dataset.confirm }; render(); });
    if ($("#out")) $("#out").onclick = () => {
      const lastLife = bat && bat.livesLost + 1 >= bat.maxLives;
      commit(E.recordBall(cur, { runs: 0, isWicket: true }), lastLife ? `${bat.name} is out` : `${bat?.name} loses a life`);
    };
    if ($("#yes")) $("#yes").onclick = () => commit(mode.confirm === "draw" ? E.abandon(cur) : E.endInnings(cur));
    if ($("#undo")) $("#undo").onclick = async () => {
      if (!undo.length || busy) return;
      busy = true; tap(); cur = undo.pop(); mode = "keys"; render(); toast("Last action undone");
      try { await save(cur); } finally { busy = false; }
    };
    if ($("#save")) $("#save").onclick = async () => {
      const btn = $("#save"); btn.disabled = true; btn.textContent = "Saving…";
      const { matchDoc, lives } = E.archiveDocs(cur);
      try {
        cleanup();
        const newId = await DB.archiveMatch(cur, matchDoc, lives);
        toast("Match saved"); location.hash = `#/match/${newId}`;
      } catch (e) { btn.disabled = false; btn.textContent = "Finish and save"; toast(`Couldn't save: ${e.message}`); }
    };
  }
}

function ballChip(b) {
  let cls = "", txt = b.runs;
  if (b.extrasType === "WD") { cls = "bwd"; txt = b.runs > 1 ? `${b.runs}wd` : "wd"; }
  else if (b.isWicket) { cls = b.actualWicketFall ? "bw" : "blife"; txt = "W"; }
  else if (b.runs === 4) cls = "b4";
  else if (b.runs === 6) cls = "b6";
  else if (b.runs === 0) { cls = "dot"; txt = "•"; }
  const label = b.extrasType ? `wide, ${b.runs} run${b.runs > 1 ? "s" : ""}` : b.isWicket ? (b.actualWicketFall ? "wicket" : "life lost") : `${b.runs} run${b.runs === 1 ? "" : "s"}`;
  return `<span class="ball ${cls}" title="${esc(b.striker)} facing ${esc(b.bowler)}, ${b.over}" aria-label="${label}">${txt}</span>`;
}

const oversToBalls = (o) => { const [a, b = "0"] = String(o).split("."); return (+a) * 6 + (+b); };
const econ = (runs, overs) => { const b = oversToBalls(overs); return b ? ((runs / b) * 6).toFixed(2) : "–"; };

function inningsTable(i) {
  return `<div class="panel inn">
    <div class="inn-head"><b>${esc(i.teamName)}, inning ${i.inningNumber}</b>
      <span class="inn-score">${i.score}/${i.wickets} <small>${i.overs} ov, extras ${i.extras}</small></span></div>
    <div class="table-wrap"><table>
      <thead><tr><th>Batter</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr></thead>
      <tbody>${i.battingStats.map((b) => `<tr><td>${esc(b.name)}<br><span class="${b.isOut ? "out-how" : "notout small"}">${esc(b.dismissal)}</span></td>
        <td class="strong">${b.runs}</td><td>${b.balls}</td><td>${b.fours}</td><td>${b.sixes}</td><td>${b.sr}</td></tr>`).join("")}</tbody>
    </table></div>
    <div class="table-wrap" style="margin-top:6px"><table>
      <thead><tr><th>Bowler</th><th>O</th><th>R</th><th>W</th><th>Econ</th></tr></thead>
      <tbody>${i.bowlingStats.map((b) => `<tr><td>${esc(b.name)}</td><td>${b.overs}</td><td>${b.runs}</td><td class="strong">${b.wickets}</td><td>${econ(b.runs, b.overs)}</td></tr>`).join("")}</tbody>
    </table></div></div>`;
}

// ---------------- completed match ----------------
async function matchView(id) {
  skeleton();
  const m = await DB.getMatch(id);
  if (!m) return h(`<div class="empty">This match couldn't be found.<br><a class="btn" href="#/history">Back to history</a></div>`);
  h(`<p style="margin:0 0 6px"><a class="btn btn-quiet" href="#/history">Back to history</a></p>
     <div class="board" style="position:static;margin-bottom:14px;border-radius:16px">
       <div class="board-top"><span>${fmtDate(m.timestamp)}</span><span>${m.scorecard.length > 2 ? "Test" : "Limited overs"}</span></div>
       <div class="board-past" style="font-size:1rem;flex-direction:column;gap:4px;color:#DDE3F2">
         <span class="row spread">${esc(m.teamA)} <b style="font-size:1.6rem">${scoreFor(m, "teamA")}</b></span>
         <span class="row spread">${esc(m.teamB)} <b style="font-size:1.6rem">${scoreFor(m, "teamB")}</b></span>
       </div>
       <div class="chase">${esc(m.result)}</div>
     </div>
     <div class="stack">${[...m.scorecard].sort((a, b) => a.inningNumber - b.inningNumber).map(inningsTable).join("")}</div>`);
}

async function history() {
  h(`<h1>History</h1><div class="skeleton"></div><div class="skeleton"></div>`);
  const ms = await DB.listMatches();
  let month = "";
  const parts = ms.map((m) => {
    const mo = new Date(m.timestamp).toLocaleDateString(undefined, { month: "long", year: "numeric" });
    const head = mo !== month ? `<div class="month">${mo}</div>` : "";
    month = mo;
    return head + matchCard(m);
  });
  h(`<h1>History</h1><p class="soft">${E.plural(ms.length, "match")} played</p>${parts.join("") || `<div class="empty">No finished matches yet.<br><a class="btn btn-primary" href="#/new">Start a match</a></div>`}`);
}

// ---------------- player stats ----------------
async function stats() {
  h(`<h1>Player stats</h1><div class="skeleton"></div><div class="skeleton"></div>`);
  const [inns, matches] = await Promise.all([DB.listInnings(), DB.listMatches()]);

  const bat = {};
  for (const i of inns) {
    const p = (bat[i.playerId] ??= { name: i.playerName, m: new Set(), lives: 0, runs: 0, balls: 0, outs: 0, fours: 0, sixes: 0, hs: 0, hsNo: false, f50: 0, h100: 0 });
    p.m.add(String(i.matchId)); p.lives++; p.runs += i.runs; p.balls += i.balls; p.fours += i.fours; p.sixes += i.sixes;
    if (i.isOut) p.outs++;
    if (i.runs > p.hs || (i.runs === p.hs && !i.isOut)) { p.hs = i.runs; p.hsNo = !i.isOut; }
    if (i.runs >= 100) p.h100++; else if (i.runs >= 50) p.f50++;
  }
  const bowl = {};
  for (const m of matches) for (const inn of m.scorecard) for (const b of inn.bowlingStats || []) {
    const k = b.name.trim().toLowerCase();
    const p = (bowl[k] ??= { name: b.name.trim(), m: new Set(), balls: 0, runs: 0, wkts: 0, best: null });
    p.m.add(String(m.matchId)); p.balls += oversToBalls(b.overs); p.runs += b.runs; p.wkts += b.wickets;
    if (!p.best || b.wickets > p.best[0] || (b.wickets === p.best[0] && b.runs < p.best[1])) p.best = [b.wickets, b.runs];
  }
  const batters = Object.values(bat).map((p) => ({ ...p, matches: p.m.size, avg: p.outs ? p.runs / p.outs : null, sr: p.balls ? (p.runs / p.balls) * 100 : null }));
  const bowlers = Object.values(bowl).map((p) => ({ ...p, matches: p.m.size, avg: p.wkts ? p.runs / p.wkts : null, econ: p.balls ? (p.runs / p.balls) * 6 : null }));

  const top = (arr, f) => arr.reduce((a, b) => (f(b) > f(a) ? b : a), arr[0]);
  const mr = top(batters, (p) => p.runs), mw = top(bowlers, (p) => p.wkts), hs = top(batters, (p) => p.hs + (p.hsNo ? 0.5 : 0));

  const cols = {
    bat: [["name", "Player"], ["matches", "M"], ["lives", "Lives"], ["runs", "Runs"], ["hs", "HS"], ["avg", "Avg"], ["sr", "SR"], ["f50", "50s"], ["h100", "100s"], ["fours", "4s"], ["sixes", "6s"]],
    bowl: [["name", "Bowler"], ["matches", "M"], ["balls", "Overs"], ["runs", "Runs"], ["wkts", "Wkts"], ["avg", "Avg"], ["econ", "Econ"], ["best", "Best"]],
  };
  const view = { tab: "bat", sort: { bat: ["runs", -1], bowl: ["wkts", -1] } };
  const cell = (p, k) => {
    const v = p[k];
    if (k === "name") return esc(v);
    if (k === "hs") return `${v}${p.hsNo ? "*" : ""}`;
    if (k === "balls") return `${Math.floor(v / 6)}.${v % 6}`;
    if (k === "best") return v ? `${v[0]}/${v[1]}` : "–";
    if (v === null) return "–";
    return ["avg", "sr", "econ"].includes(k) ? v.toFixed(2) : v;
  };
  const sortVal = (p, k) => (k === "best" ? (p.best ? p.best[0] * 1000 - p.best[1] : -1) : k === "name" ? p.name.toLowerCase() : p[k] ?? -1);

  const render = () => {
    const rows = view.tab === "bat" ? batters : bowlers;
    const [sk, dir] = view.sort[view.tab];
    const sorted = [...rows].sort((a, b) => { const x = sortVal(a, sk), y = sortVal(b, sk); return (x > y ? 1 : x < y ? -1 : 0) * dir; });
    const strongCol = view.tab === "bat" ? "runs" : "wkts";
    h(`<h1>Player stats</h1>
      <div class="leaders">
        ${mr ? `<div class="leader"><span class="soft">Most runs</span><b>${mr.runs}</b>${esc(mr.name)}</div>` : ""}
        ${mw ? `<div class="leader"><span class="soft">Most wickets</span><b>${mw.wkts}</b>${esc(mw.name)}</div>` : ""}
        ${hs ? `<div class="leader"><span class="soft">Highest score</span><b>${hs.hs}${hs.hsNo ? "*" : ""}</b>${esc(hs.name)}</div>` : ""}
      </div>
      <div class="row spread" style="margin:20px 0 10px">
        <div class="seg" role="group" aria-label="Stats type">
          <button data-tab="bat" aria-pressed="${view.tab === "bat"}">Batting</button>
          <button data-tab="bowl" aria-pressed="${view.tab === "bowl"}">Bowling</button>
        </div>
        <span class="soft small">Tap a column to sort</span>
      </div>
      <div class="panel"><div class="table-wrap"><table>
        <thead><tr>${cols[view.tab].map(([k, l]) => `<th class="sortable${k === sk ? " sorted" : ""}" data-sort="${k}" aria-sort="${k === sk ? (dir < 0 ? "descending" : "ascending") : "none"}">${l}${k === sk ? (dir < 0 ? " ▾" : " ▴") : ""}</th>`).join("")}</tr></thead>
        <tbody>${sorted.map((p) => `<tr>${cols[view.tab].map(([k]) => `<td class="${k === strongCol ? "strong" : ""}">${cell(p, k)}</td>`).join("")}</tr>`).join("")}</tbody>
      </table></div>
      <p class="soft small" style="margin:10px 0 0">${view.tab === "bat" ? "Every life counts as one innings. Average is runs per life lost." : "Wickets include lives taken."}</p></div>`);
    $$("[data-tab]").forEach((b) => b.onclick = () => { view.tab = b.dataset.tab; render(); });
    $$("[data-sort]").forEach((th) => th.onclick = () => {
      const k = th.dataset.sort, [ck, cd] = view.sort[view.tab];
      view.sort[view.tab] = [k, k === ck ? -cd : k === "name" ? 1 : -1]; render();
    });
  };
  render();
}
