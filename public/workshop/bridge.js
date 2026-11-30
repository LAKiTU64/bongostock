// The embedded editor runs in a sandbox without access to Tauri IPC.
(() => {
  const base = 'https://workshop.kurocat.cc';
  const params = new URLSearchParams(location.search);
  document.documentElement.dataset.theme = params.get('theme') === 'dark' ? 'dark' : 'light';
  const pending = new Map();
  let sequence = 0;

  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || event.data?.channel !== 'bongostock-workshop-result') return;
    const request = pending.get(event.data.id);
    if (!request) return;
    pending.delete(event.data.id);
    clearTimeout(request.timer);
    if (event.data.ok) request.resolve(event.data.value);
    else request.reject(new Error(event.data.error));
  });

  function request(action, value) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(text('操作超时', 'Request timed out')));
      }, 20000);
      pending.set(id, { resolve, reject, timer });
      window.parent.postMessage({ channel: 'bongostock-workshop', id, action, value }, '*');
    });
  }

  function text(zh, en) {
    return params.get('lang') === 'en' ? en : zh;
  }

  function communityUrl(path) {
    if (typeof path !== 'string') return '';
    const relative = path.replace(/^\.\//, '').replace(/^\//, '');
    if (!/^community(?:-accessories|-keyboards)?\/[a-z0-9._/-]+$/i.test(relative)
      || relative.split('/').some(part => part === '.' || part === '..')) return '';
    return `${base}/${relative}`;
  }

  window.BongoWorkshop = {
    apply: (kind, raw) => request('apply', { kind, raw }),
    text,
    communityUrl,
  };

  window.fetch = async (input, options) => {
    const url = new URL(input, location.href);
    if (options?.method && String(options.method).toUpperCase() !== 'GET') throw new Error('Only workshop downloads are available');
    const content = await request('fetch', { path: url.pathname });
    const mime = /\.png$/i.test(url.pathname) ? 'image/png' : 'application/json';
    return new Response(content, { headers: { 'Content-Type': mime } });
  };
})();
