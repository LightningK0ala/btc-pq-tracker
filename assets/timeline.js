// Timeline filters: by track, by confirmation label, key moments only.
// Without JavaScript every entry stays visible and the filter form stays hidden.
// The filter state is kept in the URL query (?track=a,b&conf=c&key=1) so a filtered view can be shared.
(() => {
  const form = document.getElementById('filters');
  if (!form) return;
  const entries = [...document.querySelectorAll('.era .entry')];
  const eras = [...document.querySelectorAll('.era')];
  const count = document.getElementById('count');
  const empty = document.getElementById('empty');
  const boxes = (name) => [...form.querySelectorAll(`input[name="${name}"]`)];

  function fromUrl() {
    const q = new URLSearchParams(location.search);
    for (const name of ['track', 'conf']) {
      if (!q.has(name)) continue;
      const on = new Set(q.get(name).split(',').filter(Boolean));
      for (const b of boxes(name)) b.checked = on.has(b.value);
    }
    boxes('key')[0].checked = q.get('key') === '1';
  }

  function toUrl() {
    const q = new URLSearchParams();
    for (const name of ['track', 'conf']) {
      const all = boxes(name);
      const on = all.filter((b) => b.checked).map((b) => b.value);
      if (on.length !== all.length) q.set(name, on.join(','));
    }
    if (boxes('key')[0].checked) q.set('key', '1');
    const s = q.toString();
    history.replaceState(null, '', location.pathname + (s ? '?' + s : '') + location.hash);
  }

  function apply() {
    const tracks = new Set(boxes('track').filter((b) => b.checked).map((b) => b.value));
    const confs = new Set(boxes('conf').filter((b) => b.checked).map((b) => b.value));
    const keyOnly = boxes('key')[0].checked;
    let shown = 0;
    for (const e of entries) {
      const ok = tracks.has(e.dataset.track) && confs.has(e.dataset.conf) && (!keyOnly || e.dataset.key === '1');
      e.hidden = !ok;
      if (ok) shown++;
    }
    for (const era of eras) era.hidden = !era.querySelector('.entry:not([hidden])');
    count.textContent = shown === entries.length ? `Showing all ${shown} entries` : `Showing ${shown} of ${entries.length} entries`;
    empty.hidden = shown !== 0;
  }

  fromUrl();
  form.hidden = false;
  form.addEventListener('change', () => { apply(); toUrl(); });
  document.getElementById('reset').addEventListener('click', () => {
    for (const b of boxes('track').concat(boxes('conf'))) b.checked = true;
    boxes('key')[0].checked = false;
    apply();
    toUrl();
  });
  apply();
})();
