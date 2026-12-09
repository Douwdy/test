// Comportements sans JS inline (compatibles CSP stricte).
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.matches('select[data-autosubmit]')) t.form.submit();
  if (t.id === 'import-file' && t.files && t.files[0]) {
    const f = t.files[0];
    f.text().then((txt) => {
      document.getElementById('import-content').value = txt;
      document.getElementById('import-format').value = /\.json$/i.test(f.name) || txt.trim().startsWith('{') ? 'json' : 'md';
    });
  }
});
document.addEventListener('submit', (e) => {
  const msg = e.target.getAttribute('data-confirm');
  if (msg && !confirm(msg)) e.preventDefault();
});
document.addEventListener('click', (e) => {
  const pre = e.target.closest('pre.secret');
  if (pre && navigator.clipboard) navigator.clipboard.writeText(pre.textContent.trim()).then(() => pre.classList.add('copied'));
});
