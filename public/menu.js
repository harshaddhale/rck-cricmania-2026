/* The left side menu of the admin pages: Players, Teams and Squads. The auction screen and the form have no menu.
   On a computer it is always there, and can be collapsed to icons. On a phone it slides in from the left. The look is in style.css.
   Put <div id="menu"></div> before the page's content, inside a .shell. */
const Menu = (() => {
  const KEY = 'cricmania-menu', root = document.documentElement, box = document.getElementById('menu');
  const icon = d => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const item = (page, href, name, d, tab) => `<li><a data-page="${page}" href="${href}"${tab ? ' target="_blank"' : ''}>${icon(d)}<span>${name}</span></a></li>`;
  box.innerHTML = `
<div class="menu-bar"><button type="button" id="menuOpen" aria-label="Open menu" aria-expanded="false" aria-controls="menuNav">${icon('M4 7h16M4 12h16M4 17h16')}</button><img src="/favicon.svg" alt=""><b>CricMania 2026-27</b></div>
<div class="menu-shade"></div>
<nav id="menuNav" aria-label="Main menu">
  <div class="menu-top"><img src="/favicon.svg" alt=""><b>CricMania</b><button type="button" id="menuFold">${icon('M4 5h16v14H4zM9 5v14M16 9.500 13.500 12l2.500 2.500')}</button></div>
  <ul>
    ${item('players', '/admin#players', 'Players', 'M5.500 8a3.500 3.500 0 1 0 7 0a3.500 3.500 0 1 0-7 0M2.500 20c.7-4 3-6 6.500-6s5.800 2 6.500 6M16 4.800a3.500 3.500 0 0 1 0 6.400M18 14.500c2 .8 3.200 2.700 3.500 5.500')}
    ${item('teams', '/admin#teams', 'Teams', 'M12 3l8 3v6c0 4.500-3.200 7.600-8 9-4.800-1.400-8-4.500-8-9V6z')}
    ${item('squads', '/squads', 'Squads', 'M3 5h18v14H3zM3 12h18M9 5v14')}
    ${item('auction', '/auction', 'Auction', 'M13.500 3.500l6 6M10 7l6 6M12 5l-3.500 3.500 6 6L18 11M11.500 11.500L3.500 19.500M13 21h8', true)}
    ${item('form', '/', 'Form', 'M5 3h14v18H5zM9 8h6M9 12h6M9 16h3', true)}
  </ul>
  <button type="button" id="menuOut">${icon('M10 4H4v16h6M15 8l4 4-4 4M19 12H9')}<span>Sign out</span></button>
</nav>`;
  const $ = id => document.getElementById(id);
  const drawer = matchMedia('(max-width:700px),(max-height:480px)'); // the same as in style.css
  const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

  function fold(small) {
    root.classList.toggle('menu-small', small);
    const name = drawer.matches ? 'Close menu' : small ? 'Expand menu' : 'Collapse menu';
    $('menuFold').setAttribute('aria-label', name); $('menuFold').title = name; $('menuFold').setAttribute('aria-expanded', !small);
  }
  function slide(open) {
    if (root.classList.contains('menu-open') === open) return;
    root.classList.toggle('menu-open', open);
    box.nextElementSibling.inert = open;
    $('menuOpen').setAttribute('aria-expanded', open);
    if (open) box.querySelector('nav [aria-current]')?.focus(); else if (drawer.matches) $('menuOpen').focus();
  }
  function here() {
    const page = location.pathname.startsWith('/squads') ? 'squads' : location.hash === '#teams' ? 'teams' : 'players';
    for (const a of box.querySelectorAll('nav a')) a.dataset.page === page ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  }

  // Until someone chooses, the menu starts collapsed where the screen is narrow.
  fold(read() ? read() === 'small' : innerWidth < 1100);
  here(); addEventListener('hashchange', here);
  $('menuFold').onclick = () => {
    if (drawer.matches) return slide(false);
    const small = !root.classList.contains('menu-small');
    root.classList.add('menu-moves'); // only a click is animated, not opening a page
    fold(small);
    try { localStorage.setItem(KEY, small ? 'small' : 'wide'); } catch {}
  };
  $('menuOpen').onclick = () => slide(true);
  box.querySelector('.menu-shade').onclick = () => slide(false);
  box.querySelector('ul').addEventListener('click', e => { if (e.target.closest('a')) slide(false); });
  addEventListener('keydown', e => { if (e.key === 'Escape') slide(false); });
  drawer.addEventListener('change', () => { slide(false); fold(root.classList.contains('menu-small')); });

  return {
    /** Hides the menu while nobody is signed in. */
    show(on) { if (!on) slide(false); box.hidden = !on; },
    onSignOut(done, failed) {
      $('menuOut').onclick = async () => {
        slide(false);
        try { if (!(await fetch('/api/session', { method: 'DELETE' })).ok) throw 0; } catch { return failed("You're still signed in. Please try again."); }
        done();
      };
    },
  };
})();
