(function () {
  var $ = function (i) { return document.getElementById(i); };
  var cfg = { shop: 'Print Desk', rate: 2, fee: 20, wpp: 300, lo: true }, token = null, pages = 1, mode = 'edit', upId = null, target = null;
  var secs = [0, 1, 2, 3].map(function (i) { return $('s' + i); }), steps = $('steps').children;
  function go(n) {
    secs.forEach(function (s, i) { s.hidden = i !== n; });
    for (var i = 0; i < steps.length; i++) steps[i].className = i < n ? 'done' : i === n ? 'on' : '';
    $('hero').hidden = $('info').hidden = n !== 0;
    window.scrollTo(0, 0);
  }
  function say(el, t, bad) { el.textContent = t; el.className = 'hint' + (bad ? ' err' : ''); }
  function stats() {
    var w = ($('paper').innerText.trim().match(/\S+/g) || []).length;
    pages = Math.max(1, Math.ceil(w / cfg.wpp));
    $('wc').textContent = w + ' words'; $('pg').textContent = pages + (pages === 1 ? ' page' : ' pages');
    $('pr').textContent = 'Total ₹' + (pages * cfg.rate + cfg.fee);
    return w;
  }
  function media(box, kind, src) {
    box.textContent = '';
    var el = document.createElement(kind === 'pdf' ? 'iframe' : 'img');
    if (kind === 'pdf') el.title = 'Document'; else el.alt = 'Your image';
    el.src = src; box.appendChild(el); return el;
  }
  function showEdit(h) { mode = 'edit'; upId = null; $('editPane').hidden = false; $('filePane').hidden = true; $('paper').innerHTML = h; stats(); go(1); }
  function showFile(d) {
    mode = 'file'; upId = d.upId; pages = d.pages; $('editPane').hidden = true; $('filePane').hidden = false;
    media($('fpre'), d.kind, '/api/preview/' + d.upId);
    $('fmeta').textContent = d.name + ' · ' + d.pages + (d.pages === 1 ? ' page' : ' pages') + ' · ₹' + (d.pages * cfg.rate);
    go(1);
  }

  fetch('/api/config').then(function (r) { return r.json(); }).then(function (c) {
    cfg = c; $('shop').textContent = $('shopFoot').textContent = c.shop; $('rateTxt').textContent = '₹' + c.rate + ' per page'; $('feeTxt').textContent = '₹' + c.fee + ' per document'; document.title = c.shop; $('file').accept = c.accept;
    if (!c.lo) $('types').textContent = 'PDF, images, Word (.docx), text and HTML. Up to 25 MB.';
  }).catch(function () {});

  function handle(f) {
    if (!f) return;
    say($('msg'), 'Reading ' + f.name + '…');
    var fd = new FormData(); fd.append('file', f);
    fetch('/api/convert', { method: 'POST', body: fd }).then(function (r) { return r.json(); }).then(function (d) {
      if (d.error) return say($('msg'), d.error, true);
      say($('msg'), '');
      d.mode === 'file' ? showFile(d) : showEdit(d.html || '<p></p>');
    }).catch(function () { say($('msg'), 'Upload failed. Check your connection and try again.', true); });
  }
  $('file').onchange = function (e) { handle(e.target.files[0]); };
  var dz = $('dz');
  ['dragenter', 'dragover'].forEach(function (n) { dz.addEventListener(n, function (e) { e.preventDefault(); dz.classList.add('over'); }); });
  ['dragleave', 'drop'].forEach(function (n) { dz.addEventListener(n, function (e) { e.preventDefault(); dz.classList.remove('over'); }); });
  dz.addEventListener('drop', function (e) { handle(e.dataTransfer.files[0]); });
  $('blank').onclick = function () { showEdit('<p>Type or paste your text here.</p>'); };
  $('paper').oninput = stats;
  Array.prototype.forEach.call(document.querySelectorAll('.tool'), function (b) {
    b.onmousedown = function (e) { e.preventDefault(); };
    b.onclick = function () { var c = b.dataset.c; document.execCommand(c, false, c === 'hiliteColor' ? '#FFE45C' : null); $('paper').focus(); };
  });
  $('back').onclick = function () { $('file').value = ''; go(0); };
  $('back2').onclick = function () { go(1); };
  $('next').onclick = function () {
    if (mode === 'edit' && !stats()) return;
    var p = pages * cfg.rate, rows = [['Printing (' + pages + ' × ₹' + cfg.rate + ')', '₹' + p]];
    if (mode === 'edit') rows.push(['Online editing', '₹' + cfg.fee]);
    rows.push(['Total', '₹' + (p + (mode === 'edit' ? cfg.fee : 0))]);
    $('bill').innerHTML = '';
    rows.forEach(function (r, i) {
      var tr = document.createElement('tr'); if (i === rows.length - 1) tr.className = 'tot';
      r.forEach(function (t) { var td = document.createElement('td'); td.textContent = t; tr.appendChild(td); });
      $('bill').appendChild(tr);
    });
    go(2);
  };

  function showPaid() {
    fetch('/api/orders/' + token + '/document').then(function (r) { return r.json(); }).then(function (d) {
      if (d.error) return;
      var box = $('doc'); target = null;
      if (d.kind === 'edit') { box.className = 'paper'; box.innerHTML = d.html; }
      else { box.className = 'paper media'; target = media(box, d.kind, d.url); }
      go(3);
    });
  }
  $('pay').onclick = function () {
    var m = $('paymsg'); $('pay').disabled = true; say(m, 'Starting payment…');
    var body = { name: $('nm').value, phone: $('ph').value };
    if (mode === 'file') body.upId = upId; else body.html = $('paper').innerHTML;
    fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json(); }).then(function (d) {
        if (d.error) { say(m, d.error, true); $('pay').disabled = false; return; }
        token = d.token;
        var box = new Razorpay({
          key: d.key, amount: d.amount, currency: 'INR', name: cfg.shop, description: 'Document printing',
          order_id: d.rzpOrder, prefill: { name: $('nm').value, contact: $('ph').value },
          handler: function (r) {
            say(m, 'Confirming payment…');
            fetch('/api/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ token: token, razorpay_order_id: r.razorpay_order_id, razorpay_payment_id: r.razorpay_payment_id, razorpay_signature: r.razorpay_signature }) })
              .then(function (x) { return x.json(); }).then(function (v) {
                if (v.ok) { try { localStorage.setItem('pd_token', token); } catch (e) {} showPaid(); }
                else say(m, 'Payment could not be verified. If money was deducted, contact the shop with your phone number.', true);
              });
          },
          modal: { ondismiss: function () { say(m, 'Payment cancelled. You can try again.'); $('pay').disabled = false; } }
        });
        box.on('payment.failed', function () { say(m, 'Payment failed. Please try again.', true); $('pay').disabled = false; });
        box.open();
      }).catch(function () { say(m, 'Could not start payment. Try again.', true); $('pay').disabled = false; });
  };
  $('print').onclick = function () {
    if (target && target.tagName === 'IFRAME') { target.contentWindow.focus(); target.contentWindow.print(); } else window.print();
  };
  $('again').onclick = function () { try { localStorage.removeItem('pd_token'); } catch (e) {} location.reload(); };

  var modes = ['auto', 'light', 'dark'], mi = 0;
  try { mi = Math.max(0, modes.indexOf(localStorage.getItem('pd_theme') || 'auto')); } catch (e) {}
  function applyTheme() {
    var m = modes[mi]; if (m === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = m;
    $('theme').textContent = 'Theme: ' + m.charAt(0).toUpperCase() + m.slice(1);
    try { localStorage.setItem('pd_theme', m); } catch (e) {}
  }
  $('theme').onclick = function () { mi = (mi + 1) % 3; applyTheme(); };
  applyTheme();

  go(0);
  try { token = localStorage.getItem('pd_token'); } catch (e) {}
  if (token) fetch('/api/orders/' + token).then(function (r) { return r.ok ? r.json() : null; }).then(function (o) { if (o && o.status === 'paid') showPaid(); });
})();
