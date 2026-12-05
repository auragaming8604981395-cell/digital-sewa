(function () {
  var $ = function (i) { return document.getElementById(i); };
  var base = location.pathname.replace(/\/$/, ''), cur = null, target = null;
  function api(p, opt) { return fetch(base + p, opt).then(function (r) { return r.json().then(function (d) { d._s = r.status; return d; }); }); }
  function show(inn) { $('login').hidden = inn; $('app').hidden = !inn; }
  function fmt(t) { return t ? new Date(t).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—'; }
  function load() {
    api('/api/orders').then(function (rows) {
      if (rows._s === 401) return show(false);
      show(true);
      var t = $('tbl'); t.innerHTML = '';
      var h = t.insertRow(); ['#', 'Customer', 'Phone', 'Type', 'Pages', '₹', 'Status', 'Paid at', ''].forEach(function (x) { var c = document.createElement('th'); c.textContent = x; h.appendChild(c); });
      rows.forEach(function (o) {
        var r = t.insertRow();
        var st = o.status !== 'paid' ? 'Unpaid' : o.printed_at ? 'Printed' : 'Paid';
        [o.id, o.name, o.phone, o.kind === 'edit' ? 'Edited' : 'As is', o.pages, o.amount / 100, st, fmt(o.paid_at)].forEach(function (x, i) {
          var c = r.insertCell(); if (i === 6) { var s = document.createElement('span'); s.className = 'pill'; s.textContent = x; c.appendChild(s); } else c.textContent = x;
        });
        var c = r.insertCell();
        if (o.status === 'paid') { var b = document.createElement('button'); b.className = 'btn alt'; b.textContent = 'Open'; b.onclick = function () { open(o.id); }; c.appendChild(b); }
      });
    });
  }
  function open(id) {
    api('/api/orders/' + id).then(function (o) {
      if (o.error) return;
      cur = o.id; $('vt').textContent = '#' + o.id + ' · ' + o.name + ' · ' + o.phone + ' · ' + o.pages + ' pg';
      var box = $('vdoc'); target = null;
      if (o.kind === 'edit') { box.className = 'paper'; box.innerHTML = o.html; }
      else {
        box.className = 'paper media'; box.textContent = '';
        target = document.createElement(o.kind === 'pdf' ? 'iframe' : 'img');
        if (o.kind !== 'pdf') target.alt = 'Order file'; else target.title = 'Order file';
        target.src = base + '/api/orders/' + o.id + '/file'; box.appendChild(target);
      }
      $('view').hidden = false; window.scrollTo(0, document.body.scrollHeight);
    });
  }
  $('go').onclick = function () {
    api('/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: $('pw').value }) })
      .then(function (d) { if (d.ok) { $('pw').value = ''; load(); } else { $('lmsg').textContent = d._s === 429 ? 'Too many attempts. Wait 15 minutes.' : 'Wrong password.'; $('lmsg').className = 'hint err'; } });
  };
  $('pw').onkeydown = function (e) { if (e.key === 'Enter') $('go').click(); };
  $('reload').onclick = load;
  $('out').onclick = function () { api('/logout', { method: 'POST' }).then(function () { show(false); }); };
  $('prn').onclick = function () { if (target && target.tagName === 'IFRAME') { target.contentWindow.focus(); target.contentWindow.print(); } else window.print(); };
  $('done').onclick = function () { api('/api/orders/' + cur + '/printed', { method: 'POST' }).then(function () { $('view').hidden = true; load(); }); };
  $('close').onclick = function () { $('view').hidden = true; };
  api('/api/me').then(function (d) { if (d.in) load(); else show(false); });
})();
