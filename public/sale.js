// The dialog that records a sale: which team bought the player, and for how many points.
// Used on the auction screen, and on the squads screen to correct a sale.
const Sale = (() => {
  const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids); return e; };
  const number = n => n.toLocaleString('en-US');
  const ONE = { female: 'female', senior: '50+ man', open: 'open' }, MANY = { female: 'females', senior: '50+ men', open: 'open' };
  const problem = "That couldn't be saved. Check your internet connection, then try again.";
  let box, now; // now: the player, the teams, and what to do afterwards
  const $ = name => box.querySelector(`[data-is=${name}]`);

  function build() {
    box = el('dialog', 'sale');
    box.setAttribute('aria-labelledby', 'saleName');
    box.innerHTML = `<form><h2 id="saleName" data-is="name"></h2><p data-is="group"></p>
      <fieldset><legend>Sold to</legend><div class="pick" data-is="teams"></div></fieldset>
      <label for="salePoints">Points</label><input class="field" id="salePoints" data-is="points" inputmode="numeric" autocomplete="off" placeholder="For example 12,500">
      <p data-is="left"></p><p class="err" data-is="err" role="alert"></p>
      <div class="end"><button type="button" class="btn line undo" data-is="undo">Undo sale</button><button type="button" class="btn line" data-is="no">Cancel</button><button class="btn" data-is="go"></button></div></form>`;
    document.body.append(box);
    $('no').onclick = () => box.close();
    $('undo').onclick = () => save('DELETE');
    $('teams').onchange = () => { preview(); $('points').focus(); };
    $('points').oninput = preview;
    box.firstElementChild.onsubmit = e => {
      e.preventDefault();
      const team = chosen(), points = typed();
      if (!team) return fail('Please choose the team that bought the player.');
      if (status(team).closed) return fail(`${team.name} can't buy another player in this category.`);
      if (!/^\d+$/.test(points)) return fail('Please enter the points as a whole number.');
      if (Number(points) > room(team)) return fail(now.discreet ? `${team.name} doesn't have enough points left.` : `${team.name} has only ${number(room(team))} points for this player.`);
      save('PUT', { team: team.id, points: Number(points) });
    };
  }
  const typed = () => $('points').value.replace(/[,\s]/g, '');
  const fail = text => { $('err').textContent = text; };
  const chosen = () => now.data?.teams.find(t => t.id === Number(box.querySelector('input[name=saleTeam]:checked')?.value));
  const own = t => t.id === now.player.team?.id;
  const room = t => t.left + (own(t) ? now.player.team.points ?? 0 : 0);

  /** What a team still needs in this player's group. A team that has filled it can't be chosen. */
  function status(t) {
    const { groups } = now.data, need = g => g.size - t.places[g.key].length, group = groups.find(g => g.key === now.player.group);
    if (own(t)) return { text: 'Bought this player' };
    if (now.discreet) return { text: '', closed: need(group) <= 0 };
    if (need(group) > 0) return { text: `Needs ${need(group)} ${need(group) === 1 ? ONE[group.key] : MANY[group.key]}`, need: true };
    return { text: `${group.label} already filled`, full: true };
  }
  function preview() {
    const team = chosen(), points = typed();
    fail('');
    $('left').textContent = !team || now.discreet ? '' : /^\d+$/.test(points) && Number(points) <= room(team) ? `Leaves ${team.name} ${number(room(team) - points)} points.` : `${team.name} has ${number(room(team))} points for this player.`;
  }
  function show() {
    const { data, player } = now;
    $('group').textContent = 'Category: ' + data.groups.find(g => g.key === player.group).one;
    $('teams').replaceChildren(...data.teams.map(t => {
      const s = status(t), radio = el('input');
      radio.type = 'radio'; radio.name = 'saleTeam'; radio.value = t.id; radio.disabled = Boolean(s.full); radio.checked = now.team ? t.id === now.team && !s.full : own(t);
      return el('label', s.need ? 'need' : '', radio, el('span', '', el('b', '', t.name), el('small', '', s.text)), ...(now.discreet ? [] : [el('span', 'has', number(room(t)))]));
    }));
    if (!data.teams.length) $('teams').append(el('p', '', 'No teams yet. Add teams on the admin page.'));
    $('go').disabled = !data.teams.length;
    preview();
  }
  async function save(method, data) {
    const { player, changed, signIn } = now;
    for (const b of ['go', 'undo']) $(b).disabled = true;
    fail('');
    try {
      const r = await fetch('/api/squads?id=' + player.id, { method, ...(data && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }) });
      if (r.status === 401) { box.close(); return signIn(); }
      if (!r.ok) return fail((await r.json()).message);
      box.close(); await changed();
    } catch { fail(problem); } finally { for (const b of ['go', 'undo']) $(b).disabled = false; }
  }

  /** player: { id, name, group, team }, where team is { id, points } once sold. changed runs after a saved change, signIn when the admin is signed out. team: the id of a team to choose at once.
   *  discreet: leaves out the points and places each team has left, and only says so when a sale can't be saved. */
  async function open(player, { changed, signIn, team, discreet }) {
    if (!box) build();
    const mine = now = { player, changed, signIn, team, discreet };
    $('name').textContent = player.name; $('group').textContent = 'Loading the teams';
    $('teams').replaceChildren(); $('left').textContent = ''; fail('');
    $('points').value = player.team?.points == null ? '' : number(player.team.points);
    $('undo').hidden = !player.team; $('undo').disabled = false;
    $('go').textContent = player.team ? 'Save changes' : 'Mark as sold'; $('go').disabled = true;
    box.showModal();
    try {
      const r = await fetch('/api/squads');
      if (now !== mine) return;
      if (r.status === 401) { box.close(); return signIn(); }
      if (!r.ok) throw 0;
      now.data = await r.json();
      if (now !== mine) return;
      show();
      (player.team || chosen() ? $('points') : box.querySelector('input[name=saleTeam]:not(:disabled)') ?? $('no')).focus();
    } catch { if (now === mine) fail("The teams couldn't be loaded. Check your internet connection, then open this again."); }
  }
  return { open, number };
})();
