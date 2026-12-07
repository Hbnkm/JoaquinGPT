import { getConfig } from '../lib/ai.js';

export default function config(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }
  try { res.setHeader('Cache-Control', 'no-store').status(200).json(getConfig()); }
  catch (error) { res.status(500).json({ error: error.message }); }
}
