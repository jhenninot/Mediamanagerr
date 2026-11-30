export class HttpError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

/** fetch + JSON avec timeout et erreurs lisibles */
export async function request(url, { method = 'GET', headers = {}, body, timeout = 15000, raw = false } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  const opts = { method, headers: { Accept: 'application/json', ...headers }, signal: ctrl.signal };
  if (body !== undefined) {
    if (typeof body === 'string' || body instanceof URLSearchParams) {
      opts.body = body;
    } else {
      opts.body = JSON.stringify(body);
      opts.headers['Content-Type'] = 'application/json';
    }
  }
  let res;
  try {
    res = await fetch(url, opts);
  } catch (err) {
    const reason = err.name === 'AbortError' ? 'délai dépassé' : err.cause?.code || err.message;
    throw new HttpError(`Impossible de joindre ${new URL(url).host} (${reason})`, 0);
  } finally {
    clearTimeout(timer);
  }
  if (raw) return res;
  const text = await res.text();
  let data = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* réponse non JSON */
  }
  if (!res.ok) {
    const detail = Array.isArray(data)
      ? data.map((d) => d.errorMessage || d.message).filter(Boolean).join(', ')
      : data?.message || data?.status_message || (typeof data === 'string' ? data.slice(0, 200) : '');
    throw new HttpError(`${new URL(url).host} a répondu ${res.status}${detail ? ` : ${detail}` : ''}`, res.status, data);
  }
  return data;
}

/** Limiteur de concurrence minimal */
export function limiter(max) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= max || !queue.length) return;
    active++;
    const { fn, resolve, reject } = queue.shift();
    fn()
      .then(resolve, reject)
      .finally(() => {
        active--;
        next();
      });
  };
  return (fn) =>
    new Promise((resolve, reject) => {
      queue.push({ fn, resolve, reject });
      next();
    });
}
