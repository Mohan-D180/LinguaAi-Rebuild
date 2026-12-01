import app from '../server/index.js';

export default function handler(req, res) {
  const requestUrl = new URL(req.url, 'http://localhost');
  const route = requestUrl.searchParams.get('route');
  if (!route || route.startsWith('/') || route.split('/').includes('..')) {
    return res.status(404).json({ error: 'API endpoint not found.' });
  }

  const query = new URLSearchParams(requestUrl.searchParams);
  query.delete('route');
  req.url = `/api/${route}${query.size ? `?${query}` : ''}`;
  return app(req, res);
}
