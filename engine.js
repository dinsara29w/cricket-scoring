// Scoring engine — pure functions over the liveMatches document shape recovered from Firestore.
// Rules: one batter at a time, each player has N lives, a team's "wickets" = lives lost.

export const other = (k) => (k === "teamA" ? "teamB" : "teamA");
export const oversStr = (balls, bpo = 6) => `${Math.floor(balls / bpo)}.${balls % bpo}`;
export const playerId = (name) => name.trim().toLowerCase();
export const plural = (n, w) => `${n} ${w}${n === 1 ? "" : /(ch|sh|s|x)$/.test(w) ? "es" : "s"}`;
export const totalLives = (team) => team.players.reduce((s, p) => s + p.maxLives, 0);

function newPlayer(name, lives) {
  return {
    id: playerId(name), name: name.trim(), maxLives: lives, livesLost: 0,
    isBatting: false, isOut: false, dismissal: null,
    runs: 0, ballsFaced: 0, fours: 0, sixes: 0, innings: [],
    wickets: 0, runsConceded: 0, ballsBowled: 0, oversBowled: 0,
  };
}

function newTeam(name, players, batFirst) {
  return { name: name.trim(), players, batFirst, score: 0, wickets: 0, balls: 0, overs: "0.0", extras: 0 };
}

// setup: { teamAName, teamBName, playersA:[{name,lives}], playersB, batFirst:'teamA'|'teamB', config }
export function createMatch(setup) {
  const now = Date.now();
  const config = { ballsPerOver: 6, swapEnds: false, ...setup.config };
  const bat = setup.batFirst;
  const m = {
    matchId: String(now), createdAt: now, lastUpdated: now, status: "live",
    teamAName: setup.teamAName.trim(), teamBName: setup.teamBName.trim(),
    scoreA: "0/0", scoreB: "0/0", config,
    teams: {
      teamA: newTeam(setup.teamAName, setup.playersA.map((p) => newPlayer(p.name, p.lives)), bat === "teamA"),
      teamB: newTeam(setup.teamBName, setup.playersB.map((p) => newPlayer(p.name, p.lives)), bat === "teamB"),
    },
    pastInnings: [],
    state: {
      currentInning: 1, battingTeamKey: bat, bowlingTeamKey: other(bat),
      striker: -1, nonStriker: -1, bowler: -1,
      nextAction: "SELECT_BATSMAN", actionPayload: { team: bat, role: "striker" },
      pendingBowlerChange: false, lastBowler: -1,
      dayNumber: 1, sessionNumber: 1, ballsThisDay: 0, ballsThisSession: 0, oversUsedToday: 0,
      isMatchOver: false, winner: null, result: null, recentBalls: [],
    },
  };
  return m;
}

const clone = (o) => JSON.parse(JSON.stringify(o));
const isTest = (m) => m.config.matchType === "test";
const maxInnings = (m) => (isTest(m) ? 4 : 2);

// Runs this team has scored across finished innings + current innings
function aggregate(m, key) {
  let t = m.pastInnings.filter((i) => i.teamKey === key).reduce((s, i) => s + i.score, 0);
  if (m.state.battingTeamKey === key && !m.state.isMatchOver) t += m.teams[key].score;
  return t;
}

export function target(m) {
  const s = m.state;
  if (s.currentInning !== maxInnings(m)) return null;
  const bat = s.battingTeamKey;
  const pastBat = m.pastInnings.filter((i) => i.teamKey === bat).reduce((a, i) => a + i.score, 0);
  return aggregate(m, other(bat)) - pastBat + 1;
}

export function selectBatsman(m, idx) {
  m = clone(m);
  const t = m.teams[m.state.battingTeamKey];
  t.players.forEach((p) => (p.isBatting = false));
  t.players[idx].isBatting = true;
  m.state.striker = idx;
  m.state.nextAction = m.state.bowler < 0 || m.state.pendingBowlerChange ? "SELECT_BOWLER" : null;
  m.state.actionPayload = m.state.nextAction ? { team: m.state.bowlingTeamKey } : null;
  return touch(m);
}

export function selectBowler(m, idx) {
  m = clone(m);
  m.state.bowler = idx;
  m.state.pendingBowlerChange = false;
  m.state.nextAction = null;
  m.state.actionPayload = null;
  return touch(m);
}

// Any fielding player may bowl the next over, including the one who bowled the last over (gully rules)
export function eligibleBowlers(m) {
  return m.teams[m.state.bowlingTeamKey].players.map((p, i) => i);
}

export function eligibleBatsmen(m) {
  return m.teams[m.state.battingTeamKey].players.map((p, i) => [p, i]).filter(([p]) => !p.isOut).map(([, i]) => i);
}

function closeLife(p, isOut) {
  p.innings.push({ runs: p.runs, balls: p.ballsFaced, fours: p.fours, sixes: p.sixes, isOut, dismissal: isOut ? "Bowled" : "not out" });
  p.runs = 0; p.ballsFaced = 0; p.fours = 0; p.sixes = 0;
}

// ball: { runs: 0-6, extrasType: null|'WD', isWicket: bool }
export function recordBall(m, ball) {
  m = clone(m);
  const s = m.state, bpo = m.config.ballsPerOver;
  const T = m.teams[s.battingTeamKey], B = m.teams[s.bowlingTeamKey];
  const bat = T.players[s.striker], bowl = B.players[s.bowler];
  const wide = ball.extrasType === "WD";
  const runs = ball.runs || 0;
  const legalBefore = T.balls;

  if (wide) {
    const r = 1 + runs;
    T.score += r; T.extras += r; bowl.runsConceded += r;
  } else {
    T.balls++; T.score += runs;
    bat.runs += runs; bat.ballsFaced++;
    if (runs === 4) bat.fours++;
    if (runs === 6) bat.sixes++;
    bowl.ballsBowled++; bowl.runsConceded += runs;
    s.ballsThisDay++; s.ballsThisSession++;
  }

  let livesExhausted = false;
  const isWicket = !wide && !!ball.isWicket;
  if (isWicket) {
    bat.livesLost++; T.wickets++; bowl.wickets++;
    livesExhausted = bat.livesLost >= bat.maxLives;
    closeLife(bat, true);
    if (livesExhausted) { bat.isOut = true; bat.isBatting = false; bat.dismissal = "Bowled"; }
  }

  T.overs = oversStr(T.balls, bpo);
  bowl.oversBowled = oversStr(bowl.ballsBowled, bpo);
  s.recentBalls.unshift({
    inning: s.currentInning,
    over: `${Math.floor(legalBefore / bpo)}.${(legalBefore % bpo) + (wide ? 0 : 1)}`,
    overNumber: Math.floor(legalBefore / bpo), ballInOver: (legalBefore % bpo) + (wide ? 0 : 1),
    runs: wide ? 1 + runs : runs, extrasType: wide ? "WD" : null,
    isWicket, actualWicketFall: livesExhausted, livesExhausted,
    striker: bat.name, bowler: bowl.name,
  });

  // Test-match day / session clock
  if (isTest(m)) {
    if (s.ballsThisSession >= m.config.oversPerSession * bpo) { s.sessionNumber++; s.ballsThisSession = 0; }
    if (s.ballsThisDay >= m.config.oversPerDay * bpo) { s.dayNumber++; s.sessionNumber = 1; s.ballsThisDay = 0; s.ballsThisSession = 0; }
    s.oversUsedToday = Math.floor(s.ballsThisDay / bpo);
  }

  // End of innings?
  const tgt = target(m);
  const allOut = T.players.every((p) => p.isOut);
  const oversDone = !isTest(m) && m.config.oversPerInning && T.balls >= m.config.oversPerInning * bpo;
  const chased = tgt !== null && T.score >= tgt;
  if (allOut || oversDone || chased) return endInnings(m);

  const overDone = !wide && T.balls % bpo === 0;
  if (isWicket) {
    // Any wicket (life lost or fully out): choose who bats next; the same batter may continue if they have lives left
    s.lastStriker = s.striker;
    s.striker = -1;
    bat.isBatting = false;
    s.nextAction = "SELECT_BATSMAN"; s.actionPayload = { team: s.battingTeamKey, role: "striker" };
    if (overDone) s.pendingBowlerChange = true;
  } else if (overDone) {
    s.pendingBowlerChange = true;
    s.nextAction = "SELECT_BOWLER"; s.actionPayload = { team: s.bowlingTeamKey };
  }
  return touch(m);
}

// Scorecard entry for the current innings (one batting row per life)
function inningsCard(m) {
  const s = m.state, T = m.teams[s.battingTeamKey], B = m.teams[s.bowlingTeamKey];
  const battingStats = [];
  for (const p of T.players) {
    const ls = [...p.innings];
    if (!p.isOut && (p.isBatting || p.ballsFaced > 0)) ls.push({ runs: p.runs, balls: p.ballsFaced, fours: p.fours, sixes: p.sixes, isOut: false, dismissal: "not out" });
    ls.forEach((l, i) => {
      battingStats.push({ name: `${p.name} (Life ${i + 1})`, runs: l.runs, balls: l.balls, fours: l.fours, sixes: l.sixes,
        sr: l.balls ? ((l.runs / l.balls) * 100).toFixed(2) : "0.00", isOut: l.isOut, dismissal: l.dismissal });
    });
  }
  const bowlingStats = B.players.filter((p) => p.ballsBowled > 0 || p.runsConceded > 0)
    .map((p) => ({ name: p.name, overs: oversStr(p.ballsBowled, m.config.ballsPerOver), runs: p.runsConceded, wickets: p.wickets }));
  return { inningNumber: s.currentInning, teamKey: s.battingTeamKey, teamName: T.name, score: T.score, wickets: T.wickets,
      balls: T.balls, overs: T.overs, extras: T.extras, battingStats, bowlingStats };
}

function resetForInnings(team) {
  Object.assign(team, { score: 0, wickets: 0, balls: 0, overs: "0.0", extras: 0 });
  for (const p of team.players) Object.assign(p, { livesLost: 0, isBatting: false, isOut: false, dismissal: null, runs: 0, ballsFaced: 0,
    fours: 0, sixes: 0, innings: [], wickets: 0, runsConceded: 0, ballsBowled: 0, oversBowled: 0 });
}

export function endInnings(m) {
  m = clone(m);
  const s = m.state;
  const T = m.teams[s.battingTeamKey];
  const tgt = target(m);
  m.pastInnings.push(inningsCard(m));

  // Chase complete?
  if (tgt !== null && T.score >= tgt) {
    return finish(m, s.battingTeamKey, `${T.name} won by ${plural(totalLives(T) - T.wickets, "wicket")}`);
  }
  if (s.currentInning >= maxInnings(m)) return decideByRuns(m);

  // Test: after 3rd innings, if team batting 4th already leads, they win without batting
  const nextBat = other(s.battingTeamKey);
  if (isTest(m) && s.currentInning === 3 && totalOf(m, nextBat) > totalOf(m, s.battingTeamKey)) {
    const W = m.teams[nextBat];
    return finish(m, nextBat, `${W.name} won by ${plural(totalLives(W), "wicket")}`);
  }

  resetForInnings(m.teams.teamA); resetForInnings(m.teams.teamB);
  s.currentInning++;
  s.battingTeamKey = nextBat; s.bowlingTeamKey = other(nextBat);
  s.striker = -1; s.bowler = -1; s.pendingBowlerChange = false;
  s.nextAction = "SELECT_BATSMAN"; s.actionPayload = { team: nextBat, role: "striker" };
  return touch(m);
}

const totalOf = (m, key) => m.pastInnings.filter((i) => i.teamKey === key).reduce((a, i) => a + i.score, 0);

function decideByRuns(m) {
  const a = totalOf(m, "teamA"), b = totalOf(m, "teamB");
  if (a === b) return finish(m, "Tie", "Match tied");
  const w = a > b ? "teamA" : "teamB";
  return finish(m, w, `${m.teams[w].name} won by ${plural(Math.abs(a - b), "run")}`);
}

// Manual end (e.g. test match out of time)
export function abandon(m) {
  m = clone(m);
  m.pastInnings.push(inningsCard(m));
  return finish(m, "Draw", "Match drawn");
}

function finish(m, winnerKey, result) {
  const s = m.state;
  s.isMatchOver = true;
  s.winner = winnerKey === "Tie" || winnerKey === "Draw" ? winnerKey : m.teams[winnerKey].name;
  s.result = result;
  s.nextAction = null; s.actionPayload = null;
  return touch(m);
}

function touch(m) {
  m.lastUpdated = Date.now();
  const sc = (k) => {
    const t = m.teams[k];
    return m.state.battingTeamKey === k || !m.pastInnings.some((i) => i.teamKey === k)
      ? `${t.score}/${t.wickets}` : (() => { const l = [...m.pastInnings].reverse().find((i) => i.teamKey === k); return `${l.score}/${l.wickets}`; })();
  };
  m.scoreA = sc("teamA"); m.scoreB = sc("teamB");
  return m;
}

// Documents written to `matches` and `innings` when a match is over
export function archiveDocs(m) {
  const ts = Date.now();
  const matchDoc = { matchId: m.matchId, teamA: m.teamAName, teamB: m.teamBName, winner: m.state.winner,
    result: m.state.result, timestamp: ts, scorecard: m.pastInnings };
  const lives = m.pastInnings.flatMap((inn) => inn.battingStats.map((b) => {
    const playerName = b.name.replace(/ \(Life \d+\)$/, "");
    return { matchId: m.matchId, playerId: playerId(playerName), playerName, runs: b.runs, balls: b.balls,
      fours: b.fours, sixes: b.sixes, isOut: b.isOut, dismissal: b.dismissal, timestamp: ts };
  }));
  return { matchDoc, lives };
}
